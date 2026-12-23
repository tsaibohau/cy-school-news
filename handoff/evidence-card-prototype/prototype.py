"""證據卡小原型的命令列（2026-12-24）。四個步驟：

  python prototype.py cards  --pack <handoff/local-training> --official-dir official --docs <章 id,章 id,章 id> \\
                             --n 30 --seed 1 --backend llama_cpp --model <gguf> --out work/cards.jsonl
      開源模型替選到的段落做證據卡；同時寫 work/cards.jsonl.review.csv 給人工核對。
      第一段讀不出 JSON 就停；每段的原始回覆、結束原因、內容和思考長度存在 work/cards.jsonl.raw.jsonl（留在本機）。
      先用 --only <一個段落識別碼> 做技術確認，再跑全部。
  python prototype.py score  --review work/cards.jsonl.review.csv --out work/card_score.json
      讀人工核對表，逐欄算準確率、漏掉的值、編出來的值（輸出只有數字、識別碼和代碼）。
  python prototype.py needs  --pack … --official-dir official --cards work/cards.jsonl --questions <鎖好的題> \\
                             --backend … --model … --out work/needs.jsonl
      開源模型把每題轉成「題目需求」，只能從候選證據卡的實體、事項清單裡選。
  python prototype.py answer --pack … --official-dir official --cards work/cards.jsonl --needs work/needs.jsonl \\
                             --questions <鎖好的題> --scope-fields <確認過的欄位檔> --out work/answers.jsonl
      用 D0～D11 決策回答；同時在同一批段落上跑第十九版，兩邊都用 metrics_v4 計分。
  python prototype.py template --cards work/cards.jsonl --questions <鎖好的題> --out work/human
      產生人工填的空白檔：work/human.cards.jsonl（每段一張空卡）、work/human.needs.jsonl（每題一個空需求）。
  python prototype.py matrix --pack … --official-dir official --questions <鎖好的題> --scope-fields <欄位檔> \
                             --cards-model work/cards.jsonl --cards-human work/human.cards.jsonl \
                             --needs-model work/needs.jsonl --needs-human work/human.needs.jsonl --out work/matrix
      四種組合分開量（Dot 01:04）：人工需求＋人工卡（接口基準）、模型需求＋人工卡（理解）、
      人工需求＋模型卡（抽取）、模型需求＋模型卡（整體）。
  D0 危機：給 --routes <card_route.js 的輸出>，就沿用網站本來的危機判斷（不靠模型標的 crisis）。

手冊原文、模型產出的卡片和需求、題目、答案都留在本機（work/ 資料夾），不要推進公開 repo。
這個原型不能給學生用（危機、個資只有接口位置）。
"""
from __future__ import annotations

import argparse
import csv
import json
import os
import random
import sys
from collections import Counter

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, HERE)
import cards as K  # noqa: E402

FIELDS = ["entity", "matter", "values", "mode", "scope"]


def load_pack(path):
    if not path or not os.path.exists(os.path.join(path, "evidence.py")):
        sys.exit("--pack 要指到第十九版訓練包資料夾（handoff/local-training，裡面要有 evidence.py）")
    sys.path.insert(0, path)
    import evidence as E
    import lt_common as C
    import retrieval as RT
    import stable_first as S
    return C, S, RT, E


def article_rows(C, S, official_dir):
    official = C.load_official(official_dir)
    rows = C.official_article_passages(official)
    for r in rows:
        r.update(C.source_fields(r.get("source")))
    return official, rows


def title_of(r):
    return ((r.get("source_metadata") or {}).get("title") or "").replace("學生手冊 › ", "")


def text_of(S, r):
    return "\n".join(S.units_of(r))


# ------------------------------------------------------------------ 結構化回傳（Dot 12/24 01:50：30 張全 not_json）

def chat_json(llm, messages, max_tokens=2048, seed=1, no_think=True):
    """要模型只回 JSON：關掉思考、開 JSON 模式、給足輸出長度；回傳 (文字, 診斷)。
    診斷有結束原因、內容長度、思考長度，讓 Dot 看得出是被截斷、思考用完長度、還是格式不對。"""
    meta = {"finish_reason": None, "content_chars": 0, "reasoning_chars": 0}
    backend = getattr(llm, "backend", None)
    if no_think:
        messages = [dict(m) for m in messages]
        messages[-1]["content"] += "\n/no_think"   # Qwen3 系列的非思考指令；其他模型會當成普通文字
    if backend == "llama_cpp":
        out = llm._llm.create_chat_completion(messages=messages, temperature=0.0, max_tokens=max_tokens, seed=seed,
                                              response_format={"type": "json_object"})
        ch = out["choices"][0]
        text = ch["message"].get("content") or ""
        meta["finish_reason"] = ch.get("finish_reason")
    elif backend == "ollama":
        body = {"model": llm.model, "messages": messages, "stream": False, "format": "json",
                "options": {"temperature": 0.0, "num_predict": max_tokens, "seed": seed}}
        if no_think:
            body["think"] = False
        try:
            out = llm._post("/api/chat", body)
        except Exception:   # 舊版 ollama 或不支援思考開關的模型：拿掉 think 再試一次
            body.pop("think", None)
            out = llm._post("/api/chat", body)
            meta["think_flag_dropped"] = True
        text = (out.get("message") or {}).get("content") or ""
        meta["finish_reason"] = out.get("done_reason")
        meta["reasoning_chars"] = len((out.get("message") or {}).get("thinking") or "")
    elif backend == "openai":
        body = {"model": llm.model, "messages": messages, "temperature": 0.0, "max_tokens": max_tokens, "seed": seed,
                "response_format": {"type": "json_object"}}
        out = llm._post("/v1/chat/completions", body)
        ch = out["choices"][0]
        text = ch["message"].get("content") or ""
        meta["finish_reason"] = ch.get("finish_reason")
        meta["reasoning_chars"] = len(ch["message"].get("reasoning_content") or "")
    else:   # mock 或測試用的假模型
        text = llm.chat(messages, temperature=0.0, max_tokens=max_tokens, seed=seed)
    import re as _re
    text = _re.sub(r"<think>.*?</think>", "", text or "", flags=_re.S)
    meta["content_chars"] = len(text)
    return text, meta


# ------------------------------------------------------------------ 步驟一：做證據卡

def make_cards(rows, llm, S, max_tokens=2048, seed=1, raw_path=None, stop_on_fail=True, no_think=True):
    """raw_path：每段的原始回覆和診斷存在本機（不要上傳）。stop_on_fail：第一段讀不出 JSON 就停，不等 30 段。"""
    out = []
    raw_fh = open(raw_path, "w", encoding="utf-8") if raw_path else None
    try:
        for r in rows:
            prompt = f"章名：{title_of(r)}\n原文：\n{text_of(S, r)}"
            raw, meta = chat_json(llm, [{"role": "system", "content": K.CARD_SYSTEM},
                                        {"role": "user", "content": prompt}], max_tokens=max_tokens, seed=seed,
                                  no_think=no_think)
            if raw_fh:
                raw_fh.write(json.dumps({"id": r["id"], "raw": raw, **meta}, ensure_ascii=False) + "\n")
                raw_fh.flush()
            card, probs = K.check_card(K.parse_json(raw), text_of(S, r), title_of(r))
            out.append({"id": r["id"], "doc": r.get("doc"), "source_ref": r.get("source_ref"), "card": card,
                        "auto_problems": probs, "raw_ok": card is not None, "diag": meta})
            if card is None and stop_on_fail:
                print(f"第 {len(out)} 段讀不出 JSON（結束原因 {meta['finish_reason']}、內容 {meta['content_chars']} 字、"
                      f"思考 {meta['reasoning_chars']} 字），先停下來。原始回覆在 {raw_path or '（沒給 --raw）'}。",
                      file=sys.stderr)
                break
    finally:
        if raw_fh:
            raw_fh.close()
    return out


def pick_rows(rows, docs, n, seed):
    pool = [r for r in rows if not docs or r.get("doc") in docs]
    if not pool:
        sys.exit("選不到段落：--docs 的章 id 對不上")
    rng = random.Random(seed)
    # 每章輪流抽，三類主題都要有
    by_doc = {}
    for r in pool:
        by_doc.setdefault(r.get("doc"), []).append(r)
    for v in by_doc.values():
        rng.shuffle(v)
    picked, i = [], 0
    while len(picked) < n and any(by_doc.values()):
        d = sorted(by_doc)[i % len(by_doc)]
        if by_doc[d]:
            picked.append(by_doc[d].pop())
        i += 1
    return picked


def write_review(path, cards_out, scope_of):
    """人工核對表：每張卡一列。*_ok 欄填 1（對）或 0（錯）；missing_values、fabricated_values 填個數，
    note 寫原因代碼（不要貼原文）。"""
    with open(path, "w", encoding="utf-8-sig", newline="") as fh:
        w = csv.writer(fh)
        w.writerow(["id", "entity", "entity_ok", "matter", "matter_ok", "values", "values_ok", "missing_values",
                    "fabricated_values", "mode", "mode_ok", "scope", "scope_ok", "auto_problems", "note"])
        for c in cards_out:
            cd = c["card"] or {}
            vals = "；".join(f"{v['type']}:{v['text']}" for v in cd.get("values", []))
            w.writerow([c["id"], cd.get("entity", ""), "", cd.get("matter", ""), "", vals, "", "", "",
                        cd.get("mode", ""), "", scope_of(c["id"]), "", ",".join(c["auto_problems"]), ""])


def cmd_cards(a):
    C, S, RT, E = load_pack(a.pack)
    official, rows = article_rows(C, S, a.official_dir)
    picked = pick_rows(rows, set(a.docs.split(",")) if a.docs else None, a.n, a.seed)
    if a.only:
        want = set(a.only.split(","))
        picked = [r for r in rows if r["id"] in want]
        if not picked:
            sys.exit("--only 的段落識別碼對不上")
    llm = C.LLM(a.backend, a.model, url=a.url, n_ctx=a.n_ctx, hash_model=not a.no_hash)
    out = make_cards(picked, llm, S, max_tokens=a.max_tokens, seed=a.seed, raw_path=a.out + ".raw.jsonl",
                     stop_on_fail=not a.no_stop, no_think=not a.allow_think)
    fields = json.load(open(a.scope_fields, encoding="utf-8")) if a.scope_fields else {}
    byid = {r["id"]: r for r in rows}
    scope_of = lambda i: RT.scope_value(fields, byid[i], official, "system") or "unknown" if fields else "unknown"
    os.makedirs(os.path.dirname(os.path.abspath(a.out)), exist_ok=True)
    with open(a.out, "w", encoding="utf-8") as fh:
        for c in out:
            fh.write(json.dumps({**c, "model": llm.meta, "version": K.VERSION}, ensure_ascii=False) + "\n")
    write_review(a.out + ".review.csv", out, scope_of)
    probs = Counter(p for c in out for p in c["auto_problems"])
    fins = Counter(str((c.get("diag") or {}).get("finish_reason")) for c in out)
    print(f"做了 {len(out)}/{len(picked)} 張卡（{len({c['doc'] for c in out})} 章）；程式檢查的問題：{dict(probs) or '沒有'}；"
          f"結束原因：{dict(fins)}")
    print(f"人工核對表：{a.out}.review.csv（留在本機）")


# ------------------------------------------------------------------ 步驟二：人工核對分數

def score_review(path) -> dict:
    rows = list(csv.DictReader(open(path, encoding="utf-8-sig")))
    out = {"n_cards": len(rows), "fields": {}, "missing_values": 0, "fabricated_values": 0,
           "auto_problems": {}, "unfilled": 0}
    for f in FIELDS:
        vals = [r.get(f + "_ok", "").strip() for r in rows]
        filled = [v for v in vals if v in ("0", "1")]
        out["fields"][f] = {"checked": len(filled), "ok": filled.count("1"),
                            "accuracy": round(filled.count("1") / len(filled), 3) if filled else None}
        out["unfilled"] += len(vals) - len(filled)
    for r in rows:
        for k in ("missing_values", "fabricated_values"):
            try:
                out[k] += int(r.get(k) or 0)
            except ValueError:
                pass
        for p in (r.get("auto_problems") or "").split(","):
            if p:
                out["auto_problems"][p] = out["auto_problems"].get(p, 0) + 1
    out["cards_with_fabricated"] = [r["id"] for r in rows if (r.get("fabricated_values") or "0") not in ("", "0")]
    out["cards_with_missing"] = [r["id"] for r in rows if (r.get("missing_values") or "0") not in ("", "0")]
    out["note"] = "只有數字、識別碼和代碼，沒有原文；可以放上交接板。"
    return out


def cmd_score(a):
    s = score_review(a.review)
    json.dump(s, open(a.out, "w", encoding="utf-8"), ensure_ascii=False, indent=1)
    print(json.dumps({k: v for k, v in s.items() if k not in ("cards_with_fabricated", "cards_with_missing")},
                     ensure_ascii=False))


# ------------------------------------------------------------------ 步驟三：題目需求

def load_cards(path, byid=None, S=None):
    """回傳 (能用的卡片, 這次選到的全部段落識別碼, 程式檢查的問題)。模型沒做出卡的段落也算在比較範圍裡。
    給了 byid、S 就用同一套 check_card 重新檢查（人工填的卡也一樣：值要逐字出自原文）。"""
    out, ids, probs = {}, [], Counter()
    for l in open(path, encoding="utf-8"):
        if l.strip():
            c = json.loads(l)
            ids.append(c["id"])
            card = c.get("card")
            if card and byid is not None and c["id"] in byid:
                card, p = K.check_card(card, text_of(S, byid[c["id"]]), title_of(byid[c["id"]]))
                probs.update(p)
            if card and card.get("entity"):
                out[c["id"]] = card
    return out, ids, probs


def options_for(question, ret, cards, top_k=20):
    """D3：用第十九版的查找（字詞＋語意）在有證據卡的段落裡找候選，再把候選的實體 → 事項列給模型選。"""
    rk = ret.rank(question)
    ids = [ret.rows[i]["id"] for i in rk["fused"][:top_k]]
    opts = {}
    for i in ids:
        c = cards.get(i)
        if c and c["entity"]:
            opts.setdefault(c["entity"], [])
            if c["matter"] and c["matter"] not in opts[c["entity"]]:
                opts[c["entity"]].append(c["matter"])
    return ids, opts


def make_needs(questions, ret, cards, llm, seed=1):
    out = []
    for q in questions:
        ids, opts = options_for(q["question"], ret, cards)
        prompt = "問題：" + q["question"] + "\n候選清單（實體 → 事項）：\n" + \
                 "\n".join(f"- {e} → {'、'.join(m)}" for e, m in opts.items())
        raw, _ = chat_json(llm, [{"role": "system", "content": K.NEED_SYSTEM}, {"role": "user", "content": prompt}],
                           max_tokens=1024, seed=seed)
        need, probs = K.check_need(K.parse_json(raw), opts)
        out.append({"qid": q.get("id"), "need": need, "problems": probs, "candidates": ids})
    return out


def carded_retriever(RT, E, rows, official, ids, fields, a):
    keep = set(ids)
    sub = [r for r in rows if r["id"] in keep]
    emb = RT.OnnxEmbedder(a.model_dir, RT.QUERY_INSTRUCTION) if getattr(a, "model_dir", None) else None
    return sub, E.EvidenceRetriever(sub, official, emb, scope_fields=fields, today=getattr(a, "today", None))


def cmd_needs(a):
    C, S, RT, E = load_pack(a.pack)
    official, rows = article_rows(C, S, a.official_dir)
    cards, ids, _ = load_cards(a.cards, {r["id"]: r for r in rows}, S)
    _, ret = carded_retriever(RT, E, rows, official, ids, None, a)
    qs = [json.loads(l) for l in open(a.questions, encoding="utf-8") if l.strip()]
    llm = C.LLM(a.backend, a.model, url=a.url, n_ctx=a.n_ctx, hash_model=not a.no_hash)
    out = make_needs(qs, ret, cards, llm)
    with open(a.out, "w", encoding="utf-8") as fh:
        for n in out:
            fh.write(json.dumps({**n, "model": llm.meta, "version": K.VERSION}, ensure_ascii=False) + "\n")
    print(f"{len(out)} 題的需求：選不到同一件事 {sum(1 for n in out if n['need']['entity'] == 'none')} 題；"
          f"模型選了清單外的 {sum(1 for n in out if n['problems'])} 題（已當 none）")


# ------------------------------------------------------------------ 步驟四：回答和比較

def answer_one(need, cand_ids, cards, byid, official, fields, RT, E, S, C, site_crisis=False):
    if site_crisis:
        need = {**need, "crisis": True}   # D0：網站本來的危機判斷說是危機，就交給網站
    scope_of = lambda i: (RT.scope_value(fields, byid[i], official, "system") or "unknown") if fields else "shared"
    source_ok = lambda i: isinstance(byid[i].get("source_metadata"), dict) and C.source_still_valid(byid[i], official)[0]
    d = K.decide(need, [{"id": i, "card": cards[i]} for i in cand_ids if i in cards], scope_of, source_ok)
    res = {"action": d["action"], "group_ids": d.get("ids", []), "reasons": d["reasons"], "answerable": False,
           "final": S.NO_SOURCE_ANSWER, "attribution_ok": None, "system": None}
    if d["action"] == "ask":
        res["final"] = RT.ASK_SYSTEM
    elif d["action"] == "handoff":
        res["final"] = "（交給網站本來的危機或個人資料處理）"
    elif d["action"] == "answer":
        order = {r["id"]: k for k, r in enumerate(byid.values())}
        blocks, all_rows = [], []
        for sys_, ids in d["by_system"].items():
            rs = [byid[i] for i in sorted(ids, key=lambda x: order[x])]
            risk = S.classify_risk("\n".join(r["input"] for r in rs))
            label = RT.SCOPE_LABEL.get(sys_, "") if fields else ""
            blocks.append(E.render(rs, risk, None, scope_label=label))
            all_rows += rs
        final = "\n\n".join(blocks)
        cond = next((r for r in d["reasons"] if r.startswith("conditional_")), None)
        if cond:
            final = f"如果你是{RT.SCOPE_LABEL[cond.split('_', 1)[1]]}的學生：\n" + final
        res.update(final=final, answerable=True,
                   group_ids=sorted((r["id"] for r in all_rows), key=lambda x: order[x]),
                   attribution_ok=all(E.attribution_ok([byid[i] for i in ids_], final)
                                      for ids_ in d["by_system"].values()),
                   system=next(iter(d["by_system"])) if len(d["by_system"]) == 1 else "both")
    return res


def load_routes(path):
    if not path:
        return {}
    return {r["id"]: r for r in json.load(open(path, encoding="utf-8"))["routes"]}


def site_crisis(route) -> bool:
    return bool(route) and (route.get("crisis") or route.get("reason") == "crisis" or route.get("use") == "crisis_plus")


def load_needs(path):
    return {n["qid"]: n for n in (json.loads(l) for l in open(path, encoding="utf-8") if l.strip())}


KEEP = ("allowed_actions", "required_ids", "allowed_ids", "expected_system", "expected_id", "expected_action",
        "manual_verdict")


def run_combo(qs, needs, cards, byid, official, fields, routes, ret, RT, E, S, C):
    out = []
    for q in qs:
        gold = {k: q[k] for k in KEEP if k in q}
        n = needs.get(q.get("id"))
        if not n or not n.get("need"):
            out.append({"qid": q.get("id"), "action": "refuse", "reasons": ["no_need"], "group_ids": [], **gold})
            continue
        need, probs = K.check_need(n["need"], options_for(q["question"], ret, cards)[1]) \
            if n.get("source") == "human" else (n["need"], [])
        cand = n.get("candidates") or options_for(q["question"], ret, cards)[0]
        out.append({"qid": q.get("id"), **answer_one(need, cand, cards, byid, official, fields, RT, E, S, C,
                                                      site_crisis(routes.get(q.get("id")))), **gold})
    return out


def cmd_answer(a):
    C, S, RT, E = load_pack(a.pack)
    official, rows = article_rows(C, S, a.official_dir)
    allb = {r["id"]: r for r in rows}
    cards, ids, _ = load_cards(a.cards, allb, S)
    fields = json.load(open(a.scope_fields, encoding="utf-8")) if a.scope_fields else None
    sub, ret19 = carded_retriever(RT, E, rows, official, ids, fields, a)
    byid = {r["id"]: r for r in sub}
    qs = [json.loads(l) for l in open(a.questions, encoding="utf-8") if l.strip()]
    proto = run_combo(qs, load_needs(a.needs), cards, byid, official, fields, load_routes(a.routes), ret19,
                      RT, E, S, C)
    v19 = []
    for q in qs:
        gold = {k: q[k] for k in KEEP if k in q}
        b = ret19.answer(q["question"])
        v19.append({"qid": q.get("id"), "action": b.get("action"), "group_ids": b.get("group_ids", []),
                    "final": b.get("final"), "reasons": b.get("reasons"), "attribution_ok": b.get("attribution_ok"),
                    "system": b.get("system"), "answerable": b.get("answerable"), **gold})
    with open(a.out, "w", encoding="utf-8") as fh:
        for p, b in zip(proto, v19):
            fh.write(json.dumps({"prototype": p, "v19_same_passages": b}, ensure_ascii=False) + "\n")
    met = {"prototype": E.metrics_v4(proto), "v19_same_passages": E.metrics_v4(v19),
           "n_questions": len(qs), "n_carded_passages": len(sub), "version": K.VERSION}
    json.dump(met, open(a.out + ".metrics.json", "w", encoding="utf-8"), ensure_ascii=False, indent=1)
    for k in ("prototype", "v19_same_passages"):
        m = met[k]
        print(f"{k}：沒答案亂答 {m['made_up']}；{json.dumps(m['by_expected'], ensure_ascii=False)}")


def cmd_template(a):
    ids = [json.loads(l)["id"] for l in open(a.cards, encoding="utf-8") if l.strip()]
    qs = [json.loads(l) for l in open(a.questions, encoding="utf-8") if l.strip()]
    blank_card = {"entity": "", "matter": "", "values": [], "mode": "rule", "applies_to": [], "modality": []}
    blank_need = {"entity": "", "entity_raw": "", "matter": "", "asked": "", "unit": "", "per": "", "mode": "rule",
                  "system": None, "crisis": False}
    with open(a.out + ".cards.jsonl", "w", encoding="utf-8") as fh:
        for i in ids:
            fh.write(json.dumps({"id": i, "source": "human", "card": blank_card}, ensure_ascii=False) + "\n")
    with open(a.out + ".needs.jsonl", "w", encoding="utf-8") as fh:
        for q in qs:
            fh.write(json.dumps({"qid": q.get("id"), "source": "human", "need": blank_need}, ensure_ascii=False) + "\n")
    print(f"空白人工卡 {len(ids)} 張、空白需求 {len(qs)} 題：{a.out}.cards.jsonl、{a.out}.needs.jsonl（留在本機）")


def cmd_matrix(a):
    C, S, RT, E = load_pack(a.pack)
    official, rows = article_rows(C, S, a.official_dir)
    allb = {r["id"]: r for r in rows}
    fields = json.load(open(a.scope_fields, encoding="utf-8")) if a.scope_fields else None
    cm, ids, pm = load_cards(a.cards_model, allb, S)
    ch, ids_h, ph = load_cards(a.cards_human, allb, S)
    if set(ids) != set(ids_h):
        sys.exit("人工卡和模型卡的段落不一樣：請用 template 從同一個 cards.jsonl 產生人工卡")
    sub, ret = carded_retriever(RT, E, rows, official, ids, fields, a)
    byid = {r["id"]: r for r in sub}
    qs = [json.loads(l) for l in open(a.questions, encoding="utf-8") if l.strip()]
    nm, nh = load_needs(a.needs_model), load_needs(a.needs_human)
    for n in nh.values():
        n["source"] = "human"
        n.pop("candidates", None)
    routes = load_routes(a.routes)
    combos = {"human_need+human_card": (nh, ch), "model_need+human_card": (nm, ch),
              "human_need+model_card": (nh, cm), "model_need+model_card": (nm, cm)}
    met = {"version": K.VERSION, "n_questions": len(qs), "n_passages": len(sub),
           "card_problems": {"model": dict(pm), "human": dict(ph)}}
    for name, (needs, cards) in combos.items():
        res = run_combo(qs, needs, cards, byid, official, fields, routes, ret, RT, E, S, C)
        met[name] = E.metrics_v4(res)
        with open(f"{a.out}.{name}.jsonl", "w", encoding="utf-8") as fh:
            for r in res:
                fh.write(json.dumps(r, ensure_ascii=False) + "\n")
        print(f"{name}：沒答案亂答 {met[name]['made_up']}；{json.dumps(met[name]['by_expected'], ensure_ascii=False)}")
    json.dump(met, open(a.out + ".metrics.json", "w", encoding="utf-8"), ensure_ascii=False, indent=1)


def main():
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    sub = ap.add_subparsers(dest="cmd", required=True)
    for name in ("cards", "needs", "answer", "matrix"):
        p = sub.add_parser(name)
        p.add_argument("--pack", required=True)
        p.add_argument("--official-dir", required=True)
        p.add_argument("--out", required=True)
        p.add_argument("--scope-fields")
        p.add_argument("--model-dir", help="語意模型資料夾（和第十九版一樣）；不給就只用字詞找候選")
        p.add_argument("--today")
        if name in ("cards", "needs"):
            p.add_argument("--backend", default="llama_cpp", choices=["llama_cpp", "ollama", "openai", "mock"])
            p.add_argument("--model", required=True)
            p.add_argument("--url")
            p.add_argument("--n-ctx", type=int, default=4096)
            p.add_argument("--no-hash", action="store_true")
        if name == "cards":
            p.add_argument("--docs", help="逗號分隔的章 id（3 類主題）")
            p.add_argument("--n", type=int, default=30)
            p.add_argument("--seed", type=int, default=1)
            p.add_argument("--only", help="只做這幾段（逗號分隔的段落識別碼），先用 1 段做技術確認")
            p.add_argument("--max-tokens", type=int, default=2048)
            p.add_argument("--no-stop", action="store_true", help="讀不出 JSON 也繼續做下一段（預設第一段失敗就停）")
            p.add_argument("--allow-think", action="store_true", help="不關思考（預設關掉）")
        if name in ("needs", "answer"):
            p.add_argument("--cards", required=True)
        if name in ("needs", "answer", "matrix"):
            p.add_argument("--questions", required=True)
        if name in ("answer", "matrix"):
            p.add_argument("--routes", help="card_route.js 的輸出；用網站本來的危機判斷（D0）")
        if name == "answer":
            p.add_argument("--needs", required=True)
        if name == "matrix":
            for k in ("--cards-model", "--cards-human", "--needs-model", "--needs-human"):
                p.add_argument(k, required=True)
    p = sub.add_parser("template")
    p.add_argument("--cards", required=True)
    p.add_argument("--questions", required=True)
    p.add_argument("--out", required=True)
    p = sub.add_parser("score")
    p.add_argument("--review", required=True)
    p.add_argument("--out", required=True)
    a = ap.parse_args()
    {"cards": cmd_cards, "score": cmd_score, "needs": cmd_needs, "answer": cmd_answer,
     "template": cmd_template, "matrix": cmd_matrix}[a.cmd](a)


if __name__ == "__main__":
    main()
