#!/usr/bin/env python3
"""從 Qwen 的猜測（私有儲存 qwen/annotations.json.gz）只挑出公開學校的部分，給人工複查用。

公開學校以 docs/restricted-files.json 的 public_schools 為準（目前只有嘉中）。
其他學校的列一律丟掉：編號前綴和 school 欄位都必須是公開學校才保留。
輸出只有編號、修正後分類、Qwen 原始答案與版本，不含標題（標題在公開 repo 就有）。
紀錄只印數量。

用法：
  python tools/qwen_export_public.py --annotations annotations.json.gz --out public-guesses.json
"""
import argparse
import gzip
import json
import os
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from qwen_label_check import IDS  # noqa: E402


def public_schools(config_path=ROOT / "docs" / "restricted-files.json"):
    schools = json.loads(Path(config_path).read_text(encoding="utf-8")).get("public_schools") or []
    if not schools or not all(isinstance(s, str) and s for s in schools):
        raise RuntimeError("public_schools missing")
    return set(schools)


def is_public(row, schools):
    iid = str(row.get("id") or "")
    prefix = iid.split("-")[0] if "-" in iid else ""
    school = str(row.get("school") or prefix)
    return prefix in schools and school == prefix


def export(doc, schools):
    rows = []
    for row in doc.get("items") or []:
        if not isinstance(row, dict) or not is_public(row, schools) or row.get("category") not in IDS:
            continue
        rows.append({"id": str(row["id"]), "category": row["category"],
                     "raw": row.get("raw") if row.get("raw") in IDS else row["category"]})
    rows.sort(key=lambda r: r["id"])
    return {
        "model": doc.get("model"), "prompt_version": doc.get("prompt_version"), "rules": doc.get("rules"),
        "generated_at": doc.get("generated_at"), "items": rows,
    }


def main(argv=None):
    parser = argparse.ArgumentParser(description=__doc__.split("\n")[0])
    parser.add_argument("--annotations", required=True)
    parser.add_argument("--out", required=True)
    args = parser.parse_args(argv)
    raw = Path(args.annotations).read_bytes()
    if raw[:2] == b"\x1f\x8b":
        raw = gzip.decompress(raw)
    doc = json.loads(raw.decode("utf-8"))
    result = export(doc, public_schools())
    out = Path(args.out)
    out.parent.mkdir(parents=True, exist_ok=True)
    out.write_text(json.dumps(result, ensure_ascii=False), encoding="utf-8")
    total = len(doc.get("items") or [])
    print("qwen-export: {} stored, {} public exported, {} skipped".format(
        total, len(result["items"]), total - len(result["items"])), flush=True)
    return 0


if __name__ == "__main__":
    sys.exit(main())
