# -*- coding: utf-8 -*-
"""Offline official-calendar adapter tests using historical source fixtures."""
from pathlib import Path
import sys

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "scraper"))
from calendar_adapter import (calendar_quality_gate, discover_calendar_attachments,
                              parse_calendar_text, parse_explicit_date,
                              roc_to_gregorian)  # noqa: E402
from calendar_schema import source_status, validate_events  # noqa: E402
from school_registry import get_school, registry_snapshot  # noqa: E402
from schoolcal import academic_period, build_ics, merge_calendar_events  # noqa: E402


ROOT = Path(__file__).resolve().parent / "fixtures"


def read(name):
    return (ROOT / name).read_text(encoding="utf-8")


def run():
    assert roc_to_gregorian(115, 9, 1) == "2026-09-01"
    assert parse_explicit_date("115年9月1日") == "2026-09-01"
    assert parse_explicit_date("2025/09/01") == "2025-09-01"
    assert parse_explicit_date("公告日期 2026/09/01") == "2026-09-01"

    cysh_115 = parse_calendar_text(
        read("calendar_cysh_115_1_layout.txt"), school_id="cysh", academic_year=115,
        semester=1, source_url="https://www.cysh.cy.edu.tw/fixed-revision.pdf",
        source_document="國立嘉義高中115學年第一學期行事曆.pdf",
        source_revision_value="fixture-cysh-115-1",
    )
    # v3：嘉中折行接回同一則、找回被週次列誤判丟掉的事件。
    assert len(cysh_115) == 134
    assert all(row["parser_provenance"]["parser_version"] == "3" for row in cysh_115)
    cysh_titles = {row["title"] for row in cysh_115}
    for expected in ("導師知能研習(上午全體、下午高一)", "高一興趣量表測驗(第6節101-110、第7節111-120)",
                     "第一次學生圖書借閱逾期通知", "中秋節放假一天", "元旦放假一天", "歲末感恩晚會",
                     "高三第三次複習考", "中等學校籃球聯賽嘉義區預賽", "國慶日適逢星期六，9日補假一天"):
        assert expected in cysh_titles, expected
    assert not any(title.endswith(("(上", "興趣量", "學生圖書")) for title in cysh_titles)
    assert not any("(教官室)" in title for title in cysh_titles), "承辦單位標註不放進事件名稱"
    assert not any(title.startswith("補假") or title == "補假一天" for title in cysh_titles), "句中日期不再切成新事件"
    holiday = next(row for row in cysh_115 if row["title"] == "中秋節放假一天")
    assert holiday["start_date"] == "2026-09-25"
    import re as _re
    for title in cysh_titles:
        assert not _re.search(r"[\u4e00-\u9fff] [\u4e00-\u9fff]", title), title
        assert "第 二 週" not in title, title
        assert title.count("(") == title.count(")"), title
        assert not title.endswith("。"), title
        assert "()" not in title, title
    # 標題整理不改事件 ID：既有提醒仍對得上（ID 由原始抽字計算）。
    legacy_ids = {
        "official-calendar:cysh:115-1:2026-08-24:1:31bda457ac",
    }
    assert legacy_ids <= {row["id"] for row in cysh_115}
    forbidden_fragments = {")", ")。", "）。", "第 5-6 節)。", "第 5-6 節）。", "12:10", "中午 12 時"}
    assert not forbidden_fragments.intersection(row["title"] for row in cysh_115)
    assert not any(row["title"] == "V1" for row in cysh_115)
    assert any(row["start_date"].startswith("2027-01-") for row in cysh_115)
    assert calendar_quality_gate(cysh_115, school_id="cysh", academic_year=115, semester=1)["passed"]

    collapsed = calendar_quality_gate(
        cysh_115[:2], school_id="cysh", academic_year=115, semester=1,
        last_known_good_count=100,
    )
    assert not collapsed["passed"]
    assert "event_count_collapsed_from_last_known_good" in collapsed["reasons"]

    cysh = parse_calendar_text(
        read("calendar_cysh_114_1.txt"), school_id="cysh", academic_year=114,
        semester=1, source_url="https://www.cysh.cy.edu.tw/official.pdf",
        source_document="114-1.pdf", source_revision_value="sha256-cysh",
    )
    assert any(row["title"] == "第一次段考" for row in cysh)
    exam = next(row for row in cysh if row["title"] == "第一次段考")
    assert exam["start_date"] == "2025-10-13"
    assert exam["end_date"] == "2025-10-14"
    assert exam["provenance"] == "official_school_calendar"
    assert exam["source_revision"] == "sha256-cysh"
    assert all(row["source_url"].startswith("https://www.cysh.cy.edu.tw/") for row in cysh)

    # 同一天、跨日的事件（114 學年第 2 學期）
    spring = parse_calendar_text(
        read("calendar_cysh_114_2.txt"), school_id="cysh", academic_year=114,
        semester=2, source_url="https://www.cysh.cy.edu.tw/official.pdf",
        source_document="114-2.pdf",
    )
    assert spring and all(row["start_date"].startswith("2026-") for row in spring)
    validate_events(spring, school_id="cysh")

    pending = source_status(
        school_id="cysh", academic_year=115, semester=1,
        status="awaiting_official_source", source_url="https://www.cysh.cy.edu.tw/",
        last_checked_at="2026-08-23T00:00:00+08:00",
    )
    assert pending["status"] == "awaiting_official_source"
    assert get_school("cysh").capabilities["official_calendar"] is True
    # 2026-12-23 起只收嘉中
    assert [row["school_id"] for row in registry_snapshot()] == ["cysh"]
    try:
        get_school("cygsh")
        raise AssertionError("other schools are no longer supported")
    except KeyError:
        pass

    nested = discover_calendar_attachments(
        """<a href='/var/file/8/1008/img/1.pdf'>115學年度第一學期行事曆</a>
        <a href='https://evil.example/115-1行事曆.pdf'>115學年度第一學期行事曆</a>""",
        base_url="https://www.cysh.cy.edu.tw/p/406-1008-999.php",
        allowed_origin="https://www.cysh.cy.edu.tw", academic_year=115, semester=1,
    )
    assert [row["url"] for row in nested] == ["https://www.cysh.cy.edu.tw/var/file/8/1008/img/1.pdf"]

    assert academic_period(__import__("datetime").date(2026, 8, 25)) == (115, 1)
    assert academic_period(__import__("datetime").date(2027, 1, 15)) == (115, 1)
    assert academic_period(__import__("datetime").date(2027, 2, 1)) == (115, 2)
    curated = [{
        "id": "legacy-cysh", "school_id": "cysh", "title": "舊人工事件",
        "start_date": "2026-09-01", "end_date": "2026-09-01",
        "provenance": "official_school_calendar", "source_url": "https://www.cysh.cy.edu.tw/calendar",
    }, {
        "id": "legacy-cygsh", "school_id": "cygsh", "title": "嘉女人工事件",
        "start_date": "2026-09-01", "end_date": "2026-09-01",
        "provenance": "official_school_calendar", "source_url": "https://www.cygsh.cy.edu.tw/calendar",
    }]
    official = [{
        "id": "official-cysh", "school_id": "cysh", "title": "官方事件",
        "start_date": "2026-09-02", "end_date": "2026-09-02",
        "provenance": "official_school_calendar", "source_url": "https://www.cysh.cy.edu.tw/official.pdf",
        "academic_year": 115, "semester": 1,
    }]
    merged = merge_calendar_events(curated, official)
    assert {row["id"] for row in merged} == {"legacy-cygsh", "official-cysh"}
    official_visible = next(row for row in merged if row["id"] == "official-cysh")
    assert official_visible["school"] == "嘉中" and official_visible["kind"] == "official"
    rejected = merge_calendar_events(curated, official, accepted_terms=set())
    assert {row["id"] for row in rejected} == {"legacy-cysh", "legacy-cygsh"}
    ranged_ics = build_ics([{"date": "2026-09-02", "end_date": "2026-09-03", "school": "嘉中", "title": "兩日活動"}])
    assert "DTSTART;VALUE=DATE:20260902" in ranged_ics
    assert "DTEND;VALUE=DATE:20260904" in ranged_ics
    print("✓ official calendar fixtures / ROC / ranges / provenance")


if __name__ == "__main__":
    run()
