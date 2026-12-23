# -*- coding: utf-8 -*-
"""公告來源 adapter 與主迴圈的離線測試（2026-12-23 起只剩嘉中用的銳鼎校網）。

執行：python tests/test_source_adapters.py
"""
import subprocess
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "scraper"))

import requests  # noqa: E402
import scrape  # noqa: E402
import adapters  # noqa: E402

BASE = "https://www.cysh.cy.edu.tw"
LIST = BASE + "/p/403-1008-12-1.php"


def show(nid):
    return f"{BASE}/p/406-1008-{nid},r12.php"


def test_cysh_uses_the_registered_adapter():
    assert adapters.registered_names() == ["ischool-site-news", "new-classic-cms", "rulingdigital"]
    for school in scrape.CONFIG["schools"]:
        assert adapters.get_adapter(school).name == "new-classic-cms", school["id"]
        assert adapters.get_adapter(school).fetch_articles and adapters.get_adapter(school).coverage_sentinel
    try:
        adapters.get_adapter("wordpress")
        raise AssertionError("adapters of other schools' systems are gone")
    except KeyError:
        pass


def test_tls_errors_never_disable_verification():
    class Resp:
        status_code = 200
        content = b"[]"
        encoding = apparent_encoding = "utf-8"

        def raise_for_status(self):
            pass

    class Session:
        def __init__(self):
            self.calls = []

        def post(self, url, data=None, timeout=None, **kw):
            self.calls.append(kw.get("verify"))
            if "verify" not in kw:
                raise requests.exceptions.SSLError("unable to get local issuer certificate")
            return Resp()

    if scrape.system_ca_bundle():
        s = Session()
        out = scrape.fetch(s, "https://x/", {"id": "x", "tls_verify_fallback": "system-ca"}, method="POST", data={"a": "1"})
        assert out == "[]" and s.calls[0] is None and s.calls[1], "the retry uses a CA file, never verify=False"
    for school in ({"id": "x"}, {"id": "x", "tls_verify_fallback": "unknown-mode"}):
        try:
            scrape.fetch(Session(), "https://x/", school, method="POST", data={})
            raise AssertionError("schools without a fallback must still fail on TLS errors")
        except requests.exceptions.SSLError:
            pass


def test_legacy_unverified_dates_are_marked_and_repaired():
    """舊匯入資料：短日期被補成錯的年份 → 標為不可信 → 以官方文章頁「發佈時間」修正。"""
    import tempfile
    base_item = {"school": "cysh", "school_name": "嘉中", "category": "一般",
                 "first_seen": "2026-09-07T03:55:21+00:00", "snippet": ""}
    by_id = {
        "cysh-24786": dict(base_item, id="cysh-24786", title="115學年度國中教育會考重要日程表", date="2026-09-10",
                           url=show(24786)),
        "cysh-27716": dict(base_item, id="cysh-27716", title="8/20-8/23進行校內樹木修剪", date="2026-08-19",
                           url=show(27716)),
        "cysh-28640": dict(base_item, id="cysh-28640", title="新的公告不受影響", date="2026-10-27",
                           date_source="list", first_seen="2026-10-27T09:00:00+08:00",
                           url=show(28640)),
        "other-1": dict(base_item, id="other-1", school="other", title="沒設截止日的來源不受影響", date="2026-01-01",
                        url="https://example.edu.tw/1"),
    }
    pk = {"id": "cysh", "short": "嘉中", "base": BASE,
          "date_unverified_before": "2026-09-08", "date_repair_per_run": 25}
    assert scrape.mark_unverified_legacy_dates(by_id, [pk, {"id": "other"}]) == 2
    assert by_id["cysh-24786"]["date_source"] == "legacy_unverified"
    assert by_id["cysh-28640"]["date_source"] == "list"
    assert "date_source" not in by_id["other-1"]

    article = ("<html><head><title>{0}</title></head><body><div>{0}</div><div>發佈單位 : 教務處 發佈時間 : {1} 09:00:00</div>"
               "<p>內文內容，請同學留意。</p></body></html>")
    pages = {by_id["cysh-24786"]["url"]: article.format("115學年度國中教育會考重要日程表", "2025-09-10"),
             by_id["cysh-27716"]["url"]: article.format("8/20-8/23進行校內樹木修剪", "2026-08-19")}

    class Resp:
        status_code = 200
        encoding = apparent_encoding = "utf-8"

        def __init__(self, body):
            self.content = body.encode("utf-8")

        def raise_for_status(self):
            pass

    class Session:
        def get(self, url, **kw):
            return Resp(pages[url])

    saved = (scrape.DETAIL_ROOT, scrape.time.sleep)
    with tempfile.TemporaryDirectory() as td:
        scrape.DETAIL_ROOT, scrape.time.sleep = Path(td), (lambda s: None)
        try:
            fetched = set()
            n = scrape.repair_legacy_dates(Session(), pk, by_id, adapters.get_adapter(pk), "2026-10-27T10:00:00+08:00",
                                           0, fetched)
        finally:
            scrape.DETAIL_ROOT, scrape.time.sleep = saved
    assert n == 2 and fetched == {"cysh-24786", "cysh-27716"}
    assert by_id["cysh-24786"]["date"] == "2025-09-10"   # 原本錯成 2026-09-10
    assert by_id["cysh-27716"]["date"] == "2026-08-19"   # 原本就對，經確認後保留
    assert {by_id[i]["date_source"] for i in ("cysh-24786", "cysh-27716")} == {"publication"}
    assert by_id["cysh-24786"]["detail_status"] in ("parsed", "partial", "failed")
    # 不可信日期的優先序最低：任何列表日期都能取代
    legacy = {"date": "2026-12-18", "date_source": "legacy_unverified"}
    scrape.choose_date(legacy, {"date": "2025-12-18", "date_source": "list"})
    assert legacy == {"date": "2025-12-18", "date_source": "list"}


def test_legacy_date_repair_survives_public_projection():
    """真實流程：爬蟲 → 公開投影（會拿掉 date_source）→ 下一輪。已確認的不可退回、未確認的每輪續修。"""
    import json
    import os
    import tempfile
    sys.path.insert(0, str(ROOT / "tests"))
    import scrape_harness as h

    legacy_ids = [24000 + n for n in range(30)]
    by_url = {show(nid): nid for nid in legacy_ids}

    def article(nid):
        return (f"<html><head><title>舊公告{nid}</title></head><body><div>舊公告{nid}</div>"
                f"<div>發佈單位 : 教務處 發佈時間 : 2025-{1 + nid % 12:02d}-{1 + nid % 27:02d} 09:00:00</div>"
                f"<p>內文內容{nid}，請同學留意。</p></body></html>")

    class Session(h.FakeSession):
        def get(self, url, **kw):
            if url in by_url:
                return h.FakeResponse(url, article(by_url[url]))
            return h.FakeResponse(url, "not found", 404)

    pk = {"id": "cysh", "name": "國立嘉義高級中學", "short": "嘉中", "base": BASE, "unit": "1008",
          "date_unverified_before": "2026-09-08", "date_repair_per_run": 25, "scan_pages": [],
          "list_pages": [{"url": LIST, "tier": "hot"}]}
    config = dict(scrape.CONFIG, schools=[pk], backfill_max_per_run=0)
    saved = {k: getattr(scrape, k) for k in ("ROOT", "CONFIG", "DETAIL_ROOT", "datetime")}
    saved_session, saved_sleep = requests.Session, scrape.time.sleep
    saved_env = {k: os.environ.get(k) for k in ("FETCH_ALL", "ATTACHMENT_PDF_CAP", "HOT_ONLY", "DEEP_CRAWL")}
    with tempfile.TemporaryDirectory() as td:
        tmp = Path(td)
        (tmp / "scraper").mkdir()
        data = tmp / "docs" / "data"
        data.mkdir(parents=True)
        legacy = [{"id": f"cysh-{nid}", "school": "cysh", "school_name": "嘉中", "title": f"舊公告{nid}",
                   "url": show(nid), "date": "2026-12-18", "category": "一般", "source_category": "教務處",
                   "first_seen": "2026-09-07T03:55:21+00:00"} for nid in legacy_ids]
        (data / "announcements.json").write_text(json.dumps({"items": legacy}, ensure_ascii=False), encoding="utf-8")

        def project():
            subprocess.run(["node", str(ROOT / "tools/public-metadata-projection.js"), str(tmp / "docs")], check=True,
                           capture_output=True)
            out = {}
            for name in ("archive.json", "announcements.json"):   # 修正後早於一年的會移到封存檔
                path = data / name
                if path.exists():
                    out.update({i["id"]: i for i in json.loads(path.read_text(encoding="utf-8"))["items"]})
            return out

        try:
            scrape.ROOT, scrape.CONFIG = tmp, config
            scrape.DETAIL_ROOT = data / "details"
            scrape.datetime = h.FrozenDatetime
            scrape.requests.Session = Session
            scrape.time.sleep = lambda s: None
            for k in saved_env:
                os.environ.pop(k, None)
            os.environ["ATTACHMENT_PDF_CAP"] = "0"
            scrape.main()
            run1 = project()
            scrape.main()
            run2 = project()
        finally:
            for k, v in saved.items():
                setattr(scrape, k, v)
            scrape.requests.Session, scrape.time.sleep = saved_session, saved_sleep
            for k, v in saved_env.items():
                os.environ.pop(k, None) if v is None else os.environ.__setitem__(k, v)
    status1 = [run1[f"cysh-{n}"].get("date_status") for n in legacy_ids]
    assert status1.count("verified") == 25 and status1.count("unverified") == 5, status1
    assert all("date_source" not in item for item in run1.values()), "projection strips date_source"
    for nid in legacy_ids:
        item = run2[f"cysh-{nid}"]
        assert item["date_status"] == "verified", (nid, item)          # 第二輪補完剩下 5 則，已確認的不退回
        assert item["date"] == f"2025-{1 + nid % 12:02d}-{1 + nid % 27:02d}", (nid, item["date"])


def test_new_school_backlog_is_not_pushed():
    """新上架學校的舊公告只收錄、不推播；notify_since 之後的才進 new_items.json。"""
    import json
    import os
    import tempfile
    sys.path.insert(0, str(ROOT / "tests"))
    import scrape_harness as h

    listing = "<html><body><table>" + "".join(
        f'<tr><td data-th="日期"><div class="d-txt">2026-10-{day:02d}</div></td>'
        f'<td data-th="標題"><div class="d-txt"><a href="{show(5000 + day)}">上架測試公告第{day}號</a></div></td></tr>'
        for day in range(17, 29)) + "</table></body></html>"

    class Session(h.FakeSession):
        def get(self, url, **kw):
            if url == LIST:
                return h.FakeResponse(url, listing)
            return h.FakeResponse(url, "not found", 404)

    school = {"id": "cysh", "name": "國立嘉義高級中學", "short": "嘉中", "base": BASE, "unit": "1008",
              "notify_since": "2026-10-27", "scan_pages": [], "list_pages": [{"url": LIST, "tier": "hot"}]}
    config = dict(scrape.CONFIG, schools=[school], backfill_max_per_run=0, fetch_content_max_per_school=0)
    saved = {k: getattr(scrape, k) for k in ("ROOT", "CONFIG", "DETAIL_ROOT", "datetime")}
    saved_session, saved_sleep = requests.Session, scrape.time.sleep
    with tempfile.TemporaryDirectory() as td:
        tmp = Path(td)
        (tmp / "scraper").mkdir()
        try:
            scrape.ROOT, scrape.CONFIG = tmp, config
            scrape.DETAIL_ROOT = tmp / "docs/data/details"
            scrape.datetime = h.FrozenDatetime
            scrape.requests.Session = Session
            scrape.time.sleep = lambda s: None
            scrape.main()
        finally:
            for k, v in saved.items():
                setattr(scrape, k, v)
            scrape.requests.Session, scrape.time.sleep = saved_session, saved_sleep
        new_items = json.loads((tmp / config["new_items_path"]).read_text(encoding="utf-8"))
        stored = json.loads((tmp / "docs/data/announcements.json").read_text(encoding="utf-8"))["items"]
    assert len(stored) == 12
    assert new_items and all(i["date"] and i["date"] >= "2026-10-27" for i in new_items), [i["date"] for i in new_items]
    assert len(new_items) < len(stored)


if __name__ == "__main__":
    for name, fn in list(globals().items()):
        if name.startswith("test_"):
            fn()
            print("ok", name)
    print("公告來源測試全數通過 ✅")
