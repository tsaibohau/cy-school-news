# -*- coding: utf-8 -*-
"""下載法務部「中文法規」開放資料（法律、命令兩個 zip）。只用標準函式庫。
用法：python -I scripts/fetch_laws.py --out raw/
下載網址來自政府資料開放平臺資料集 18289、18290 頁面上的官方連結。"""
import argparse
import os
import sys
import urllib.request

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from legal_common import DATASETS, check_zip, sha256_file  # noqa: E402

FILES = {"moj_law": "ChLaw.zip", "moj_order": "ChOrder.zip"}


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--out", default="raw")
    args = ap.parse_args()
    os.makedirs(args.out, exist_ok=True)
    for key, fn in FILES.items():
        url = DATASETS[key]["download"]
        dest = os.path.join(args.out, fn)
        print("下載", url)
        req = urllib.request.Request(url, headers={"User-Agent": "open-data-fetch/1.0"})
        with urllib.request.urlopen(req, timeout=600) as r, open(dest + ".part", "wb") as f:
            while True:
                b = r.read(1 << 20)
                if not b:
                    break
                f.write(b)
        os.replace(dest + ".part", dest)
        names = check_zip(dest)
        print("  完成 %s：%d bytes，壓縮檔內 %d 個檔案，sha256 %s" % (fn, os.path.getsize(dest), len(names), sha256_file(dest)))


if __name__ == "__main__":
    main()
