"""tools/qwen_annotate.py：用假的分類器測試（不下載模型）。公告都是編的。"""
import contextlib
import gzip
import io
import json
import os
import re
import sys
import tempfile

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
sys.path.insert(0, os.path.join(ROOT, "tools"))
import qwen_annotate as qa  # noqa: E402

tmp = tempfile.mkdtemp()
data = os.path.join(tmp, "data")
os.makedirs(data)


def write(name, items):
    json.dump({"items": items}, open(os.path.join(data, name), "w", encoding="utf-8"), ensure_ascii=False)


write("announcements.json", [
    {"id": "aaa-1", "school": "aaa", "title": "測試盃辯論比賽報名", "source_category": "教務處", "date": "2026-12-01"},
    {"id": "aaa-2", "school": "aaa", "title": "賀本校同學獲獎", "source_category": "學務處", "date": "2026-12-03"},
    {"id": "bbb-1", "school": "bbb", "title": "", "date": "2026-12-02"},  # 沒標題不做
])
write("archive.json", [
    {"id": "aaa-2", "school": "aaa", "title": "重複的舊版", "date": "2026-11-01"},  # 依編號去重，保留先讀到的
    {"id": "bbb-2", "school": "bbb", "title": "寒假營隊招生", "date": "2026-10-01"},
])

# 1. 讀檔：去重、去空標題、新的在前
items = qa.load_items(data)
assert [it["id"] for it in items] == ["aaa-2", "aaa-1", "bbb-2"], [it["id"] for it in items]
assert items[0]["title"] == "賀本校同學獲獎"

calls = []


def fake(row):
    calls.append(row)
    if "賀" in row["title"]:
        return "榮譽榜"
    if "比賽" in row["title"]:
        return "競賽"
    return None  # 模型回答看不懂


out = os.path.join(tmp, "out", "qwen", "annotations.json.gz")
log = io.StringIO()
with contextlib.redirect_stdout(log):
    stats = qa.annotate(items, {}, fake, out, budget_seconds=60)
assert stats == {"total": 3, "todo": 3, "done": 2, "failed": 1, "remaining": 0, "stored": 2}, stats
assert calls[0] == {"title": "賀本校同學獲獎", "office": "學務處"}
doc = json.loads(gzip.decompress(open(out, "rb").read()).decode("utf-8"))
assert doc["schema_version"] == 1 and doc["prompt_version"] == qa.PROMPT_VERSION and doc["model"] == qa.MODEL_TAG
assert {r["id"]: r["category"] for r in doc["items"]} == {"aaa-1": "競賽", "aaa-2": "榮譽榜"}
assert set(doc["items"][0]) == {"id", "school", "category", "title_hash", "prompt_version", "model"}, "no titles stored"
# 紀錄只有數字，不含標題、編號、學校
text = log.getvalue()
for secret in ("賀本校", "比賽", "aaa", "bbb"):
    assert secret not in text, secret
assert re.search(r"3 items, 3 to do, 2 done, 1 failed", text)

# 2. 第二次：已做過的不再做，只補失敗的
calls.clear()
existing = qa.load_existing(out)
with contextlib.redirect_stdout(io.StringIO()):
    stats = qa.annotate(items, existing, fake, out, budget_seconds=60)
assert [c["title"] for c in calls] == ["寒假營隊招生"], calls
assert stats["todo"] == 1 and stats["stored"] == 2

# 3. 標題改了要重做；提示詞版本不同也要重做
items[1] = dict(items[1], title="測試盃辯論比賽延期")
existing = qa.load_existing(out)
existing["aaa-2"] = dict(existing["aaa-2"], prompt_version="old")
todo, keep = qa.plan(items, existing)
assert sorted(it["id"] for it in todo) == ["aaa-1", "aaa-2", "bbb-2"]

# 4. 公告不在了：該校有資料才刪；整所學校沒還原（例如私有資料沒下載到）就保留
existing = {
    "aaa-9": {"id": "aaa-9", "school": "aaa", "category": "一般"},
    "ccc-1": {"id": "ccc-1", "school": "ccc", "category": "一般"},
}
todo, keep = qa.plan(items, existing)
assert set(keep) == {"ccc-1"}, keep

# 5. 時間用完就先存，剩下的下次做
ticks = iter(range(0, 1000, 10))
with contextlib.redirect_stdout(io.StringIO()):
    stats = qa.annotate(items, {}, lambda row: "一般", out, budget_seconds=25, clock=lambda: next(ticks))
assert stats["done"] == 2 and stats["remaining"] == 1, stats
assert len(qa.load_existing(out)) == 2

# 6. 單則出錯不中斷；舊格式檔案當作沒有
def boom(row):
    raise RuntimeError("x")


with contextlib.redirect_stdout(io.StringIO()):
    stats = qa.annotate(items, {}, boom, out, budget_seconds=60)
assert stats["failed"] == 3 and stats["stored"] == 0
open(out, "wb").write(gzip.compress(json.dumps({"schema_version": 0, "items": [{"id": "x", "category": "一般"}]}).encode()))
assert qa.load_existing(out) == {}
assert qa.load_existing(os.path.join(tmp, "missing.gz")) == {}

# 7. 模型檔雜湊不符就拒絕執行
fake_model = os.path.join(tmp, "model.gguf")
open(fake_model, "wb").write(b"not a model")
err = io.StringIO()
with contextlib.redirect_stderr(err):
    assert qa.main(["--data-dir", data, "--model-file", fake_model, "--out", out]) == 1
assert "sha256 mismatch" in err.getvalue()

# 8. 工作流程：不碰學校伺服器、不用 scrape 排程群組、只上傳 qwen 物件、紀錄不印標題
wf = open(os.path.join(ROOT, ".github", "workflows", "qwen-annotate.yml"), encoding="utf-8").read()
assert "group: qwen-annotate" in wf
assert "restricted_sync.py upload --src" in wf and "--prune" not in wf
assert "qwen/annotations.json.gz" in wf
assert "scrape.py" not in wf
assert qa.MODEL_SHA256 in wf, "workflow must pin the same model hash"
assert "if: github.ref == 'refs/heads/main'" in wf, "only main uploads; branch runs are dry runs"
assert "pull_request" not in wf

print("QWEN_ANNOTATE_PASS")
