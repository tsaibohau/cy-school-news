"""Classifier training tools: personal-data masking, label resolution, metrics and gates.

All titles and names here are invented.
"""
import importlib.util
import json
import sys
import tempfile
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "scraper"))
sys.path.insert(0, str(ROOT / "tools"))

from training_text import MASK, feature_text, mask_pii  # noqa: E402
import classification_train as ct  # noqa: E402


class MaskTests(unittest.TestCase):
    def test_masks_personal_data(self):
        self.assertEqual(mask_pii("賀！本校王小明同學榮獲科展第一名"), "賀!本校" + MASK + "同學榮獲科展第一名")
        self.assertEqual(mask_pii("301班 陳大文、林美玲、張志豪 錄取"), "301班 " + "、".join([MASK] * 3) + " 錄取")
        masked = mask_pii("請洽 05-2781234 分機 123、0912-345-678 或 someone@example.edu.tw")
        self.assertNotRegex(masked, r"\d{4}|@")
        self.assertEqual(mask_pii("學號 1100123 補考"), "學號 " + MASK + " 補考")
        self.assertEqual(mask_pii("A123456789"), MASK)
        self.assertEqual(mask_pii("林小美老師"), MASK + "老師")

    def test_keeps_category_words(self):
        for text in ("高一同學請繳交", "全體同學", "各位老師", "高中部同學", "游泳隊同學", "林老師們", "陳列展覽", "第二次段考成績查詢"):
            self.assertEqual(mask_pii(text), text, text)

    def test_feature_text_joins_and_truncates(self):
        text = feature_text("標題", "教務處", "內" * 500)
        self.assertTrue(text.startswith("標題 ｜ 教務處 ｜ "))
        self.assertEqual(text.count("內"), 200)


class LabelTests(unittest.TestCase):
    def rows(self):
        return [
            {"announcement_id": "cysh-1", "label": "競賽", "label_set": "blind", "labeler": "a", "school": "cysh", "title": "虛構比賽報名"},
            {"announcement_id": "cysh-1", "label": "競賽", "label_set": "blind", "labeler": "b", "school": "cysh", "title": "虛構比賽報名"},
            {"announcement_id": "cysh-2", "label": "競賽", "label_set": "train", "labeler": "a", "school": "cysh", "title": "虛構講座"},
            {"announcement_id": "cysh-2", "label": "研習活動", "label_set": "train", "labeler": "b", "school": "cysh", "title": "虛構講座"},
            {"announcement_id": "xxsh-3", "label": "選課", "label_set": "train", "labeler": "a", "school": "xxsh", "title": "虛構比賽報名"},
            {"announcement_id": "cysh-4", "label": "不存在", "label_set": "train", "labeler": "a", "school": "cysh", "title": "x"},
        ]

    def test_resolve_drops_disputes_and_counts_agreement(self):
        examples, info = ct.resolve([r for r in self.rows() if r["label"] in ct.CATEGORIES])
        self.assertEqual(info["overlap"], 2)
        self.assertEqual(info["agree"], 1)
        self.assertEqual(info["disputed"], 1)
        self.assertEqual(sorted(e["id"] for e in examples), ["cysh-1", "xxsh-3"])

    def test_load_rows_accepts_export_and_list(self):
        with tempfile.TemporaryDirectory() as tmp:
            a, b = Path(tmp) / "a.json", Path(tmp) / "b.json"
            a.write_text(json.dumps({"format": "cy-news-classification-labels", "labels": self.rows()}, ensure_ascii=False), encoding="utf-8")
            b.write_text(json.dumps(self.rows(), ensure_ascii=False), encoding="utf-8")
            self.assertEqual(len(ct.load_rows(a)), 5, "unknown labels are skipped")
            self.assertEqual(len(ct.load_rows(b)), 5)

    def test_split_never_trains_on_a_blind_title(self):
        examples, _ = ct.resolve([r for r in self.rows() if r["label"] in ct.CATEGORIES])
        train, blind = ct.split(examples, with_fixture=False)
        self.assertEqual([e["id"] for e in blind], ["cysh-1"])
        self.assertEqual(train, [], "the other school's item repeats the blind title")


class MetricTests(unittest.TestCase):
    def test_metrics_by_hand(self):
        gold = ["競賽", "競賽", "升學", "一般"]
        pred = ["競賽", "升學", "升學", "一般"]
        m = ct.metrics(gold, pred)
        self.assertAlmostEqual(m["accuracy"], 0.75)
        self.assertAlmostEqual(m["per_class"]["競賽"]["recall"], 0.5)
        self.assertAlmostEqual(m["per_class"]["升學"]["precision"], 0.5)
        self.assertAlmostEqual(m["macro_f1"], (2 / 3 + 2 / 3 + 1) / 3)
        self.assertEqual(m["confusions"], [(("競賽", "升學"), 1)])

    def test_gates(self):
        gold = ["競賽"] * 10 + ["升學"] * 10
        rules = ct.metrics(gold, ["競賽"] * 10 + ["競賽"] * 5 + ["升學"] * 5)
        better = ct.metrics(gold, gold)
        worse_class = ct.metrics(gold, ["競賽"] * 8 + ["升學"] * 2 + ["升學"] * 10)
        schools = {"cysh": {"n": 30, "accuracy": 0.95}, "other": {"n": 30, "accuracy": 0.93}}
        self.assertTrue(all(ok for _, ok, _ in ct.gates(rules, better, schools)))
        results = dict((name, ok) for name, ok, _ in ct.gates(rules, worse_class, schools))
        self.assertFalse(results["沒有一類的找回率掉超過 5 點"])
        few = {"cysh": {"n": 30, "accuracy": 0.95}, "other": {"n": 3, "accuracy": 1.0}}
        self.assertFalse(dict((n, ok) for n, ok, _ in ct.gates(rules, better, few))["其他學校不比嘉中低超過 5 點"])

    def test_hybrid_uses_rules_when_confident(self):
        self.assertEqual(ct.hybrid(["競賽", "一般"], [0.9, 0.1], ["升學", "升學"]), ["競賽", "升學"])


@unittest.skipUnless(importlib.util.find_spec("sklearn"), "scikit-learn not installed")
class TrainTests(unittest.TestCase):
    def test_stage1_trains_on_fixture(self):
        train = ct.fixture_examples()
        predict = ct.train_stage1(train)
        out = predict(train[:5])
        self.assertEqual(len(out), 5)
        self.assertTrue(all(p in ct.CATEGORIES for p in out))


if __name__ == "__main__":
    unittest.main()
