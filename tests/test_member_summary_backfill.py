# -*- coding: utf-8 -*-
"""tools/member_summary_backfill.py：只補嘉中、只換摘要、log 只有數字。所有資料都是編的。

執行：python tests/test_member_summary_backfill.py
"""
import contextlib
import io
import json
import sys
import tempfile
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "tools"))

import member_summary_backfill as backfill  # noqa: E402

DETAILS = {
    "cysh-1": {"title": "新生訓練調整公告", "blocks": [
        {"type": "paragraph", "text": "因應豪大雨，新生訓練調整至8月26日上午八時辦理，請同學準時到校。"},
        {"type": "paragraph", "text": "詳細流程請參閱附件。"}], "attachments": []},
    "cysh-2": {"blocks": [], "attachments": [], "summary": {"text": "營隊一月底舉行，請向輔導室報名。", "status": "extracted"}},
    "cysh-3": {"blocks": [], "attachments": []},
}
INDEX = [
    {"announcement_id": "cysh-1", "summary": "", "snippet": ""},
    {"announcement_id": "cysh-2", "summary": "", "snippet": "保留的摘錄"},
    {"announcement_id": "cysh-3", "summary": "", "snippet": ""},
    {"announcement_id": "cysh-4", "summary": "", "snippet": ""},
    {"announcement_id": "cysh-5", "summary": "已經有摘要", "snippet": ""},
    {"announcement_id": "other-9", "summary": "", "snippet": ""},
]
asked = []


def fetch(announcement_id):
    asked.append(announcement_id)
    return DETAILS.get(announcement_id)


records, counts = backfill.build_records(INDEX, fetch, {"cysh-1": "新生訓練調整公告"})
assert asked == ["cysh-1", "cysh-2", "cysh-3", "cysh-4"], "only 嘉中 rows with an empty summary are read"
assert counts == {"index_rows": 6, "school_rows": 5, "already_summarized": 1, "no_detail": 1,
                  "insufficient": 1, "filled": 2}, counts
by_id = {row["announcement_id"]: row for row in records}
assert set(by_id) == {"cysh-1", "cysh-2"}
assert "8月26日" in by_id["cysh-1"]["summary"], "made by the scraper's own summarizer"
assert by_id["cysh-2"]["summary"] == "營隊一月底舉行，請向輔導室報名。", "a summary stored with the detail is reused as is"
assert by_id["cysh-2"]["snippet"] == "保留的摘錄", "the snippet goes back unchanged"
for row in records:
    # detail null + source_hash '' → the database upsert keeps the stored detail and its revision.
    assert row["detail"] is None and row["source_hash"] == ""

asked.clear()
_, limited = backfill.build_records(INDEX, fetch, {}, limit=2)
assert asked == ["cysh-1", "cysh-2"] and limited["filled"] == 2, "--max caps how many notices are read"

with tempfile.TemporaryDirectory() as tmp:
    out = Path(tmp) / "sync"
    many = [dict(records[0], announcement_id=f"cysh-{n}") for n in range(backfill.BATCH_RECORDS + 1)]
    assert backfill.write_batches(many, out) == 2
    batch = json.loads((out / "batch-000.json").read_text(encoding="utf-8"))
    assert batch["schema_version"] == 1 and len(batch["records"]) == backfill.BATCH_RECORDS
    assert len(batch["records"]) <= 400, "the sync function rejects batches over 400 records"

# The log is one line of counts: no titles, ids or summaries.
class FakeRpc:
    failures = 0
    def __init__(self, *_): pass
    def index(self): return INDEX
    def detail(self, announcement_id): return DETAILS.get(announcement_id)

original = backfill.Rpc
backfill.Rpc = FakeRpc
import os  # noqa: E402
os.environ["SUPABASE_PUBLISHABLE_KEY"] = "test-key"
try:
    with tempfile.TemporaryDirectory() as tmp, contextlib.redirect_stdout(io.StringIO()) as out:
        assert backfill.main([str(Path(tmp) / "sync")]) == 0
    log = out.getvalue()
finally:
    backfill.Rpc = original
assert log.count("\n") == 1 and "filled=2" in log, log
for leak in ("cysh-", "新生", "營隊", "8月26日", "test-key", "http"):
    assert leak not in log, f"log leaks {leak!r}: {log}"

print("Member summary backfill tests passed")
