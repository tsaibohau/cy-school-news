"""tools/qwen_export_public.py：只匯出公開學校的 Qwen 猜測。公告都是編的。"""
import contextlib
import gzip
import io
import json
import os
import sys
import tempfile

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
sys.path.insert(0, os.path.join(ROOT, "tools"))
import qwen_export_public as qe  # noqa: E402

schools = qe.public_schools()
assert schools == {"cysh"}, schools

doc = {
    "model": "m", "prompt_version": "p", "rules": "h2", "generated_at": "2026-12-10T00:00:00Z",
    "items": [
        {"id": "cysh-2", "school": "cysh", "category": "榮譽榜", "raw": "競賽"},
        {"id": "cysh-1", "school": "cysh", "category": "選課"},  # 沒有 raw：用修正後分類
        {"id": "zzz-1", "school": "zzz", "category": "一般", "raw": "一般"},  # 其他學校：丟掉
        {"id": "zzz-2", "school": "cysh", "category": "一般"},  # 欄位不一致：丟掉
        {"id": "cysh-3", "school": "zzz", "category": "一般"},  # 欄位不一致：丟掉
        {"id": "cysh-4", "school": "cysh", "category": "不存在的類"},  # 分類不合法：丟掉
        {"id": "nohyphen", "category": "一般"},
        "garbage",
    ],
}

# 1. 只保留嘉中、合法分類，依編號排序
out = qe.export(doc, schools)
assert [r["id"] for r in out["items"]] == ["cysh-1", "cysh-2"], out["items"]
assert out["items"][0] == {"id": "cysh-1", "category": "選課", "raw": "選課"}
assert out["items"][1] == {"id": "cysh-2", "category": "榮譽榜", "raw": "競賽"}
assert out["rules"] == "h2" and out["prompt_version"] == "p"

# 2. 命令列：讀 gzip，輸出檔與 log 都不含其他學校的編號，log 只有數字
tmp = tempfile.mkdtemp()
src = os.path.join(tmp, "a.json.gz")
with open(src, "wb") as fh:
    fh.write(gzip.compress(json.dumps(doc, ensure_ascii=False).encode("utf-8")))
dst = os.path.join(tmp, "out", "public.json")
buf = io.StringIO()
with contextlib.redirect_stdout(buf):
    assert qe.main(["--annotations", src, "--out", dst]) == 0
log = buf.getvalue()
assert log.strip() == "qwen-export: 8 stored, 2 public exported, 6 skipped", log
text = open(dst, encoding="utf-8").read()
assert "zzz" not in text and "nohyphen" not in text and "cysh-3" not in text and "cysh-4" not in text, text
assert "zzz" not in log and "cysh" not in log

print("QWEN_EXPORT_PUBLIC_PASS")
