#!/usr/bin/env python3
"""Score and train announcement classifiers against human labels.

Plan: docs/qa-language-model-training-plan.md (§4 data, §5 models, §6 gates).

  report --labels FILE            rules vs the frozen blind set, agreement between labelers
  train  --labels FILE            stage 1 (character n-grams + logistic regression, needs
                                  scikit-learn: pip install -r tools/requirements-train.txt),
                                  then model and rules+model against the same blind set and gates

FILE is the JSON downloaded from 管理員介面 → 公告分類標記 → 下載全部標記, or a plain JSON
list of rows from owner_list_announcement_labels.  Labels of every school are private: keep
the file out of the repository.  Output is aggregate numbers only (counts, percentages,
category names) and never prints a title, so it is safe for public Actions logs.
"""

from __future__ import annotations

import argparse
import json
import sys
from collections import Counter, defaultdict
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "scraper"))

from category_scorer import score_category  # noqa: E402
from training_text import feature_text, normalize  # noqa: E402

CATEGORIES = ("段考考試", "升學", "招生編班", "選課", "競賽", "榮譽榜", "獎助學金",
              "研習活動", "社團", "生活學務", "教職員", "行政公告", "一般")
FIXTURE = ROOT / "tests" / "fixtures" / "category_scoring_eval.json"
MIN_BLIND = 100           # below this the blind score is reported as unreliable
GATE_MACRO_F1 = 0.03      # model must beat rules by 3 points of macro-F1
GATE_RECALL_DROP = 0.05   # no class may lose more than 5 points of recall
GATE_RECALL_SUPPORT = 5   # ... among classes with at least this many blind examples
GATE_SCHOOL_GAP = 0.05    # other schools may trail 嘉中 by at most 5 points
GATE_SCHOOL_MIN = 20      # ... when each side has at least this many examples
HYBRID_RULE_CONFIDENCE = 0.5


# ---------------------------------------------------------------- labels

def load_rows(path: Path) -> list[dict]:
    data = json.loads(Path(path).read_text(encoding="utf-8"))
    rows = data.get("labels") if isinstance(data, dict) else data
    if not isinstance(rows, list):
        raise SystemExit("labels file: expected a list or {\"labels\": [...]}")
    out = []
    for row in rows:
        if not isinstance(row, dict) or row.get("label") not in CATEGORIES or not row.get("announcement_id"):
            continue
        out.append(row)
    return out


def resolve(rows: list[dict]) -> tuple[list[dict], dict]:
    """One example per announcement.  Labelers who agree → kept; who disagree → dropped (disputed)."""
    by_id: dict[str, list[dict]] = defaultdict(list)
    for row in rows:
        by_id[row["announcement_id"]].append(row)
    examples, overlap, agree, disputed = [], 0, 0, 0
    for aid, group in sorted(by_id.items()):
        labels = {r["label"] for r in group}
        if len(group) > 1:
            overlap += 1
            if len(labels) == 1:
                agree += 1
        if len(labels) > 1:
            disputed += 1
            continue
        first = group[0]
        examples.append({
            "id": aid,
            "school": str(first.get("school") or aid.split("-")[0]),
            "title": str(first.get("title") or ""),
            "office": str(first.get("office") or ""),
            "label": first["label"],
            "blind": any(r.get("label_set") == "blind" for r in group),
        })
    info = {"announcements": len(by_id), "overlap": overlap, "agree": agree, "disputed": disputed,
            "agreement": (agree / overlap) if overlap else None}
    return examples, info


def fixture_examples() -> list[dict]:
    data = json.loads(FIXTURE.read_text(encoding="utf-8"))
    return [{"id": f"fixture-{i}", "school": "cysh", "title": x["title"], "office": x.get("office") or "",
             "label": x["label"], "blind": False}
            for i, x in enumerate(data["items"] + data["holdout"] + data["fresh"])]


def split(examples: list[dict], with_fixture: bool = True) -> tuple[list[dict], list[dict]]:
    blind = [e for e in examples if e["blind"]]
    seen = {normalize(e["title"]) for e in blind}
    pool = [e for e in examples if not e["blind"]] + (fixture_examples() if with_fixture else [])
    train, titles = [], set()
    for e in pool:
        key = normalize(e["title"])
        if key in seen or key in titles:   # never train on a blind title, keep one copy of repeats
            continue
        titles.add(key)
        train.append(e)
    return train, blind


# ---------------------------------------------------------------- metrics

def metrics(gold: list[str], pred: list[str]) -> dict:
    assert len(gold) == len(pred)
    n = len(gold)
    per = {}
    for c in CATEGORIES:
        tp = sum(1 for g, p in zip(gold, pred) if g == c and p == c)
        fp = sum(1 for g, p in zip(gold, pred) if g != c and p == c)
        fn = sum(1 for g, p in zip(gold, pred) if g == c and p != c)
        support = tp + fn
        precision = tp / (tp + fp) if tp + fp else 0.0
        recall = tp / support if support else 0.0
        f1 = 2 * precision * recall / (precision + recall) if precision + recall else 0.0
        per[c] = {"support": support, "precision": precision, "recall": recall, "f1": f1}
    present = [c for c in CATEGORIES if per[c]["support"]]
    confusion = Counter((g, p) for g, p in zip(gold, pred) if g != p)
    return {
        "n": n,
        "accuracy": (sum(1 for g, p in zip(gold, pred) if g == p) / n) if n else 0.0,
        "macro_f1": (sum(per[c]["f1"] for c in present) / len(present)) if present else 0.0,
        "per_class": per,
        "confusions": confusion.most_common(5),
    }


def school_accuracy(examples: list[dict], pred: list[str]) -> dict:
    out = {}
    for side, keep in (("cysh", lambda e: e["school"] == "cysh"), ("other", lambda e: e["school"] != "cysh")):
        pairs = [(e["label"], p) for e, p in zip(examples, pred) if keep(e)]
        out[side] = {"n": len(pairs), "accuracy": (sum(1 for g, p in pairs if g == p) / len(pairs)) if pairs else None}
    return out


def gates(rules: dict, model: dict, model_schools: dict) -> list[tuple[str, bool, str]]:
    results = []
    need = rules["macro_f1"] + GATE_MACRO_F1
    results.append(("各類平均 F1 比規則高 3 點", model["macro_f1"] >= need,
                    f"模型 {model['macro_f1']:.3f}，需要 ≥ {need:.3f}"))
    drops = []
    for c in CATEGORIES:
        r, m = rules["per_class"][c], model["per_class"][c]
        if r["support"] >= GATE_RECALL_SUPPORT and m["recall"] < r["recall"] - GATE_RECALL_DROP:
            drops.append(f"{c} {r['recall']:.2f}→{m['recall']:.2f}")
    results.append(("沒有一類的找回率掉超過 5 點", not drops, "、".join(drops) or "無"))
    cysh, other = model_schools["cysh"], model_schools["other"]
    if cysh["n"] >= GATE_SCHOOL_MIN and other["n"] >= GATE_SCHOOL_MIN:
        ok = other["accuracy"] >= cysh["accuracy"] - GATE_SCHOOL_GAP
        detail = f"嘉中 {cysh['accuracy']:.3f}，其他學校 {other['accuracy']:.3f}"
    else:
        ok, detail = False, f"樣本不足（嘉中 {cysh['n']}、其他學校 {other['n']}，各需 ≥ {GATE_SCHOOL_MIN}）"
    results.append(("其他學校不比嘉中低超過 5 點", ok, detail))
    return results


# ---------------------------------------------------------------- predictors

def rules_predict(examples: list[dict]) -> tuple[list[str], list[float]]:
    out = [score_category(e["title"], e["office"]) for e in examples]
    return [r["category"] for r in out], [r["confidence"] for r in out]


def train_stage1(train: list[dict]):
    try:
        from sklearn.feature_extraction.text import TfidfVectorizer
        from sklearn.linear_model import LogisticRegression
    except ImportError:
        raise SystemExit("train needs scikit-learn: pip install -r tools/requirements-train.txt")
    vec = TfidfVectorizer(analyzer="char", ngram_range=(1, 3), sublinear_tf=True)
    X = vec.fit_transform([feature_text(e["title"], e["office"]) for e in train])
    model = LogisticRegression(max_iter=3000, C=8, class_weight="balanced")
    model.fit(X, [e["label"] for e in train])
    return lambda examples: list(model.predict(vec.transform([feature_text(e["title"], e["office"]) for e in examples])))


def hybrid(rule_pred: list[str], rule_conf: list[float], model_pred: list[str]) -> list[str]:
    return [r if c >= HYBRID_RULE_CONFIDENCE else m for r, c, m in zip(rule_pred, rule_conf, model_pred)]


# ---------------------------------------------------------------- output

def pct(v) -> str:
    return "—" if v is None else f"{v * 100:.1f}%"


def print_metrics(name: str, m: dict, schools: dict | None = None) -> None:
    line = f"{name}: 準確率 {pct(m['accuracy'])}｜各類平均 F1 {m['macro_f1']:.3f}（{m['n']} 則）"
    if schools:
        line += f"｜嘉中 {pct(schools['cysh']['accuracy'])}（{schools['cysh']['n']}）其他學校 {pct(schools['other']['accuracy'])}（{schools['other']['n']}）"
    print(line)


def print_classes(m: dict) -> None:
    print("  分類　　　　則數　找回率　F1")
    for c in CATEGORIES:
        p = m["per_class"][c]
        if p["support"]:
            print(f"  {c:<6}{p['support']:>5}　{pct(p['recall']):>6}　{p['f1']:.2f}")
    if m["confusions"]:
        print("  最常認錯：" + "、".join(f"{g}→{p} {n} 則" for (g, p), n in m["confusions"]))


def report(args) -> int:
    examples, info = resolve(load_rows(args.labels))
    train, blind = split(examples)
    print(f"標記：{info['announcements']} 則公告；兩人都標過 {info['overlap']} 則，一致 {pct(info['agreement'])}；"
          f"意見不同而不採用 {info['disputed']} 則")
    print(f"盲測集 {len(blind)} 則｜訓練資料 {len(train)} 則（含現有 594 則中扣掉重複）")
    if info["overlap"] and info["agreement"] is not None and info["agreement"] < 0.9:
        print("⚠ 兩人一致率低於 90%：先修分類說明，再繼續標記。")
    if not blind:
        print("還沒有盲測集標記。")
        return 0
    if len(blind) < MIN_BLIND:
        print(f"⚠ 盲測集只有 {len(blind)} 則（< {MIN_BLIND}），分數僅供參考。")
    pred, _ = rules_predict(blind)
    m = metrics([e["label"] for e in blind], pred)
    print_metrics("現有規則", m, school_accuracy(blind, pred))
    print_classes(m)
    return 0


def train_cmd(args) -> int:
    examples, info = resolve(load_rows(args.labels))
    train, blind = split(examples)
    print(f"盲測集 {len(blind)} 則｜訓練資料 {len(train)} 則")
    if len(blind) < MIN_BLIND:
        print(f"⚠ 盲測集只有 {len(blind)} 則（< {MIN_BLIND}），分數僅供參考，不做上線判斷。")
    if not blind:
        return 1
    gold = [e["label"] for e in blind]
    rule_pred, rule_conf = rules_predict(blind)
    predict = train_stage1(train)
    model_pred = predict(blind)
    mixed = hybrid(rule_pred, rule_conf, model_pred)
    rules_m = metrics(gold, rule_pred)
    print_metrics("現有規則", rules_m, school_accuracy(blind, rule_pred))
    passed_any = False
    for name, pred in (("階段 1 模型", model_pred), ("規則＋模型", mixed)):
        m, schools = metrics(gold, pred), school_accuracy(blind, pred)
        print_metrics(name, m, schools)
        print_classes(m)
        results = gates(rules_m, m, schools)
        for gate, ok, detail in results:
            print(f"  {'✓' if ok else '✗'} {gate}：{detail}")
        passed = all(ok for _, ok, _ in results) and len(blind) >= MIN_BLIND
        passed_any = passed_any or passed
        print(f"  → {'通過門檻，可以進入影子運行' if passed else '未通過門檻，維持只用規則'}")
    return 0 if passed_any or args.report_only else 2


def main(argv=None) -> int:
    p = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    sub = p.add_subparsers(dest="cmd", required=True)
    r = sub.add_parser("report"); r.add_argument("--labels", type=Path, required=True)
    t = sub.add_parser("train"); t.add_argument("--labels", type=Path, required=True)
    t.add_argument("--report-only", action="store_true", help="exit 0 even when no candidate passes the gates")
    args = p.parse_args(argv)
    return report(args) if args.cmd == "report" else train_cmd(args)


if __name__ == "__main__":
    sys.exit(main())
