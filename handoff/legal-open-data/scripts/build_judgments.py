# -*- coding: utf-8 -*-
"""司法院裁判書開放資料（每月壓縮檔解開後的 JSON）→ 清掉個資的 JSONL，附上判決的基本資料。

兩種挑法（--preset）：
  general             刑事、民事、行政都收，每類各收到 --per-type 筆為止（預設），
                      最高法院、最高行政法院、大法庭裁定排前面（加 --supreme-only 就只收這些）
  student_discipline  只收學生懲處相關（學校＋懲處關鍵字都出現）

用法（Dot 先用 7-Zip 把每月 .rar 解到自己的空資料夾，例如 raw/judgments/202511/）：
  python -I scripts/build_judgments.py --in raw/judgments --out out/ --preset general --per-type 3000
  python -I scripts/build_judgments.py --in raw/judgments --out out/ --preset student_discipline
  加 --delete-list raw/應刪除裁判書清單.xxx：清單上的判決一律不收（司法院要求要配合這份清單）

每筆欄位：id, jid, court_code, court_level, case_type, year, case_word, case_no, date,
  cause（案由）, grand_chamber, main_text（主文）, outcome（從主文猜的結果，猜不到是 unknown）,
  text（全文，已去個資）, license, attribution, copyright_basis, pii_counts
"""
import argparse
import heapq
import json
import os
import re
import sys

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from legal_common import (COPYRIGHT_BASIS, DATASETS, LICENSE_NAME, LICENSE_URL,  # noqa: E402
                          JsonlWriter, clean_text)
from scrub_pii import residual, scrub  # noqa: E402

SCHOOL_RE = re.compile(r"學生|學校|高級中學|高中|高職|國中|國民中學|國小|大學|學院|學籍")
DISCIPLINE_RE = re.compile(r"懲處|退學|記過|大過|小過|警告處分|開除學籍|勒令休學|休學處分|獎懲|"
                           r"輔導與管教|管教|申訴評議|學生申訴|霸凌|留校察看|定期察看|移送輔導")

# JID 第一段是法院代碼：前三碼是法院，最後一碼是類別（V 民事、M 刑事、A 行政）。
# 這是依代碼慣例的推測，報告會列出所有遇到的代碼，請人工看一眼。
TYPE_BY_SUFFIX = {"V": "民事", "M": "刑事", "A": "行政"}
SUPREME_PREFIX = ("TPS", "TPA")  # 最高法院 TPSV/TPSM、最高行政法院 TPAA


def court_info(code):
    code = (code or "").upper()
    ctype = TYPE_BY_SUFFIX.get(code[-1:], "其他") if code else "其他"
    if code.startswith(SUPREME_PREFIX):
        level = "最高"
    elif len(code) >= 3 and code[2] == "H":
        level = "高等"
    elif code.endswith("BA"):
        level = "高等行政"
    else:
        level = "其他"
    return ctype, level


def split_main(full):
    """抓「主文」段落：從「主文」到「事實」「理由」「事實及理由」之前。"""
    m = re.search(r"主[\s　]*文[\s　]*\n(.*?)(?=\n[\s　]*(?:事[\s　]*實|理[\s　]*由|犯罪事實))", full, re.S)
    return clean_text(m.group(1))[:2000] if m else ""


OUTCOME_RULES = [
    ("駁回", re.compile(r"(上訴|抗告|再審之訴|原告之訴|聲請|訴願)[^。\n]{0,12}駁回")),
    ("廢棄或撤銷", re.compile(r"廢棄|撤銷")),
    ("有罪", re.compile(r"處有期徒刑|處拘役|科罰金|處無期徒刑|處死刑")),
    ("無罪", re.compile(r"無罪")),
    ("免訴或不受理", re.compile(r"免訴|不受理")),
    ("給付或確認", re.compile(r"應給付|應連帶給付|確認")),
]


def guess_outcome(main_text):
    hits = [name for name, rx in OUTCOME_RULES if rx.search(main_text or "")]
    return hits or ["unknown"]


def iter_json_files(folder):
    for root, _, files in os.walk(folder):
        for fn in sorted(files):
            if fn.lower().endswith(".json"):
                yield os.path.join(root, fn)


def load_one(path):
    if os.path.getsize(path) > 20 * 1024 * 1024:
        return None
    with open(path, "rb") as f:
        data = f.read()
    try:
        obj = json.loads(data.decode("utf-8-sig"))
    except (UnicodeDecodeError, json.JSONDecodeError):
        return None
    return obj if isinstance(obj, dict) and obj.get("JFULL") else None


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--in", dest="inp", required=True, help="解壓後的裁判書資料夾（可放好幾個月）")
    ap.add_argument("--out", default="out")
    ap.add_argument("--preset", choices=["general", "student_discipline"], default="general")
    ap.add_argument("--per-type", type=int, default=3000, help="general：刑事／民事／行政各收幾筆")
    ap.add_argument("--max", type=int, default=500, help="student_discipline：最多收幾筆")
    ap.add_argument("--supreme-only", action="store_true", help="只收最高法院、最高行政法院")
    ap.add_argument("--min-chars", type=int, default=300, help="全文太短（例如只有裁定一行）就跳過")
    ap.add_argument("--delete-list", help="司法院應刪除裁判書清單檔（任何文字格式）")
    args = ap.parse_args()

    delete_txt = None
    if args.delete_list:
        with open(args.delete_list, "rb") as f:
            delete_txt = f.read().decode("utf-8-sig", "replace")

    name = "judgments_%s.jsonl" % args.preset
    os.makedirs(args.out, exist_ok=True)
    rep = {"preset": args.preset, "scanned": 0, "unreadable": 0, "too_short": 0, "matched": 0,
           "deleted_by_list": 0, "residual_dropped": 0, "kept": 0, "by_type": {}, "by_court": {},
           "by_outcome": {}, "grand_chamber": 0, "scrub_totals": {},
           "delete_list_used": bool(delete_txt)}
    ds = DATASETS["judicial_judgment"]

    # general：每類用一個小堆，最高法院／大法庭優先，其次日期新的
    buckets = {"民事": [], "刑事": [], "行政": [], "其他": []}
    kept_list = []
    seq = 0
    for path in iter_json_files(args.inp):
        rep["scanned"] += 1
        obj = load_one(path)
        if obj is None:
            rep["unreadable"] += 1
            continue
        jid = str(obj.get("JID", "")).strip()
        title = clean_text(obj.get("JTITLE"))
        full = clean_text(obj.get("JFULL"))
        if len(full) < args.min_chars:
            rep["too_short"] += 1
            continue
        code = jid.split(",")[0].upper() if jid else ""
        ctype, level = court_info(code)
        if args.supreme_only and level != "最高":
            continue
        if args.preset == "student_discipline":
            head = title + "\n" + full[:4000]
            if not (SCHOOL_RE.search(head) and DISCIPLINE_RE.search(head)):
                continue
        rep["matched"] += 1
        if delete_txt and jid and jid in delete_txt:
            rep["deleted_by_list"] += 1
            continue
        case_word = str(obj.get("JCASE", ""))
        grand = "大" in case_word
        prio = (2 if grand else 0) + (1 if level == "最高" else 0)
        date = str(obj.get("JDATE", ""))
        item = {"obj": obj, "jid": jid, "title": title, "full": full, "code": code,
                "ctype": ctype, "level": level, "grand": grand, "date": date, "case_word": case_word}
        seq += 1
        if args.preset == "general":
            b = buckets[ctype]
            key = (prio, date, seq)
            if len(b) < args.per_type:
                heapq.heappush(b, (key, item))
            elif key > b[0][0]:
                heapq.heapreplace(b, (key, item))
        else:
            kept_list.append(item)
            if len(kept_list) >= args.max * 2:  # 留一些餘量給清不乾淨被丟掉的
                break

    if args.preset == "general":
        items = [it for b in buckets.values() for _, it in sorted(b, key=lambda x: x[0], reverse=True)]
    else:
        items = kept_list

    w = JsonlWriter(os.path.join(args.out, name))
    for it in items:
        if args.preset == "student_discipline" and rep["kept"] >= args.max:
            break
        text, st = scrub(it["full"])
        cause, st2 = scrub(it["title"])
        if residual(text):
            rep["residual_dropped"] += 1
            continue
        for k in st:
            rep["scrub_totals"][k] = rep["scrub_totals"].get(k, 0) + st[k] + st2[k]
        main_text = split_main(text)
        outcome = guess_outcome(main_text)
        o = it["obj"]
        rec = {
            "id": "judgment:" + it["jid"], "source": "judicial_judgment", "dataset": ds["name"],
            "jid": it["jid"], "court_code": it["code"], "court_level": it["level"],
            "case_type": it["ctype"], "year": str(o.get("JYEAR", "")), "case_word": it["case_word"],
            "case_no": str(o.get("JNO", "")), "date": it["date"], "cause": cause,
            "grand_chamber": it["grand"], "main_text": main_text, "outcome": outcome, "text": text,
            "license": LICENSE_NAME, "license_url": LICENSE_URL, "attribution": ds["attribution"],
            "copyright_basis": COPYRIGHT_BASIS, "pii_scrubbed": True, "pii_counts": st,
        }
        w.write(rec)
        rep["kept"] += 1
        rep["by_type"][it["ctype"]] = rep["by_type"].get(it["ctype"], 0) + 1
        rep["by_court"][it["code"]] = rep["by_court"].get(it["code"], 0) + 1
        for oc in outcome:
            rep["by_outcome"][oc] = rep["by_outcome"].get(oc, 0) + 1
        rep["grand_chamber"] += 1 if it["grand"] else 0
    w.close()
    rep["delete_list_note"] = ("有用應刪除清單" if delete_txt else
                               "沒給 --delete-list：送去訓練前請補上司法院的應刪除裁判書清單再跑一次")
    with open(os.path.join(args.out, name.replace(".jsonl", "_report.json")), "w", encoding="utf-8") as f:
        json.dump(rep, f, ensure_ascii=False, indent=1)
    print(json.dumps({k: rep[k] for k in ("scanned", "matched", "deleted_by_list", "residual_dropped",
                                          "kept", "by_type", "grand_chamber")}, ensure_ascii=False, indent=1))


if __name__ == "__main__":
    main()
