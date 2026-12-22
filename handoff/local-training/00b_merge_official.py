#!/usr/bin/env python3
"""把用不同 pypdf 版本重建的 official/ 資料夾合併：每章挑雜湊對上網站記錄的那一份。

背景（Dot 2026-12-22 09:00）：同一份官方 PDF，pypdf 7.4.2 對上 20/47 章、6.21.4 對上 43/47 章，
兩版合起來 45/47（06、26 兩版都對不上）。網站當初切章時用的版本不一定一樣，所以逐章挑。

用法（先在兩個獨立環境各跑一次 00_official_text.py，輸出到不同資料夾）：
  python 00b_merge_official.py official-pypdf6 official-pypdf7 --out official
規則：照參數順序，每章取第一份 revision_match=true 的；都沒對上就取第一份（標 revision_match=false，
預設不會被 --source official 使用）。三份以上也可以。
"""
from __future__ import annotations

import argparse
import json
from pathlib import Path


def main():
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("dirs", nargs="+")
    ap.add_argument("--out", required=True)
    args = ap.parse_args()
    out = Path(args.out)
    out.mkdir(parents=True, exist_ok=True)
    chapters: dict[str, list] = {}
    for d in args.dirs:
        for f in sorted(Path(d).glob("*.json")):
            if f.name == "manifest.json":
                continue
            rec = json.load(open(f, encoding="utf-8"))
            chapters.setdefault(rec["id"], []).append((d, rec))
    picked, unmatched = {}, []
    for cid, recs in sorted(chapters.items()):
        good = [(d, r) for d, r in recs if r.get("revision_match")]
        d, rec = good[0] if good else recs[0]
        if not good:
            unmatched.append(cid)
        rec = dict(rec, picked_from=d)
        (out / f"{cid}.json").write_text(json.dumps(rec, ensure_ascii=False, indent=1), encoding="utf-8")
        picked[cid] = {"from": d, "revision_match": bool(good),
                       "pypdf": rec.get("extracted_with", {}).get("pypdf")}
    manifest = {"merged_from": args.dirs, "chapters": len(picked),
                "revision_match": sum(1 for p in picked.values() if p["revision_match"]),
                "mismatch": unmatched, "picked": picked}
    (out / "manifest.json").write_text(json.dumps(manifest, ensure_ascii=False, indent=1), encoding="utf-8")
    print(json.dumps({k: manifest[k] for k in ("chapters", "revision_match", "mismatch")}, ensure_ascii=False))


if __name__ == "__main__":
    main()
