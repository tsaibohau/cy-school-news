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
assert set(doc["items"][0]) == {"id", "school", "category", "raw", "fix", "title_hash", "prompt_version", "model"}, \
    "no titles stored"
assert doc["rules"] == qa.FIX_VERSION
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

# 9. 競賽 → 榮譽榜 修正（標題都是編的）
def fx(title, cat="競賽"):
    return qa.fix_category(cat, {"title": title})


for t in ["【狂賀】本校排球隊晉級全國決賽", "再創佳績！本校木球勇奪全國銀牌", "測試盃藝文比賽頒獎典禮及得獎名單",
          "選拔賽出賽名單", "整潔秩序比賽第一名班級", "恭喜某同學進入決選營", "科展成績優異", "數學競賽活動照片(高二頒獎)"]:
    assert fx(t) == "榮譽榜", t
for t in ["測試盃程式設計競賽報名辦法", "全國運動會代表隊選拔賽競賽規程", "全國科藝電競大賽", "校慶盃羽球賽賽程公告",
          "冠軍盃籃球賽實施計畫", "名額有限，歡迎報名參加作文比賽"]:
    assert fx(t) == "競賽", t
assert fx("得獎名單", "研習活動") == "研習活動", "honor words only correct Qwen's 競賽"
# 教師研習歸教職員（2026-12-09 使用者決定）
for t in ["測試高中辦理 AI 融入教學教師增能工作坊", "邀請貴校有興趣之教師參加物聯網研習", "某某教師研習營"]:
    assert fx(t, "研習活動") == "教職員", t
assert qa.fix_category("研習活動", {"title": "SEL 工作坊", "source_category": "教師研習"}) == "教職員", "office counts"
for t in ["寒假體驗營招募學生", "師生共學工作坊", "邀請高中生參加講座", "科學營隊"]:
    assert fx(t, "研習活動") == "研習活動", t
assert fx("教師增能研習", "一般") == "教職員", "h3: 一般 裡給老師的研習也改成教職員"
# h3（2026-12-10，使用者同意）：依 Claude 讀內文的比對結果補規則（標題都是編的）
def fo(title, cat, office=""):
    return qa.fix_category(cat, {"title": title, "source_category": office})


for t, cat in [("某軟體高風險安全漏洞預警", "行政公告"), ("公告某月份會計月報", "行政公告"), ("某年度決算", "一般"),
               ("【政風宣導】選舉期間行政中立", "行政公告"), ("修正出席費及稿費支給要點", "行政公告"),
               ("某高中徵求代理教師", "一般"), ("某校約用人員職缺", "一般")]:
    assert fo(t, cat) == "教職員", t
assert fo("資料表下載", "一般", "出納組") == "教職員", "office counts"
assert fo("防疫宣導", "行政公告") == "行政公告"
assert fo("學生資安研習營", "研習活動") == "研習活動", "students keep their category"
for t in ["某某大學夏日體驗營", "某協會一日大學生職涯探索講座", "某博物館特展參觀", "名人演講"]:
    assert fo(t, "一般") == "研習活動", t
assert fo("全國某某教師增能工作坊", "一般") == "教職員"
for t in ["某大學某學系招生說明會", "國際留學博覽會", "某科技大學單獨招生", "某大學原住民專班招生"]:
    assert fo(t, "一般") == "升學", t
    assert fo(t, "招生編班") == "升學", t
assert fo("本校科學班招生簡章", "招生編班") == "招生編班", "own school keeps 招生編班"
assert fo("某大學附設國中新生入學", "招生編班") == "招生編班"
assert fo("全國作文比賽辦法", "一般") == "競賽"
assert fo("某某盃比賽得獎名單", "一般") == "榮譽榜", "contest words then honor words"
assert fo("交通安全宣導", "一般") == "一般"
for t in ["某大學推廣教育學分班招生", "某大學傑出校友選拔推薦", "某大學華語研習班徵選寄宿家庭"]:
    assert fo(t, "一般") == "一般", t
assert fo("高二校外教學參訪路線票選結果", "研習活動") == "研習活動", "校外教學 is for students"

# 10. 修正規則改版：舊的猜測用原本的答案重算，不重新推論
items2 = [{"id": "aaa-5", "school": "aaa", "title": "賀本校同學勇奪金牌", "date": "2026-12-05"}]
old_row = {"id": "aaa-5", "school": "aaa", "category": "競賽", "title_hash": qa.title_hash(items2[0]),
           "prompt_version": qa.PROMPT_VERSION, "model": qa.MODEL_TAG}  # 舊格式：沒有 raw／fix
calls.clear()
with contextlib.redirect_stdout(io.StringIO()):
    stats = qa.annotate(items2, {"aaa-5": old_row}, fake, out, budget_seconds=60)
assert calls == [] and stats["todo"] == 0
row = qa.load_existing(out)["aaa-5"]
assert (row["category"], row["raw"], row["fix"]) == ("榮譽榜", "競賽", qa.FIX_VERSION), row

# 11. 順序：嘉中 → 嘉女 → 其他學校，每校內新的在前（學校代碼可只寫在編號前綴）
data3 = os.path.join(tmp, "data3")
os.makedirs(data3)
json.dump({"items": [
    {"id": "zzz-1", "school": "zzz", "title": "其他校最新", "date": "2026-12-09"},
    {"id": "cygsh-1", "school": "cygsh", "title": "女中舊", "date": "2026-10-01"},
    {"id": "cysh-1", "school": "cysh", "title": "嘉中舊", "date": "2026-09-01"},
    {"id": "aaa-9", "school": "aaa", "title": "其他校舊", "date": "2026-08-01"},
    {"id": "cygsh-2", "school": "cygsh", "title": "女中新", "date": "2026-12-08"},
]}, open(os.path.join(data3, "announcements.json"), "w", encoding="utf-8"), ensure_ascii=False)
json.dump({"items": [
    {"id": "cysh-2", "title": "嘉中新（沒寫 school）", "date": "2026-12-01"},
]}, open(os.path.join(data3, "archive.json"), "w", encoding="utf-8"), ensure_ascii=False)
order = [it["id"] for it in qa.load_items(data3)]
assert order == ["cysh-2", "cysh-1", "cygsh-2", "cygsh-1", "zzz-1", "aaa-9"], order
todo3, _ = qa.plan(qa.load_items(data3), {})
assert [it["id"] for it in todo3] == order, "plan keeps the school-first order"

print("QWEN_ANNOTATE_PASS")
