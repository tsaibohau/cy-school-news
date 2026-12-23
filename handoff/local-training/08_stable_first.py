#!/usr/bin/env python3
"""穩定優先原型（2026-12-23.15，照 Dot 12/23 13:20 architecture-stable-first）。不需要 GPU；baseline 完全不用模型。

三個子指令：
  classify  從嚴 A/B 分類。報表只有識別碼、分組和原因代碼，沒有原文，可以公開。
            python 08_stable_first.py classify --official-dir official --out out/stable_first/classify.json
  baseline  基準：問題 → 找原文段落 → 直接給原文加程式附的出處（B 多一行「以最新公告為準」）。不用生成模型。
            加 --hybrid 用第二版查找（2026-12-23.17，retrieval.py）；--model-dir 給網站的 bge-small-zh 才會用語意候選。
            問題檔每行 {"id": ..., "question": ..., "expected_id": "article:..."(可省略)}。
            python 08_stable_first.py baseline --official-dir official --questions q.jsonl --out out/stable_first/baseline.jsonl
  glue      鎖完整語意單位：模型只寫引導詞和排版，用〔規1〕記號擺位置，程式換回原文原句；不合規就回退成基準。
            預設只做 A 段落；--ids 指定段落（例如 Dot 選的三類主題）。
            python 08_stable_first.py glue --official-dir official --backend llama_cpp --model <gguf> \
                --ids article:cysh-handbook-115-01:5,... --out out/stable_first/glue.jsonl

每個指令都會另外寫 <out>.metrics.json：找對、可回答率、自動忠實、回退率（含原因）、易讀近似，分開算。
baseline／glue 的輸出有手冊原文，只在本機用，**不要 commit、不要推公開 repo、不能當訓練資料**。
"""
import argparse
import json
import sys
from collections import Counter
from pathlib import Path

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE))
import lt_common as C  # noqa: E402
import stable_first as S  # noqa: E402
import retrieval as RT
import evidence as E  # noqa: E402


def passages(args) -> tuple:
    official = C.load_official(args.official_dir)
    rows = C.official_article_passages(official, args.allow_unverified)
    for r in rows:
        r.update(C.source_fields(r.get("source")))
        r["risk"] = S.classify_risk(r["input"], r.get("source_metadata"), require_source=True)
    return official, rows


def write(out: str, rows: list, met: dict | None):
    p = Path(out)
    p.parent.mkdir(parents=True, exist_ok=True)
    if p.suffix == ".json":
        json.dump(rows, open(p, "w", encoding="utf-8"), ensure_ascii=False, indent=1)
    else:
        with open(p, "w", encoding="utf-8") as f:
            for r in rows:
                f.write(json.dumps(r, ensure_ascii=False) + "\n")
    if met is not None:
        json.dump(met, open(str(p) + ".metrics.json", "w", encoding="utf-8"), ensure_ascii=False, indent=1)
        print(json.dumps(met, ensure_ascii=False, indent=1))


def cmd_classify(args):
    _, rows = passages(args)
    cls = Counter(r["risk"][0] for r in rows)
    rep = {
        "version": S.VERSION, "pack_version": C.PACK_VERSION, "passages": len(rows),
        "A": cls["A"], "B": cls["B"],
        "A_by_split": dict(Counter(r["split"] for r in rows if r["risk"][0] == "A")),
        "B_reasons": dict(Counter(w for r in rows for w in r["risk"][1]).most_common()),
        "old_stable_but_B": sum(1 for r in rows if r.get("stability") == "stable" and r["risk"][0] == "B"),
        "A_ids": [{"id": r["id"], "split": r["split"], "source_ref": r["source_ref"]} for r in rows if r["risk"][0] == "A"],
        "B_ids": [{"id": r["id"], "split": r["split"], "reasons": r["risk"][1]} for r in rows if r["risk"][0] == "B"],
        "note": "只有識別碼和原因代碼，沒有原文。A＝長期穩定、低風險、不影響權益；其他一律 B（不進第一批改寫或訓練）。",
    }
    write(args.out, rep, None)
    print(f"從嚴分類：{len(rows)} 段，A {cls['A']}、B {cls['B']}（舊的 stable 裡有 {rep['old_stable_but_B']} 段改列 B）")


def _rank_of(ids, want):
    return (ids.index(want) + 1) if (ids and want in ids) else None


def cmd_baseline(args):
    official, rows = passages(args)
    qs = [json.loads(l) for l in open(args.questions, encoding="utf-8") if l.strip()]
    if getattr(args, "v19", False) and not args.hybrid:
        sys.exit("--v19 要和 --hybrid 一起用")
    if args.hybrid:
        emb = RT.OnnxEmbedder(args.model_dir, None if args.no_query_instruction else RT.QUERY_INSTRUCTION) \
            if args.model_dir else None
        anns, stat = None, {}
        if args.announcements:
            anns = json.load(open(args.announcements, encoding="utf-8")).get("items", [])
        if args.announce_status:
            stat = json.load(open(args.announce_status, encoding="utf-8")).get("status", {})
        fields = json.load(open(args.scope_fields, encoding="utf-8")) if args.scope_fields else None
        Ret = E.EvidenceRetriever if args.v19 else RT.HybridRetriever
        ret = Ret(rows, official, emb, min_score=args.min_score, min_margin=args.min_margin,
                  agree=not args.no_agree, announcements=anns, announce_status=stat, today=args.today,
                  scope_fields=fields)
        mode = "hybrid" + ("" if emb else "_lexical_only") + ("+step1" if fields is not None else "") + ("+v19" if args.v19 else "")
        if args.v19 and args.route_file:
            sys.exit("第十九版只改第一步，第二步（卡片帶路）維持關閉：--v19 不能和 --route-file 一起用")
        routes, scopes = None, None
        if args.route_file:
            if not args.card_scope:
                sys.exit("--route-file 要和 --card-scope 一起給")
            routes = {r["id"]: r for r in json.load(open(args.route_file, encoding="utf-8"))["routes"]}
            scopes = json.load(open(args.card_scope, encoding="utf-8"))["cards"]
            mode += "+step2"
    else:
        ret = S.Retriever(rows, official, args.min_score, args.min_margin)
        mode = "baseline"
        routes, scopes = None, None
    byid = {r["id"]: r for r in rows}
    out = []
    for q in qs:
        route, hit_scope = None, None
        if routes is not None:
            rt = routes.get(q.get("id")) or {}
            use = rt.get("use")
            if use in ("crisis_plus",) or rt.get("reason") == "crisis":
                a = {"answerable": False, "final": "（危機訊息：交給網站原本的危機回應）", "action": "crisis", "reasons": ["crisis"]}
                route = "crisis"
            elif use == "reply":
                a = {"answerable": False, "final": "（非校務：交給網站的回覆卡）", "action": "reply", "reasons": ["reply_card"]}
                route = "reply"
            elif use == "clarify":
                a = {"answerable": False, "final": "（網站的追問）", "action": "ask", "reasons": ["site_clarify"]}
                route = "site_clarify"
            elif use == "intent" and rt.get("card_id") and (scopes.get(rt["card_id"]) or {}).get("reliable"):
                sc = scopes[rt["card_id"]]["scope"]
                hit_scope = (q.get("expected_id") in sc) if q.get("expected_id") else None
                a = ret.answer(q["question"], scope_ids=sc)
                route = "card"
                if a.get("action") == "refuse":
                    # 卡片範圍裡答不出來：照第一步的規則全手冊找（Dot 17:50）
                    a = ret.answer(q["question"])
                    route = "card_then_full"
            else:
                a = ret.answer(q["question"])
                route = "full_no_card" if use != "intent" else "full_unreliable_card"
        else:
            a = ret.answer(q["question"])
        row_ = {"qid": q.get("id"), "question": q["question"], "action": a.get("action"), "route": route,
                "card_scope_hit": hit_scope}
        if q.get("expected_action"):
            row_["expected_action"] = q["expected_action"]
        for k in ("allowed_actions", "required_ids", "allowed_ids", "expected_system", "manual_verdict"):
            if k in q:
                row_[k] = q[k]   # 第十九版計分用（鎖題時寫好）
        if "expected_id" in q:
            row_["expected_id"] = q["expected_id"]   # null＝手冊沒有答案（要拒答）；沒寫＝不知道標準答案
        gids = a.get("group_ids") or ([a["id"]] if a.get("id") else [])
        grows = [byid[i] for i in gids if i in byid]
        hit = a.get("id")
        if q.get("expected_id") and q["expected_id"] in gids:
            hit = q["expected_id"]            # 成組回答裡有標準答案那段，算找對
        top = a.get("top") or {}
        out.append({**row_, "id": hit, "group_ids": gids, "answerable": a["answerable"] and a.get("action") != "ask",
                    "score": a.get("score"),
                    "risk": list(a.get("risk") or ()), "source_ref": [r["source_ref"] for r in grows],
                    "final": a["final"], "fallback": a.get("fallback"), "reasons": a.get("reasons", []),
                    "faithful": (RT.faithful_group(grows, a["final"]) if grows else None) if a["answerable"] else None,
                    "attribution_ok": (E.attribution_ok(grows, a["final"]) if grows else None)
                    if a.get("action") in ("answer", "split") or (a["answerable"] and not a.get("action")) else None,
                    "system": a.get("system"),
                    "rank": {k: _rank_of(v, q.get("expected_id")) for k, v in top.items() if v is not None}
                    if q.get("expected_id") else {},
                    "mode": mode, "version": E.VERSION if args.hybrid and args.v19 else RT.VERSION})
    met = {"mode": mode, **S.metrics(out)}
    if args.hybrid:
        met["v3"] = RT.metrics_v3(out)
    met["v4"] = E.metrics_v4(out)   # 第十九版計分：四種做法都用同一套算，才比得起來
    gold = [o for o in out if o.get("expected_id")]
    if gold and args.hybrid:
        met["rank_hits"] = {ch: {f"top{k}": sum(1 for o in gold if o["rank"].get(ch) and o["rank"][ch] <= k)
                                 for k in (1, 3, 10)} for ch in ("lex", "sem", "fused")
                             if any(ch in o["rank"] for o in gold)}
        met["rank_hits"]["n"] = len(gold)
    write(args.out, out, met)


def cmd_glue(args):
    official, rows = passages(args)
    if args.ids:
        want = [x.strip() for x in args.ids.split(",") if x.strip()]
        pick = [r for r in rows if r["id"] in want]
        missing = sorted(set(want) - {r["id"] for r in pick})
        if missing:
            print(f"找不到這些段落：{missing}", file=sys.stderr)
    else:
        pick = [r for r in rows if r["risk"][0] == "A"]
    if args.limit:
        pick = pick[: args.limit]
    llm = C.LLM(args.backend, args.model, url=args.url, n_ctx=args.n_ctx, hash_model=not args.no_hash)
    out = []
    for r in pick:
        units = S.lock_units(r)
        for k in range(args.samples):
            glue = None
            if r["risk"][0] == "A":
                glue = llm.chat(S.glue_messages(r, units), temperature=args.temperature, max_tokens=200,
                                seed=args.seed + k).strip()
            res = S.assemble(r, glue, official)
            out.append({"id": r["id"], "split": r["split"], "sample": k, "risk": list(r["risk"]),
                        "source": "official", "source_ref": r["source_ref"], "source_metadata": r["source_metadata"],
                        "citation": r["citation"], "units": len(units), "glue": glue, "final": res["final"],
                        "ok": res["ok"], "fallback": res["fallback"], "reasons": res["reasons"],
                        "faithful": S.faithful_auto(r, res["final"]), "teacher": dict(llm.meta),
                        "mode": "glue", "version": S.VERSION, "pack_version": C.PACK_VERSION,
                        "generated_at": C.now_iso()})
    write(args.out, out, {"mode": "glue", **S.metrics(out), "used_model_layout": sum(o["ok"] for o in out)})


def main():
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    sub = ap.add_subparsers(dest="cmd", required=True)
    for name in ("classify", "baseline", "glue"):
        p = sub.add_parser(name)
        p.add_argument("--official-dir", default=str(HERE / "official"))
        p.add_argument("--allow-unverified", action="store_true")
        p.add_argument("--out", required=True)
        if name == "baseline":
            p.add_argument("--questions", required=True)
            p.add_argument("--hybrid", action="store_true", help="用第二版查找（章名上下文、字詞＋語意、成組、覆核、時效）")
            p.add_argument("--model-dir", help="語意模型資料夾，例如 <repo>/docs/models/Xenova/bge-small-zh-v1.5；不給就只用字詞")
            p.add_argument("--no-query-instruction", action="store_true")
            p.add_argument("--no-agree", action="store_true", help="關掉「字詞和語意都排第一」這條路，只看差距")
            p.add_argument("--announcements", help="<repo>/docs/data/announcements.json（時效資料要查有效公告）")
            p.add_argument("--announce-status", help="announcement_status.js 算好的公告狀態")
            p.add_argument("--today", help="YYYY-MM-DD，預設今天")
            p.add_argument("--v19", action="store_true",
                           help="第十九版（evidence.py）：先核證據再判歧義、合組不刪角色職責、學制各自覆核；要和 --hybrid 一起用")
            p.add_argument("--scope-fields", help="第一步：人工確認過的適用範圍欄位（10_scope_fields.py 的格式）；給了就開第一步")
            p.add_argument("--route-file", help="第二步：card_route.js 的輸出；要和 --card-scope 一起給")
            p.add_argument("--card-scope", help="第二步：11_card_scope.py 的輸出")
            p.add_argument("--min-score", type=float, default=0.18)
            p.add_argument("--min-margin", type=float, default=0.03)
        if name == "glue":
            p.add_argument("--backend", default="llama_cpp", choices=["llama_cpp", "ollama", "openai", "mock"])
            p.add_argument("--model", required=True)
            p.add_argument("--url")
            p.add_argument("--ids", help="逗號分隔的段落 id；不給就做全部 A 段落")
            p.add_argument("--limit", type=int, default=0)
            p.add_argument("--samples", type=int, default=3)
            p.add_argument("--temperature", type=float, default=0.7)
            p.add_argument("--seed", type=int, default=20261223)
            p.add_argument("--n-ctx", type=int, default=2048)
            p.add_argument("--no-hash", action="store_true")
    args = ap.parse_args()
    {"classify": cmd_classify, "baseline": cmd_baseline, "glue": cmd_glue}[args.cmd](args)


if __name__ == "__main__":
    main()
