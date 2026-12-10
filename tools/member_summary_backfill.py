# -*- coding: utf-8 -*-
"""補回受保護資料庫裡被清空的嘉中公告摘要。

2026-12-10：內文同步曾經每輪都把摘要送成空白（#152 已修），資料庫裡嘉中公告的摘要全被清空；
內文（detail）都還在，但舊公告的內文只存在資料庫裡（爬蟲的內文檔每輪用完就刪）。

這支程式在 GitHub Actions 上執行：
1. 用公開的讀取介面（member_announcement_index / member_announcement_detail，嘉中內文已開放）
   找出摘要是空的嘉中公告，逐則讀回內文。
2. 用爬蟲原本的摘要程式 scraper/extractive_summary.py 產生摘要（含個資過濾）；
   內文裡已經存有摘要的，直接沿用那段。
3. 寫成同步批次檔，交給 workflow 送到 announcement-content-sync。
   每筆的 detail 送 null、source_hash 送空字串：資料庫的 upsert 會保留原本的內文與版本，
   只換摘要；摘錄（snippet）原樣送回，不會被清掉。

只讀嘉中（cysh-）：其他學校的內文沒有開放讀取，也不能出現在公開 repo 的 log。
log 只印數字。

執行：python tools/member_summary_backfill.py OUTPUT_DIR [--max N]
需要環境變數 SUPABASE_PUBLISHABLE_KEY（公開金鑰）；網址取自 docs/account-config.js。
"""
from __future__ import annotations

import argparse
import json
import os
import re
import sys
import time
import urllib.request
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "scraper"))

from extractive_summary import summarize_detail  # noqa: E402

SCHOOL_PREFIX = "cysh-"
PAGE_SIZE = 500
BATCH_RECORDS = 300
MAX_SUMMARY = 1200
MAX_SNIPPET = 2000
REQUEST_DELAY_SEC = 0.05


def supabase_url(root: Path = ROOT) -> str:
    text = (root / "docs" / "account-config.js").read_text(encoding="utf-8")
    match = re.search(r'supabaseUrl:\s*"(https://[A-Za-z0-9.-]+)"', text)
    if not match:
        raise SystemExit("SUPABASE_URL_NOT_FOUND")
    return match.group(1)


def public_titles(root: Path = ROOT) -> dict[str, str]:
    titles: dict[str, str] = {}
    for name in ("archive.json", "announcements.json"):
        file = root / "docs" / "data" / name
        if not file.exists():
            continue
        for item in json.loads(file.read_text(encoding="utf-8")).get("items") or []:
            if item.get("id"):
                titles[str(item["id"])] = str(item.get("title") or "")
    return titles


def summary_for(detail: dict | None, title: str) -> str:
    """Prefer the summary the scraper already stored with the detail; otherwise make it the same way."""
    if not isinstance(detail, dict):
        return ""
    stored = detail.get("summary")
    if isinstance(stored, dict) and str(stored.get("text") or "").strip():
        return str(stored["text"]).strip()[:MAX_SUMMARY]
    try:
        made = summarize_detail(detail, title)
    except Exception:  # noqa: BLE001 - one odd record must not stop the rest; counted, never printed
        return ""
    if made.get("status") != "extracted":
        return ""
    return str(made.get("text") or "").strip()[:MAX_SUMMARY]


def build_records(index_rows, fetch_detail, titles, limit=None):
    """index_rows: rows from member_announcement_index. fetch_detail(id) -> detail dict or None."""
    counts = {"index_rows": 0, "school_rows": 0, "already_summarized": 0, "no_detail": 0,
              "insufficient": 0, "filled": 0}
    records = []
    for row in index_rows:
        counts["index_rows"] += 1
        announcement_id = str((row or {}).get("announcement_id") or "")
        if not announcement_id.startswith(SCHOOL_PREFIX):
            continue
        counts["school_rows"] += 1
        if str(row.get("summary") or "").strip():
            counts["already_summarized"] += 1
            continue
        if limit is not None and counts["filled"] + counts["no_detail"] + counts["insufficient"] >= limit:
            continue
        detail = fetch_detail(announcement_id)
        if not isinstance(detail, dict):
            counts["no_detail"] += 1
            continue
        summary = summary_for(detail, titles.get(announcement_id, ""))
        if not summary:
            counts["insufficient"] += 1
            continue
        counts["filled"] += 1
        records.append({
            "announcement_id": announcement_id,
            "summary": summary,
            "snippet": str(row.get("snippet") or "")[:MAX_SNIPPET],
            "detail": None,
            "source_hash": "",
        })
    return records, counts


def write_batches(records, output: Path) -> int:
    output.mkdir(parents=True, exist_ok=True)
    for old in output.glob("batch-*.json"):
        old.unlink()
    count = 0
    for start in range(0, len(records), BATCH_RECORDS):
        body = {"schema_version": 1, "records": records[start:start + BATCH_RECORDS]}
        (output / f"batch-{count:03d}.json").write_text(json.dumps(body, ensure_ascii=False), encoding="utf-8")
        count += 1
    return count


class Rpc:
    def __init__(self, base: str, key: str):
        self.base = base.rstrip("/") + "/rest/v1/rpc/"
        self.key = key
        self.failures = 0

    def call(self, name: str, payload: dict):
        request = urllib.request.Request(
            self.base + name, data=json.dumps(payload).encode("utf-8"), method="POST",
            headers={"apikey": self.key, "authorization": "Bearer " + self.key, "content-type": "application/json"})
        for attempt in range(3):
            try:
                with urllib.request.urlopen(request, timeout=30) as response:
                    return json.loads(response.read().decode("utf-8"))
            except Exception:  # noqa: BLE001 - counted only; messages may carry the URL
                time.sleep(1.0 * (attempt + 1))
        self.failures += 1
        return None

    def index(self):
        rows, offset = [], 0
        while True:
            page = self.call("member_announcement_index", {"page_size": PAGE_SIZE, "page_offset": offset})
            if not isinstance(page, list):
                raise SystemExit("INDEX_READ_FAILED")
            rows.extend(page)
            if len(page) < PAGE_SIZE:
                return rows
            offset += PAGE_SIZE

    def detail(self, announcement_id: str):
        time.sleep(REQUEST_DELAY_SEC)
        rows = self.call("member_announcement_detail", {"target_announcement_id": announcement_id})
        if isinstance(rows, list) and rows and isinstance(rows[0], dict):
            return rows[0].get("detail")
        return None


def main(argv=None) -> int:
    parser = argparse.ArgumentParser()
    parser.add_argument("output")
    parser.add_argument("--max", type=int, default=None, help="at most this many notices to read this run")
    args = parser.parse_args(argv)
    key = os.environ.get("SUPABASE_PUBLISHABLE_KEY", "")
    if not key:
        print("SUPABASE_PUBLISHABLE_KEY_NOT_CONFIGURED")
        return 1
    rpc = Rpc(supabase_url(), key)
    records, counts = build_records(rpc.index(), rpc.detail, public_titles(), args.max)
    batches = write_batches(records, Path(args.output))
    print(" ".join(f"{name}={value}" for name, value in counts.items()) + f" read_failures={rpc.failures} batches={batches}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
