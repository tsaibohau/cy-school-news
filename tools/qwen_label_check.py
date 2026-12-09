#!/usr/bin/env python3
"""用本機的 Qwen（透過 Ollama）猜公告分類，和人工標記比對。

在自己的電腦上跑，公告標題不會送到任何外部服務。只用 Python 內建模組。

用法：
  1. 安裝 Ollama（https://ollama.com），然後下載模型：
       ollama pull qwen3:4b
  2. 在網站「管理員介面 → 公告分類標記」按「下載全部標記（JSON）」。
  3. 執行：
       python tools/qwen_label_check.py 嘉義校訊_分類標記_2026-12-09.json
     其他選項：--model qwen3:1.7b、--limit 20（先試 20 則）、--set train|blind|all

結果：
  - 畫面印出：模型和規則各自跟你的答案一致多少、每一類的找回率、最常認錯的組合。
  - 每一則的結果存成 CSV，放在 JSON 旁邊（不會放進專案資料夾）。
    CSV 含公告標題，請不要上傳或提交到 GitHub。
"""
import argparse
import collections
import csv
import json
import os
import sys
import time
import urllib.error
import urllib.request

# 與 docs/announcement-labeling.js 的 CATEGORIES 相同（tests/test_qwen_label_check.py 會檢查）。
CATEGORIES = [
    ("段考考試", "學生的段考、模擬考、補考、重補修、考程考場、成績查詢；英檢等學生報考的檢定"),
    ("升學", "升大學、升四技二專：學測、統測、繁星、個人申請、特殊選才、大學招生說明會、學習歷程"),
    ("招生編班", "本校招生：免試入學、續招、新生報到、編班、轉學考、國中生入學說明"),
    ("選課", "選課、多元選修、彈性學習、微課程、加退選、自主學習、寒暑假課業輔導、課表、調課、教科書版本"),
    ("競賽", "比賽與徵件的報名、辦法、賽程；選拔、徵文、徵稿（得獎結果不算）"),
    ("榮譽榜", "得獎、錄取、榮獲、賀詞、榜單喜訊、得獎名單"),
    ("獎助學金", "給學生的獎學金、助學金、補助、學雜費減免、就學貸款、物資贊助"),
    ("研習活動", "給學生的講座、營隊、研習、參訪、展覽、志工、典禮、體驗活動"),
    ("社團", "社團、社課、選社、轉社、社團評鑑、校隊、班聯會、學生會"),
    ("生活學務", "請假、服儀、制服、學生證、交通車、交通安全、午餐、宿舍、健康衛生、性平、霸凌防治"),
    ("教職員", "給老師與職員：教師研習、人事、甄選徵才、退休、採購招標、會計、政風、資安通報、公文轉知"),
    ("行政公告", "全校行政：行事曆、放假停課、停電施工、系統維護、場地借用、問卷、合作社、校園安全通知"),
    ("一般", "以上都不是：外部機關的宣導、資訊分享、與學生學校生活無直接關係的轉知"),
]
IDS = [c[0] for c in CATEGORIES]

SYSTEM_PROMPT = (
    "你是台灣高中公告的分類員。根據公告的標題和發布處室，從下列 13 類選出最合適的一類。\n\n"
    + "\n".join("- {}：{}".format(name, hint) for name, hint in CATEGORIES)
    + "\n\n判斷原則：\n"
    "1. 先看這則公告要誰做什麼事，「辦法」「計畫」「公告」「轉知」這些字不決定分類，看主題。\n"
    "2. 給學生的研習、講座歸研習活動；給老師、職員的研習（教師增能、種子教師、公務人員）歸教職員。\n"
    "3. 比賽報名、辦法、賽程、選拔歸競賽；得獎、錄取名單、賀詞歸榮譽榜。\n"
    "4. 升大學歸升學；本校收新生歸招生編班。\n"
    "5. 考試的時間、地點、範圍歸段考考試；升學考試的報名與分發歸升學。\n"
    "6. 寒暑假課業輔導歸選課；寒暑假營隊歸研習活動。\n"
    "7. 全校放假停課歸行政公告；只針對學生生活的規定歸生活學務。\n"
    "8. 一則講兩件事，選主要的那件（通常是標題前半段）。能歸到其他 12 類就不要選一般。\n"
    "只回答 JSON，例如 {\"category\": \"競賽\"}。"
)

RESPONSE_SCHEMA = {
    "type": "object",
    "properties": {"category": {"type": "string", "enum": IDS}},
    "required": ["category"],
}


def user_prompt(row):
    office = (row.get("office") or "").strip()
    lines = []
    if office:
        lines.append("處室：" + office)
    lines.append("標題：" + (row.get("title") or "").strip())
    return "\n".join(lines)


# Ollama 在本機：不走系統的網路代理，標題也就不會經過任何代理伺服器。
_OPENER = urllib.request.build_opener(urllib.request.ProxyHandler({}))


def http_json(url, payload=None, timeout=300):
    data = None if payload is None else json.dumps(payload).encode("utf-8")
    req = urllib.request.Request(url, data=data, headers={"Content-Type": "application/json"})
    with _OPENER.open(req, timeout=timeout) as resp:
        return json.loads(resp.read().decode("utf-8"))


def parse_category(text):
    """模型回的 JSON 取 category；格式不對時找回答裡出現的分類名稱。"""
    text = (text or "").strip()
    try:
        value = json.loads(text).get("category")
        if value in IDS:
            return value
    except (ValueError, AttributeError):
        pass
    hits = [name for name in IDS if name in text]
    return hits[0] if len(hits) == 1 else None


def classify(host, model, row):
    body = http_json(host.rstrip("/") + "/api/chat", {
        "model": model,
        "messages": [
            {"role": "system", "content": SYSTEM_PROMPT},
            {"role": "user", "content": user_prompt(row)},
        ],
        "stream": False,
        "think": False,
        "format": RESPONSE_SCHEMA,
        "options": {"temperature": 0, "num_predict": 32},
    })
    return parse_category((body.get("message") or {}).get("content"))


def check_server(host, model):
    try:
        http_json(host.rstrip("/") + "/api/version", timeout=10)
    except (urllib.error.URLError, OSError):
        sys.exit("連不到 Ollama（{}）。請先安裝並打開 Ollama。".format(host))
    tags = http_json(host.rstrip("/") + "/api/tags", timeout=10)
    names = {m.get("name") for m in tags.get("models", [])} | {m.get("model") for m in tags.get("models", [])}
    if model not in names and model + ":latest" not in names:
        sys.exit("還沒有模型 {0}。請先執行：ollama pull {0}".format(model))


def load_labels(path, which):
    with open(path, encoding="utf-8") as f:
        data = json.load(f)
    if data.get("format") != "cy-news-classification-labels":
        sys.exit("這不是標記頁下載的 JSON。")
    rows = [r for r in data.get("labels", []) if r.get("label") in IDS and (r.get("title") or "").strip()]
    if which != "all":
        rows = [r for r in rows if r.get("label_set") == which]
    # 同一則有兩位管理員標記時只留第一筆，避免重複計分。
    seen, unique = set(), []
    for r in rows:
        if r.get("announcement_id") not in seen:
            seen.add(r.get("announcement_id"))
            unique.append(r)
    return unique


def macro_f1(pairs):
    """pairs: [(正確答案, 預測)]。各類 F1 平均（只算有出現過的類別）。"""
    classes = {gold for gold, _ in pairs} | {pred for _, pred in pairs if pred}
    scores = []
    for c in classes:
        tp = sum(1 for g, p in pairs if g == c and p == c)
        fp = sum(1 for g, p in pairs if g != c and p == c)
        fn = sum(1 for g, p in pairs if g == c and p != c)
        if tp == 0:
            scores.append(0.0)
            continue
        precision, recall = tp / (tp + fp), tp / (tp + fn)
        scores.append(2 * precision * recall / (precision + recall))
    return sum(scores) / len(scores) if scores else 0.0


def summarize(results):
    """results: [{'label', 'model', 'rule'}]。回傳畫面要印的文字。"""
    n = len(results)
    out = []
    model_pairs = [(r["label"], r["model"]) for r in results]
    model_ok = sum(1 for g, p in model_pairs if g == p)
    out.append("共 {} 則".format(n))
    out.append("Qwen 和你一致：{}/{}（{:.0%}），各類平均 F1 {:.2f}".format(model_ok, n, model_ok / n, macro_f1(model_pairs)))
    ruled = [r for r in results if r.get("rule") in IDS]
    if ruled:
        rule_pairs = [(r["label"], r["rule"]) for r in ruled]
        rule_ok = sum(1 for g, p in rule_pairs if g == p)
        out.append("現有規則和你一致：{}/{}（{:.0%}），各類平均 F1 {:.2f}".format(rule_ok, len(ruled), rule_ok / len(ruled), macro_f1(rule_pairs)))
        both = sum(1 for r in ruled if r["model"] == r["rule"])
        both_ok = sum(1 for r in ruled if r["model"] == r["rule"] == r["label"])
        if both:
            out.append("Qwen 和規則一樣的 {} 則裡，答對 {} 則（{:.0%}）—— 這些可以考慮只快速確認".format(both, both_ok, both_ok / both))
    out.append("")
    out.append("每一類（你標的數量 → Qwen 找回幾則）：")
    by_label = collections.defaultdict(list)
    for r in results:
        by_label[r["label"]].append(r)
    for name in IDS:
        rows = by_label.get(name)
        if rows:
            hit = sum(1 for r in rows if r["model"] == name)
            out.append("  {}：{} → {}（{:.0%}）".format(name, len(rows), hit, hit / len(rows)))
    confusions = collections.Counter((r["label"], r["model"] or "（沒回答）") for r in results if r["model"] != r["label"])
    if confusions:
        out.append("")
        out.append("最常認錯（你的答案 → Qwen 猜的）：")
        for (gold, pred), count in confusions.most_common(8):
            out.append("  {} → {}：{} 則".format(gold, pred, count))
    return "\n".join(out)


def main(argv=None):
    parser = argparse.ArgumentParser(description="用本機 Qwen 猜公告分類，和人工標記比對。")
    parser.add_argument("labels", help="標記頁下載的 JSON 檔")
    parser.add_argument("--model", default="qwen3:4b", help="Ollama 模型名稱（預設 qwen3:4b）")
    parser.add_argument("--host", default=os.environ.get("OLLAMA_HOST", "http://127.0.0.1:11434"))
    parser.add_argument("--set", dest="which", choices=["train", "blind", "all"], default="all", help="比對哪一組標記")
    parser.add_argument("--limit", type=int, default=0, help="只跑前幾則（先試看看）")
    parser.add_argument("--out", help="結果 CSV 路徑（預設放在 JSON 旁邊）")
    args = parser.parse_args(argv)
    if hasattr(sys.stdout, "reconfigure"):
        sys.stdout.reconfigure(encoding="utf-8")
    if not args.host.startswith("http"):
        args.host = "http://" + args.host

    rows = load_labels(args.labels, args.which)
    if args.limit:
        rows = rows[: args.limit]
    if not rows:
        sys.exit("JSON 裡沒有可以比對的標記。")
    check_server(args.host, args.model)

    out_path = args.out or os.path.join(
        os.path.dirname(os.path.abspath(args.labels)),
        "qwen比對_{}_{}.csv".format(args.model.replace(":", "-").replace("/", "-"), time.strftime("%Y%m%d-%H%M")))
    results, started = [], time.time()
    print("用 {} 比對 {} 則…".format(args.model, len(rows)))
    for i, row in enumerate(rows, 1):
        try:
            guess = classify(args.host, args.model, row)
        except (urllib.error.URLError, OSError, ValueError) as error:
            print("  第 {} 則失敗：{}".format(i, error))
            guess = None
        results.append({"label": row["label"], "model": guess, "rule": row.get("rule_category"),
                        "announcement_id": row.get("announcement_id"), "label_set": row.get("label_set"),
                        "office": row.get("office") or "", "title": row.get("title")})
        if i == 1 or i % 10 == 0 or i == len(rows):
            per = (time.time() - started) / i
            print("  {}/{}，每則約 {:.1f} 秒，還要約 {:.0f} 分鐘".format(i, len(rows), per, per * (len(rows) - i) / 60))

    with open(out_path, "w", encoding="utf-8-sig", newline="") as f:
        writer = csv.writer(f)
        writer.writerow(["一致", "你的答案", "Qwen", "規則", "處室", "標題", "公告編號", "組別"])
        for r in results:
            writer.writerow(["是" if r["model"] == r["label"] else "否", r["label"], r["model"] or "", r["rule"] or "",
                             r["office"], r["title"], r["announcement_id"], r["label_set"]])

    print()
    print(summarize(results))
    print()
    print("每一則的結果：" + out_path)
    print("（CSV 含公告標題，請不要上傳或提交到 GitHub。）")


if __name__ == "__main__":
    main()
