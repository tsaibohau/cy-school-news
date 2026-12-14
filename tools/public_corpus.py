"""蒐集不受著作權保護的公開語料：全國法規與十二年國教課程綱要。

只收著作權法第 9 條明定不得為著作權標的的「法律、命令、公文」：
- 全國法規資料庫的現行法規（法律與命令）。這裡用 kong0107/mojLawSplitJSON 的整理版，
  它是全國法規資料庫的原樣轉檔，只換格式；已廢止的法規跳過。
- 國家教育研究院發布的十二年國教課程綱要：總綱、各領域課綱、進修部課程實施規範，
  每一份都由教育部以「令」發布。
  同一個網站上的教師手冊、教學案例、學校課程計畫是研究院或學校的著作，不收。

語料不進 repo（法規約 1 億位元組），用這支腳本隨時重新產生：
    python tools/public_corpus.py --out ~/.cache/cy-corpus

輸出：
- laws.jsonl：每行一條條文 {pcode, law, kind, category, updated, chapter, article, text}
- syllabus.json：[{doc, url, lines}]，課綱逐段文字
- manifest.json：來源、資料日期、筆數
"""

import argparse
import html
import json
import re
import subprocess
import sys
import urllib.parse
import zipfile
from collections import defaultdict
from pathlib import Path

LAW_REPO = "https://github.com/kong0107/mojLawSplitJSON.git"
NAER = "https://www.naer.edu.tw"
SYLLABUS_PAGE = NAER + "/PageSyllabus?fid=52"
# 分頁：176 總綱、177 領域／科目課綱、178 其他類型課綱暨實施規範（第一頁是進修部）
SYLLABUS_TABS = (176, 177, 178)
# 同一個資料夾放了兩份課綱、只靠「挑最新一份」會漏掉的檔案
EXTRA_SYLLABUS = (
    "/upload/1/16/doc/812/十二年國民基本教育課程綱要國民中學暨普通型高級中等學校語文領域－第二外國語文.odt",
)


def run(cmd, **kw):
    return subprocess.run(cmd, check=True, capture_output=True, text=True, **kw).stdout


def fetch_law_repo(cache: Path) -> Path:
    repo = cache / "mojLawSplitJSON"
    if (repo / ".git").exists():
        run(["git", "-C", str(repo), "pull", "-q", "--depth", "1"])
    else:
        run(["git", "clone", "-q", "--depth", "1", "--filter=blob:none", "--sparse", LAW_REPO, str(repo)])
        run(["git", "-C", str(repo), "sparse-checkout", "set", "--no-cone", "/FalVMingLing/", "/index.json", "/README.md"])
    return repo


def build_laws(repo: Path, out: Path) -> dict:
    kept = abolished = articles = chars = 0
    with open(out / "laws.jsonl", "w", encoding="utf-8") as fh:
        for path in sorted((repo / "FalVMingLing").glob("*.json")):
            law = json.loads(path.read_text(encoding="utf-8"))
            name = law.get("法規名稱") or ""
            if law.get("廢止註記") or "廢止" in name[-6:]:
                abolished += 1
                continue
            kept += 1
            chapter = ""
            for item in law.get("法規內容") or []:
                if "編章節" in item:
                    chapter = re.sub(r"\s+", " ", item["編章節"]).strip()
                    continue
                text = re.sub(r"[ \t　]+", " ", (item.get("條文內容") or "").replace("\r", "")).strip()
                if not text:
                    continue
                articles += 1
                chars += len(text)
                fh.write(json.dumps({
                    "pcode": path.stem,
                    "law": name,
                    "kind": law.get("法規性質", ""),
                    "category": law.get("法規類別", ""),
                    "updated": law.get("最新異動日期", ""),
                    "chapter": chapter,
                    "article": (item.get("條號") or "").replace(" ", ""),
                    "text": text,
                }, ensure_ascii=False) + "\n")
    data_date = run(["git", "-C", str(repo), "log", "-1", "--format=%s"]).strip()
    return {"source": "全國法規資料庫（經 kong0107/mojLawSplitJSON）", "data": data_date,
            "laws": kept, "abolished_skipped": abolished, "articles": articles, "chars": chars}


def curl(url, *args):
    return subprocess.run(["curl", "-s", "-m", "120", *args, url], check=True, capture_output=True).stdout


def syllabus_links() -> list:
    """課綱頁用 POST 表單切換分頁，要帶 CodeIgniter 的 csrf cookie。"""
    head = subprocess.run(["curl", "-s", "-m", "60", "-D", "-", "-o", "/dev/null", SYLLABUS_PAGE],
                          check=True, capture_output=True, text=True).stdout
    cookies = "; ".join(re.findall(r"(csrf_cookie_name=[0-9a-f]+|ci_session=[0-9a-z]+)", head))
    token = re.search(r"csrf_cookie_name=([0-9a-f]+)", head).group(1)
    picks = []
    for tab in SYLLABUS_TABS:
        page = curl(SYLLABUS_PAGE, "-H", f"Cookie: {cookies}", "-e", SYLLABUS_PAGE, "-X", "POST",
                    "-d", f"csrf={token}&sid={tab}&tid=").decode("utf-8", "replace")
        folders = defaultdict(list)
        for href in re.findall(r"<a[^>]*href='(/upload[^']+)'", page):
            if "發布令" not in href:
                folders[href.rsplit("/", 1)[0]].append(href)
        for files in folders.values():
            pool = [f for f in files if f.endswith(".odt")] or files
            newest = [f for f in pool if "發布版" in f or "111學年度" in f] or pool
            picks.append(newest[0])
        if not folders:
            sys.exit(f"課綱分頁 {tab} 沒有任何檔案，網站格式可能改了")
    return picks + [p for p in EXTRA_SYLLABUS if p not in picks]


def odt_lines(raw: bytes) -> list:
    xml = zipfile.ZipFile(__import__("io").BytesIO(raw)).read("content.xml").decode("utf-8")
    xml = xml.replace("<text:tab/>", "\t").replace("<text:line-break/>", "\n")
    xml = re.sub(r'<text:s(?: text:c="(\d+)")?/>', lambda m: " " * int(m.group(1) or 1), xml)
    xml = re.sub(r"</(text:p|text:h|table:table-cell)>", "\n", xml)
    return html.unescape(re.sub(r"<[^>]+>", "", xml)).split("\n")


def pdf_lines(raw: bytes) -> list:
    return subprocess.run(["pdftotext", "-layout", "-", "-"], input=raw, check=True,
                          capture_output=True).stdout.decode("utf-8", "replace").split("\n")


def build_syllabus(out: Path) -> dict:
    docs = []
    for href in syllabus_links():
        url = NAER + urllib.parse.quote(href)
        raw = curl(url)
        lines = odt_lines(raw) if href.endswith(".odt") else pdf_lines(raw)
        lines = [l for l in (re.sub(r"[ \t　]+", " ", l).strip() for l in lines) if l]
        docs.append({"doc": re.sub(r"\.(odt|pdf)$", "", href.rsplit("/", 1)[1]), "url": url, "lines": lines})
    (out / "syllabus.json").write_text(json.dumps(docs, ensure_ascii=False), encoding="utf-8")
    return {"source": "國家教育研究院 十二年國教課程綱要（教育部令發布）", "docs": len(docs),
            "chars": sum(len(l) for d in docs for l in d["lines"])}


def main():
    ap = argparse.ArgumentParser(description=__doc__.split("\n")[0])
    ap.add_argument("--out", type=Path, default=Path.home() / ".cache" / "cy-corpus")
    ap.add_argument("--skip-laws", action="store_true")
    ap.add_argument("--skip-syllabus", action="store_true")
    args = ap.parse_args()
    args.out.mkdir(parents=True, exist_ok=True)
    manifest = {}
    if not args.skip_laws:
        manifest["laws"] = build_laws(fetch_law_repo(args.out), args.out)
        print("法規", manifest["laws"])
    if not args.skip_syllabus:
        manifest["syllabus"] = build_syllabus(args.out)
        print("課綱", manifest["syllabus"])
    (args.out / "manifest.json").write_text(json.dumps(manifest, ensure_ascii=False, indent=2), encoding="utf-8")


if __name__ == "__main__":
    main()
