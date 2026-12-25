# -*- coding: utf-8 -*-
"""把法務部「中文法規」開放資料（法律、命令）轉成一條一筆的 JSONL。

用法（在 Dot 的電腦上，下載好的檔案放在自己的空資料夾）：
  python -I scripts/build_laws.py --law raw/ChLaw.zip --order raw/ChOrder.zip --out out/
  python -I scripts/build_laws.py --inspect raw/ChLaw.zip     # 只看檔案結構，不轉換

輸出：
  out/laws_all.jsonl         全部法律＋命令，一條條文一筆
  out/laws_education.jsonl   教育／學生權益子集
  out/laws_core.jsonl        lists/core_laws.txt 指定的法規
  out/laws_report.json       數量、找不到的核心法規、來源檔 sha256
只用 Python 標準函式庫。
"""
import argparse
import io
import json
import os
import re
import sys
import zipfile
import xml.etree.ElementTree as ET

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from legal_common import (COPYRIGHT_BASIS, DATASETS, LICENSE_NAME, LICENSE_URL,  # noqa: E402
                          JsonlWriter, check_zip, clean_text, sha256_file)

HERE = os.path.dirname(os.path.abspath(__file__))
LISTS = os.path.join(os.path.dirname(HERE), "lists")

# 中文 XML 標籤與英文 JSON 欄位的對照（兩種格式都吃）
LAW_FIELDS = {
    "法規性質": "law_level", "LawLevel": "law_level",
    "法規名稱": "law_name", "LawName": "law_name",
    "法規網址": "url", "LawURL": "url",
    "法規類別": "category", "LawCategory": "category",
    "最新異動日期": "modified_date", "LawModifiedDate": "modified_date",
    "生效日期": "effective_date", "LawEffectiveDate": "effective_date",
    "生效內容": "effective_note", "LawEffectiveNote": "effective_note",
    "廢止註記": "abandon_note", "LawAbandonNote": "abandon_note",
    "沿革內容": "history", "LawHistories": "history",
    "前言": "foreword", "LawForeword": "foreword",
}
ARTICLE_NO_TAGS = {"條號", "條文號", "ArticleNo"}
ARTICLE_TEXT_TAGS = {"條文內容", "ArticleContent"}
CHAPTER_TAGS = {"編章節"}


def read_list(name):
    out = []
    with open(os.path.join(LISTS, name), encoding="utf-8") as f:
        for line in f:
            line = line.strip()
            if line and not line.startswith("#"):
                out.append(line)
    return out


def pcode_of(url):
    m = re.search(r"[Pp][Cc]ode=([A-Za-z0-9]+)", url or "")
    return m.group(1) if m else ""


def iter_members(path):
    """回傳 (成員名稱, bytes)。支援 .zip / .xml / .json。"""
    if zipfile.is_zipfile(path):
        names = check_zip(path)
        with zipfile.ZipFile(path) as z:
            for n in names:
                low = n.lower()
                if low.endswith(".xml") or low.endswith(".json"):
                    yield n, z.read(n)
    else:
        with open(path, "rb") as f:
            yield os.path.basename(path), f.read()


def guard_xml(data):
    head = data[:200000]
    if b"<!ENTITY" in head or b"<!DOCTYPE" in head:
        raise ValueError("XML 含 DOCTYPE/ENTITY，為安全起見停止，請回報")


def laws_from_xml(data):
    guard_xml(data)
    root = ET.parse(io.BytesIO(data)).getroot()
    for el in root.iter():
        names = [c for c in el if c.tag in ("法規名稱",)]
        if not names:
            continue
        law = {}
        articles = []
        chapter = ""
        pending_no = None
        direct = set(id(c) for c in el)
        for d in el.iter():
            if d is el:
                continue
            tag = d.tag
            text = clean_text("".join(d.itertext()) if len(d) else d.text)
            if tag in LAW_FIELDS and id(d) in direct:
                law[LAW_FIELDS[tag]] = text
            elif tag in CHAPTER_TAGS:
                chapter = text
            elif tag in ARTICLE_NO_TAGS:
                pending_no = text
            elif tag in ARTICLE_TEXT_TAGS:
                articles.append({"article_no": pending_no or "", "chapter": chapter, "text": text})
                pending_no = None
        yield law, articles


def laws_from_json(data):
    obj = json.loads(data.decode("utf-8-sig"))
    laws = obj.get("Laws") if isinstance(obj, dict) else obj
    if not isinstance(laws, list):
        raise ValueError("JSON 結構不認得，請用 --inspect 看一下")
    for item in laws:
        law = {}
        for k, v in item.items():
            if k in LAW_FIELDS:
                law[LAW_FIELDS[k]] = clean_text(v if isinstance(v, str) else json.dumps(v, ensure_ascii=False))
        articles = []
        chapter = ""
        for a in item.get("LawArticles") or []:
            t = a.get("ArticleType", "A")
            if t == "C":
                chapter = clean_text(a.get("ArticleContent"))
            else:
                articles.append({"article_no": clean_text(a.get("ArticleNo")), "chapter": chapter,
                                 "text": clean_text(a.get("ArticleContent"))})
        yield law, articles


def iter_laws(path):
    for name, data in iter_members(path):
        if name.lower().endswith(".json"):
            yield from laws_from_json(data)
        else:
            yield from laws_from_xml(data)


def inspect(path):
    for name, data in iter_members(path):
        print("== 成員：%s（%d bytes）" % (name, len(data)))
        print(data[:3000].decode("utf-8", "replace"))
        print("...")
        break


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--law", help="法律資料檔（zip/xml/json）")
    ap.add_argument("--order", help="命令資料檔（zip/xml/json）")
    ap.add_argument("--out", default="out")
    ap.add_argument("--inspect", help="只印出檔案開頭結構")
    ap.add_argument("--keep-abolished", action="store_true", help="保留已廢止法規（預設丟掉）")
    args = ap.parse_args()
    if args.inspect:
        inspect(args.inspect)
        return
    if not (args.law or args.order):
        ap.error("至少給 --law 或 --order")

    core = read_list("core_laws.txt")
    edu_kw = read_list("education_keywords.txt")
    os.makedirs(args.out, exist_ok=True)
    w_all = JsonlWriter(os.path.join(args.out, "laws_all.jsonl"))
    w_edu = JsonlWriter(os.path.join(args.out, "laws_education.jsonl"))
    w_core = JsonlWriter(os.path.join(args.out, "laws_core.jsonl"))
    report = {"sources": {}, "laws": 0, "laws_skipped_abolished": 0, "articles": 0,
              "education_laws": [], "core_found": [], "core_missing": [], "empty_article_no": 0}
    seen_core = set()
    edu_names = set()

    for key, path in (("moj_law", args.law), ("moj_order", args.order)):
        if not path:
            continue
        ds = DATASETS[key]
        report["sources"][key] = {"file": os.path.basename(path), "sha256": sha256_file(path),
                                  "page": ds["page"], "download": ds["download"]}
        for law, articles in iter_laws(path):
            name = law.get("law_name", "")
            if not name:
                continue
            abolished = bool(law.get("abandon_note"))
            if abolished and not args.keep_abolished:
                report["laws_skipped_abolished"] += 1
                continue
            report["laws"] += 1
            is_core = name in core
            is_edu = any(k in name for k in edu_kw) or "教育部" in law.get("category", "")
            if is_core:
                seen_core.add(name)
            if is_edu:
                edu_names.add(name)
            base = {
                "source": key, "dataset": ds["name"], "law_name": name,
                "law_level": law.get("law_level", ""), "category": law.get("category", ""),
                "pcode": pcode_of(law.get("url", "")), "modified_date": law.get("modified_date", ""),
                "effective_date": law.get("effective_date", ""), "abolished": abolished,
                "url": law.get("url", ""), "license": LICENSE_NAME, "license_url": LICENSE_URL,
                "attribution": ds["attribution"], "copyright_basis": COPYRIGHT_BASIS,
                "subset": [s for s, on in (("core", is_core), ("education", is_edu)) if on],
            }
            rows = []
            if law.get("foreword"):
                rows.append({"article_no": "前言", "chapter": "", "text": law["foreword"]})
            rows.extend(articles)
            for a in rows:
                if not a["text"]:
                    continue
                if not a["article_no"]:
                    report["empty_article_no"] += 1
                rec = dict(base)
                rec.update({"id": "%s:%s:%s" % (key, base["pcode"] or name, a["article_no"]),
                            "article_no": a["article_no"], "chapter": a["chapter"], "text": a["text"]})
                w_all.write(rec)
                report["articles"] += 1
                if is_edu:
                    w_edu.write(rec)
                if is_core:
                    w_core.write(rec)
    for w in (w_all, w_edu, w_core):
        w.close()
    report["core_found"] = sorted(seen_core)
    report["core_missing"] = [n for n in core if n not in seen_core]
    report["education_laws"] = sorted(edu_names)
    report["counts"] = {"laws_all.jsonl": w_all.count, "laws_education.jsonl": w_edu.count,
                        "laws_core.jsonl": w_core.count}
    with open(os.path.join(args.out, "laws_report.json"), "w", encoding="utf-8") as f:
        json.dump(report, f, ensure_ascii=False, indent=1)
    print(json.dumps({k: report[k] for k in ("laws", "articles", "core_missing", "counts",
                                             "empty_article_no", "laws_skipped_abolished")},
                     ensure_ascii=False, indent=1))
    if report["laws"] == 0:
        print("一部法規都沒讀到：格式可能變了，請跑 --inspect 並回報 Claude", file=sys.stderr)
        sys.exit(2)


if __name__ == "__main__":
    main()
