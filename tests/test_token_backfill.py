# -*- coding: utf-8 -*-
"""公告 token 補建：只重讀問校務開放學校、還沒有段落標籤的公告，新的先。"""
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent.parent / "scraper"))
import detail_backfill as b  # noqa: E402

items = [
    {"id": "cysh-1", "school": "cysh", "url": "https://x/1", "first_seen": "2026-10-01"},
    {"id": "cysh-2", "school": "cysh", "url": "https://x/2", "first_seen": "2026-11-01", "tokens": {"v": b.TOKEN_VERSION}},
    {"id": "cygsh-1", "school": "cygsh", "url": "https://x/3", "first_seen": "2026-10-20"},
    {"id": "pksh-1", "school": "pksh", "url": "https://x/4", "first_seen": "2026-11-02"},
    {"id": "cysh-3", "school": "cysh", "url": "https://x/5", "first_seen": "2026-10-30", "link_status": "gone"},
    {"id": "cysh-4", "school": "cysh", "url": "https://x/6", "first_seen": "2026-09-01", "tokens": {"v": 0}},
    {"id": "cysh-5", "school": "cysh", "url": "https://x/7", "first_seen": "2026-10-31", "link_missing_checks": 1},
    {"id": "cygsh-2", "school": "cygsh", "url": "https://x/8", "first_seen": "2026-10-31", "detail_status": "permanent_error"},
    {"id": "cygsh-3", "school": "cygsh", "url": "https://x/9", "first_seen": "2026-10-31", "tokens_tried": b.TOKEN_VERSION},
]
ids = [i["id"] for i in b.select_token_targets(items, 10)]
assert "cysh-2" not in ids, "already labelled"
assert "pksh-1" not in ids, "問校務 is open for 嘉中、嘉女 only"
assert "cysh-3" not in ids, "the page is gone"
assert "cysh-5" not in ids and "cygsh-2" not in ids, "a 404 or five failures is not retried every round"
assert "cygsh-3" not in ids, "read once with nothing to label: not read again every round"
assert "cysh-4" in ids, "old label version is redone"
assert ids[0] in ("cysh-1", "cygsh-1") and set(ids[:2]) == {"cysh-1", "cygsh-1"}, ids
assert len(b.select_token_targets(items, 1)) == 1

# 公開的 Actions 紀錄只能有數字：讀失敗時不印公告編號、標題或網址。
import contextlib  # noqa: E402
import io  # noqa: E402
import json  # noqa: E402
import os  # noqa: E402
import tempfile  # noqa: E402

tmp = Path(tempfile.mkdtemp())
(tmp / "a.json").write_text(json.dumps({"items": [
    {"id": "cygsh-secret1", "school": "cygsh", "title": "編的標題甲", "url": "https://x/secret-1", "first_seen": "2026-10-01"},
    {"id": "cysh-secret2", "school": "cysh", "title": "編的標題乙", "url": "https://x/secret-2", "first_seen": "2026-10-02"},
]}, ensure_ascii=False), encoding="utf-8")
(tmp / "b.json").write_text(json.dumps({"items": []}), encoding="utf-8")


class FailingSession:
    headers = {}

    def get(self, url, timeout=None):
        raise ConnectionError("cannot reach " + url)


saved = {name: getattr(b, name) for name in
         ("DATA_PATH", "ARCHIVE_PATH", "load_fetch_state", "build_school_shards", "record_detail_fetch_failure")}
saved_session, saved_sleep = b.requests.Session, b.time.sleep
b.DATA_PATH, b.ARCHIVE_PATH = tmp / "a.json", tmp / "b.json"
b.load_fetch_state = lambda: {}
b.build_school_shards = lambda *a, **k: None
b.record_detail_fetch_failure = lambda item, **k: None
b.requests.Session, b.time.sleep = FailingSession, (lambda s: None)
os.environ.update({"BACKFILL_MODE": "tokens", "DETAIL_BACKFILL_CAP": "5", "ATTACHMENT_PDF_CAP": "0"})
log = io.StringIO()
try:
    with contextlib.redirect_stdout(log), contextlib.redirect_stderr(log):
        assert b.main() == 0
finally:
    for name, value in saved.items():
        setattr(b, name, value)
    b.requests.Session, b.time.sleep = saved_session, saved_sleep
text = log.getvalue()
assert "ConnectionError=2" in text, text
assert "secret" not in text and "編的標題" not in text and "https://" not in text, text
print("token backfill tests passed")
