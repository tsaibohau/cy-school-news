# -*- coding: utf-8 -*-
"""把 Dot 從官方網站存下來的文字檔（大法官解釋、憲法法庭判決、舊判例、具參考價值裁判等）轉成同格式 JSONL。

資料夾裡每個 .txt 是一份文件，檔名當代號，例如：
  raw/constitutional/釋字第382號.txt
  raw/constitutional/111年憲判字第8號.txt
同資料夾可放 sources.tsv（每行：檔名<TAB>官方網址），會寫進 url 欄位。
文字檔只放官方網站上的原文（解釋文、理由書、主文、理由）。意見書也是公文，可以一起放。

用法：
  python -I scripts/build_local_docs.py --in raw/constitutional --kind constitutional --out out/
"""
import argparse
import json
import os
import sys

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from legal_common import COPYRIGHT_BASIS, DATASETS, LICENSE_NAME, LICENSE_URL, JsonlWriter, clean_text  # noqa: E402
from scrub_pii import residual, scrub  # noqa: E402


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--in", dest="inp", required=True)
    ap.add_argument("--kind", default="constitutional", choices=["constitutional", "precedent", "other"])
    ap.add_argument("--out", default="out")
    args = ap.parse_args()
    urls = {}
    tsv = os.path.join(args.inp, "sources.tsv")
    if os.path.exists(tsv):
        with open(tsv, encoding="utf-8-sig") as f:
            for line in f:
                parts = line.rstrip("\n").split("\t")
                if len(parts) >= 2:
                    urls[parts[0]] = parts[1]
    ds = DATASETS["constitutional"] if args.kind == "constitutional" else DATASETS["judicial_judgment"]
    w = JsonlWriter(os.path.join(args.out, "docs_%s.jsonl" % args.kind))
    dropped = []
    for fn in sorted(os.listdir(args.inp)):
        if not fn.lower().endswith(".txt"):
            continue
        with open(os.path.join(args.inp, fn), encoding="utf-8-sig") as f:
            raw = clean_text(f.read())
        if not raw:
            continue
        text, st = scrub(raw)
        if residual(text):
            dropped.append(fn)
            continue
        w.write({"id": "%s:%s" % (args.kind, fn[:-4]), "source": args.kind, "dataset": ds["name"],
                 "doc_no": fn[:-4], "url": urls.get(fn, ""), "text": text, "license": LICENSE_NAME,
                 "license_url": LICENSE_URL, "attribution": ds["attribution"],
                 "copyright_basis": COPYRIGHT_BASIS, "pii_counts": st})
    w.close()
    print(json.dumps({"written": w.count, "dropped_residual_pii": dropped}, ensure_ascii=False))


if __name__ == "__main__":
    main()
