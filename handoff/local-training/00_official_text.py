#!/usr/bin/env python3
"""第零步：從學校官方的學生手冊 PDF 重建「逐字原文」，給 --source official 用。

為什麼要這一步（Dot 2026-12-22 00:10 發現）：卡片檔的資訊條（facts[].text）是整理過的摘要，
不是官方原文，不能當「只讀原文」的來源。公開 repo 裡也沒有原文：爬蟲把手冊各章的原文
存成會員限定的 detail 檔，不放公開輸出。所以這裡直接用 repo 的爬蟲程式
（scraper/school_handbook.py 的 pdf_pages、split_chapters、chapter_records），
從學校網站下載官方 PDF、切章，寫成本機的 official/<章 id>.json。

怎麼核對是不是原文：
- 每章都記下 PDF 的官方網址、檔名、sha256、頁碼範圍。
- 公開 repo 的 docs/data/school-info/cysh.json 有網站當初切章時每章文字的雜湊
  （handbook.items[].detail_revision = sha256(附件檔名 + 換行 + 章節文字)）。
  重建出來的雜湊一樣 → revision_match=true，代表和網站用的文字一字不差。
  pypdf 版本不同可能抽出的空白不一樣，雜湊就會不同；那時文字仍然直接來自官方 PDF，
  manifest 會列出哪幾章對不上，Dot 可以抽幾章和 PDF 原頁比對。

只處理學生手冊（118 張可改寫的卡裡有 79 張引用手冊）。學校網頁（cysh-info-*）的原文還沒做。

用法：
  # 自己下載：從學校網站「學生手冊」頁下載完整版 PDF 後
  python 00_official_text.py --repo cy-school-news --pdf 115學年度學生手冊完整版1150901更新.pdf
  # 讓腳本下載（只連 www.cysh.cy.edu.tw）
  python 00_official_text.py --repo cy-school-news --fetch
輸出：official/（不要 commit 進 repo；手冊原文在網站上是會員限定）
"""
from __future__ import annotations

import argparse
import hashlib
import json
import sys
import urllib.request
from pathlib import Path
from urllib.parse import urlparse

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE))
import lt_common as C  # noqa: E402

OFFICIAL_HOST = "www.cysh.cy.edu.tw"
UA = "Mozilla/5.0 (cy-school-news local-training; official handbook fetch)"


def fetch_bytes(url: str) -> bytes:
    host = urlparse(url).hostname or ""
    if host != OFFICIAL_HOST:
        sys.exit(f"只從學校官方網站下載，拒絕 {host}")
    req = urllib.request.Request(url, headers={"User-Agent": UA})
    with urllib.request.urlopen(req, timeout=60) as resp:
        return resp.read()


def main():
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--repo", required=True, help="cy-school-news 的本機 clone")
    src = ap.add_mutually_exclusive_group(required=True)
    src.add_argument("--pdf", help="自己從學校網站下載的學生手冊完整版 PDF")
    src.add_argument("--fetch", action="store_true", help="從學校網站的學生手冊頁下載最新版")
    src.add_argument("--pages-json", help="試跑用：一個 JSON 陣列，每個元素是一頁文字（不是官方資料）")
    ap.add_argument("--school-info", help="預設 <repo>/docs/data/school-info/cysh.json")
    ap.add_argument("--out", default=str(HERE / "official"))
    args = ap.parse_args()

    repo = Path(args.repo).resolve()
    sys.path.insert(0, str(repo / "scraper"))
    try:
        import school_handbook as H  # repo 的爬蟲程式
    except ImportError as e:
        sys.exit(f"讀不到 {repo}/scraper/school_handbook.py：{e}")
    info = json.load(open(args.school_info or repo / "docs/data/school-info/cysh.json", encoding="utf-8"))
    hb = info.get("handbook") or {}
    expected = {i["id"]: i.get("detail_revision") for i in hb.get("items", [])}

    synthetic = False
    if args.pages_json:
        pages = json.load(open(args.pages_json, encoding="utf-8"))
        pdf_bytes = json.dumps(pages, ensure_ascii=False).encode("utf-8")
        handbook = {"title": hb.get("title", "100學年度學生手冊（虛構）"), "url": hb.get("url", ""), "article_id": 0}
        attachment = {"name": hb.get("file", "synthetic.pdf"), "url": "", "published": ""}
        synthetic = True
    else:
        if args.fetch:
            cfg = H.HANDBOOKS["cysh"]
            list_html = fetch_bytes(cfg["list_url"]).decode("utf-8", "replace")
            handbook = H.latest_handbook(list_html, cfg["list_url"], cfg["unit"])
            if not handbook:
                sys.exit("學校網站的學生手冊頁找不到手冊文章")
            attachment = H.handbook_attachment(fetch_bytes(handbook["url"]).decode("utf-8", "replace"),
                                               handbook["url"])
            if not attachment:
                sys.exit("手冊文章裡找不到 PDF 附件")
            pdf_bytes = fetch_bytes(attachment["url"])
        else:
            pdf_bytes = Path(args.pdf).read_bytes()
            handbook = {"title": hb.get("title", ""), "url": hb.get("url", ""), "article_id": 0}
            attachment = {"name": hb.get("file") or Path(args.pdf).name, "url": "",
                          "published": hb.get("published", "")}
            if Path(args.pdf).name != attachment["name"]:
                print(f"提醒：檔名 {Path(args.pdf).name} 和網站記錄的 {attachment['name']} 不同；"
                      "雜湊用網站記錄的檔名算。", file=sys.stderr)
        pages = H.pdf_pages(pdf_bytes)
    try:
        import pypdf  # type: ignore
        pypdf_version = pypdf.__version__
    except ImportError:
        pypdf_version = None

    records = H.chapter_records("cysh", "嘉中", handbook, attachment, H.split_chapters(pages))
    if not records:
        sys.exit("切不出章節；PDF 可能不是學生手冊完整版")
    out = Path(args.out)
    out.mkdir(parents=True, exist_ok=True)
    pdf_sha = hashlib.sha256(pdf_bytes).hexdigest()
    rows = []
    for item, detail in records:
        att = detail["attachments"][0]
        exp = expected.get(item["id"])
        rec = {"id": item["id"], "title": item["title"], "kind": "school_handbook",
               "source_url": handbook.get("url"), "pdf_url": attachment.get("url"),
               "pdf_file": attachment["name"], "pdf_sha256": pdf_sha, "page_range": att["page_range"],
               "text": att["embedded_text"], "revision": item["detail_revision"],
               "expected_revision": exp, "revision_match": bool(exp) and exp == item["detail_revision"],
               "extracted_with": {"pypdf": pypdf_version, "parser": detail.get("parser_version")},
               "synthetic": synthetic, "built_at": C.now_iso()}
        (out / f"{item['id']}.json").write_text(json.dumps(rec, ensure_ascii=False, indent=1), encoding="utf-8")
        rows.append(rec)
    manifest = {"pdf_file": attachment["name"], "pdf_sha256": pdf_sha, "source_url": handbook.get("url"),
                "chapters": len(rows), "revision_match": sum(r["revision_match"] for r in rows),
                "mismatch": [r["id"] for r in rows if not r["revision_match"]],
                "missing_vs_site": sorted(set(expected) - {r["id"] for r in rows}),
                "pypdf": pypdf_version, "synthetic": synthetic, "built_at": C.now_iso()}
    (out / "manifest.json").write_text(json.dumps(manifest, ensure_ascii=False, indent=1), encoding="utf-8")
    print(json.dumps({k: manifest[k] for k in ("chapters", "revision_match", "mismatch", "missing_vs_site",
                                               "pypdf", "synthetic")}, ensure_ascii=False))


if __name__ == "__main__":
    main()
