#!/usr/bin/env python3
"""第一步：用開源模型出新題目（零費用，全部在自己的電腦上跑）。

每個主題 × 每種口氣出幾句，輸出 JSONL，每一行記下用哪個模型、哪一版指示產生。
主題來自意圖卡檔的每張卡（標題＋分組），再加上閒聊、範圍外、緊急狀況三類。
指示不帶任何 Claude 寫的題目或問法；題目全由開源模型產生。

產出的題目只放在自己的電腦或私人資料庫，不要放進公開 repo。

範例：
  python 01_gen_questions.py --db ../cy-school-news/docs/data/qa-intents/cysh.json \
      --backend llama_cpp --model models/qwen2.5-14b-instruct-q4_k_m-00001-of-00003.gguf \
      --out out/questions.jsonl
"""
from __future__ import annotations

import argparse
import json
import re
import sys
import time
import unicodedata
from pathlib import Path

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE))
import lt_common as C  # noqa: E402

LINE_PREFIX = re.compile(r"^\s*(?:[-*•‧]|\d+[.、)）]|[（(]\d+[)）])\s*")


def clean_line(s: str) -> str:
    s = LINE_PREFIX.sub("", s).strip()
    s = s.strip("「」『』\"'“”` ")
    return s


def norm_key(s: str) -> str:
    s = unicodedata.normalize("NFKC", s)
    return re.sub(r"[\s\W_]+", "", s)


def parse_questions(text: str, n: int) -> list[str]:
    out = []
    for raw in text.splitlines():
        q = clean_line(raw)
        if not q:
            continue
        if q.startswith(("答", "回答", "說明", "以下", "好的", "主題")):
            continue
        if not C.CJK.search(q):
            continue
        if not (4 <= len(q) <= 120):
            continue
        out.append(q)
    return out[: n * 2]


def maybe_traditional(text: str, enabled: bool):
    if not enabled:
        return text
    try:
        import opencc  # type: ignore
    except ImportError:
        sys.exit("--to-traditional 需要 opencc：pip install opencc-python-reimplemented")
    if not hasattr(maybe_traditional, "_cc"):
        maybe_traditional._cc = opencc.OpenCC("s2twp")
    return maybe_traditional._cc.convert(text)


def main():
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--db", required=True, help="repo 的 docs/data/qa-intents/cysh.json")
    ap.add_argument("--backend", default="llama_cpp", choices=["llama_cpp", "ollama", "openai", "mock"])
    ap.add_argument("--model", required=True, help="llama_cpp：GGUF 檔路徑（分片給第一片）；ollama：例如 qwen2.5:14b-instruct-q4_K_M")
    ap.add_argument("--url", help="ollama／openai 伺服器網址，只能是本機")
    ap.add_argument("--prompts", default=str(HERE / "prompts.json"))
    ap.add_argument("--out", default=str(HERE / "out" / "questions.jsonl"))
    ap.add_argument("--per-tone", type=int, default=1, help="每個主題每種口氣保留幾句（預設 1，五種口氣共 5 句）")
    ap.add_argument("--topics", help="只出這些卡片 id，逗號分隔；不給就全部")
    ap.add_argument("--limit-topics", type=int, default=0, help="試跑用：只做前幾個主題")
    ap.add_argument("--no-extra", action="store_true", help="不出閒聊／範圍外／緊急三類")
    ap.add_argument("--temperature", type=float, default=0.9)
    ap.add_argument("--seed", type=int, default=20261221)
    ap.add_argument("--n-ctx", type=int, default=4096)
    ap.add_argument("--no-hash", action="store_true", help="不算模型檔 sha256（省 30 秒）")
    ap.add_argument("--to-traditional", action="store_true", help="用 OpenCC 把簡體轉繁體（台灣用語）")
    ap.add_argument("--batch-name", help="批次名稱，預設 open-<模型>-<日期>")
    args = ap.parse_args()

    db = C.load_db(args.db)
    P = json.load(open(args.prompts, encoding="utf-8"))
    topics = [{"id": c["id"], "title": c["title"], "note": f"分類：{c.get('group', '')}"}
              for c in db["intents"]]
    if args.topics:
        want = set(args.topics.split(","))
        topics = [t for t in topics if t["id"] in want]
    if not args.no_extra:
        topics += [{"id": f"_{t['id']}", "title": t["title"], "note": t["note"]} for t in P["extra_topics"]]
    if args.limit_topics:
        topics = topics[: args.limit_topics]

    llm = C.LLM(args.backend, args.model, url=args.url, n_ctx=args.n_ctx, hash_model=not args.no_hash)
    date = time.strftime("%Y-%m-%d")
    model_tag = re.sub(r"[^a-z0-9.]+", "-", Path(args.model).name.lower()).strip("-")[:40]
    batch = args.batch_name or f"open-{model_tag}-{date}"

    seen = set()
    if Path(args.out).exists():
        for r in C.read_jsonl(args.out):
            seen.add(norm_key(r["question"]))
        print(f"接續既有檔案，已有 {len(seen)} 句", file=sys.stderr)

    total = kept = dup = 0
    t0 = time.time()
    for ti, topic in enumerate(topics):
        rows = []
        for tone in P["tones"]:
            user = P["question_user"].format(topic=topic["title"], topic_note=topic["note"],
                                             tone=tone["name"], tone_note=tone["note"],
                                             n=args.per_tone + 2)
            msgs = [{"role": "system", "content": P["question_system"]},
                    {"role": "user", "content": user}]
            seed = args.seed + ti * 101 + P["tones"].index(tone)
            text = llm.chat(msgs, temperature=args.temperature, max_tokens=400, seed=seed)
            text = maybe_traditional(text, args.to_traditional)
            got = 0
            for q in parse_questions(text, args.per_tone):
                total += 1
                k = norm_key(q)
                if k in seen:
                    dup += 1
                    continue
                seen.add(k)
                rows.append({
                    "question": q,
                    "topic_id": topic["id"],
                    "tone": tone["id"],
                    "batch": batch,
                    "generator": dict(llm.meta),
                    "prompt_version": P["version"],
                    "seed": seed,
                    "temperature": args.temperature,
                    "generated_at": C.now_iso(),
                    "pack_version": C.PACK_VERSION,
                    "note": "開源模型生成；Claude 只寫了出題指示（prompts.json），沒有寫題目",
                })
                got += 1
                if got >= args.per_tone:
                    break
        C.append_jsonl(args.out, rows)
        kept += len(rows)
        el = time.time() - t0
        print(f"[{ti + 1}/{len(topics)}] {topic['id']}：+{len(rows)}（累計 {kept}，{el / 60:.1f} 分）",
              file=sys.stderr)
    print(json.dumps({"kept": kept, "parsed": total, "duplicates": dup, "out": args.out,
                      "batch": batch}, ensure_ascii=False))


if __name__ == "__main__":
    main()
