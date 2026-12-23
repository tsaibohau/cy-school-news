#!/usr/bin/env python3
"""第二步：老師模型（開源，例如 Qwen2.5-14B-Instruct）把每張卡的事實改寫成口語回答。

每張卡 × 每種風格 × 幾個樣本；每個改寫先過 rewrite_check.py 的檢查，沒過的丟掉。
同一張卡的所有改寫固定分在 train／val／test 其中一組（依卡片 id），
所以 test 組的卡學生模型訓練時完全沒看過。

訓練資料只有兩種來源：卡片檔裡的事實（輸入），和開源老師模型的改寫（目標）。
不放任何 Claude 寫的題目、問法或句子當目標。

--source card    ：輸入是卡片答案句＋補充＋處室（Claude 整理的卡片文字）
--source official：（預設）輸入只放官方學生手冊原文句子（第四版起要加 --checks，見 07_check_coverage.py）（先跑 00_official_text.py）。Bohau 2026-12-22 選只讀原文。
                   資訊條只拿來在原文裡「定位」該抄哪幾句，摘要的字不進輸入。沒有手冊出處的卡會跳過。
--source facts   ：資訊條文字。資訊條是摘要不是原文，要加 --allow-summaries 才會跑

範例：
  python 02_teacher_rewrites.py --db .../cysh.json --backend llama_cpp \
      --model models/qwen2.5-14b-instruct-q4_k_m-00001-of-00003.gguf --samples 3
"""
from __future__ import annotations

import argparse
import json
import sys
import time
from collections import Counter
from pathlib import Path

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE))
import lt_common as C  # noqa: E402
from rewrite_check import CHECK_VERSION, check, judge_rewrite  # noqa: E402


def main():
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--db", required=True)
    ap.add_argument("--backend", default="llama_cpp", choices=["llama_cpp", "ollama", "openai", "mock"])
    ap.add_argument("--model", required=True)
    ap.add_argument("--url")
    ap.add_argument("--prompts", default=str(HERE / "prompts.json"))
    ap.add_argument("--out", default=str(HERE / "out" / "teacher_pairs.jsonl"))
    ap.add_argument("--rejected", default=str(HERE / "out" / "teacher_rejected.jsonl"))
    ap.add_argument("--source", default="official", choices=["card", "facts", "official"],
                    help="card：卡片答案句；official：只用 00_official_text.py 重建的官方原文；facts：資訊條摘要（不是原文）")
    ap.add_argument("--official-dir", default=str(HERE / "official"), help="--source official 用的原文資料夾")
    ap.add_argument("--with-title", action="store_true", help="已移除：卡片標題是 Claude 寫的，不能進訓練輸入")
    ap.add_argument("--with-offices", action="store_true", help="official 模式也放處室名稱")
    ap.add_argument("--allow-unverified", action="store_true",
                    help="official 模式也用雜湊對不上網站記錄的章節（文字仍來自官方 PDF）")
    ap.add_argument("--allow-summaries", action="store_true",
                    help="--source facts 必須加這個：表示你知道資訊條是摘要，不是官方原文")
    ap.add_argument("--office-contacts", action="store_true", help="輸入附上處室電話分機（改寫就必須保留這些號碼）")
    ap.add_argument("--unit", default="fact", choices=["fact", "card", "article"],
                    help="official 模式的訓練單位：fact＝一條資訊條一段原文（預設，2026-12-22.3 起）；card＝整張卡；"
                         "article＝不用資訊條，每章每一整條原文一段（2026-12-22.4 新增，見 README 的建議）")
    ap.add_argument("--checks", help="07_check_coverage.py 的結果（official + fact 模式必填）：只收開源模型核對「全寫到」的段落")
    ap.add_argument("--skip-llm-check", action="store_true",
                    help="不用 07 的核對，只收 locator 判 ok 的段落（needs_check 的一律不收）。正式產資料前要先問 Bohau")
    ap.add_argument("--samples", type=int, default=3, help="每段輸入每種風格產生幾個改寫")
    ap.add_argument("--temperature", type=float, default=0.7)
    ap.add_argument("--seed", type=int, default=20261221)
    ap.add_argument("--limit-cards", type=int, default=0)
    ap.add_argument("--n-ctx", type=int, default=4096)
    ap.add_argument("--no-hash", action="store_true")
    ap.add_argument("--no-judge", action="store_true",
                    help="不做開源模型逐條核對（2026-12-22.8 起預設要做）。沒核對的改寫 03 不收，只能拿來除錯")
    ap.add_argument("--judge-model", help="逐條核對用的模型（預設和老師同一個）")
    ap.add_argument("--include-volatile", action="store_true",
                    help="article 模式也收會變的段落（具體日期、金額、電話、「本學期」…）。2026-12-23.13 起預設不收")
    args = ap.parse_args()
    if args.source == "facts" and not args.allow_summaries:
        sys.exit("--source facts 讀的是資訊條摘要，不是官方原文。要只用原文請用 --source official；"
                 "確定要用摘要再加 --allow-summaries。")

    db = C.load_db(args.db)
    official = C.load_official(args.official_dir) if args.source == "official" else None

    def make_input(card):
        if args.source == "official":
            text, _ = C.card_input_official(card, db, official, args.with_title, args.with_offices,
                                            args.allow_unverified)
            return text
        return C.card_input_text(card, db, args.source, args.office_contacts)
    P = json.load(open(args.prompts, encoding="utf-8"))
    cards = C.rewritable_cards(db)
    if args.limit_cards:
        cards = cards[: args.limit_cards]
    # 要改寫的「單位」：fact 模式是一段段定位好的原文；其他模式是一張張卡
    work = []
    if args.source == "official" and args.unit == "article":
        skipped_volatile = 0
        for r in C.official_article_passages(official, args.allow_unverified):
            # 2026-12-23.13：先只教長期穩定的規定；具體日期、學年度、金額、電話、網址、「本學期」這種會變的先不教
            if r.get("stability") != "stable" and not args.include_volatile:
                skipped_volatile += 1
                continue
            work.append({"id": r["id"], "input": r["input"], "split": r["split"], "offices": None,
                         "extra": {"unit": "article", "doc": r["doc"], "source": r.get("source"),
                                   "citation": C.citation_text(r["source"]) if r.get("source") else None,
                                   "stability": r.get("stability"), "stability_why": r.get("stability_why")}})
        print(f"article 模式：{len(work)} 段穩定的規定；{skipped_volatile} 段會變（先不教，加 --include-volatile 才會收）",
              file=sys.stderr)
    elif args.source == "official" and args.unit == "fact":
        if not args.checks and not args.skip_llm_check:
            sys.exit("第四版起要先跑 07_check_coverage.py（本機開源模型核對原文有沒有漏），再用 --checks 指定結果。"
                     "只想用 locator 判 ok 的段落，請加 --skip-llm-check（正式產資料前先問 Bohau）。")
        passed = set()
        if args.checks:
            for c in C.read_jsonl(args.checks):
                if c.get("verdict") == "pass":
                    passed.add((c["fact_id"], c["passage_sha"]))
        for r in C.official_fact_passages(db, official, args.allow_unverified, cards=cards):
            use = ((r["fact_id"], r.get("passage_sha")) in passed) if args.checks else r["ok"]
            if r.get("candidate") and use:
                work.append({"id": f"fact:{r['fact_id']}", "input": r["input"], "split": r["split"],
                             "offices": None, "extra": {"fact_id": r["fact_id"], "card_ids": r["card_ids"],
                                                        "unit": "fact"}})
    else:
        for card in cards:
            work.append({"id": card["id"], "input": make_input(card), "split": C.split_of(card["id"]),
                         "offices": card.get("offices"), "extra": {"unit": "card"}})
    llm = C.LLM(args.backend, args.model, url=args.url, n_ctx=args.n_ctx, hash_model=not args.no_hash)
    judge = None if args.no_judge else (
        C.LLM(args.backend, args.judge_model, url=args.url, n_ctx=args.n_ctx, hash_model=not args.no_hash)
        if args.judge_model else llm)

    # 2026-12-22.8（Dot：舊版檢查放過 2 個重大錯漏）：舊的改寫不能接著用。輸出檔裡有別的提示版本或檢查版本 → 停下來，
    # 請換一個新的 --out（舊檔留著給本機診斷，不混進新批）
    done = set()
    for path in (args.out, args.rejected):
        if Path(path).exists():
            old = {(r.get("prompt_version"), (r.get("check") or {}).get("check_version")) for r in C.read_jsonl(path)}
            if old - {(P["version"], CHECK_VERSION)}:
                sys.exit(f"{path} 裡有舊版提示或舊版檢查產生的改寫（{sorted(map(str, old))}）。"
                         f"舊改寫不能接著用，請用新的 --out／--rejected 檔名。")
    if Path(args.out).exists():
        for r in C.read_jsonl(args.out):
            done.add((r["card_id"], r["style"], r["sample"]))
    stats, t0 = Counter(), time.time()
    for ci, w in enumerate(work):
        src = w["input"]
        if not src or (args.source == "facts" and "資料：" not in src):
            stats["skipped_no_source"] += 1
            continue
        split = w["split"]
        keep, rej = [], []
        for style in P["styles"]:
            for k in range(args.samples):
                if (w["id"], style["id"], k) in done:
                    continue
                seed = args.seed + ci * 1009 + P["styles"].index(style) * 31 + k
                msgs = [{"role": "system", "content": P["rewrite_system"]},
                        {"role": "user", "content": P["rewrite_user"].format(
                            card_input=src, style=style["name"], style_note=style["note"])}]
                out = llm.chat(msgs, temperature=args.temperature, max_tokens=500, seed=seed).strip()
                res = check(src, out, db, w["offices"])
                if judge is not None and res["ok"]:
                    jv = judge_rewrite(judge, P, src, out, seed=seed)
                    res["judge"] = jv
                    if jv["verdict"] != "pass":
                        res["ok"] = False
                        res["issues"].append({"kind": "judge_" + jv["verdict"], "detail": jv.get("why")})
                elif judge is None:
                    res["judge"] = {"verdict": "skipped"}
                row = {"card_id": w["id"], **w["extra"], "split": split, "style": style["id"], "sample": k,
                       "source": args.source, "input": src, "output": out,
                       "teacher": dict(llm.meta), "judge_model": (dict(judge.meta) if judge else None),
                       "prompt_version": P["version"], "seed": seed,
                       "generated_at": C.now_iso(), "pack_version": C.PACK_VERSION,
                       "check": res}
                (keep if res["ok"] else rej).append(row)
                stats["ok" if res["ok"] else "rejected"] += 1
                for i in res["issues"]:
                    stats["issue:" + i["kind"]] += 1
        C.append_jsonl(args.out, keep)
        C.append_jsonl(args.rejected, rej)
        print(f"[{ci + 1}/{len(work)}] {w['id']} ({split})：過 {len(keep)}、退 {len(rej)}"
              f"（{(time.time() - t0) / 60:.1f} 分）", file=sys.stderr)
    print(json.dumps(dict(stats), ensure_ascii=False))


if __name__ == "__main__":
    main()
