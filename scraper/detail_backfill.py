# -*- coding: utf-8 -*-
"""Bounded Detail V2 backfill with persistent metadata-only cursors.

Normal detail backfill and OCR backfill deliberately use separate cursors. OCR
therefore can revisit the corpus slowly without changing the hourly crawler's
progress. Sidecars remain transient: member content is exported first and the
public projection removes detail files before any public commit.
"""
import json
import os
import re
import time
from datetime import datetime

import requests
from public_shards import build_school_shards
from extractive_summary import SUMMARY_VERSION, summarize_detail
from link_health import is_gone

from scrape import (CONFIG, ROOT, TW_TZ, UA, atomic_write_text, decode_response,
                    extract_article_date_result, extract_article_snippet,
                    extract_article_title, is_mojibake, merge_title,
                    choose_date, record_detail_fetch_failure,
                    write_detail_record)

DATA_PATH = ROOT / "docs" / "data" / "announcements.json"
ARCHIVE_PATH = ROOT / "docs" / "data" / "archive.json"
BACKFILL_STATE_KEY = "__member_detail_backfill__"
OCR_BACKFILL_STATE_KEY = "__member_ocr_backfill__"
SEARCHABLE_ATTACHMENT_EXTENSIONS = {".pdf", ".docx", ".xlsx", ".pptx"}
OCR_TARGET_SCHOOLS = {"cysh", "cygsh"}
try:
    from school_registry import SCHOOLS as _REGISTRY
    DETAIL_SCHOOLS = "|".join(sorted(_REGISTRY))
except ImportError:  # pragma: no cover
    DETAIL_SCHOOLS = "cysh|cygsh"
DETAIL_REF_RE = re.compile(r"^data/details/(?:%s)/[A-Za-z0-9._-]+\.json$" % DETAIL_SCHOOLS)


def backfill_existing_summaries(items, cap):
    """Summarize existing sidecars without another request to either school."""
    updated = 0
    ordered = sorted(items, key=lambda item: item.get("first_seen") or "", reverse=True)
    for item in ordered:
        if updated >= cap:
            break
        detail_ref = str(item.get("detail_ref") or "")
        if not DETAIL_REF_RE.match(detail_ref):
            continue
        path = ROOT / "docs" / detail_ref
        try:
            record = json.loads(path.read_text(encoding="utf-8"))
        except (OSError, ValueError):
            continue
        if record.get("provenance") != "official_article" or (record.get("summary") or {}).get("version") == SUMMARY_VERSION:
            continue
        summary = summarize_detail(record, str(item.get("title") or ""))
        record["summary"] = summary
        atomic_write_text(path, json.dumps(record, ensure_ascii=False, indent=1) + "\n")
        item["summary"] = summary["text"]
        item["summary_status"] = summary["status"]
        item["summary_version"] = summary["version"]
        item["summary_provenance"] = summary["provenance"]
        updated += 1
    return updated


def needs_detail(item):
    if is_gone(item) or item.get("body_condensed"):
        return False
    if item.get("detail_status") == "parsed" and item.get("summary_version") != SUMMARY_VERSION:
        return True
    corrupt = is_mojibake(item.get("title", "")) or is_mojibake(item.get("snippet", ""))
    status = item.get("detail_status")
    retryable = (not status or status in {"pending", "temporary_error"}) \
        and int(item.get("detail_attempts") or 0) < 5
    detail_ref = str(item.get("detail_ref") or "")
    attachment_pending = False
    if detail_ref.startswith("data/details/") and int(item.get("detail_attempts") or 0) < 5:
        path = ROOT / "docs" / detail_ref
        try:
            record = json.loads(path.read_text(encoding="utf-8"))
            attachment_pending = any(
                str(row.get("extension") or "").lower() in SEARCHABLE_ATTACHMENT_EXTENSIONS and (
                    row.get("parse_status") in {"pending", "temporary_error"} or
                    (row.get("parse_status") == "unparsed" and not row.get("content_sha256"))
                )
                for row in record.get("attachments") or []
            )
        except (OSError, ValueError):
            attachment_pending = False
    return corrupt or retryable or attachment_pending


def _cursor_key(item):
    return (str(item.get("first_seen") or ""), str(item.get("id") or ""))


def _after_cursor(rows, state):
    """Return rows after a stable newest-to-oldest cursor, or wrap."""
    if not state or not state.get("cursor_id"):
        return rows
    cursor = (str(state.get("cursor_first_seen") or ""), str(state.get("cursor_id") or ""))
    after = [row for row in rows if _cursor_key(row) < cursor]
    return after if after else rows


def _round_robin(rows):
    queues = {}
    order = []
    for item in rows:
        school = item.get("school") or item.get("school_id") or "unknown"
        if school not in queues:
            queues[school] = []
            order.append(school)
        queues[school].append(item)
    selected = []
    while any(queues.values()):
        for school in order:
            if queues[school]:
                selected.append(queues[school].pop(0))
    return selected


def select_targets(items, cap, state=None):
    pending = [item for item in items if needs_detail(item)]
    pending.sort(key=_cursor_key, reverse=True)
    corrupt = [item for item in pending
               if is_mojibake(item.get("title", "")) or is_mojibake(item.get("snippet", ""))]
    ordinary = [item for item in pending if item not in corrupt]

    selected = _round_robin(corrupt)[:cap]
    if len(selected) >= cap:
        return selected
    remaining = _round_robin(_after_cursor(ordinary, state))
    selected_ids = {str(item.get("id") or "") for item in selected}
    selected.extend(item for item in remaining if str(item.get("id") or "") not in selected_ids)
    return selected[:cap]


def select_ocr_targets(items, cap, state=None):
    """Walk CYSH/CYGSH independently of normal detail retry state.

    Public snapshots cannot safely persist the private attachment OCR status, so
    OCR discovery uses its own metadata-only cursor and revisits article pages
    at a deliberately low rate. PKSH is excluded from this path.
    """
    rows = [item for item in items
            if (item.get("school") or item.get("school_id")) in OCR_TARGET_SCHOOLS
            and str(item.get("url") or "").startswith("https://")]
    rows.sort(key=_cursor_key, reverse=True)
    return _round_robin(_after_cursor(rows, state))[:cap]


def _state_path():
    return ROOT / CONFIG.get("fetch_state_path", "scraper/fetch_state.json")


def load_fetch_state():
    try:
        data = json.loads(_state_path().read_text(encoding="utf-8"))
        return data if isinstance(data, dict) else {}
    except (OSError, ValueError):
        return {}


def save_cursor(fetch_state, target, state_key=BACKFILL_STATE_KEY):
    state = fetch_state.setdefault(state_key, {})
    state["schema_version"] = 1
    if target:
        state["cursor_id"] = str(target.get("id") or "")
        state["cursor_first_seen"] = str(target.get("first_seen") or "")
    state["updated_at"] = datetime.now(TW_TZ).isoformat(timespec="seconds")
    atomic_write_text(_state_path(), json.dumps(fetch_state, ensure_ascii=False, indent=1))


def _ocr_metrics(targets):
    counts = {"attempted": 0, "accepted": 0, "insufficient_visible": 0,
              "low_confidence": 0, "unavailable": 0}
    for item in targets:
        detail_ref = str(item.get("detail_ref") or "")
        if not detail_ref.startswith("data/details/"):
            continue
        path = ROOT / "docs" / detail_ref
        try:
            record = json.loads(path.read_text(encoding="utf-8"))
        except (OSError, ValueError):
            continue
        for row in record.get("attachments") or []:
            if not row.get("ocr_version"):
                continue
            if row.get("ocr_confidence") is not None or row.get("parse_reason") in {"ocr_timeout"}:
                counts["attempted"] += 1
            if row.get("parse_status") == "parsed" and row.get("embedded_text"):
                if row.get("evidence_confidence") == "insufficient":
                    counts["insufficient_visible"] += 1
                else:
                    counts["accepted"] += 1
            if row.get("parse_reason") in {"ocr_low_confidence", "ocr_too_little_text"}:
                counts["low_confidence"] += 1
            if row.get("parse_reason") == "ocr_language_unavailable":
                counts["unavailable"] += 1
    return counts


TOKEN_VERSION = 1  # docs/announcement-tokens.js VERSION


DEFAULT_ALL_SCHOOLS_PER_SCHOOL_CAP = 40


def token_schools(scope):
    """TOKEN_SCHOOLS: "qa" (default) = 問校務 schools 嘉中、嘉女; "all" = every enabled school whose
    article pages can be read (an adapter with fetch_articles off has only JS shells to read)."""
    scope = str(scope or "qa").strip().lower()
    if scope == "qa":
        return set(OCR_TARGET_SCHOOLS)
    if scope != "all":
        raise RuntimeError("unsupported TOKEN_SCHOOLS (use qa or all)")
    import adapters as source_adapters
    readable, blocked = set(), set()
    for school in CONFIG["schools"]:
        if school.get("enabled") is False:
            continue
        sid = str(school.get("id") or "")
        (readable if source_adapters.get_adapter(school).fetch_articles else blocked).add(sid)
    return readable - blocked  # a school with any source lacking article pages is left out


def select_token_targets(items, cap, schools=None, per_school=0):
    """Notices whose segment labels are missing (tools/public-metadata-projection.js makes the labels
    from the detail fetched here). Newest first, schools in turn, at most per_school from one school
    so no single school's server gets the whole run."""
    schools = OCR_TARGET_SCHOOLS if schools is None else schools
    rows = [item for item in items
            if str(item.get("school") or "") in schools and item.get("url")
            and not is_gone(item) and (item.get("tokens") or {}).get("v") != TOKEN_VERSION
            # A page that already answered 404, or failed five times, waits for link_health to decide;
            # retrying it every round would crowd out pages never read.
            and not int(item.get("link_missing_checks") or 0)
            and item.get("detail_status") != "permanent_error"
            # Read once already and nothing to label (a 賀詞, a picture-only notice).
            and item.get("tokens_tried") != TOKEN_VERSION]
    rows.sort(key=_cursor_key, reverse=True)
    if per_school > 0:
        taken = {}
        capped = []
        for item in rows:
            school = str(item.get("school") or "")
            if taken.get(school, 0) < per_school:
                taken[school] = taken.get(school, 0) + 1
                capped.append(item)
        rows = capped
    return _round_robin(rows)[:cap]


MIN_TOKEN_DELAY_SEC = 0.5
BUSY_BACKOFF_SEC = 30
BUSY_STATUSES = {429, 500, 502, 503, 504}


def server_busy(error) -> bool:
    """429/5xx or a dropped connection: the school's server is struggling, so the run slows down."""
    response = getattr(error, "response", None)
    status = getattr(response, "status_code", None)
    return status in BUSY_STATUSES or isinstance(error, (requests.ConnectionError, requests.Timeout))


def main():
    mode = str(os.environ.get("BACKFILL_MODE", "detail")).strip().lower() or "detail"
    if mode not in {"detail", "ocr", "tokens"}:
        raise RuntimeError(f"unsupported BACKFILL_MODE={mode}")
    ocr_mode = mode == "ocr"
    token_mode = mode == "tokens"
    cap_default = "8" if ocr_mode else "10"
    # The manual token backfill reads more pages in one run (still one at a time, request_delay_sec apart).
    cap = min(400 if token_mode else 12, max(1, int(os.environ.get("DETAIL_BACKFILL_CAP", cap_default))))
    delay = max(1.5, float(CONFIG.get("request_delay_sec", 1.5)))
    if token_mode:
        # 2026-12-10 使用者決定：手動的 token 補建輪流讀各校，每所學校很久才輪到一次，
        # 間隔縮短到 0.5 秒（仍一次一個請求）；伺服器回忙碌或錯誤時另外停 BUSY_BACKOFF_SEC。
        delay = max(MIN_TOKEN_DELAY_SEC, float(os.environ.get("TOKEN_REQUEST_DELAY_SEC", str(MIN_TOKEN_DELAY_SEC))))
    recent_doc = json.loads(DATA_PATH.read_text(encoding="utf-8"))
    archive_doc = json.loads(ARCHIVE_PATH.read_text(encoding="utf-8"))
    items = recent_doc.get("items", []) + archive_doc.get("items", [])
    summary_cap = min(100, max(1, int(os.environ.get("SUMMARY_BACKFILL_CAP", "100"))))
    summarized = backfill_existing_summaries(items, summary_cap)
    fetch_state = load_fetch_state()
    state_key = OCR_BACKFILL_STATE_KEY if ocr_mode else BACKFILL_STATE_KEY
    cursor_state = fetch_state.get(state_key, {})
    if token_mode:
        scope = str(os.environ.get("TOKEN_SCHOOLS", "qa")).strip().lower() or "qa"
        schools = token_schools(scope)
        per_school = max(0, int(os.environ.get("TOKEN_PER_SCHOOL_CAP", "0") or 0))
        if scope == "all" and not per_school:
            per_school = DEFAULT_ALL_SCHOOLS_PER_SCHOOL_CAP
        # Counts only: the public log never names a school other than 嘉中.
        print(f"TOKEN_SCOPE={scope} SCHOOLS={len(schools)} PER_SCHOOL_CAP={per_school or 'none'}")
    targets = (select_token_targets(items, cap, schools, per_school) if token_mode else
               select_ocr_targets(items, cap, cursor_state) if ocr_mode else select_targets(items, cap, cursor_state))

    session = requests.Session()
    session.headers.update({"User-Agent": UA, "Accept-Language": "zh-TW,zh;q=0.9"})
    attachment_cap = min(60 if token_mode else 6, max(0, int(os.environ.get("ATTACHMENT_PDF_CAP", "4"))))
    ocr_cap = min(2, max(0, int(os.environ.get("OCR_ATTACHMENT_CAP", "0"))))
    enable_ocr = os.environ.get("ENABLE_LOCAL_OCR", "").strip() == "1"
    if ocr_mode and (not enable_ocr or ocr_cap <= 0):
        raise RuntimeError("OCR backfill requires ENABLE_LOCAL_OCR=1 and OCR_ATTACHMENT_CAP>0")
    attachment_budget = {
        "remaining": attachment_cap,
        "ocr_enabled": enable_ocr,
        "ocr_remaining": ocr_cap,
    }
    fetched_at = datetime.now(TW_TZ).isoformat(timespec="seconds")
    # Public Actions logs: counts only, never a notice id, title or URL (other schools' data stays private).
    failures = {}

    for item in targets:
        try:
            response = session.get(item["url"], timeout=CONFIG["timeout_sec"])
            response.raise_for_status()
            html = decode_response(response)
            merge_title(item, extract_article_title(html), authoritative=True)
            snippet = extract_article_snippet(html, item.get("title", ""))
            if snippet:
                item["snippet"] = snippet
            choose_date(item, extract_article_date_result(html))
            write_detail_record(item, html, fetched_at, session=session,
                                attachment_budget=attachment_budget, request_delay_sec=delay)
            if is_mojibake(item.get("title", "")) or is_mojibake(item.get("snippet", "")):
                raise RuntimeError("decoded detail remains corrupted")
            if token_mode:
                item["tokens_tried"] = TOKEN_VERSION
        except Exception as error:
            record_detail_fetch_failure(item, error=error, now_iso=fetched_at)
            failures[type(error).__name__] = failures.get(type(error).__name__, 0) + 1
            if token_mode and server_busy(error):
                time.sleep(BUSY_BACKOFF_SEC)
        time.sleep(delay)
    if failures:
        print("[warn] detail backfill failed: " + ", ".join(
            f"{name}={count}" for name, count in sorted(failures.items())))

    atomic_write_text(DATA_PATH, json.dumps(recent_doc, ensure_ascii=False, indent=1))
    atomic_write_text(ARCHIVE_PATH, json.dumps(archive_doc, ensure_ascii=False, indent=1))
    build_school_shards(recent_doc, archive_doc, ROOT / "docs" / "data" / "schools")
    if not token_mode:
        save_cursor(fetch_state, targets[-1] if targets else None, state_key=state_key)
    metrics = _ocr_metrics(targets) if ocr_mode else None
    message = (
        f"DETAIL_BACKFILL_MODE={mode} PROCESSED={len(targets)} CAP={cap} "
        f"SUMMARY_BACKFILLED={summarized} "
        f"ATTACHMENT_REQUESTS_USED={attachment_cap - attachment_budget['remaining']}"
    )
    if metrics is not None:
        message += (
            f" OCR_BUDGET_USED={ocr_cap - attachment_budget['ocr_remaining']}"
            f" OCR_ATTEMPTED={metrics['attempted']} OCR_ACCEPTED={metrics['accepted']}"
            f" OCR_INSUFFICIENT_VISIBLE={metrics['insufficient_visible']}"
            f" OCR_LOW_CONFIDENCE={metrics['low_confidence']} OCR_UNAVAILABLE={metrics['unavailable']}"
        )
    print(message)
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
