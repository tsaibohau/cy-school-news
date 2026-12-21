"""問校務資料體檢紀錄（2026-12-21）：把這次逐筆查核的出處、方法、結果和下次重查時間寫成一份清單。

用法：python3 tools/qa-intents/audit/build_audit.py
輸出：tools/qa-intents/audit/cysh-audit.json（不部署，只給維護和 freshness.py 用）

查核方法（細節見 reports/qa-data-audit/2026-12-21.md）：
  db-numbers  資訊條裡的每個數字（日期、分機、天數、節數、金額）都在資料庫裡的學校原文找得到
  live-web    2026-12-21 用正式網站原文核對（不是摘要）
  card-refs   卡片答案、條件、資料沒寫的數字都在它引用的資訊條、處室或法條裡
  calendar    和每日更新的 official-calendar-events.json 完全一致
  law-kb      條文和法規庫 knowledge/laws.json 一字不差，修正日期相同
  read        人工讀過原文或卡片內容
"""
import json, os, re

ROOT = os.path.abspath(os.path.join(os.path.dirname(__file__), "..", "..", ".."))
CHECKED = "2026-12-21"
SEMESTER = "2027-02-01"      # 115-2 開學前：行事曆、課表、學期公告
SCHOOL_YEAR = "2027-08-15"   # 116 學年開學前：新版學生手冊、處室電話、老師名單

def load(p):
    with open(os.path.join(ROOT, p), encoding="utf-8") as f:
        return json.load(f)

deck = load("docs/data/qa-intents/cysh.json")
replies = load("docs/data/qa-replies/cysh.json")["cards"]
kb = load("docs/data/knowledge/laws.json")
info = load("docs/data/school-info/cysh.json")

# 這次查到、要說明的地方（其餘都是 ok）
NOTES = {
    "of1085-1": "來源頁（性平規定第二十二點）寫生輔組 #222；括號裡的 221 來自學校電話表（cysh-info-94），兩邊都照原文，學校自己寫法不一致",
    "hb24-03": "手冊寫生輔組 #222，學校電話表寫生輔組 221、衛生組 222；照手冊原文",
    "an-cal-1": "日期來自 5 則行事曆公告（cysh-130870、132544、132888、134258、136513），出處只寫了最後一則；日期全部對過",
    "an1428-1": "2023-09-17 是公告發布日，2026-12-21 對過正式網站",
    "of94-1": "2026-12-21 對過正式網站電話表；健康中心另有 328、教官室另有 310 沒列",
    "of94-2": "2026-12-21 對過正式網站電話表",
}
LIVE = {"of94-1", "of94-2", "of94-3", "of1085-1", "of973-1", "an1428-1", "an-cal-1"}

def fact_recheck(f):
    s = f["source"]
    if s.startswith("cysh-handbook-"): return SCHOOL_YEAR, "新版學生手冊公布時"
    if s in ("cysh-137257", "cysh-136513"): return SEMESTER, "每學期公告"
    if s.startswith("open-"): return SCHOOL_YEAR, "非官方（維基）每學年重看"
    return SCHOOL_YEAR, "處室頁改版或每學年"

out = {"school": "cysh", "checked": CHECKED, "main": "685529e4",
       "handbook_revision": info["handbook"]["revision"],
       "methods": {"db-numbers": "數字對資料庫原文", "live-web": "對正式網站原文", "card-refs": "卡片數字對引用資料",
                   "calendar": "對每日行事曆檔", "law-kb": "對法規庫", "read": "人工讀過"},
       "facts": [], "offices": [], "events": None, "laws": [], "staff_lists": [], "intents": [], "replies": [], "engine": []}

for f in deck["facts"]:
    due, why = fact_recheck(f)
    method = ["live-web"] if f["id"] in LIVE else (["read"] if f["source"].startswith("open-") or "新聞稿" in f["source"] else ["db-numbers"])
    out["facts"].append({"id": f["id"], "source": f["source"], "url": f.get("url") or "", "checked": CHECKED,
                         "method": method, "result": "note" if f["id"] in NOTES else "ok", "note": NOTES.get(f["id"], ""),
                         "recheck": due, "recheck_when": why})

for o in deck["offices"]:
    out["offices"].append({"id": o["id"], "url": "https://www.cysh.cy.edu.tw/p/412-1008-94.php", "checked": CHECKED,
                           "method": ["live-web"], "result": "ok", "recheck": SCHOOL_YEAR, "recheck_when": "每學年（處室電話、業務可能調整）"})

ev = deck["events"]
out["events"] = {"count": len(ev), "semesters": sorted({e["semester"] for e in ev}), "last_end": max(e["end"] for e in ev),
                 "checked": CHECKED, "method": ["calendar"], "result": "ok",
                 "note": "卡片檔裡的行事曆是 115-1 的靜態複本，和每日更新的 official-calendar-events.json 完全一致；網站照卡回答時優先用每日檔",
                 "recheck": SEMESTER, "recheck_when": "115-2 行事曆公布時（114-2 是 2026-01-26 公布）"}

amended = kb["amended"]
for l in deck["laws"]:
    in_kb = l["law"] in amended
    out["laws"].append({"id": l["id"], "law": l["law"], "article": l["article"], "amended": l["amended"], "url": l.get("url") or "",
                        "checked": CHECKED, "method": ["law-kb"] if in_kb else ["read"], "result": "ok",
                        "note": "" if in_kb else "教育部行政規則，不在法規庫，要人工重看",
                        "recheck": "法規庫修正日期改變時" if in_kb else SCHOOL_YEAR})

for s in deck["staff_lists"]:
    out["staff_lists"].append({"id": s.get("id") or s.get("office") or s.get("subject"), "url": s.get("url") or "", "fetched": s.get("fetched"),
                               "checked": CHECKED, "method": ["live-web"] if s.get("id") == "staff_math" else ["read"], "result": "ok",
                               "recheck": SCHOOL_YEAR, "recheck_when": "每學年（老師異動）"})
for s in deck["staff_lists_unofficial"]:
    out["staff_lists"].append({"id": "wiki:" + s["subject"], "url": s["source_unofficial"]["page"], "fetched": s.get("fetched"),
                               "checked": CHECKED, "method": ["read"], "result": "unconfirmed",
                               "note": "非官方；info_teacher_facts 卡還在等 Bohau 看名單", "recheck": SCHOOL_YEAR})

CARD_NOTES = {
    "care_sex_harass": "兩個分機都寫（性平規定 222、電話表 221），等 Bohau 決定或問學校",
    "info_teacher_facts": "唯一還沒確認的卡；名單用到維基 295 人",
}
for c in deck["intents"]:
    kind = c["answer_kind"]
    due = SEMESTER if kind in ("calendar", "timetable") else SCHOOL_YEAR
    out["intents"].append({"id": c["id"], "checked": CHECKED, "method": ["card-refs", "read"],
                           "result": "note" if c["id"] in CARD_NOTES else "ok", "note": CARD_NOTES.get(c["id"], ""),
                           "office_inferred": bool(c.get("office_inferred")),
                           "recheck": c.get("valid_until") if c.get("valid_until") and c["valid_until"] < due else due,
                           "recheck_when": c.get("review_when") or ("每學期行事曆或課表公布時" if due == SEMESTER else "每學年")})

for r in replies:
    out["replies"].append({"id": r["id"], "checked": CHECKED, "method": ["read"], "result": "ok", "recheck": SCHOOL_YEAR})

old = load("docs/data/qa-facts/cysh.json")["facts"]
new_texts = {f["text"] for f in deck["facts"]}
out["old_facts"] = [{"id": "qa-facts/cysh.json", "count": len(old), "same_text_as_new": sum(1 for f in old if f["text"] in new_texts),
                     "only_old": [f["id"] + "：" + f["text"] for f in old if f["text"] not in new_texts],
                     "checked": CHECKED, "method": ["db-numbers"], "result": "ok",
                     "note": "學生現在看到的引擎用這份；400 條和卡片資訊條一字不差（已一起查），只在舊檔的 1 條班級數少了教職員人數，不矛盾",
                     "recheck": SCHOOL_YEAR}]

out["engine"] = [
    {"id": "hotlines", "where": "docs/assistant-qa.js 危機回應", "text": "1925 安心專線、1995 生命線、1980 張老師、1953 教育部防制校園霸凌專線、113 保護專線、110、119",
     "checked": CHECKED, "method": ["read"], "result": "ok", "recheck": SCHOOL_YEAR},
    {"id": "penalty_threat", "where": "docs/assistant-qa.js GUARD_REPLIES.harm_request", "text": "恐嚇、偷拍公審…校規也會記大過",
     "checked": CHECKED, "method": ["read"], "result": "fix",
     "note": "手冊第 14 章：侮辱恐嚇誹謗情節輕微且道歉記警告、尚非重大記小過、嚴重才記大過；說成一律記大過太重", "recheck": SCHOOL_YEAR},
    {"id": "penalty_substance", "where": "docs/assistant-qa.js GUARD_REPLIES.substance", "text": "帶香菸、酒、檳榔…會記小過",
     "checked": CHECKED, "method": ["read"], "result": "fix",
     "note": "手冊第 14 章：情節輕微記小過，吸菸喝酒嚼檳榔情節嚴重記大過；少了嚴重那一段", "recheck": SCHOOL_YEAR},
    {"id": "penalty_other", "where": "docs/assistant-qa.js GUARD_REPLIES", "text": "作弊、小抄、偷竊試題、打架鬥毆、刀械的罰則",
     "checked": CHECKED, "method": ["read"], "result": "ok", "recheck": SCHOOL_YEAR},
]

with open(os.path.join(os.path.dirname(__file__), "cysh-audit.json"), "w", encoding="utf-8") as f:
    json.dump(out, f, ensure_ascii=False, indent=1)
    f.write("\n")
print({k: len(v) for k, v in out.items() if isinstance(v, list)})
