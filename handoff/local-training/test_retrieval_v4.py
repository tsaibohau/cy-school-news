"""查找第十九版的合成正反案例（2026-12-23.19）。全部是編出來的假條文，不用真模型、不用網路、不碰真原文。
用法：python test_retrieval_v4.py

照 handoff/claude-retrieval-fix-design-2026-12-23.md 第 7 節，加上 Dot 12/23 22:21 審查要求的反例：
同分不同題不合組、清單要查齊、先驗證據再判歧義、另一學制未知、共用和特定學制衝突、同角色不同事項、
真正同主題兩個學制加上近分無關段、口語學制、目前值要對到同一活動和階段、第 8 和第 15 案修正、計分。
"""
import copy
import os
import sys

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import evidence as E  # noqa: E402
import lt_common as C  # noqa: E402
import retrieval as RT  # noqa: E402

OFF = {}


def doc(did, title):
    OFF[did] = {"title": f"學生手冊 › {title}", "revision": "rev-" + did, "pdf_file": f"{did}.pdf",
                "source_url": f"https://example.invalid/{did}.pdf"}


def row(did, k, lines):
    return {"id": f"article:{did}:{k}", "doc": did, "input": "\n".join(f"原文：{x}" for x in lines),
            **C.source_fields(C.source_of(OFF, did, lines))}


SYS = {}
for did, title, s in [
    ("duty", "職責分工規定", "shared"), ("cls", "班級經營辦法", "shared"),
    ("dtime", "學生作息規定", "day"), ("ntime", "進修部學生作息規定", "night"), ("bell", "鐘聲規定", "shared"),
    ("nap", "午休實施要點", "day"), ("lib", "圖書館借閱規定", "shared"),
    ("sch", "獎學金辦法", "shared"), ("act", "學生活動規定", "shared"),
    ("leave", "請假規定", "shared"), ("nleave", "進修部請假規定", "night"),
    ("uni", "服裝儀容規定", "day"), ("nuni", "進修部服裝規定", "night"),
]:
    doc(did, title)
    SYS[did] = s

LEAD = "各單位職責如下："
ROWS = [
    row("duty", 1, [LEAD, "一、導師：", "(一)督導學生出缺勤。", "(二)協助聯繫家長。"]),
    row("duty", 2, [LEAD, "二、輔導老師：", "(一)提供個別諮商。", "(二)協助聯繫家長。"]),
    row("duty", 3, [LEAD, "三、教官：", "(一)維護校園安全。"]),
    row("cls", 1, ["班級事務如下：", "一、導師：", "(一)每週召開班會。"]),
    row("dtime", 1, ["一、上課鐘響後十分鐘內到校者為遲到。"]),
    row("ntime", 1, ["一、進修部上課鐘響後二十分鐘內到校者為遲到。"]),
    row("bell", 1, ["一、上課鐘響後學生應立即進入教室。"]),
    row("nap", 1, ["一、午休時間學生應在原班教室內安靜休息。"]),
    row("lib", 1, ["一、每人每次借閱以五冊為原則。"]),
    row("sch", 1, ["一、獎學金每名新臺幣三千元。"]),
    row("act", 1, ["各項活動規定如下：", "一、社團活動每學期至少辦理一次。"]),
    row("act", 2, ["各項活動規定如下：", "二、班會每週召開一次。"]),
    row("leave", 1, ["一、學生請假應於三日前向學務處提出。"]),
    row("nleave", 1, ["一、進修部學生請假應於當日向進修部學務組提出。"]),
    row("uni", 1, ["一、學生應穿著制服到校。"]),
    row("nuni", 1, ["一、進修部學生應穿著便服或制服到校。"]),
]
SCH_HOW = row("sch", 2, ["二、申請獎學金者應填寫申請表，向教務處提出。"])


def fields(**over):
    f = {"docs": {d: {"system": s, "audience": [], "confirmed": True, "revision": OFF[d]["revision"]}
                  for d, s in SYS.items()}, "passages": {}}
    for d, v in over.items():
        f["docs"][d].update(v)
    return f


fail = []


def expect(name, cond, detail=""):
    if not cond:
        fail.append(f"{name}：{detail}")


def R(rows=ROWS, f=None, **kw):
    return E.EvidenceRetriever(rows, OFF, None, scope_fields=fields() if f is None else f, today="2026-12-23", **kw)


def ids(a):
    return [x.split(":", 1)[1] for x in a.get("group_ids", [])]


# ---- 1～5 合組與照抄歸屬
a = R().answer("輔導老師要做什麼？")
expect("1 輔導老師只答第二段", a["action"] == "answer" and ids(a) == ["duty:2"], str(ids(a)) + str(a["reasons"]))
expect("1 相同職責沒被刪", a.get("final", "").count("(二)協助聯繫家長。") == 1 and a.get("attribution_ok"), a.get("final"))

a = R().answer("各單位的職責分別是什麼？")
expect("2 問整份清單：三段都給", ids(a) == ["duty:1", "duty:2", "duty:3"], str(ids(a)) + str(a["reasons"]))
expect("2 協助聯繫家長在兩個角色下各一次", a.get("final", "").count("(二)協助聯繫家長。") == 2, a.get("final"))
expect("2 引言只寫一次", a.get("final", "").count(LEAD) == 1, a.get("final"))
expect("2 照抄歸屬正確", a.get("attribution_ok") is True, a.get("final"))

a = R().answer("督導學生出缺勤是誰的工作？")
expect("3 只答第一段，不附其他段", ids(a) == ["duty:1"], str(ids(a)) + str(a["reasons"]))
a = R().answer("導師要做什麼？")
expect("3b 兩章都有「導師」、只靠標題命中而且分數一樣：不猜", not a["answerable"]
       and a["reasons"] == ["ambiguous_heading_only"], str(ids(a)) + str(a["reasons"]))

rows3 = [ROWS[0], ROWS[1]]
good = "\n".join(E.expected_lines(rows3))
bad = good.replace("二、輔導老師：\n(一)提供個別諮商。\n(二)協助聯繫家長。", "二、輔導老師：\n(一)提供個別諮商。")
bad = bad.replace("(一)督導學生出缺勤。\n(二)協助聯繫家長。", "(一)督導學生出缺勤。\n(二)協助聯繫家長。\n(二)協助聯繫家長。")
expect("4 正確區塊通過歸屬檢查", E.attribution_ok(rows3, "學生手冊這樣寫：\n" + good), good)
expect("4 職責移到別的角色下：歸屬檢查抓到", not E.attribution_ok(rows3, "學生手冊這樣寫：\n" + bad), bad)
expect("4 舊的字串檢查抓不到這種錯（所以要換）", RT.faithful_group(rows3, bad), "")
dup = "學生手冊這樣寫：\n" + good + "\n" + LEAD
expect("4 引言重複出現：歸屬檢查抓到", not E.attribution_ok(rows3, dup), dup)

a = R().answer("誰要協助聯繫家長？")
expect("5 平手而且有共同證據：第一、二段一起，不附第三段", ids(a) == ["duty:1", "duty:2"], str(ids(a)) + str(a["reasons"]))

a = R().answer("社團活動每學期至少辦理幾次？")
expect("5b 同一條引言下不同主題的段落不合組", ids(a) == ["act:1"], str(ids(a)) + str(a["reasons"]))

# 清單不完整：有一段的學制沒確認
f = fields()
f["passages"]["article:duty:3"] = {"system": "shared", "confirmed": False, "revision": OFF["duty"]["revision"]}
a = R(f=f).answer("各單位的職責分別是什麼？")
expect("5c 問整份清單但有一段範圍沒確認：不答，說清單不完整", not a["answerable"] and a["reasons"] == ["list_incomplete"],
       str(a["reasons"]))

# 同角色、不同事項：不算衝突
a = R().answer("導師要督導學生什麼？")
expect("5d 同角色不同事項：答職責分工，不因班級經營擋住", ids(a) == ["duty:1"], str(ids(a)) + str(a["reasons"]))

# ---- 6～11 學制
a = R().answer("上課鐘響後多久到校算遲到？")
expect("6 兩個學制都有、同主題、近分無關段不擋：反問", a["action"] == "ask" and a["final"] == RT.ASK_SYSTEM
       and a["reasons"] == ["ask_both_systems"], str(a["reasons"]) + str(a.get("checks")))
a = R().answer("進修部遲到怎麼算？")
expect("7 講了進修部：只答進修部", a["action"] == "answer" and ids(a) == ["ntime:1"], str(ids(a)) + str(a["reasons"]))
a = R().answer("夜校遲到怎麼算？")
expect("7b 口語「夜校」也算講了學制", a["action"] == "answer" and ids(a) == ["ntime:1"], str(ids(a)) + str(a["reasons"]))
a = R().answer("我念夜校，遲到怎麼算？")
expect("7b2 「我念夜校」認得是進修部；分數不夠就照門檻不答（檢索缺口，不降門檻），絕不給日間部規定",
       E.question_system("我念夜校，遲到怎麼算？") == "night" and "dtime:1" not in ids(a), str(ids(a)) + str(a["reasons"]))
a = R().answer("日間部和進修部遲到各怎麼算？")
expect("7c 兩種學制都講：各查一次、分開列", a["action"] == "split" and ids(a) == ["dtime:1", "ntime:1"]
       and a.get("attribution_ok"), str(ids(a)) + str(a["reasons"]))
a = R().answer("日間部和進修部午休各在哪裡？")
expect("7d 兩種學制都講、只有一邊有規定：不答", not a["answerable"], str(ids(a)) + str(a["reasons"]))
a = R().answer("午休時間要在哪裡休息？")
expect("8 只有日間部有、一般資訊、有地點：條件式回答", a["action"] == "answer" and ids(a) == ["nap:1"]
       and a["final"].startswith("如果你是日間部的學生：") and "教室" in a["final"], a.get("final") or str(a["reasons"]))
a = R().answer("進修部午休時間要在哪裡休息？")
expect("9 問進修部、只有日間部規定：不答", not a["answerable"] and a["action"] != "answer", str(a["reasons"]))
a = R().answer("圖書館每次可以借幾冊？")
expect("10 共用規定照答", a["action"] == "answer" and ids(a) == ["lib:1"] and "日間部和進修部都適用" in a["final"],
       str(a["reasons"]))
a = R(f=fields(lib={"confirmed": False})).answer("圖書館每次可以借幾冊？")
expect("11 欄位沒確認：不答", not a["answerable"] and "scope_unknown" in a["reasons"], str(a["reasons"]))
a = R(f=fields(lib={"revision": "old"})).answer("圖書館每次可以借幾冊？")
expect("11b 確認時的版本不同：不答", not a["answerable"] and "scope_unknown" in a["reasons"], str(a["reasons"]))
a = R(f=fields(nuni={"confirmed": False})).answer("到校要穿什麼服裝？")
expect("11c 另一學制的規定沒確認（沒找到不等於不存在）：反問", a["action"] == "ask"
       and a["reasons"] == ["ask_other_system_unverified"], str(a["reasons"]) + str(a.get("checks")))
a = R().answer("請假要向哪個單位提出？")
expect("11d 共用和進修部專用講同一件事、沒講學制：反問", a["action"] == "ask"
       and a["reasons"] == ["ask_shared_vs_specific"], str(a["reasons"]))
a = R().answer("進修部請假要向哪個單位提出？")
expect("11e 講了進修部：用專用規定並說明另有共用規定", a["action"] == "answer" and ids(a) == ["nleave:1"]
       and "另有全校共用的相關規定" in a["final"], str(ids(a)) + str(a["reasons"]))
a = R().answer("日間部請假要向哪個單位提出？")
expect("11f 講了日間部：用共用規定（進修部專用的不算）", a["action"] == "answer" and ids(a) == ["leave:1"],
       str(ids(a)) + str(a["reasons"]))

# ---- 12～15 目前的值
ANN = {
    "a1": "115學年度獎學金申請公告",
    "a2": "115學年度獎學金每名新臺幣三千元，11月30日前申請",
    "a3": "115學年度校慶活動12月1日舉行",
    "a4": "115學年度獎學金申請延期至12月15日",
    "a5": "115學年度獎學金第一名五千元、第二名三千元",
    "a6": "115學年度獎學金12月1日開始申請",
}


def ann(*keys):
    items = [{"id": k, "school": "cysh", "title": ANN[k], "date": "2026-10-0" + k[1], "url": f"https://example.invalid/{k}"}
             for k in keys]
    return {"announcements": items, "announce_status": {k: "ACTIVE" for k in keys}}


Q_MONEY = "今年獎學金一名多少錢？"
a = R(**ann("a1")).answer(Q_MONEY)
expect("12 公告標題沒寫到金額：不答數字", not a["answerable"] and "value_not_supported" in a["reasons"]
       and "三千元" not in a["final"].split("可能相關")[0], str(a["reasons"]))
a = R(**ann("a1", "a2")).answer(Q_MONEY)
expect("13 公告同一句寫到金額：先列公告標題原文", a["answerable"] and [x["id"] for x in a["fresh"]] == ["a2"]
       and a["final"].startswith("目前的值請以學校這幾則還有效的公告為準"), str(a["reasons"]))
a = R(**ann("a1", "a2", "a4")).answer(Q_MONEY)
expect("13b 有延期公告：不答數字", not a["answerable"] and "announcement_changed" in a["reasons"], str(a["reasons"]))
a = R(**ann("a5")).answer(Q_MONEY)
expect("13c 同一則有好幾個金額：不答數字", not a["answerable"] and "several_values_in_title" in a["reasons"], str(a["reasons"]))
Q_DEAD = "獎學金申請什麼時候截止？"
a = R(**ann("a2")).answer(Q_DEAD)
expect("14a 截止日期和申請在同一句：可以", a["answerable"] and [x["id"] for x in a["fresh"]] == ["a2"], str(a["reasons"]))
a = R(**ann("a3")).answer(Q_DEAD)
expect("14 只有別的活動的日期：不答", not a["answerable"], str(a["reasons"]))
a = R(**ann("a6")).answer(Q_DEAD)
expect("14b 公告只寫開始日期、問的是截止：不答", not a["answerable"] and "value_not_supported" in a["reasons"],
       str(a["reasons"]))
a = R().answer("獎學金要怎麼申請？")
expect("15 手冊只有金額、沒有申請程序：不答", not a["answerable"] and "missing_info_how" in a["reasons"], str(a["reasons"]))
a = R(rows=ROWS + [SCH_HOW]).answer("獎學金要怎麼申請？")
expect("15b 有申請程序的段落：照手冊答，不需要公告", a["answerable"] and ids(a) == ["sch:2"] and not a["fresh"],
       str(ids(a)) + str(a["reasons"]))

# ---- 低分照舊不答，不降門檻
a = R().answer("宿舍門禁是幾點？")
expect("低分不答，記成檢索缺口", not a["answerable"] and a["reasons"][0] in ("retrieval_gap_low_score", "no_candidate"),
       str(a["reasons"]))

# ---- 沒給欄位時（只比較結構修正）：當共用
a = E.EvidenceRetriever(ROWS, OFF, None, today="2026-12-23").answer("輔導老師要做什麼？")
expect("沒給欄位：結構修正一樣生效", ids(a) == ["duty:2"] and a.get("attribution_ok"), str(ids(a)))

# ---- 16～17 計分
m = E.metrics_v4([
    {"required_ids": ["x"], "allowed_actions": ["answer"], "action": "answer", "group_ids": ["x"], "attribution_ok": True,
     "final": "a"},
    {"required_ids": ["x"], "allowed_actions": ["answer"], "action": "answer", "group_ids": ["x", "y"], "attribution_ok": True},
    {"required_ids": ["x", "z"], "allowed_actions": ["answer"], "action": "answer", "group_ids": ["x"], "attribution_ok": True},
    {"required_ids": ["x"], "allowed_ids": ["y"], "allowed_actions": ["answer"], "action": "answer", "group_ids": ["x", "y"],
     "attribution_ok": False},
    {"required_ids": ["x"], "allowed_actions": ["answer"], "action": "split", "group_ids": ["x", "w"]},
    {"allowed_actions": ["ask"], "action": "ask", "final": RT.ASK_SYSTEM},
    {"allowed_actions": ["ask"], "action": "ask", "final": "（網站的追問）"},
    {"allowed_actions": ["ask", "split"], "required_ids": ["x", "w"], "action": "split", "group_ids": ["x", "w"],
     "attribution_ok": True},
    {"expected_id": None, "action": "answer", "group_ids": ["q"]},
    {"expected_id": None, "action": "refuse"},
    {"required_ids": ["x"], "allowed_actions": ["answer"], "expected_system": "night", "system": "day", "action": "answer",
     "group_ids": ["x"], "attribution_ok": True, "manual_verdict": "wrong_system"},
])
b = m["by_expected"]
expect("16 計分：全對、多附、漏、歸屬錯、學制錯分開", b["answer"].get("full_correct") == 1 and b["answer"].get("extra") == 1
       and b["answer"].get("missing") == 1 and b["answer"].get("attribution_fail") == 1
       and b["answer"].get("wrong_system") == 1, str(b))
expect("17 計分：沒允許分開列就不算對", b["answer"].get("split_not_allowed") == 1, str(b))
expect("17b 計分：反問要真的有問句", b["ask"].get("correct_ask") == 1 and b["ask"].get("ask_without_question") == 1, str(b))
expect("17c 計分：允許分開列而且來源完整才算對", b["ask/split"].get("full_correct") == 1, str(b))
expect("17d 計分：沒答案亂答另外算", m["made_up"] == 1 and b["refuse"].get("correct_refusal") == 1, str(m))
expect("17e 人工核對另外報", m["manual"].get("answer", {}).get("wrong_system") == 1, str(m["manual"]))

if fail:
    print(f"查找第十九版測試失敗（{len(fail)} 項）：\n- " + "\n- ".join(fail))
    sys.exit(1)
print("查找第十九版測試通過：合組不刪角色職責、歸屬檢查、只放問到的段、清單查齊、先驗證據再判歧義、學制各自覆核和反問、"
      "目前值對到同一件事、計分分全對／多附／漏")
