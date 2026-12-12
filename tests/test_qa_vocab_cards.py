"""問校務詞彙卡產生器（tools/qa_vocab_cards.py）：用假的 Qwen 測試，資料全是編的。

只做嘉中的手冊章節與學校網頁、長文件分段讀、輸出整理（去重、拿掉標題已有與空泛的詞、限制數量）、
內容沒變就不重做、時間用完先存、單份出錯不中斷、模型雜湊不符拒跑、log 不印標題或編號。
"""

import contextlib
import io
import json
import sys
import tempfile
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "tools"))

import qa_vocab_cards as V  # noqa: E402


def doc(id_, kind, title, text):
    return {"id": id_, "kind": kind, "title": title, "passages": [title, text]}


DOCS = [
    doc("cysh-handbook-1", "handbook", "學生手冊 › 虛構自修室規定", "自修室開放時間為週一至週五。" * 5),
    doc("cysh-info-2", "info", "教務處 › 虛構選課說明", "選課系統於開學前開放。"),
    doc("cysh-100", "announcement", "虛構公告", "公告內容"),
    doc("cygsh-handbook-1", "handbook", "別校手冊", "別校內容"),
    doc("cysh-info-3", "info", "空白網頁", ""),
    doc("cysh-handbook-4", "handbook", "學生手冊 › 虛構長章節", "甲" * 3000 + "乙" * 3000),
]


def fake_generate(calls):
    def generate(title, excerpt):
        calls.append((title, excerpt))
        return {"terms": ["K館", "k館", "自修室", "學生", "週末讀書", "夜讀"], "questions": ["週末可以去讀書嗎", "週末可以去讀書嗎？", "晚上開到幾點？"]}
    return generate


def test_eligible_and_windows():
    ids = [d["id"] for d in DOCS if V.eligible(d)]
    assert ids == ["cysh-handbook-1", "cysh-info-2", "cysh-handbook-4"], ids
    assert len(V.windows("短")) == 1
    long_text = V.doc_text(DOCS[5])
    parts = V.windows(long_text)
    assert len(parts) == V.MAX_WINDOWS and all(len(p) == V.WINDOW for p in parts)
    assert parts[0].startswith("甲") and parts[-1].endswith("乙")


def test_tidy():
    card = V.tidy({"terms": ["K館", "k館", "自修室", "學生", "週末讀書", "一", "  夜讀 "], "questions": ["週末可以去讀書嗎", "週末可以去讀書嗎？", "嗎"]},
                  "學生手冊 › 虛構自修室規定")
    # k館 repeats K館, 自修室 is in the title, 學生 is generic, 一 is too short; questions get a question mark and are deduplicated.
    assert card["terms"] == ["K館", "週末讀書", "夜讀"], card
    assert card["questions"] == ["週末可以去讀書嗎？"], card


def test_tidy_strips_trailing_junk():
    card = V.tidy({"terms": [], "questions": ["可以帶便當嗎？',？", "幾點開門", "要帶什麼，"]}, "t")
    assert card["questions"] == ["可以帶便當嗎？", "幾點開門？", "要帶什麼？"], card


def test_tidy_drops_personal_names():
    card = V.tidy({"terms": ["林小姐", "組長王先生", "分機", "請假單"], "questions": ["林小姐的電話是幾號？", "請假要找誰？"]}, "t")
    assert card["terms"] == ["分機", "請假單"], card
    assert card["questions"] == ["請假要找誰？"], card


def test_existing_cards_are_tidied_again():
    with tempfile.TemporaryDirectory() as tmp:
        out = Path(tmp) / "cards.json"
        old = {"cysh-info-2": {"h": V.content_hash(DOCS[1]), "terms": ["學生", "選課週"], "questions": ["何時選課？',？"]}}
        calls = []
        V.run(DOCS[1:2], old, fake_generate(calls), out, budget_seconds=999)
        assert calls == [], "nothing changed: no inference"
        card = json.loads(out.read_text(encoding="utf-8"))["cards"]["cysh-info-2"]
        assert card == {"terms": ["選課週"], "questions": ["何時選課？"], "h": V.content_hash(DOCS[1])}, card


def test_merge_cards_takes_turns():
    merged = V.merge_cards([{"terms": ["一一", "二二"], "questions": ["甲？"]}, {"terms": ["三三", "一一"], "questions": ["乙？"]}])
    assert merged["terms"] == ["一一", "三三", "二二"], merged
    assert merged["questions"] == ["甲？", "乙？"], merged


def test_run_incremental_and_budget():
    with tempfile.TemporaryDirectory() as tmp:
        out = Path(tmp) / "cards.json"
        calls = []
        done, failed, left = V.run(DOCS, {}, fake_generate(calls), out, budget_seconds=999)
        assert (done, failed, left) == (3, 0, 0)
        assert len(calls) == 1 + 1 + V.MAX_WINDOWS, len(calls)
        data = json.loads(out.read_text(encoding="utf-8"))
        assert data["model"] == V.MODEL_TAG and data["prompt_version"] == V.PROMPT_VERSION
        assert sorted(data["cards"]) == ["cysh-handbook-1", "cysh-handbook-4", "cysh-info-2"]
        assert "cygsh-handbook-1" not in data["cards"] and "cysh-100" not in data["cards"]
        assert "自修室" not in data["cards"]["cysh-handbook-1"]["terms"]
        assert data["cards"]["cysh-handbook-1"]["h"] == V.content_hash(DOCS[0])
        text = out.read_text(encoding="utf-8")
        assert "虛構" not in text, "titles are not stored"

        # Nothing changed: nothing to do.
        existing = V.load_existing(out)
        assert V.plan(DOCS, existing) == []
        # A changed page is redone; the others are kept.
        changed = [dict(d) for d in DOCS]
        changed[1] = doc("cysh-info-2", "info", "教務處 › 虛構選課說明", "選課系統改為開學後開放。")
        todo = V.plan(changed, existing)
        assert [d["id"] for d in todo] == ["cysh-info-2"], todo
        # A page that disappeared is dropped from the file.
        calls.clear()
        V.run(changed[:2], existing, fake_generate(calls), out, budget_seconds=999)
        assert sorted(json.loads(out.read_text(encoding="utf-8"))["cards"]) == ["cysh-handbook-1", "cysh-info-2"]

        # Another prompt version: the old cards are not reused.
        data = json.loads(out.read_text(encoding="utf-8"))
        data["prompt_version"] = "old"
        out.write_text(json.dumps(data), encoding="utf-8")
        assert V.load_existing(out) == {}

    with tempfile.TemporaryDirectory() as tmp:
        out = Path(tmp) / "cards.json"
        ticks = iter([0, 0, 10_000, 10_000, 10_000, 10_000])
        done, failed, left = V.run(DOCS, {}, fake_generate([]), out, budget_seconds=60, clock=lambda: next(ticks))
        assert done == 1 and left == 2, (done, left)
        assert len(json.loads(out.read_text(encoding="utf-8"))["cards"]) == 1, "what was done is saved"


def test_one_failure_does_not_stop():
    def flaky(title, excerpt):
        if "選課" in title:
            raise ValueError("bad json")
        return {"terms": ["夜讀"], "questions": ["晚上開到幾點？"]}
    with tempfile.TemporaryDirectory() as tmp:
        out = Path(tmp) / "cards.json"
        done, failed, left = V.run(DOCS, {}, flaky, out, budget_seconds=999)
        assert (done, failed, left) == (2, 1, 0)


def test_main_refuses_wrong_model_and_logs_numbers_only():
    with tempfile.TemporaryDirectory() as tmp:
        corpus = Path(tmp) / "corpus"
        corpus.mkdir()
        (corpus / "docs.json").write_text(json.dumps(DOCS, ensure_ascii=False), encoding="utf-8")
        model = Path(tmp) / "model.gguf"
        model.write_bytes(b"not a model")
        err = io.StringIO()
        with contextlib.redirect_stderr(err):
            assert V.main(["--corpus", str(corpus), "--model-file", str(model), "--out", str(Path(tmp) / "o.json")]) == 2
        assert "sha256 mismatch" in err.getvalue()

        original = V.llama_generator
        V.llama_generator = lambda model_file, threads: fake_generate([])
        try:
            buf = io.StringIO()
            with contextlib.redirect_stdout(buf):
                assert V.main(["--corpus", str(corpus), "--model-file", str(model), "--out", str(Path(tmp) / "o.json"), "--skip-sha-check"]) == 0
        finally:
            V.llama_generator = original
        log = buf.getvalue()
        assert "qa-vocab: done 3 failed 0 left 0" in log, log
        for secret in ("虛構", "cysh-", "自修室", "選課"):
            assert secret not in log, secret


def test_prompt_has_no_suite_words():
    """提示詞不能帶整體測試題目裡的說法（不然等於把答案寫進去）。"""
    suite = json.loads((ROOT / "tools" / "qa-bench" / "suite-questions.json").read_text(encoding="utf-8"))
    bench = json.loads((ROOT / "tools" / "qa-bench" / "questions-cysh.json").read_text(encoding="utf-8"))
    questions = [q["q"] for q in suite["questions"]] + [q["q"] for q in (bench["questions"] if isinstance(bench, dict) else bench)]
    quoted = [m for m in __import__("re").findall(r"「([^」]+)」", V.SYSTEM_PROMPT)]
    for word in quoted:
        if word in ("學生", "規定"):
            continue
        assert not any(word in q for q in questions), word


if __name__ == "__main__":
    test_eligible_and_windows()
    test_tidy()
    test_tidy_strips_trailing_junk()
    test_tidy_drops_personal_names()
    test_existing_cards_are_tidied_again()
    test_merge_cards_takes_turns()
    test_run_incremental_and_budget()
    test_one_failure_does_not_stop()
    test_main_refuses_wrong_model_and_logs_numbers_only()
    test_prompt_has_no_suite_words()
    print("QA_VOCAB_CARDS_PASS")
