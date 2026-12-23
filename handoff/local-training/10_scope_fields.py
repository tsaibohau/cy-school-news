#!/usr/bin/env python3
"""第一步：段落的適用範圍欄位「提議清單」（2026-12-23.18，Bohau 19:35「照兩步寫」，照 Dot 17:50 的條件）。不用模型。

從官方手冊的**章和條的結構**提議每章（和例外的段落）的：
- 學制 system：night（進修部）、day（日間部）、shared（兩邊共用）。
- 適用身分 audience：住宿、教職員、家長、社區讀者……（retrieval.AUDIENCE 的組）。
提議都是 confirmed=false。**沒有確認的欄位，查找時一律當 unknown，不當共用。** Dot 在本機對照原文確認
（章層級確認一次，例外的段落另外覆核），把 confirmed 改成 true、必要時改值，再交給 08 的 --scope-fields。
確認時記下手冊版本（revision）；手冊版本換了，舊的確認自動失效。

輸出只有章／段落識別碼、提議的值和原因代碼，沒有原文，可以公開：
  python 10_scope_fields.py --official-dir official --out out/scope_fields.proposed.json

原因代碼：
  title_night            章名寫進修部
  title_day              章名寫日間部
  night_counterpart      這章有一章進修部版本（章名去掉「進修部」後很像），所以這章多半只管日間部；similar_night:<章> 是那一章
  maybe_night_counterpart:<章>  主題有點像進修部某章，提議 shared 但請特別確認是不是只管日間部
  no_system_in_title     章名沒寫學制、也沒有進修部版本 → 提議 shared，要人工確認
  item_mentions_night    這段（不在進修部章）自己寫到進修部 → 段落例外，要人工覆核
  item_mentions_day      這段寫到日間部 → 段落例外，要人工覆核
  title_audience:<組>    章名寫到特定身分（例如住宿）
  item_audience:<組>     這段自己寫到特定身分
"""
import argparse
import json
import re
import sys
from pathlib import Path

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE))
import lt_common as C  # noqa: E402
import retrieval as RT  # noqa: E402
import stable_first as S  # noqa: E402

VERSION = "2026-12-23.18"
NIGHT = re.compile(r"進修部|進修學校|夜間部")
DAY = re.compile(r"日間部")
# 章名裡太常見、分不出主題的兩字組
GENERIC = {"學生", "要點", "規定", "辦法", "實施", "作業", "注意", "事項", "補充", "細則", "規則", "生學", "定事", "施要", "業要", "管理"}


def _bigrams(t: str) -> set:
    t = re.sub(r"\s", "", t)
    return {t[i:i + 2] for i in range(len(t) - 1)}


def propose(official: dict, allow_unverified: bool = False) -> dict:
    rows = C.official_article_passages(official, allow_unverified)
    titles = {d: (rec.get("title") or "").replace("學生手冊 › ", "") for d, rec in official.items()}
    night_docs = {d for d, t in titles.items() if NIGHT.search(t)}
    night_cores = {d: _bigrams(NIGHT.sub("", titles[d]).replace("高級中等學校", "")) for d in night_docs}
    docs = {}
    for d, t in sorted(titles.items()):
        rev = (official[d].get("revision") or official[d].get("detail_revision") or "")
        reasons, aud = [], sorted(RT.audiences(t) - {"進修部"})
        if d in night_docs:
            system = "night"
            reasons.append("title_night")
        elif DAY.search(t):
            system = "day"
            reasons.append("title_day")
        else:
            core = _bigrams(t.replace("高級中等學校", "")) - GENERIC
            sims = sorted(((len(core & (c - GENERIC)) / max(1, min(len(core), len(c - GENERIC))), nd)
                           for nd, c in night_cores.items()), reverse=True)
            best, nd = sims[0] if sims else (0.0, None)
            if best >= 0.6:
                system = "day"
                reasons.append("night_counterpart")
                reasons.append(f"similar_night:{nd}")
            else:
                system = "shared"
                reasons.append("no_system_in_title")
                if best >= 0.25:
                    reasons.append(f"maybe_night_counterpart:{nd}")   # 主題有點像進修部某章，請特別確認
        reasons += [f"title_audience:{a}" for a in aud]
        docs[d] = {"system": system, "audience": aud, "confirmed": False, "revision": rev, "reasons": reasons}
    passages = {}
    for r in rows:
        d = r["doc"]
        text = " ".join(S.units_of(r))
        reasons, over = [], {}
        if d not in night_docs and NIGHT.search(text):
            over["system"] = "night" if not DAY.search(text) else "mixed"
            reasons.append("item_mentions_night")
        elif DAY.search(text) and docs[d]["system"] != "day":
            over["system"] = "day"
            reasons.append("item_mentions_day")
        extra = sorted(RT.audiences(text) - {"進修部"} - set(docs[d]["audience"]))
        if extra:
            over["audience"] = sorted(set(docs[d]["audience"]) | set(extra))
            reasons += [f"item_audience:{a}" for a in extra]
        if over:
            passages[r["id"]] = {**over, "confirmed": False, "revision": docs[d]["revision"], "reasons": reasons}
    return {"version": VERSION, "docs": docs, "passages": passages,
            "note": "提議值都是 confirmed=false；查找只用 confirmed=true 而且 revision 和目前手冊一樣的欄位，其他一律 unknown。"
                    "mixed＝同一段寫到兩種學制，要人工拆或標 shared。"}


def main():
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--official-dir", default=str(HERE / "official"))
    ap.add_argument("--allow-unverified", action="store_true")
    ap.add_argument("--out", required=True)
    args = ap.parse_args()
    rep = propose(C.load_official(args.official_dir), args.allow_unverified)
    Path(args.out).parent.mkdir(parents=True, exist_ok=True)
    json.dump(rep, open(args.out, "w", encoding="utf-8"), ensure_ascii=False, indent=1)
    from collections import Counter
    print(f"適用範圍提議：{len(rep['docs'])} 章 {dict(Counter(v['system'] for v in rep['docs'].values()))}；"
          f"段落例外 {len(rep['passages'])} 段（全部 confirmed=false，等人工確認）")


if __name__ == "__main__":
    main()
