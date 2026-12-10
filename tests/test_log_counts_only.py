# -*- coding: utf-8 -*-
"""公開 repo 的 Actions log 只能有數字與錯誤種類。

這個 repo 是公開的，GitHub Actions log 人人看得到。爬蟲讀失敗時不可以把
公告網址、標題、公告編號、學校代碼或例外訊息（requests 的訊息含網址）印出來，
只能在最後印一行「錯誤種類=次數」。

1. 動態：用編的資料、假網路（不連網、只寫暫存目錄），讓抓取失敗，捕捉 stdout/stderr。
2. 靜態：掃 scraper/*.py 的 print / logging 呼叫，f-string 不可帶網址、標題、編號、
   學校代碼或例外物件。

執行：python tests/test_log_counts_only.py
"""
import ast
import contextlib
import io
import json
import os
import re
import sys
import tempfile
from datetime import datetime
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "scraper"))
sys.path.insert(0, str(ROOT / "tests"))

import requests  # noqa: E402

import log_counts  # noqa: E402
import scrape_harness as harness  # noqa: E402

URL_RE = re.compile(r"https?://|/p/40[36]-|www\.")
OTHER_SCHOOL_CODES = ("cygsh", "pksh", "fjsh")


def capture(fn, *args, **kwargs):
    out, err = io.StringIO(), io.StringIO()
    with contextlib.redirect_stdout(out), contextlib.redirect_stderr(err):
        result = fn(*args, **kwargs)
        log_counts.flush()
    return result, out.getvalue() + err.getvalue()


def assert_clean(text, *, secrets=()):
    assert not URL_RE.search(text), "log contains a URL:\n" + text
    for code in OTHER_SCHOOL_CODES:
        assert code not in text, f"log contains school code {code}:\n" + text
    for secret in secrets:
        assert secret not in text, f"log contains {secret!r}:\n" + text


# --------------------------------------------------------------------------- 1. scrape.py
class FailingArticleSession(harness.FakeSession):
    """列表頁照舊（少數回 500）；文章頁一律連線失敗，例外訊息裡帶網址。"""

    def get(self, url, **kw):
        if "/p/406-" in url or "/ischool/public/news_view/show.php" in url:
            harness.FakeSession.log.append(("GET", url))
            raise requests.exceptions.ConnectionError(
                f"HTTPSConnectionPool: Max retries exceeded with url: {url}")
        return super().get(url, **kw)


def run_scrape_with_failing_articles():
    import scrape

    saved = {k: getattr(scrape, k) for k in ("ROOT", "CONFIG", "DETAIL_ROOT", "datetime")}
    saved_session, saved_sleep = requests.Session, scrape.time.sleep
    env_keys = ("FETCH_ALL", "HOT_ONLY", "DEEP_CRAWL", "DETAIL_BACKFILL", "ATTACHMENT_PDF_CAP",
                "ANNOUNCEMENT_TOMBSTONES_PATH")
    saved_env = {k: os.environ.get(k) for k in env_keys}
    with tempfile.TemporaryDirectory() as td:
        tmp = Path(td)
        (tmp / "scraper").mkdir()
        harness.seed_existing(tmp)
        try:
            scrape.ROOT = tmp
            scrape.CONFIG = harness.harness_config(scrape)
            scrape.DETAIL_ROOT = tmp / "docs" / "data" / "details"
            scrape.datetime = harness.FrozenDatetime
            requests.Session = FailingArticleSession
            scrape.time.sleep = lambda s: None
            for k in env_keys:
                os.environ.pop(k, None)
            os.environ["ATTACHMENT_PDF_CAP"] = "0"
            os.environ["FETCH_ALL"] = "1"
            _, text = capture(scrape.main)
        finally:
            for k, v in saved.items():
                setattr(scrape, k, v)
            requests.Session = saved_session
            scrape.time.sleep = saved_sleep
            for k, v in saved_env.items():
                if v is None:
                    os.environ.pop(k, None)
                else:
                    os.environ[k] = v
        data = tmp / "docs" / "data"
        items = json.loads((data / "announcements.json").read_text(encoding="utf-8"))["items"]
        items += json.loads((data / "archive.json").read_text(encoding="utf-8"))["items"]
    return text, items


text, items = run_scrape_with_failing_articles()
assert items, "the fake run must still produce announcements"
assert_clean(text)
# 編的標題、編號都不能出現（標題取前 6 個字比對，避開與一般字樣巧合）
for item in items:
    assert item["id"] not in text, "log contains an announcement ID"
    assert item["title"][:6] not in text, "log contains an announcement title"
    num = re.search(r"\d{5,}", item["id"])
    assert not num or num.group(0) not in text, "log contains an announcement number"
for fake_title in ("舊標題", "校慶活動公告", "很久以前的公告標題", "公告第"):
    assert fake_title not in text, f"log contains fake title {fake_title!r}"
assert "HTTPSConnectionPool" not in text, "exception message leaked"
match = re.search(r"\[warn\] detail fetch failed: ConnectionError=(\d+)", text)
assert match and int(match.group(1)) > 0, "the count summary line is missing:\n" + text
assert re.search(r"\[warn\] list page failed: HTTPError=\d+", text), text
assert re.search(r"\[warn\] backfill fetch failed: ConnectionError=\d+", text), text


# --------------------------------------------------------------------------- 2. schoolcal.py
import schoolcal  # noqa: E402

FAKE_EVENTS = ("虛構行事曆事件甲乙丙", "虛構行事曆事件丁戊己")
TOPIC = "fake-secret-topic-4821"


def run_calendar_notify(post):
    today = datetime.now(schoolcal.TW_TZ).strftime("%Y-%m-%d")
    saved_path, saved_post = schoolcal.JSON_PATH, requests.post
    saved_topic = os.environ.get("NTFY_TOPIC")
    with tempfile.TemporaryDirectory() as td:
        path = Path(td) / "calendar-events.json"
        path.write_text(json.dumps([
            {"start_date": today, "school_id": "cygsh", "school": "嘉女", "title": FAKE_EVENTS[0]},
            {"start_date": today, "school_id": "pksh", "school": "朴子", "title": FAKE_EVENTS[1]},
        ], ensure_ascii=False), encoding="utf-8")
        try:
            schoolcal.JSON_PATH = path
            requests.post = post
            os.environ["NTFY_TOPIC"] = TOPIC
            return capture(schoolcal.notify)
        finally:
            schoolcal.JSON_PATH = saved_path
            requests.post = saved_post
            if saved_topic is None:
                os.environ.pop("NTFY_TOPIC", None)
            else:
                os.environ["NTFY_TOPIC"] = saved_topic


def failing_post(url, **kw):
    raise requests.exceptions.ConnectionError(f"Max retries exceeded with url: {url}")


code, text = run_calendar_notify(failing_post)
assert code == 0
assert_clean(text, secrets=FAKE_EVENTS + (TOPIC, "嘉女", "朴子", "ntfy"))
assert "[warn] calendar push failed: ConnectionError=2" in text, text
assert "已推播 0 則" in text, text

sent = []
code, text = run_calendar_notify(lambda url, **kw: sent.append(url))
assert code == 0 and len(sent) == 2
assert_clean(text, secrets=FAKE_EVENTS + (TOPIC, "嘉女", "朴子"))
assert "已推播 2 則" in text and "failed" not in text, text


# --------------------------------------------------------------------------- 3. notify.py
import notify  # noqa: E402

saved_post = notify.requests.post
try:
    notify.requests.post = failing_post
    _, text = capture(notify._post, TOPIC, "虛構內文", "虛構標題", "https://example.invalid/x")
finally:
    notify.requests.post = saved_post
assert_clean(text, secrets=(TOPIC, "虛構內文", "虛構標題"))
assert "[warn] ntfy push failed: ConnectionError=1" in text, text


# --------------------------------------------------------------------------- 4. timetable.py
import timetable  # noqa: E402


class FailingIndexSession:
    def get(self, url, **kw):
        raise requests.exceptions.ConnectionError(f"Max retries exceeded with url: {url}")


saved_output = timetable.OUTPUT_PATH
with tempfile.TemporaryDirectory() as td:
    try:
        timetable.OUTPUT_PATH = Path(td) / "class-timetables.json"
        code, text = capture(timetable.discover, academic_year=115, semester=1,
                             session=FailingIndexSession())
    finally:
        timetable.OUTPUT_PATH = saved_output
assert code == 0
assert_clean(text)
assert f"[warn] timetable index failed: ConnectionError={len(timetable.INDEX_URLS)}" in text, text


# --------------------------------------------------------------------------- 5. log_counts
log_counts.clear()
log_counts.add_error("x failed", requests.exceptions.HTTPError("404 for https://example.invalid/a"))
log_counts.add_error("x failed", requests.exceptions.ConnectionError("https://example.invalid/b"))
log_counts.add_error("x failed", requests.exceptions.ConnectionError("https://example.invalid/c"))
log_counts.add("x failed", "unused", 0)
assert log_counts.lines() == ["[warn] x failed: ConnectionError=2, HTTPError=1"], log_counts.lines()
log_counts.clear()
assert log_counts.lines() == []


# --------------------------------------------------------------------------- 6. 靜態檢查
# 名稱含這些字的欄位/變數不可出現在 print 或 logging 的格式化內容裡。
# （repaired_titles 這類以 _titles 結尾的是計數，允許。）
FORBIDDEN_EXPR = re.compile(
    r"url|href|title(?!s\b)|school_id|\bsid\b"
    r"|(?:\[|\.get\()['\"](?:id|short|name|school|school_name)['\"]")
# discover.py 是本機手動執行的站台探測工具（沒有 workflow 執行它），它的用途就是列出
# 各校分類，因此只檢查網址與例外訊息，不檢查學校簡稱與分類名稱。
LOCAL_ONLY = {"discover.py": re.compile(r"url|href")}
# 這兩支的例外類別訊息是專門設計過、不含學校資料（物件名稱只印雜湊）。
SAFE_EXCEPTION_PRINTS = {("restricted_split.py", "SplitError"), ("restricted_sync.py", "SyncError")}
LOG_ATTRS = {"debug", "info", "warning", "warn", "error", "exception", "critical", "write"}


def is_log_call(node):
    func = node.func
    if isinstance(func, ast.Name):
        return func.id == "print"
    if isinstance(func, ast.Attribute) and func.attr in LOG_ATTRS:
        owner = ast.unparse(func.value)
        return owner in {"logging", "logger", "log", "LOG", "sys.stderr", "sys.stdout"}
    return False


def exception_names(tree):
    names = {}
    for handler in ast.walk(tree):
        if isinstance(handler, ast.ExceptHandler) and handler.name:
            names.setdefault(handler.name, set()).add(ast.unparse(handler.type) if handler.type else "")
    return names


def formatted_exprs(arg):
    """print 的引數裡，會被格式化進文字的運算式（f-string 欄位、% 與 .format 的引數、直接引數）。"""
    if isinstance(arg, ast.Constant):
        return
    if isinstance(arg, ast.JoinedStr):
        for value in arg.values:
            if isinstance(value, ast.FormattedValue):
                yield value.value
        return
    if isinstance(arg, ast.BinOp):
        yield from formatted_exprs(arg.left)
        yield from formatted_exprs(arg.right)
        return
    if isinstance(arg, ast.Call) and isinstance(arg.func, ast.Attribute) and arg.func.attr in {"format", "join"}:
        yield from formatted_exprs(arg.func.value)
        for sub in arg.args:
            if isinstance(sub, (ast.GeneratorExp, ast.ListComp)):
                yield from formatted_exprs(sub.elt)
            else:
                yield from formatted_exprs(sub)
        return
    if isinstance(arg, (ast.Tuple, ast.List)):
        for sub in arg.elts:
            yield from formatted_exprs(sub)
        return
    yield arg


def raw_exception(expr, exc_names):
    """例外物件本身（或 str(例外)）；type(e).__name__ 這類只取種類的寫法不算。"""
    if isinstance(expr, ast.Name):
        return expr.id in exc_names or expr.id == "err" or expr.id.endswith("_err")
    if isinstance(expr, ast.Call) and isinstance(expr.func, ast.Name) and expr.func.id in {"str", "repr"}:
        return any(raw_exception(a, exc_names) for a in expr.args)
    return False


problems = []
files = sorted((ROOT / "scraper").glob("*.py")) + sorted((ROOT / "scraper" / "adapters").glob("*.py"))
for path in files:
    tree = ast.parse(path.read_text(encoding="utf-8"), filename=str(path))
    exc_names = exception_names(tree)
    forbidden = LOCAL_ONLY.get(path.name, FORBIDDEN_EXPR)
    for node in ast.walk(tree):
        if not (isinstance(node, ast.Call) and is_log_call(node)):
            continue
        for arg in node.args:
            for expr in formatted_exprs(arg):
                source = ast.unparse(expr)
                where = f"{path.relative_to(ROOT)}:{node.lineno}"
                if forbidden.search(source):
                    problems.append(f"{where}: prints {source}")
                if raw_exception(expr, exc_names):
                    name = expr.id if isinstance(expr, ast.Name) else ""
                    if not any((path.name, t) in SAFE_EXCEPTION_PRINTS for t in exc_names.get(name, ())):
                        problems.append(f"{where}: prints the exception text {source}")
assert not problems, "print/logging calls that may leak school data:\n" + "\n".join(problems)

# workflow 會執行的兩支評估腳本：失敗時只印案例編號。
for name in ("evaluate-assistant-qa.js", "evaluate-search-ranking.js"):
    source = (ROOT / "tools" / name).read_text(encoding="utf-8")
    for line in source.splitlines():
        if "console.log" in line and "FAIL" in line:
            assert not re.search(r"row\.(query|top_id|top_title|source_ids\.join)", line), f"{name}: {line.strip()}"

print("Log count-only tests passed: no URL, title, ID, school code or exception text in logs")
