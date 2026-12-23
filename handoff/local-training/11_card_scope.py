#!/usr/bin/env python3
"""第二步用的「卡片 → 手冊段落範圍」（2026-12-23.18）。不用模型。

每張意圖卡的資訊條（fact_refs）用原文定位程式（locator.locate_fact，和 fact 模式同一套）在官方手冊裡找到整條原文，
再對到 article 模式的段落識別碼。卡片只拿來縮小找原文的範圍；卡片答案和資訊條摘要不會進輸出。

一張卡要「可靠」才拿來縮小範圍（Dot 17:50：卡與原文無可靠對應、或候選資料未完整回答時，仍走同一套防線的全手冊查找）：
- 每一條資訊條都要出自手冊、版本對得上，而且定位結果是 ok（每個分句都有字面證據）；
- 至少對到一段 article 段落。
有任何一條是網頁、needs_check、partial、找不到、表格不確定，整張卡就標 unreliable，第二步遇到它就照第一步全手冊找。

輸出只有卡號、段落識別碼、狀態和原因代碼（沒有原文，可以公開）：
  python 11_card_scope.py --repo <repo> --official-dir official --out out/card_scope.json
"""
import argparse
import json
import sys
from collections import Counter
from pathlib import Path

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE))
import lt_common as C  # noqa: E402
import stable_first as S  # noqa: E402

VERSION = "2026-12-23.18"


def build(deck: dict, official: dict, allow_unverified: bool = False) -> dict:
    rows = C.official_article_passages(official, allow_unverified)
    unit_owner = {}
    for r in rows:
        for u in S.units_of(r):
            unit_owner.setdefault((r["doc"], u.strip()), set()).add(r["id"])
    out = {}
    for card in deck.get("intents", []):
        refs = card.get("fact_refs") or []
        if not refs:
            out[card["id"]] = {"reliable": False, "why": "no_facts", "scope": []}
            continue
        located = C.official_fact_passages(deck, official, allow_unverified, cards=[card])
        by_fact = {x["fact_id"]: x for x in located}
        scope, bad = set(), []
        for fid in refs:
            x = by_fact.get(fid)
            if not x:
                bad.append("fact_missing")
                continue
            st = (x.get("report") or {}).get("status")
            if st == "duplicate_of":
                # 和別條資訊條同一段原文：那一段已經算進來了
                continue
            if not x.get("ok"):
                bad.append(st or "not_ok")
                continue
            for line in x["input"].split("\n"):
                u = line.replace("原文：", "", 1).strip()
                scope |= unit_owner.get((x["doc"], u), set())
        if bad:
            out[card["id"]] = {"reliable": False, "why": sorted(set(bad)), "scope": sorted(scope)}
        elif not scope:
            out[card["id"]] = {"reliable": False, "why": "no_article_passage", "scope": []}
        else:
            out[card["id"]] = {"reliable": True, "why": "all_facts_located", "scope": sorted(scope)}
    return out


def main():
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--repo", required=True)
    ap.add_argument("--official-dir", default=str(HERE / "official"))
    ap.add_argument("--allow-unverified", action="store_true")
    ap.add_argument("--out", required=True)
    args = ap.parse_args()
    deck = json.load(open(Path(args.repo) / "docs/data/qa-intents/cysh.json", encoding="utf-8"))
    official = C.load_official(args.official_dir)
    res = build(deck, official, args.allow_unverified)
    rep = {"version": VERSION, "pack_version": C.PACK_VERSION, "cards": res,
           "reliable": sum(1 for v in res.values() if v["reliable"]), "total": len(res),
           "unreliable_why": dict(Counter(w for v in res.values() if not v["reliable"]
                                          for w in (v["why"] if isinstance(v["why"], list) else [v["why"]])))}
    Path(args.out).parent.mkdir(parents=True, exist_ok=True)
    json.dump(rep, open(args.out, "w", encoding="utf-8"), ensure_ascii=False, indent=1)
    print(f"卡片範圍：{rep['reliable']}/{rep['total']} 張可靠；不可靠的原因 {rep['unreliable_why']}")


if __name__ == "__main__":
    main()
