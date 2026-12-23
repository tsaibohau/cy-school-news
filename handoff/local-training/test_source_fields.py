"""出處欄位測試（2026-12-23.14）：Dot 在第十三版小試發現 02 的 "source" 會把完整出處物件蓋掉。
這裡檢查：完整出處另存在 source_metadata／source_ref，存檔再讀回不會掉東西，手冊版本一變就算失效。
不用模型、不用網路、不碰真原文。用法：python test_source_fields.py"""
import copy, json, os, sys, tempfile
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import lt_common as C

official = {"syn-rules": {"title": "學生手冊 › 假規定範例", "revision": "abc123def4567890",
                          "pdf_file": "syn.pdf", "source_url": "https://example.invalid/syn.pdf",
                          "content": "一、學生請假應於事前辦理。\n二、缺課達三分之一者不得參加考試。"}}
lines = official["syn-rules"]["content"].split("\n")
src = C.source_of(official, "syn-rules", lines)
fields = C.source_fields(src)
fail = []

# 1. 02 組一列時，"source" 保持 official，完整出處另外存
row = {"card_id": "article:syn-rules:1", "unit": "article", "doc": "syn-rules", **fields,
       "source": "official", "input": "x", "output": "y"}
if row["source"] != "official":
    fail.append("source 欄位被改掉")
need = {"doc", "title", "labels", "revision", "pdf_file", "source_url"}
if not isinstance(row["source_metadata"], dict) or not need <= set(row["source_metadata"]):
    fail.append(f"source_metadata 不完整：{row['source_metadata']}")
if row["source_metadata"]["labels"] != ["一、", "二、"]:
    fail.append(f"編號不對：{row['source_metadata']['labels']}")
if not row["citation"].startswith("出處：學生手冊〈假規定範例〉一、二、"):
    fail.append(f"citation 不對：{row['citation']}")

# 2. 存成 jsonl 再讀回，一個欄位都不能少
with tempfile.NamedTemporaryFile("w+", encoding="utf-8", suffix=".jsonl", delete=False) as f:
    f.write(json.dumps(row, ensure_ascii=False) + "\n")
    name = f.name
back = json.loads(open(name, encoding="utf-8").read())
os.unlink(name)
if back != row:
    fail.append("存檔讀回後內容不同")
ok, why = C.source_still_valid(back, official)
if not ok:
    fail.append(f"同一版本卻判失效：{why}")

# 3. 手冊版本換了、章不見了、沒有出處、代號被改，都要判失效
newer = copy.deepcopy(official); newer["syn-rules"]["revision"] = "ffff000011112222"
for label, r, off, want in [
    ("版本換了", back, newer, "revision_changed"),
    ("章不見了", back, {}, "doc_missing"),
    ("沒有出處物件", {**back, "source_metadata": None}, official, "no_source_metadata"),
    ("出處被寫成字串", {**back, "source_metadata": "official"}, official, "no_source_metadata"),
    ("代號被改", {**back, "source_ref": "syn-rules#十五、@abc123def456"}, official, "ref_mismatch"),
]:
    ok, why = C.source_still_valid(r, off)
    if ok or why != want:
        fail.append(f"{label}：應該判 {want}，結果 {ok} {why}")

# 4. 沒有出處的段落不能憑空生出出處
if C.source_fields(None) != {"source_ref": None, "source_metadata": None, "citation": None}:
    fail.append("沒有出處卻生出出處")

if fail:
    print("出處欄位測試失敗：\n- " + "\n- ".join(fail)); sys.exit(1)
print("出處欄位測試通過：完整出處另存、讀回不掉欄位、版本一變就判失效（5 種情況）")
