#!/usr/bin/env python3
"""第四版新增：用本機開源模型（例如 Qwen2.5-14B-Instruct）核對「原文段落有沒有把資訊條說的每一點都寫到」。

為什麼要這一步（Dot 2026-12-22 驗第三版）：字面比對的完整度檢查，遇到摘要換了說法
（家長／法定代理人、口頭／言詞、非住宿生）就看不出來漏了。第四版的 locator 已經改成整條拿、
逐分句檢查，但「換了說法」的分句字面上還是證明不了，記成 needs_check。這一步讓本機開源模型讀
原文和摘要，逐點回答「原文有沒有寫到」；全部都有寫到才算過。

- 只跑 06/02 會用到的段落：locator 判 ok 和 needs_check 的（不重複的原文段落）。
- ok 的也核對一次（第二道關卡）；needs_check 的只有這一步過了才能進訓練。
- 模型的回答只拿來「過／不過」，不進訓練資料。資訊條是 Claude 整理的摘要，只當核對清單。
- 同一段原文、同一條資訊條、同一個模型，算過就不重算（看 --out 裡已有的紀錄）。

產出 --out（預設 out/checks.jsonl，本機用，不要 commit：裡面有手冊原文片段）每段一筆：
  {"fact_id","passage_sha","locator_status","verdict": "pass"|"fail"|"error","missing":[...],"points":n,
   "checker": {模型資訊}, "prompt_version", "checked_at"}

02_teacher_rewrites.py 用 --checks out/checks.jsonl 才會收這些段落（只收 verdict=pass 的）。

範例：
  python 07_check_coverage.py --db cy-school-news/docs/data/qa-intents/cysh.json --official-dir official \
      --backend llama_cpp --model models/qwen2.5-14b-instruct-q4_k_m-00001-of-00003.gguf
  （mock 後端只給試跑用：照 locator 的結果回答，ok 算過、needs_check 算不過）
"""
from __future__ import annotations

import argparse
import json
import re
import sys
import time
from collections import Counter
from pathlib import Path

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE))
import lt_common as C  # noqa: E402


def parse(out: str):
    m = re.search(r"\{.*\}", out or "", re.S)
    if not m:
        return None
    try:
        obj = json.loads(m.group(0))
    except json.JSONDecodeError:
        return None
    pts = obj.get("points")
    if not isinstance(pts, list) or not pts:
        return None
    return [p for p in pts if isinstance(p, dict)]


def main():
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--db", required=True)
    ap.add_argument("--official-dir", default=str(HERE / "official"))
    ap.add_argument("--backend", default="llama_cpp", choices=["llama_cpp", "ollama", "openai", "mock"])
    ap.add_argument("--model", required=True)
    ap.add_argument("--url")
    ap.add_argument("--prompts", default=str(HERE / "prompts.json"))
    ap.add_argument("--out", default=str(HERE / "out" / "checks.jsonl"))
    ap.add_argument("--allow-unverified", action="store_true")
    ap.add_argument("--votes", type=int, default=1, help="每段問幾次（不同 seed）；全部都說「全寫到」才算過")
    ap.add_argument("--n-ctx", type=int, default=4096)
    ap.add_argument("--no-hash", action="store_true")
    args = ap.parse_args()

    db = C.load_db(args.db)
    official = C.load_official(args.official_dir)
    facts = C.fact_map(db)
    P = json.load(open(args.prompts, encoding="utf-8"))
    rows = [r for r in C.official_fact_passages(db, official, args.allow_unverified) if r.get("candidate")]
    llm = C.LLM(args.backend, args.model, url=args.url, n_ctx=args.n_ctx, hash_model=not args.no_hash)
    done = set()
    if Path(args.out).exists():
        for r in C.read_jsonl(args.out):
            done.add((r["fact_id"], r["passage_sha"], json.dumps(r.get("checker", {}).get("model"))))
    stats, t0 = Counter(), time.time()
    for i, r in enumerate(rows):
        key = (r["fact_id"], r["passage_sha"], json.dumps(llm.meta.get("model")))
        if key in done:
            stats["skipped_done"] += 1
            continue
        passage = "\n".join(x[len("原文："):] if x.startswith("原文：") else x for x in r["input"].splitlines())
        fact = facts[r["fact_id"]].get("text", "")
        verdict, missing, npts = "pass", [], 0
        for v in range(max(1, args.votes)):
            if args.backend == "mock":
                ok = r["report"].get("status") == "ok"
                out = json.dumps({"points": [{"point": "（試跑）", "in_text": ok, "quote": ""}]}, ensure_ascii=False)
            else:
                msgs = [{"role": "system", "content": P["check_system"]},
                        {"role": "user", "content": P["check_user"].format(passage=passage, fact=fact)}]
                out = llm.chat(msgs, temperature=0.0 if v == 0 else 0.3, max_tokens=700, seed=20261222 + v)
            pts = parse(out)
            if pts is None:
                verdict = "error"
                break
            npts = max(npts, len(pts))
            miss = [str(p.get("point", ""))[:80] for p in pts if p.get("in_text") is not True]
            if miss:
                verdict = "fail"
                missing += miss
        row = {"fact_id": r["fact_id"], "passage_sha": r["passage_sha"],
               "locator_status": r["report"].get("status"), "verdict": verdict, "missing": missing,
               "points": npts, "checker": dict(llm.meta), "prompt_version": P["version"],
               "checked_at": C.now_iso(), "pack_version": C.PACK_VERSION}
        C.append_jsonl(args.out, [row])
        stats[f"{row['locator_status']}:{verdict}"] += 1
        print(f"[{i + 1}/{len(rows)}] {r['fact_id']} {row['locator_status']} → {verdict}"
              f"（{(time.time() - t0) / 60:.1f} 分）", file=sys.stderr)
    print(json.dumps(dict(stats), ensure_ascii=False))


if __name__ == "__main__":
    main()
