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

# 其他學校（schools=all）：同樣的挑選規則、輪流挑學校、每校上限。學校代碼都是編的。
more = [{"id": f"aaa-{n}", "school": "aaa", "url": f"https://x/a{n}", "first_seen": f"2026-10-{n + 10:02d}"}
        for n in range(5)] + [{"id": "bbb-1", "school": "bbb", "url": "https://x/b1", "first_seen": "2026-09-01"}]
picked = [i["id"] for i in b.select_token_targets(items + more, 50, {"aaa", "bbb", "cysh"}, per_school=2)]
assert picked.count("aaa-4") == 1 and "aaa-3" in picked and "aaa-2" not in picked, "newest 2 per school"
assert "bbb-1" in picked and "cygsh-1" not in picked and "pksh-1" not in picked, picked
assert sorted(picked) == sorted(["aaa-4", "aaa-3", "bbb-1", "cysh-1", "cysh-4"]), picked
assert [i["id"] for i in b.select_token_targets(items, 10)] == ids, "default stays 嘉中、嘉女"
assert b.token_schools("qa") == {"cysh", "cygsh"}
everyone = b.token_schools("all")
assert "cysh" in everyone and len(everyone) >= 2
enabled_ids = {s["id"] for s in b.CONFIG["schools"] if s.get("enabled") is not False}
assert everyone <= enabled_ids, "disabled sources are never read"
import adapters as _adapters  # noqa: E402
for school in b.CONFIG["schools"]:
    if school.get("enabled") is not False and not _adapters.get_adapter(school).fetch_articles:
        assert school["id"] not in everyone, "a school without readable article pages is left out"
try:
    b.token_schools("everything")
    raise AssertionError("unknown scope must fail")
except RuntimeError:
    pass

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
assert "TOKEN_SCOPE=qa SCHOOLS=2 PER_SCHOOL_CAP=none" in text, text

# schools=all：log 只有數字，沒有學校代碼；沒給每校上限時用 40。
os.environ.update({"TOKEN_SCHOOLS": "all", "TOKEN_PER_SCHOOL_CAP": "0"})
b.DATA_PATH, b.ARCHIVE_PATH = tmp / "a.json", tmp / "b.json"
b.load_fetch_state = lambda: {}
b.build_school_shards = lambda *a, **k: None
b.record_detail_fetch_failure = lambda item, **k: None
b.requests.Session, b.time.sleep = FailingSession, (lambda s: None)
log = io.StringIO()
try:
    with contextlib.redirect_stdout(log), contextlib.redirect_stderr(log):
        assert b.main() == 0
finally:
    for name, value in saved.items():
        setattr(b, name, value)
    b.requests.Session, b.time.sleep = saved_session, saved_sleep
    for key in ("TOKEN_SCHOOLS", "TOKEN_PER_SCHOOL_CAP", "BACKFILL_MODE", "DETAIL_BACKFILL_CAP", "ATTACHMENT_PDF_CAP"):
        os.environ.pop(key, None)
text = log.getvalue()
assert "TOKEN_SCOPE=all" in text and "PER_SCHOOL_CAP=40" in text, text
assert "secret" not in text and "https://" not in text and "cygsh" not in text, text
# 2026-12-10：token 補建間隔 0.5 秒（不能再低）；伺服器忙或連不上時另外停 30 秒。
class BusySession:
    headers = {}

    def get(self, url, timeout=None):
        raise b.requests.ConnectionError("busy")


sleeps = []
os.environ.update({"BACKFILL_MODE": "tokens", "DETAIL_BACKFILL_CAP": "5", "ATTACHMENT_PDF_CAP": "0",
                   "TOKEN_REQUEST_DELAY_SEC": "0.1"})
b.DATA_PATH, b.ARCHIVE_PATH = tmp / "a.json", tmp / "b.json"
b.load_fetch_state = lambda: {}
b.build_school_shards = lambda *a, **k: None
b.record_detail_fetch_failure = lambda item, **k: None
b.requests.Session, b.time.sleep = BusySession, sleeps.append
try:
    with contextlib.redirect_stdout(io.StringIO()), contextlib.redirect_stderr(io.StringIO()):
        assert b.main() == 0
finally:
    for name, value in saved.items():
        setattr(b, name, value)
    b.requests.Session, b.time.sleep = saved_session, saved_sleep
    for key in ("BACKFILL_MODE", "DETAIL_BACKFILL_CAP", "ATTACHMENT_PDF_CAP", "TOKEN_REQUEST_DELAY_SEC"):
        os.environ.pop(key, None)
assert sleeps == [30, 0.5, 30, 0.5], sleeps
assert b.server_busy(b.requests.HTTPError(response=type("R", (), {"status_code": 503})()))
assert not b.server_busy(b.requests.HTTPError(response=type("R", (), {"status_code": 404})()))

print("token backfill tests passed")
