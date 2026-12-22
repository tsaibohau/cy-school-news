#!/usr/bin/env python3
"""原文定位的品質報表（給 Dot 重驗用；不需要模型、不需要 GPU）。

對每一張可改寫的卡跑 --source official 的定位，算出：
  - 有多少卡有輸出、多少卡整張不輸出（依原因分）
  - 定位器（資訊條）一共幾個、定位到幾個；有輸出的卡裡漏了幾個（預設涵蓋率 100%，應該是 0）
  - 隨機抽 N 張有輸出的卡，寫成一份對照表：左邊是資訊條摘要（只拿來對照，不進訓練），右邊是選到的原文
    → 人工判斷「主題對不對」「有沒有漏必要段落」

產出（都在 --out，本機用，**不要 commit**：sample.md 和 cards.jsonl 裡有手冊原文）：
  summary.json   數字
  cards.jsonl    每張卡的報表和選到的原文
  sample.md      抽查對照表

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


def main():
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--db", required=True)
    ap.add_argument("--official-dir", default=str(HERE / "official"))
    ap.add_argument("--allow-unverified", action="store_true")
    ap.add_argument("--min-coverage", type=float, default=L.DEFAULTS["min_coverage"])
    ap.add_argument("--min-score", type=float, default=L.DEFAULTS["min_score"])
    ap.add_argument("--sample", type=int, default=20)
    ap.add_argument("--seed", type=int, default=20261222)
    ap.add_argument("--out", default=str(HERE / "out" / "locate"))
    args = ap.parse_args()

    db = C.load_db(args.db)
    official = C.load_official(args.official_dir)
    facts = C.fact_map(db)
    cfg = {"min_coverage": args.min_coverage, "min_score": args.min_score}
    out = Path(args.out)
    out.mkdir(parents=True, exist_ok=True)
    rows, reasons, loc_status = [], Counter(), Counter()
    for card in C.rewritable_cards(db):
        text, rep = C.card_input_official(card, db, official, allow_unverified=args.allow_unverified,
                                          locator_cfg=cfg)
        has_handbook = any(facts.get(r, {}).get("source", "") in official for r in card.get("fact_refs") or [])
        for e in rep.get("locators", []):
            loc_status[e["status"]] += 1
        reasons["output" if text else (rep.get("reject") or "?")] += 1
        rows.append({"card_id": card["id"], "has_handbook_ref": has_handbook, "output": bool(text),
                     "report": rep, "passages": text})
    C.write_jsonl(out / "cards.jsonl", rows)
    outs = [r for r in rows if r["output"]]
    cand = [r for r in rows if r["has_handbook_ref"]]
    summary = {
        "cards": len(rows),
        "cards_with_handbook_ref": len(cand),
        "cards_output": len(outs),
        "cards_rejected_by_reason": {k: v for k, v in reasons.items() if k != "output"},
        "locators_total": sum(loc_status.values()),
        "locators_by_status": dict(loc_status),
        "locators_missed_in_output_cards": sum(
            1 for r in outs for e in r["report"]["locators"] if e["status"] != "ok"),
        "settings": {**L.DEFAULTS, **cfg, "allow_unverified": args.allow_unverified},
        "pack_version": C.PACK_VERSION,
        "built_at": C.now_iso(),
    }
    (out / "summary.json").write_text(json.dumps(summary, ensure_ascii=False, indent=1), encoding="utf-8")
    rng = random.Random(args.seed)
    pick = rng.sample(outs, min(args.sample, len(outs)))
    md = ["# 原文定位抽查表", "",
          "每張卡判兩件事：**主題對不對**（右邊原文講的是不是左邊那件事）、**有沒有漏必要段落**"
          "（左邊每一點在右邊都找得到原文，引言、子項、但書沒被切掉）。左邊的資訊條是摘要，只拿來對照，不進訓練。", ""]
    for r in pick:
        md.append(f"## {r['card_id']}　主題對：□ 是 □ 否　沒漏段落：□ 是 □ 否")
        md.append("")
        for e in r["report"]["locators"]:
            f = facts.get(e["fact"], {})
            md.append(f"- 資訊條 {e['fact']}（{e['status']}，分數 {e.get('score')}）：{f.get('text', '')}")
        md.append("")
        md += ["> " + line for line in r["passages"].splitlines()]
        md.append("")
    (out / "sample.md").write_text("\n".join(md), encoding="utf-8")
    print(json.dumps({k: summary[k] for k in ("cards", "cards_with_handbook_ref", "cards_output",
                                              "cards_rejected_by_reason", "locators_total",
                                              "locators_by_status", "locators_missed_in_output_cards")},
                     ensure_ascii=False, indent=1))


if __name__ == "__main__":
    main()
