# -*- coding: utf-8 -*-
import json
import os
import sys

out = sys.argv[1]
fails = []


def load(name):
    with open(os.path.join(out, name), encoding="utf-8") as f:
        return [json.loads(l) for l in f]


def ok(cond, msg):
    if not cond:
        fails.append(msg)


laws = load("laws_all.jsonl")
ok(len(laws) == 3, "laws_all 應有 3 條（已廢止的丟掉），實際 %d" % len(laws))
a2 = [r for r in laws if r["article_no"] == "第 2 條"][0]
ok(a2["pcode"] == "H0020045" and a2["chapter"].startswith("第 一 章"), "pcode/章節錯")
ok("第二項" in a2["text"], "多行條文被截斷")
ok(all(r["license"] == "政府資料開放授權條款-第1版" for r in laws), "授權欄位缺")
edu = load("laws_education.jsonl")
ok(len(edu) == 3, "education 子集應 3 條，實際 %d" % len(edu))
core = load("laws_core.jsonl")
ok(len(core) == 2 and all(r["law_name"] == "教育基本法" for r in core), "core 子集錯")
rep = json.load(open(os.path.join(out, "laws_report.json"), encoding="utf-8"))
ok("民法" in rep["core_missing"] and rep["laws_skipped_abolished"] == 1, "報告錯")

g = load("judgments_general.jsonl")
jids = [r["jid"] for r in g]
ok("TPSM,99,台上,2,20990102,1" not in jids, "應刪除清單沒生效")
ok("TPBA,99,訴,4,20990104,1" not in jids, "全形電話那筆應被丟掉")
ok(len(g) == 2, "general 應留 2 筆，實際 %d" % len(g))
s = [r for r in g if r["jid"].startswith("TPBA,99,訴,1")][0]
for bad in ("林志豪", "張文華", "陳美玲", "假名路", "0912-345-678", "A123456789"):
    ok(bad not in s["text"], "個資沒清掉：%s" % bad)
ok("臺北市立測試高級中學" in s["text"], "學校名稱不該被遮")
ok(s["case_type"] == "行政" and s["outcome"] == ["駁回"], "類別或結果錯：%s %s" % (s["case_type"], s["outcome"]))
gc = [r for r in g if r["grand_chamber"]]
ok(len(gc) == 1 and gc[0]["case_type"] == "民事" and gc[0]["court_level"] == "最高", "大法庭標記錯")
ok(g[0]["grand_chamber"] or g[0]["case_type"] != "民事", "排序錯")

sd = load("judgments_student_discipline.jsonl")
ok(len(sd) == 1 and sd[0]["jid"].startswith("TPBA,99,訴,1"), "學生懲處篩選錯：%s" % [r["jid"] for r in sd])

docs = load("docs_constitutional.jsonl")
ok(len(docs) == 1 and docs[0]["url"].startswith("https://cons."), "憲法文件錯")

if fails:
    print("FAIL")
    for f in fails:
        print(" -", f)
    sys.exit(1)
print("ALL OK (%d checks groups)" % 14)
