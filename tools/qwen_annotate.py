#!/usr/bin/env python3
"""讓 Qwen 先替每則公告猜分類（預先算好，給標記頁的「Qwen 確認」模式用）。

在 GitHub Actions 跑（.github/workflows/qwen-annotate.yml）：模型在執行機上本地推論，
公告標題不送到任何外部服務。結果是一個 gzip JSON，存進私有儲存 restricted-data
的 qwen/annotations.json.gz（只有管理員讀得到），不進公開的 repo。

只補「還沒猜過」或「標題／處室／提示詞改過」的公告，最新的先做；時間用完就先存檔，
下一次排程接著做。紀錄（log）只印數量，不印標題或學校，因為公開 repo 的 Actions 紀錄是公開的。

用法：
  python tools/qwen_annotate.py --model-file Qwen3-4B-Q4_K_M.gguf \
      --existing old.json.gz --out out/qwen/annotations.json.gz --budget-minutes 300
"""
import argparse
import gzip
import hashlib
import json
import os
import sys
import time
from datetime import datetime, timezone
from pathlib import Path

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from qwen_label_check import IDS, RESPONSE_SCHEMA, SYSTEM_PROMPT, parse_category, user_prompt  # noqa: E402

SCHEMA_VERSION = 1
MODEL_TAG = "qwen3-4b-q4km"
MODEL_SHA256 = "7485fe6f11af29433bc51cab58009521f205840f5b4ae3a32fa7f92e8534fdf5"
# 提示詞或回答格式一改，版本就跟著變，舊的猜測會被重做。
PROMPT_VERSION = hashlib.sha256(
    (SYSTEM_PROMPT + "\n" + json.dumps(RESPONSE_SCHEMA, ensure_ascii=False, sort_keys=True)).encode("utf-8")
).hexdigest()[:12]
DATA_FILES = ("announcements.json", "archive.json")
CHECKPOINT_EVERY = 200


def row_of(item):
    return {"title": str(item.get("title") or ""), "office": str(item.get("source_category") or "")}


def title_hash(item):
    row = row_of(item)
    return hashlib.sha256((row["office"].strip() + "\n" + row["title"].strip()).encode("utf-8")).hexdigest()[:16]


def load_items(data_dir):
    """公開檔＋（Actions 還原後的）其他學校資料；依編號去重，新的在前。"""
    seen = {}
    for name in DATA_FILES:
        path = Path(data_dir) / name
        if not path.exists():
            continue
        data = json.loads(path.read_text(encoding="utf-8"))
        for item in data.get("items") or []:
            if not isinstance(item, dict):
                continue
            iid = str(item.get("id") or "")
            if not iid or not str(item.get("title") or "").strip() or iid in seen:
                continue
            seen[iid] = item
    items = list(seen.values())
    items.sort(key=lambda it: (str(it.get("date") or it.get("first_seen") or ""), str(it.get("id"))), reverse=True)
    return items


def load_existing(path):
    if not path or not Path(path).exists():
        return {}
    raw = Path(path).read_bytes()
    if raw[:2] == b"\x1f\x8b":
        raw = gzip.decompress(raw)
    data = json.loads(raw.decode("utf-8"))
    if not isinstance(data, dict) or data.get("schema_version") != SCHEMA_VERSION:
        return {}
    out = {}
    for row in data.get("items") or []:
        if isinstance(row, dict) and row.get("id") and row.get("category") in IDS:
            out[str(row["id"])] = row
    return out


def school_of(item_or_row):
    return str(item_or_row.get("school") or str(item_or_row.get("id") or "").split("-")[0])


def plan(items, existing):
    """回傳 (要做的公告, 保留的舊結果)。
    舊結果只在「那所學校這次有資料、但公告已不在」時才丟掉；資料沒還原成功的學校，舊結果原樣保留。"""
    present = {str(it["id"]): it for it in items}
    schools = {school_of(it) for it in items}
    keep, todo = {}, []
    for iid, row in existing.items():
        if iid not in present and school_of(row) in schools:
            continue
        keep[iid] = row
    for item in items:
        old = keep.get(str(item["id"]))
        fresh = old and old.get("title_hash") == title_hash(item) and old.get("prompt_version") == PROMPT_VERSION \
            and old.get("model") == MODEL_TAG
        if not fresh:
            todo.append(item)
    return todo, keep


def document(rows):
    items = sorted(rows.values(), key=lambda r: r["id"])
    return {
        "schema_version": SCHEMA_VERSION,
        "model": MODEL_TAG,
        "prompt_version": PROMPT_VERSION,
        "generated_at": datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ"),
        "items": items,
    }


def write_gz(path, doc):
    path = Path(path)
    path.parent.mkdir(parents=True, exist_ok=True)
    body = json.dumps(doc, ensure_ascii=False, separators=(",", ":")).encode("utf-8")
    tmp = path.with_suffix(path.suffix + ".tmp")
    tmp.write_bytes(gzip.compress(body, mtime=0))
    os.replace(tmp, path)


def annotate(items, existing, classify, out, budget_seconds, limit=0, clock=time.monotonic):
    todo, rows = plan(items, existing)
    if limit:
        todo = todo[:limit]
    start = clock()
    done = failed = 0
    for item in todo:
        if clock() - start > budget_seconds:
            break
        try:
            category = classify(row_of(item))
        except Exception:  # 單則失敗不中斷；下次再試
            category = None
        if category not in IDS:
            failed += 1
            continue
        rows[str(item["id"])] = {
            "id": str(item["id"]), "school": school_of(item), "category": category,
            "title_hash": title_hash(item), "prompt_version": PROMPT_VERSION, "model": MODEL_TAG,
        }
        done += 1
        if done % CHECKPOINT_EVERY == 0:
            write_gz(out, document(rows))
            print("qwen-annotate: {} done, {} failed so far".format(done, failed), flush=True)
    write_gz(out, document(rows))
    remaining = len(todo) - done - failed
    stats = {"total": len(items), "todo": len(todo), "done": done, "failed": failed,
             "remaining": max(0, remaining), "stored": len(rows)}
    print("qwen-annotate: {total} items, {todo} to do, {done} done, {failed} failed, "
          "{remaining} left for next run, {stored} stored".format(**stats), flush=True)
    return stats


def sha256_file(path):
    h = hashlib.sha256()
    with open(path, "rb") as fh:
        for chunk in iter(lambda: fh.read(1 << 20), b""):
            h.update(chunk)
    return h.hexdigest()


def llama_classifier(model_file, threads):
    """llama.cpp 本地推論：Qwen3 關掉思考（空的 think 區塊），用 JSON schema 文法限制只能回 13 類之一。"""
    from llama_cpp import Llama, LlamaGrammar

    llm = Llama(model_path=str(model_file), n_ctx=2048, n_threads=threads, verbose=False)
    grammar = LlamaGrammar.from_json_schema(json.dumps(RESPONSE_SCHEMA, ensure_ascii=False), verbose=False)

    def classify(row):
        prompt = (
            "<|im_start|>system\n" + SYSTEM_PROMPT + "<|im_end|>\n"
            "<|im_start|>user\n" + user_prompt(row) + "<|im_end|>\n"
            "<|im_start|>assistant\n<think>\n\n</think>\n\n"
        )
        out = llm.create_completion(prompt, max_tokens=32, temperature=0, grammar=grammar, stop=["<|im_end|>"])
        return parse_category(out["choices"][0]["text"])

    return classify


def main(argv=None):
    p = argparse.ArgumentParser(description=__doc__.split("\n")[0])
    p.add_argument("--data-dir", default="docs/data")
    p.add_argument("--model-file", required=True)
    p.add_argument("--existing", default="")
    p.add_argument("--out", required=True)
    p.add_argument("--budget-minutes", type=float, default=300)
    p.add_argument("--limit", type=int, default=0, help="最多做幾則（0 = 不限，試跑用）")
    p.add_argument("--threads", type=int, default=os.cpu_count() or 4)
    p.add_argument("--skip-sha-check", action="store_true", help="本機換模型試驗用；Actions 不可用")
    args = p.parse_args(argv)

    if not args.skip_sha_check and sha256_file(args.model_file) != MODEL_SHA256:
        print("qwen-annotate: model file sha256 mismatch, refusing to run", file=sys.stderr)
        return 1
    items = load_items(args.data_dir)
    existing = load_existing(args.existing)
    print("qwen-annotate: prompt {} / {} existing".format(PROMPT_VERSION, len(existing)), flush=True)
    classify = llama_classifier(args.model_file, args.threads)
    annotate(items, existing, classify, args.out, args.budget_minutes * 60, args.limit)
    return 0


if __name__ == "__main__":
    sys.exit(main())
