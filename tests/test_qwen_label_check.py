"""tools/qwen_label_check.py：用假的 Ollama 伺服器測試（不下載模型、不連外）。標題都是編的。"""
import contextlib
import csv
import io
import json
import os
import re
import sys
import tempfile
import threading
from http.server import BaseHTTPRequestHandler, HTTPServer

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
sys.path.insert(0, os.path.join(ROOT, "tools"))
import qwen_label_check as q  # noqa: E402

# 1. 分類清單和網站的標記頁一致
js = open(os.path.join(ROOT, "docs", "announcement-labeling.js"), encoding="utf-8").read()
block = js[js.index("var CATEGORIES = ["):js.index("];", js.index("var CATEGORIES = ["))]
assert q.IDS == re.findall(r'id: "([^"]+)"', block), "categories must match docs/announcement-labeling.js"
assert all(name in q.SYSTEM_PROMPT for name in q.IDS)

# 2. 解析模型回答
assert q.parse_category('{"category": "競賽"}') == "競賽"
assert q.parse_category("我覺得是榮譽榜") == "榮譽榜"
assert q.parse_category("競賽或榮譽榜") is None, "two names is ambiguous"
assert q.parse_category('{"category": "天氣"}') is None
assert q.parse_category("") is None

# 3. 處室有就帶上，沒有就只給標題
assert q.user_prompt({"title": " 校慶運動會賽程表 ", "office": "學務處"}) == "處室：學務處\n標題：校慶運動會賽程表"
assert q.user_prompt({"title": "停電施工公告"}) == "標題：停電施工公告"

# 4. 各類平均 F1
assert q.macro_f1([("競賽", "競賽"), ("榮譽榜", "榮譽榜")]) == 1.0
assert abs(q.macro_f1([("競賽", "競賽"), ("競賽", "榮譽榜")]) - (2 / 3) / 2) < 1e-9

# 5. 整段流程：假 Ollama
GUESS = {"賽程": "競賽", "賀": "榮譽榜", "停電": "行政公告", "研習": "研習活動"}
calls = []


class FakeOllama(BaseHTTPRequestHandler):
    def log_message(self, *args):
        pass

    def reply(self, obj):
        body = json.dumps(obj, ensure_ascii=False).encode("utf-8")
        self.send_response(200)
        self.send_header("Content-Type", "application/json")
        self.send_header("Content-Length", str(len(body)))
        self.end_headers()
        self.wfile.write(body)

    def do_GET(self):
        if self.path == "/api/version":
            return self.reply({"version": "0.12.0"})
        if self.path == "/api/tags":
            return self.reply({"models": [{"name": "qwen3:4b", "model": "qwen3:4b"}]})
        self.send_error(404)

    def do_POST(self):
        payload = json.loads(self.rfile.read(int(self.headers["Content-Length"])).decode("utf-8"))
        calls.append(payload)
        title = payload["messages"][1]["content"]
        guess = next((cat for key, cat in GUESS.items() if key in title), "一般")
        return self.reply({"message": {"role": "assistant", "content": json.dumps({"category": guess}, ensure_ascii=False)}})


server = HTTPServer(("127.0.0.1", 0), FakeOllama)
threading.Thread(target=server.serve_forever, daemon=True).start()
host = "http://127.0.0.1:%d" % server.server_port

labels = [
    {"announcement_id": "t-1", "label": "競賽", "label_set": "train", "title": "校慶運動會賽程表", "office": "學務處", "rule_category": "競賽"},
    {"announcement_id": "t-2", "label": "榮譽榜", "label_set": "train", "title": "賀！本校社團榮獲特優", "office": "", "rule_category": "社團"},
    {"announcement_id": "t-3", "label": "教職員", "label_set": "train", "title": "教師增能研習", "office": "教務處", "rule_category": "教職員"},
    {"announcement_id": "b-1", "label": "行政公告", "label_set": "blind", "title": "停電施工公告", "office": "總務處", "rule_category": "行政公告"},
    {"announcement_id": "t-1", "label": "競賽", "label_set": "train", "title": "校慶運動會賽程表", "office": "學務處", "rule_category": "競賽"},
    {"announcement_id": "t-4", "label": "天氣", "label_set": "train", "title": "不是正式分類", "office": ""},
]
with tempfile.TemporaryDirectory() as tmp:
    path = os.path.join(tmp, "labels.json")
    json.dump({"format": "cy-news-classification-labels", "version": 1, "labels": labels}, open(path, "w", encoding="utf-8"), ensure_ascii=False)
    out = os.path.join(tmp, "out.csv")
    buf = io.StringIO()
    with contextlib.redirect_stdout(buf):
        q.main([path, "--host", host, "--out", out])
    text = buf.getvalue()
    assert "共 4 則" in text, text  # 重複的 t-1 和不在 13 類的 t-4 被排除
    assert "Qwen 和你一致：3/4（75%）" in text, text
    assert "現有規則和你一致：3/4（75%）" in text, text
    assert "教職員 → 研習活動：1 則" in text, text
    rows = list(csv.reader(open(out, encoding="utf-8-sig")))
    assert rows[0][:4] == ["一致", "你的答案", "Qwen", "規則"]
    assert len(rows) == 5
    assert calls[0]["think"] is False and calls[0]["options"]["temperature"] == 0
    assert calls[0]["format"]["properties"]["category"]["enum"] == q.IDS
    assert calls[0]["messages"][1]["content"] == "處室：學務處\n標題：校慶運動會賽程表"

    # 只比對盲測集
    with contextlib.redirect_stdout(io.StringIO()) as buf2:
        q.main([path, "--host", host, "--out", out, "--set", "blind"])
    assert "共 1 則" in buf2.getvalue()

    # 沒下載模型時給清楚的提示
    try:
        with contextlib.redirect_stdout(io.StringIO()):
            q.main([path, "--host", host, "--out", out, "--model", "qwen3:1.7b"])
        raise AssertionError("missing model must stop")
    except SystemExit as stop:
        assert "ollama pull qwen3:1.7b" in str(stop)

    # Ollama 沒開
    try:
        with contextlib.redirect_stdout(io.StringIO()):
            q.main([path, "--host", "http://127.0.0.1:9", "--out", out])
        raise AssertionError("closed server must stop")
    except SystemExit as stop:
        assert "連不到 Ollama" in str(stop)

    # 不是標記頁的 JSON
    bad = os.path.join(tmp, "bad.json")
    json.dump({"labels": []}, open(bad, "w", encoding="utf-8"))
    try:
        q.main([bad, "--host", host])
        raise AssertionError("wrong file must stop")
    except SystemExit as stop:
        assert "不是標記頁" in str(stop)

server.shutdown()
print("QWEN_LABEL_CHECK_PASS")
