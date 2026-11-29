#!/usr/bin/env python3
"""Weight lab: grid search over the category classifier's weights.

Usage: python tools/weight_lab/classifier_sweep.py [--out DIR]

Tunes TITLE_MULT, OFFICE_MULT and MIN_SCORE of scraper/category_scorer.py on the labelled
``items`` split of tests/fixtures/category_scoring_eval.json, then reports the chosen setting on
the ``holdout`` and ``fresh`` splits, which are never used for choosing. The classifier itself is
not changed: a better setting is a proposal for a person to review and apply.

Only public titles and office names are used, so the report is safe for public Actions logs.
"""

import argparse
import itertools
import json
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT / "scraper"))
import category_scorer  # noqa: E402

EVAL_PATH = ROOT / "tests" / "fixtures" / "category_scoring_eval.json"
GRID = {
    "TITLE_MULT": [2.0, 2.5, 3.0, 3.5, 4.0],
    "OFFICE_MULT": [0.5, 1.0, 1.5],
    "MIN_SCORE": [2.0, 2.5, 3.0, 3.5, 4.0],
}


def accuracy(rows):
    if not rows:
        return 0.0
    hits = sum(1 for row in rows if category_scorer.score_category(row["title"], row.get("office", ""))["category"] == row["label"])
    return hits / len(rows)


def macro_f1(rows):
    """Mean F1 over the labels present: a rare category counts as much as a common one."""
    labels = sorted({row["label"] for row in rows})
    predicted = [category_scorer.score_category(row["title"], row.get("office", ""))["category"] for row in rows]
    scores = []
    for label in labels:
        tp = sum(1 for row, p in zip(rows, predicted) if p == label and row["label"] == label)
        fp = sum(1 for row, p in zip(rows, predicted) if p == label and row["label"] != label)
        fn = sum(1 for row, p in zip(rows, predicted) if p != label and row["label"] == label)
        precision = tp / (tp + fp) if tp + fp else 0.0
        recall = tp / (tp + fn) if tp + fn else 0.0
        scores.append(2 * precision * recall / (precision + recall) if precision + recall else 0.0)
    return sum(scores) / len(scores) if scores else 0.0


def apply(setting):
    for name, value in setting.items():
        setattr(category_scorer, name, value)


def evaluate(setting, splits):
    apply(setting)
    return {name: {"accuracy": round(accuracy(rows), 4), "macro_f1": round(macro_f1(rows), 4), "n": len(rows)} for name, rows in splits.items()}


def main():
    parser = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    parser.add_argument("--out", default=str(ROOT / "weight-lab-report"))
    args = parser.parse_args()

    data = json.loads(EVAL_PATH.read_text(encoding="utf-8"))
    splits = {name: data.get(name) or [] for name in ("items", "holdout", "fresh")}
    current = {name: getattr(category_scorer, name) for name in GRID}

    baseline = evaluate(current, splits)
    trials = []
    for values in itertools.product(*GRID.values()):
        setting = dict(zip(GRID.keys(), values))
        apply(setting)
        trials.append({"setting": setting, "train_macro_f1": round(macro_f1(splits["items"]), 4), "train_accuracy": round(accuracy(splits["items"]), 4)})
    # Best on the training split only; ties keep the setting closest to the current one.
    distance = lambda s: sum(abs(s[k] - current[k]) for k in GRID)
    trials.sort(key=lambda t: (-t["train_macro_f1"], -t["train_accuracy"], distance(t["setting"])))
    best = trials[0]["setting"]
    chosen = evaluate(best, splits)
    apply(current)

    report = {"schema_version": 1, "grid": GRID, "current": {"setting": current, "scores": baseline},
              "best_on_train": {"setting": best, "scores": chosen}, "top_trials": trials[:10], "trials": len(trials)}
    out = Path(args.out)
    out.mkdir(parents=True, exist_ok=True)
    (out / "classifier_sweep.json").write_text(json.dumps(report, ensure_ascii=False, indent=2), encoding="utf-8")

    lines = ["# 分類器權重掃描", "", f"試了 {len(trials)} 組設定；只用訓練組（items）挑選，保留組（holdout）與新資料組（fresh）只用來驗證。", "",
             "| 設定 | TITLE_MULT | OFFICE_MULT | MIN_SCORE | 訓練組 準確率 / macro-F1 | 保留組 準確率 / macro-F1 | 新資料組 準確率 / macro-F1 |", "|---|---|---|---|---|---|---|"]
    for name, setting, scores in (("目前", current, baseline), ("訓練組最佳", best, chosen)):
        cells = " | ".join(f"{scores[s]['accuracy']:.1%} / {scores[s]['macro_f1']:.3f}" for s in ("items", "holdout", "fresh"))
        lines.append(f"| {name} | {setting['TITLE_MULT']} | {setting['OFFICE_MULT']} | {setting['MIN_SCORE']} | {cells} |")
    holdout_gain = chosen["holdout"]["macro_f1"] - baseline["holdout"]["macro_f1"]
    lines += ["", ("保留組進步，值得人工審核後採用。" if holdout_gain > 0.005 else "保留組沒有明顯進步：維持目前設定，下一步是補標註，而不是調參數。"), ""]
    text = "\n".join(lines) + "\n"
    (out / "classifier_sweep.md").write_text(text, encoding="utf-8")
    print(text)


if __name__ == "__main__":
    main()
