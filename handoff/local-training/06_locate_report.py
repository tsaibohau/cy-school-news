#!/usr/bin/env python3
"""原文定位的品質報表（給 Dot 重驗用；不需要模型、不需要 GPU）。

2026-12-22.3 起訓練單位是「一條資訊條」：每條資訊條自己在官方原文裡定位、自己做補齊檢查。
2026-12-22.4 起：選到的段落換成「整條」原文；補齊檢查改成逐分句（每一句都要在原文找到自己的證據）；
換了說法、字面證明不了的記 needs_check，要 07_check_coverage.py（本機開源模型）核對過才能用。
加 --checks 就會把 07 的核對結果一起算進報表和抽查表。
這份報表兩種都算：
  facts（訓練真正用的）
    - 資訊條一共幾條、各是什麼狀態（ok、partial 找不全、low_score、ambiguous、number_mismatch、
      no_official_source 引用的不是手冊、unverified_doc 章節雜湊沒對上、duplicate_of 和別條同一段原文……）
    - 不重複的原文段落幾段，各在 train／val／test 哪一組
    - ok 的每一條都已經通過補齊檢查（complete ≥ min_complete）；「只找到一部分」一律記 partial，不算 ok
  cards（舊的整張卡算法，給 Bohau 比較用）
    - 有輸出幾張、不輸出的原因

抽查表 sample.md 隨機抽 N 段 ok 的原文段落：左邊是資訊條摘要（只拿來對照，不進訓練），右邊是選到的原文。
每段判兩件事：主題對不對、有沒有漏必要段落（引言、子項、但書、表頭、表下附註、隔開的同一件事）。

產出（都在 --out，本機用，**不要 commit**：sample.md 和 *.jsonl 裡有手冊原文）：
  summary.json  數字
  facts.jsonl   每條資訊條的報表和原文
  cards.jsonl   每張卡的報表（card 算法）
  sample.md     抽查表（選句模式）
  article_sample.md  整條模式抽查表（2026-12-22.5）

範例：
  python 06_locate_report.py --db cy-school-news/docs/data/qa-intents/cysh.json --official-dir official --sample 20
"""
from __future__ import annotations

import argparse
import json
import random
import sys
from collections import Counter
from pathlib import Path

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE))
import lt_common as C  # noqa: E402
import locator as L  # noqa: E402


def _articles(official, allow_unverified):
    """article 模式（不用資訊條，每一整條原文一段）能有幾段，給 Bohau 比較。"""
    st = {}
    rows = C.official_article_passages(official, allow_unverified, stats=st)
    return {"passages": len(rows), "by_split": dict(Counter(r["split"] for r in rows)),
            # 2026-12-23.13：穩定（先教）／會變（先不教，網站查官方最新原文）
            "stability": dict(Counter(r.get("stability") for r in rows)),
            "stable_by_split": dict(Counter(r["split"] for r in rows if r.get("stability") == "stable")),
            "volatile_why": dict(Counter(w for r in rows for w in (r.get("stability_why") or []))),
            "too_long_skipped": st.get("too_long", 0),
            "history_only_skipped": st.get("history_only", 0),
            "history_lines_dropped": st.get("history_lines_dropped", 0),
            "excluded_2026_12_22_6": {k: st.get(k, 0) for k in
                                      ("history_mixed", "no_context", "table_uncertain", "loose_fragment",
                                       "heading_inside", "note_without_table", "figure_zone", "truncated",
                                       "context_uncertain", "orphan_after_break")},
            "chars_median": sorted(r["chars"] for r in rows)[len(rows) // 2] if rows else 0}


def main():
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--db", required=True)
    ap.add_argument("--official-dir", default=str(HERE / "official"))
    ap.add_argument("--allow-unverified", action="store_true")
    ap.add_argument("--min-coverage", type=float, default=L.DEFAULTS["min_coverage"])
    ap.add_argument("--sample", type=int, default=20)
    ap.add_argument("--checks", help="07_check_coverage.py 的結果（有的話一起算）")
    ap.add_argument("--article-sample", type=int, default=10, help="整條模式抽查幾段（article_sample.md）")
    ap.add_argument("--seed", type=int, default=20261222)
    ap.add_argument("--out", default=str(HERE / "out" / "locate"))
    args = ap.parse_args()

    db = C.load_db(args.db)
    official = C.load_official(args.official_dir)
    facts = C.fact_map(db)
    out = Path(args.out)
    out.mkdir(parents=True, exist_ok=True)

    # ---- facts（訓練單位）
    frows = C.official_fact_passages(db, official, args.allow_unverified)
    C.write_jsonl(out / "facts.jsonl", frows)
    fstatus = Counter(r["report"].get("status") for r in frows)
    checks = {}
    if args.checks and Path(args.checks).exists():
        for c in C.read_jsonl(args.checks):
            checks[(c["fact_id"], c["passage_sha"])] = c["verdict"]
    for r in frows:
        if r.get("candidate"):
            r["llm_check"] = checks.get((r["fact_id"], r.get("passage_sha")))
    oks = [r for r in frows if r["ok"]]
    cands = [r for r in frows if r.get("candidate")]
    usable = [r for r in cands if r.get("llm_check") == "pass"] if checks else oks
    handbook = [r for r in frows if r["report"].get("status") not in ("no_official_source",)]
    # ---- cards（舊算法）
    crows, reasons = [], Counter()
    for card in C.rewritable_cards(db):
        text, rep = C.card_input_official(card, db, official, allow_unverified=args.allow_unverified,
                                          locator_cfg={"min_coverage": args.min_coverage})
        reasons["output" if text else (rep.get("reject") or "?")] += 1
        crows.append({"card_id": card["id"], "output": bool(text), "report": rep})
    C.write_jsonl(out / "cards.jsonl", crows)

    summary = {
        "facts": {
            "total_referenced_by_rewritable_cards": len(frows),
            "handbook_sourced": len(handbook),
            "ok_unique_passages": len(oks),
            "by_status": dict(fstatus),
            "ok_by_split": dict(Counter(r["split"] for r in oks)),
            "needs_check": sum(1 for r in cands if r["report"].get("status") == "needs_check"),
            "table_excluded": sum(1 for r in frows if r["report"].get("status") == "table_excluded"),
            "context_excluded": sum(1 for r in frows
                                    if r["report"].get("status") in ("context_uncertain", "no_context", "multi_article",
                                                                      "figure_zone")),
            "ok_with_any_clause_missing": sum(1 for r in oks if r["report"].get("clauses_missing")),
            "ok_whole_level": dict(Counter(r["report"].get("whole") for r in oks)),
            "llm_check": dict(Counter(f"{r['report'].get('status')}:{r.get('llm_check')}" for r in cands))
            if checks else "沒給 --checks",
            "usable_for_training": len(usable),
            "usable_by_split": dict(Counter(r["split"] for r in usable)),
            "cards_with_at_least_one_ok_fact": len({c for r in oks for c in r["card_ids"]}),
        },
        "articles": _articles(official, args.allow_unverified),
        "cards": {
            "total": len(crows),
            "output": reasons.get("output", 0),
            "rejected_by_reason": {k: v for k, v in reasons.items() if k != "output"},
        },
        "settings": {**L.DEFAULTS, "allow_unverified": args.allow_unverified, "min_coverage": args.min_coverage},
        "pack_version": C.PACK_VERSION,
        "built_at": C.now_iso(),
    }
    (out / "summary.json").write_text(json.dumps(summary, ensure_ascii=False, indent=1), encoding="utf-8")

    rng = random.Random(args.seed)
    pool = usable if checks else oks
    pick = rng.sample(pool, min(args.sample, len(pool)))
    md = ["# 原文定位抽查表（每條資訊條一段）", "",
          "第四版：右邊是整條原文（可能比資訊條多，多了沒關係），重點看**左邊每一點右邊都有**。"
          "每段判兩件事：**主題對不對**（右邊原文講的是不是左邊那件事）、**有沒有漏必要段落**"
          "（左邊說到的每一點右邊都找得到原文；引言、子項、但書、表頭、表下附註、隔開的同一件事沒被切掉）。"
          "左邊的資訊條是摘要，只拿來對照，不進訓練。", ""]
    for r in pick:
        rep = r["report"]
        md.append(f"## {r['fact_id']}（{r['doc']}）　主題對：□ 是 □ 否　沒漏段落：□ 是 □ 否")
        md.append("")
        md.append(f"- 資訊條（分數 {rep.get('score')}，分句對上 {rep.get('clauses_covered')}/{rep.get('clauses')}，"
                  f"整條層級 {rep.get('whole')}，補找 {rep.get('extra_units', 0)} 條，狀態 {rep.get('status')}，"
                  f"開源模型核對 {r.get('llm_check')}）：{facts.get(r['fact_id'], {}).get('text', '')}")
        md.append("")
        md += ["> " + line for line in r["input"].splitlines()]
        md.append("")
    (out / "sample.md").write_text("\n".join(md), encoding="utf-8")

    # 整條模式抽查表（2026-12-22.5）：固定 seed，每段判四件事
    arts = C.official_article_passages(official, args.allow_unverified)
    rng2 = random.Random(args.seed)
    apick = rng2.sample(arts, min(args.article_sample, len(arts)))
    am = ["# 整條模式抽查表", "",
          "第六版起，讀不確定的表格、修訂紀錄、沒有上下文的段落已經整段排除（數字在 summary.json 的 articles）。"
          "每段判四件事：**是不是規定**（不是只有章名或修訂紀錄）、**沒有混段**（沒有把別條或別的子項接進來，"
          "表格沒有接到不相干的說明後面）、**沒有截斷**（沒有切在句子或條文中間）、**表格完整**（有表頭、欄位、表下附註）。"
          "第一行是引言（上一層的「…如下：」）時，它是幫忙看懂的，不算混段。", ""]
    for a in apick:
        am.append(f"## {a['id']}（{a['chars']} 字）　是規定：□　沒混段：□　沒截斷：□　表格完整（沒有表格就勾）：□")
        am.append("")
        am += ["> " + line for line in a["input"].splitlines()]
        am.append("")
    (out / "article_sample.md").write_text("\n".join(am), encoding="utf-8")
    print(json.dumps({k: summary[k] for k in ("facts", "articles", "cards")}, ensure_ascii=False, indent=1))


if __name__ == "__main__":
    main()
