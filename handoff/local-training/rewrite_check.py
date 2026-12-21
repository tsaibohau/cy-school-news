#!/usr/bin/env python3
"""檢查改寫有沒有掉資料或多出資料。

老師模型的改寫要先過這關才能當訓練資料；學生模型的輸出也用同一套評測。
網站上真的要用學生模型時，也應該用同樣的檢查，沒過就退回卡片原文。

檢查項目：
  missing_numbers   原文的數字（電話、分機、日期、時間、金額、學分數……）改寫裡沒有
  extra_numbers     改寫裡出現原文沒有的數字
  missing_offices   原文提到的處室，改寫裡一個名字都沒有（全名或簡稱都算）
  extra_offices     改寫提到資料庫裡別的處室
  not_chinese       改寫幾乎沒有中文
  too_short / too_long  長度和原文差太多
  simplified        出現常見簡體字（只是提醒，不算失敗）

CLI：
  python rewrite_check.py --db cysh.json --in out/teacher_pairs.jsonl [--input-field input --output-field output]
"""
from __future__ import annotations

import argparse
import json
import re
import sys
import unicodedata
from collections import Counter
from pathlib import Path

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE))
import lt_common as C  # noqa: E402

CN_DIGIT = {"零": 0, "〇": 0, "一": 1, "二": 2, "兩": 2, "三": 3, "四": 4, "五": 5,
            "六": 6, "七": 7, "八": 8, "九": 9}
NUM = re.compile(r"\d+(?:[-.:：/]\d+)*")
SIMPLIFIED = set("们这说时会问请发经还从为处级学务长场则专业东动当总觉报电话课")


def norm(s: str) -> str:
    return unicodedata.normalize("NFKC", s or "")


def cn_small_to_int(tok: str):
    """一到九十九的中文數字轉阿拉伯數字（「兩週」「十二點」這類）。"""
    if not tok:
        return None
    if tok == "十":
        return 10
    if "十" in tok:
        a, _, b = tok.partition("十")
        tens = CN_DIGIT.get(a, 1) if a else 1
        ones = CN_DIGIT.get(b, 0) if b else 0
        if (a and a not in CN_DIGIT) or (b and b not in CN_DIGIT):
            return None
        return tens * 10 + ones
    if len(tok) == 1 and tok in CN_DIGIT:
        return CN_DIGIT[tok]
    return None


def number_set(text: str) -> set:
    t = norm(text)
    s = set()
    for m in NUM.finditer(t):
        tok = m.group(0).replace("：", ":")
        s.add(tok)
        for part in re.split(r"[-.:/]", tok):
            if part:
                s.add(part.lstrip("0") or "0")
    for m in re.finditer(r"[零〇一二兩三四五六七八九十]{1,3}", t):
        v = cn_small_to_int(m.group(0))
        if v is not None:
            s.add(str(v))
    # 電話號碼拿掉連字號也算同一個
    for m in re.finditer(r"\d{2,4}-\d{5,8}", t):
        s.add(m.group(0).replace("-", ""))
    return s


def strict_numbers(text: str) -> set:
    """原文裡「一定要保留」的數字：阿拉伯數字寫的那些（整串）。"""
    t = norm(text)
    return {m.group(0).replace("：", ":") for m in NUM.finditer(t)}


def office_names(db: dict) -> dict:
    out = {}
    for o in db.get("offices", []):
        out[o["id"]] = C.office_short_names(o)
    return out


def check(src: str, out: str, db: dict | None = None, card_offices: list | None = None) -> dict:
    src_n, out_n = norm(src), norm(out)
    issues = []
    out_nums = number_set(out_n)
    missing = []
    for tok in sorted(strict_numbers(src_n)):
        if tok in out_nums or tok.replace("-", "") in out_nums:
            continue
        parts = [p.lstrip("0") or "0" for p in re.split(r"[-.:/]", tok) if p]
        if len(parts) > 1 and all(p in out_nums for p in parts):
            continue
        missing.append(tok)
    if missing:
        issues.append(("missing_numbers", missing))
    src_nums = number_set(src_n)
    extra = [t for t in sorted(strict_numbers(out_n))
             if t not in src_nums and t.replace("-", "") not in src_nums
             and not all((p.lstrip("0") or "0") in src_nums for p in re.split(r"[-.:/]", t) if p)]
    # 「1. 2. 3.」這種步驟編號不算多出來的數字
    extra = [t for t in extra if not re.search(rf"(?m)^\s*{re.escape(t)}[.、)）]", out_n)]
    if extra:
        issues.append(("extra_numbers", extra))
    if db is not None:
        names = office_names(db)
        body = "\n".join(l for l in src_n.splitlines() if not l.startswith(("處室：", "處室:")))
        if card_offices:
            # 只要求答案本文裡提到的處室要留著；「處室：」那幾行是參考，可以不提
            miss_off = [oid for oid in card_offices
                        if oid in names and not any(n in out_n for n in names[oid])
                        and any(n in body for n in names[oid])]
            if miss_off:
                issues.append(("missing_offices", miss_off))
        mentioned_src = {oid for oid, ns in names.items() if any(n in src_n for n in ns)}
        extra_off = [oid for oid, ns in names.items()
                     if oid not in mentioned_src and any(len(n) >= 3 and n in out_n for n in ns)]
        if extra_off:
            issues.append(("extra_offices", extra_off))
    cjk = len(C.CJK.findall(out_n))
    if cjk < max(4, 0.3 * len(out_n)):
        issues.append(("not_chinese", cjk))
    body_len = len(re.sub(r"^.*?[：:]", "", src_n, flags=re.M))
    if len(out_n) < 0.25 * body_len:
        issues.append(("too_short", len(out_n)))
    if len(out_n) > 2.5 * body_len + 80:
        issues.append(("too_long", len(out_n)))
    warn = [ch for ch in set(out_n) if ch in SIMPLIFIED]
    return {"ok": not issues, "issues": [{"kind": k, "detail": d} for k, d in issues],
            "warnings": ({"simplified": sorted(warn)} if warn else {})}


def main():
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--db", required=True)
    ap.add_argument("--in", dest="inp", required=True)
    ap.add_argument("--input-field", default="input")
    ap.add_argument("--output-field", default="output")
    ap.add_argument("--show", type=int, default=5, help="印出幾個沒過的例子")
    args = ap.parse_args()
    db = C.load_db(args.db)
    cards = {c["id"]: c for c in db["intents"]}
    rows = C.read_jsonl(args.inp)
    kinds, bad = Counter(), []
    for r in rows:
        offs = (cards.get(r.get("card_id")) or {}).get("offices")
        res = check(r[args.input_field], r[args.output_field], db, offs)
        if not res["ok"]:
            bad.append((r, res))
            for i in res["issues"]:
                kinds[i["kind"]] += 1
    n = len(rows)
    print(json.dumps({"rows": n, "passed": n - len(bad), "pass_rate": round((n - len(bad)) / n, 4) if n else None,
                      "failures_by_kind": dict(kinds)}, ensure_ascii=False, indent=1))
    for r, res in bad[: args.show]:
        print("---", r.get("card_id"), json.dumps(res["issues"], ensure_ascii=False))
        print(r[args.output_field][:200])


if __name__ == "__main__":
    main()
