#!/usr/bin/env python3
"""第二步：老師模型（開源，例如 Qwen2.5-14B-Instruct）把每張卡的事實改寫成口語回答。

每張卡 × 每種風格 × 幾個樣本；每個改寫先過 rewrite_check.py 的檢查，沒過的丟掉。
同一張卡的所有改寫固定分在 train／val／test 其中一組（依卡片 id），
所以 test 組的卡學生模型訓練時完全沒看過。

訓練資料只有兩種來源：卡片檔裡的事實（輸入），和開源老師模型的改寫（目標）。
不放任何 Claude 寫的題目、問法或句子當目標。

--source card ：輸入是卡片答案句＋補充＋處室聯絡（和網站執行時學生模型看到的一樣，預設）
--source facts：輸入只用卡片引用的資訊條原文（學生手冊、學校網頁）＋處室聯絡，最嚴格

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
from rewrite_check import check  # noqa: E402


def main():
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--db", required=True)
    ap.add_argument("--backend", default="llama_cpp", choices=["llama_cpp", "ollama", "openai", "mock"])
    ap.add_argument("--model", required=True)
    ap.add_argument("--url")
    ap.add_argument("--prompts", default=str(HERE / "prompts.json"))
    ap.add_argument("--out", default=str(HERE / "out" / "teacher_pairs.jsonl"))
    ap.add_argument("--rejected", default=str(HERE / "out" / "teacher_rejected.jsonl"))
    ap.add_argument("--source", default="card", choices=["card", "facts"])
    ap.add_argument("--office-contacts", action="store_true", help="輸入附上處室電話分機（改寫就必須保留這些號碼）")
    ap.add_argument("--samples", type=int, default=3, help="每張卡每種風格產生幾個改寫")
    ap.add_argument("--temperature", type=float, default=0.7)
    ap.add_argument("--seed", type=int, default=20261221)
    ap.add_argument("--limit-cards", type=int, default=0)
    ap.add_argument("--n-ctx", type=int, default=4096)
    ap.add_argument("--no-hash", action="store_true")
    args = ap.parse_args()

    db = C.load_db(args.db)
    P = json.load(open(args.prompts, encoding="utf-8"))
    cards = C.rewritable_cards(db)
    if args.limit_cards:
        cards = cards[: args.limit_cards]
    llm = C.LLM(args.backend, args.model, url=args.url, n_ctx=args.n_ctx, hash_model=not args.no_hash)

    done = set()
    if Path(args.out).exists():
        for r in C.read_jsonl(args.out):
            done.add((r["card_id"], r["style"], r["sample"]))
    stats, t0 = Counter(), time.time()
    for ci, card in enumerate(cards):
        src = C.card_input_text(card, db, args.source, args.office_contacts)
        if args.source == "facts" and "資料：" not in src:
            stats["skipped_no_facts"] += 1
            continue
        split = C.split_of(card["id"])
        keep, rej = [], []
        for style in P["styles"]:
            for k in range(args.samples):
                if (card["id"], style["id"], k) in done:
                    continue
                seed = args.seed + ci * 1009 + P["styles"].index(style) * 31 + k
                msgs = [{"role": "system", "content": P["rewrite_system"]},
                        {"role": "user", "content": P["rewrite_user"].format(
                            card_input=src, style=style["name"], style_note=style["note"])}]
                out = llm.chat(msgs, temperature=args.temperature, max_tokens=500, seed=seed).strip()
                res = check(src, out, db, card.get("offices"))
                row = {"card_id": card["id"], "split": split, "style": style["id"], "sample": k,
                       "source": args.source, "input": src, "output": out,
                       "teacher": dict(llm.meta), "prompt_version": P["version"], "seed": seed,
                       "generated_at": C.now_iso(), "pack_version": C.PACK_VERSION,
                       "check": res}
                (keep if res["ok"] else rej).append(row)
                stats["ok" if res["ok"] else "rejected"] += 1
                for i in res["issues"]:
                    stats["issue:" + i["kind"]] += 1
        C.append_jsonl(args.out, keep)
        C.append_jsonl(args.rejected, rej)
        print(f"[{ci + 1}/{len(cards)}] {card['id']} ({split})：過 {len(keep)}、退 {len(rej)}"
              f"（{(time.time() - t0) / 60:.1f} 分）", file=sys.stderr)
    print(json.dumps(dict(stats), ensure_ascii=False))


if __name__ == "__main__":
    main()
