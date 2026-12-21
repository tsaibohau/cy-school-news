"""問校務資料到期提醒：列出該重查的資料（體檢清單 cysh-audit.json 的 recheck 日期已到）、
法規庫修正日期和卡片上的條文不同、行事曆快用完、學生手冊換版。

用法：python3 tools/qa-intents/audit/freshness.py [--today 2027-02-01]
沒有東西到期時印「都還沒到期」，結束碼 0；有到期項目時結束碼 1（之後要接進 Actions 再說）。
"""
import json, os, sys, datetime

ROOT = os.path.abspath(os.path.join(os.path.dirname(__file__), "..", "..", ".."))
def load(p):
    with open(os.path.join(ROOT, p), encoding="utf-8") as f:
        return json.load(f)

def main(argv):
    today = datetime.datetime.now(datetime.timezone(datetime.timedelta(hours=8))).date().isoformat()
    if "--today" in argv: today = argv[argv.index("--today") + 1]
    audit = load("tools/qa-intents/audit/cysh-audit.json")
    deck = load("docs/data/qa-intents/cysh.json")
    kb = load("docs/data/knowledge/laws.json")
    info = load("docs/data/school-info/cysh.json")
    cal = load("docs/data/official-calendar-events.json")
    due = []

    for group in ("facts", "offices", "staff_lists", "intents", "replies", "engine", "old_facts"):
        for r in audit.get(group, []):
            d = str(r.get("recheck", ""))
            if len(d) == 10 and d[4] == "-" and d <= today:
                due.append(f"[{group}] {r['id']}：{r.get('recheck_when') or '到期'}（上次查 {r['checked']}）")
    ev = audit["events"]
    if ev["recheck"] <= today:
        due.append(f"[events] 卡片檔的行事曆只到 {ev['last_end']}（{','.join(ev['semesters'])}），{ev['recheck_when']}")

    # 法規：卡片抄的條文修正日期和法規庫不同（法規庫每週更新）
    for l in deck["laws"]:
        a = kb["amended"].get(l["law"])
        if a and a != l["amended"]:
            due.append(f"[laws] {l['law']} {l['article']}：卡片是 {l['amended']} 版，法規庫是 {a} 版")

    # 學生手冊換版
    if info["handbook"]["revision"] != audit["handbook_revision"]:
        due.append(f"[handbook] 學生手冊換版了：{audit['handbook_revision']} → {info['handbook']['revision']}，手冊來源的資訊條和卡片都要重查")

    # 每日行事曆只剩 30 天內的資料
    last = max((e.get("end_date") or e.get("start_date") or "") for e in cal) if cal else ""
    soon = (datetime.date.fromisoformat(today) + datetime.timedelta(days=30)).isoformat()
    if last and last < soon:
        due.append(f"[calendar] 每日行事曆最後一筆是 {last}，30 天內就沒有資料；看學校公布新學期行事曆了沒")

    if not due:
        print(f"{today}：都還沒到期")
        return 0
    print(f"{today}：{len(due)} 項要重查")
    for line in due: print("- " + line)
    return 1

if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
