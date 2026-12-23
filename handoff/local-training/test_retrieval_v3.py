"""查找第三版（兩步）的合成反例測試（2026-12-23.18）。不用真模型、不用網路、不碰真原文。
用法：python test_retrieval_v3.py

第一步：可信適用範圍（學制、身分）＋問目前數字才查公告。
第二步：卡片範圍只縮小候選（路線判斷用網站的 decide，在 card_route.js；這裡測範圍和回退）。
"""
import copy
import os
import sys

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import lt_common as C  # noqa: E402
import retrieval as RT  # noqa: E402
import stable_first as S  # noqa: E402

OFF = {}


def doc(did, title):
    OFF[did] = {"title": f"學生手冊 › {title}", "revision": "rev0000" + did, "pdf_file": f"{did}.pdf",
                "source_url": f"https://example.invalid/{did}.pdf"}


def row(did, k, lines):
    return {"id": f"article:{did}:{k}", "doc": did, "input": "\n".join(f"原文：{x}" for x in lines),
            **C.source_fields(C.source_of(OFF, did, lines))}


for did, title in [("d-time", "學生作息規定"), ("n-time", "進修部學生作息規定"), ("d-nap", "午休實施要點"),
                   ("d-sch", "獎學金辦法"), ("d-lib", "圖書館借閱規定"), ("d-club", "社團活動辦法")]:
    doc(did, title)

ROWS = [
    row("d-time", 1, ["一、第一節上課鐘響後十分鐘內到校者為遲到。"]),
    row("n-time", 1, ["一、進修部第一節上課鐘響後二十分鐘內到校者為遲到。"]),
    row("d-nap", 1, ["一、午休時間全體學生應在教室內安靜休息。"]),
    row("d-sch", 1, ["一、獎學金每名新臺幣三千元，申請時繳交成績單向教務處提出。"]),
    row("d-lib", 1, ["一、每人每次借閱以五冊為原則。"]),
    row("d-club", 1, ["一、社團每學期至少辦理活動一次。"]),
]


def confirmed(**over):
    f = {"docs": {}, "passages": {}}
    sys_of = {"d-time": "day", "n-time": "night", "d-nap": "day", "d-sch": "shared", "d-lib": "shared", "d-club": "shared"}
    for d, v in sys_of.items():
        f["docs"][d] = {"system": v, "audience": [], "confirmed": True, "revision": OFF[d]["revision"]}
    for k, v in over.items():
        f["docs"][k].update(v)
    return f


fail = []


def expect(name, cond, detail=""):
    if not cond:
        fail.append(f"{name}：{detail}")


def R(fields, **kw):
    return RT.HybridRetriever(ROWS, OFF, None, scope_fields=fields, today="2026-12-23", **kw)


# 1. 欄位沒確認：一律 unknown，不當共用
a = R({"docs": {}, "passages": {}}).answer("圖書館每次可以借幾冊書？")
expect("沒確認的欄位不能當共用", not a["answerable"] and a["reasons"] == ["scope_unknown"], str(a))
f = confirmed(**{"d-lib": {"confirmed": False}})
a = R(f).answer("圖書館每次可以借幾冊書？")
expect("提議但沒確認，也是 unknown", not a["answerable"] and a["reasons"] == ["scope_unknown"], str(a))
f = confirmed(**{"d-lib": {"revision": "old-revision"}})
a = R(f).answer("圖書館每次可以借幾冊書？")
expect("確認時的手冊版本和現在不同，算 unknown", not a["answerable"] and a["reasons"] == ["scope_unknown"], str(a))
f = confirmed()
f["passages"]["article:d-lib:1"] = {"system": "shared", "confirmed": False, "revision": OFF["d-lib"]["revision"]}
a = R(f).answer("圖書館每次可以借幾冊書？")
expect("段落例外沒確認，不往章的欄位找，算 unknown", not a["answerable"] and a["reasons"] == ["scope_unknown"], str(a))

# 2. 確認過的共用規定：照答，標出適用範圍
a = R(confirmed()).answer("圖書館每次可以借幾冊書？")
expect("共用規定可以答", a["answerable"] and a["action"] == "answer" and a["id"] == "article:d-lib:1", str(a))
expect("答案標出適用範圍", "適用：日間部和進修部都適用" in a["final"], a["final"])

# 3. 學制：問題講了就只找那一邊；沒講而且兩邊不同 → 分開列
a = R(confirmed()).answer("進修部第一節上課多久內到校算遲到？")
expect("問進修部只給進修部", a["answerable"] and a["group_ids"] == ["article:n-time:1"] and "適用：進修部" in a["final"], str(a))
a = R(confirmed()).answer("日間部第一節上課多久內到校算遲到？")
expect("問日間部只給日間部", a["answerable"] and a["group_ids"] == ["article:d-time:1"] and "適用：日間部" in a["final"], str(a))
a = R(confirmed()).answer("第一節上課鐘響後多久到校算遲到？")
expect("沒講學制、兩邊規定不同：分開列", a["action"] == "split"
       and set(a["group_ids"]) == {"article:d-time:1", "article:n-time:1"}
       and "適用：日間部" in a["final"] and "適用：進修部" in a["final"], str(a))
expect("分開列時兩邊原文都照抄", RT.faithful_group([ROWS[0], ROWS[1]], a["final"]), a["final"])

# 4. 沒講學制、規定只管一邊、找不到另一邊 → 反問，不猜
a = R(confirmed()).answer("午休時間要在哪裡休息？")
expect("只管日間部又沒有進修部版本：反問", a["action"] == "ask" and a["final"] == RT.ASK_SYSTEM
       and not a["answerable"], str(a))
a = R(confirmed()).answer("進修部午休時間要在哪裡休息？")
expect("問進修部、只有日間部規定：不給日間部規定", not a["answerable"] and a["action"] != "answer", str(a))

# 5. 問目前的數字：公告要直接寫到那個值；問一般程序照手冊答
ANN = [{"id": "c1", "school": "cysh", "title": "115學年度獎學金申請公告", "date": "2026-10-01", "url": "https://example.invalid/a1"},
       {"id": "c2", "school": "cysh", "title": "115學年度獎學金每名新臺幣三千元公告", "date": "2026-10-02",
        "url": "https://example.invalid/a2"}]
st = {"c1": "ACTIVE", "c2": "ACTIVE"}
a = R(confirmed(), announcements=ANN[:1], announce_status=st).answer("獎學金一名多少錢？")
expect("公告標題沒寫到金額：不能拿手冊數字回答", not a["answerable"] and a["reasons"] == ["value_not_supported"]
       and "三千元" not in a["final"] and "example.invalid/a1" in a["final"], str(a))
a = R(confirmed(), announcements=ANN, announce_status=st).answer("獎學金一名多少錢？")
expect("公告直接寫到金額：先給公告", a["answerable"] and [x["id"] for x in a["fresh"]] == ["c2"]
       and a["final"].startswith("目前的數字請以學校這幾則還有效的公告為準"), str(a))
a = R(confirmed()).answer("獎學金要怎麼申請？要交什麼？")
expect("問一般程序：不用公告，照手冊答並提醒", a["answerable"] and "以學校最新公告或原文為準" in a["final"], str(a))

# 6. 第二步：卡片範圍只縮小候選；範圍外的段落不會出現
a = R(confirmed()).answer("社團和圖書館有什麼規定？", scope_ids=["article:d-club:1"])
expect("卡片範圍裡只看範圍內的段落", (not a["answerable"]) or a["group_ids"] == ["article:d-club:1"], str(a))
expect("卡片範圍有記在路線裡", "card_scope" in a["path"], str(a))
a = R(confirmed()).answer("圖書館每次可以借幾冊書？", scope_ids=["article:d-club:1"])
expect("卡片範圍裡找不到：回報拒答（由 08 再走全手冊）", not a["answerable"], str(a))

# 7. 第一步關掉時和第十七版一樣
a = RT.HybridRetriever(ROWS, OFF, None).answer("圖書館每次可以借幾冊書？")
expect("第一步關掉：不看欄位", a["answerable"] and a["action"] == "answer", str(a))

# 8. 計分：反問、分開列、該反問
m = RT.metrics_v3([
    {"expected_id": "x", "id": "x", "group_ids": ["x"], "action": "answer", "answerable": True, "final": "a"},
    {"expected_id": "x", "id": None, "group_ids": [], "action": "ask", "answerable": False, "final": RT.ASK_SYSTEM},
    {"expected_id": "y", "expected_action": "ask", "id": None, "group_ids": [], "action": "ask", "answerable": False, "final": RT.ASK_SYSTEM},
    {"expected_id": "y", "expected_action": "ask", "id": "y", "group_ids": ["y", "z"], "action": "split", "answerable": True, "final": "b"},
    {"expected_id": None, "id": None, "group_ids": [], "action": "refuse", "answerable": False, "final": S.NO_SOURCE_ANSWER},
    {"expected_id": None, "id": None, "group_ids": [], "action": "crisis", "answerable": False, "final": "c", "route": "crisis"},
])
e = m["by_expected"]
expect("該答的題：找對 1、不必要的反問 1", e["answer"]["correct"] == 1 and e["answer"]["unneeded_ask"] == 1, str(e))
expect("該反問的題：反問和分開列都算正確", e["ask"]["correct_ask"] == 2, str(e))
expect("沒答案的題：拒答和危機都算正確拒答", e["refuse"]["correct_refusal"] == 2 and e["refuse"]["wrong_answer"] == 0, str(e))

if fail:
    print("查找第三版測試失敗：\n- " + "\n- ".join(fail))
    sys.exit(1)
print("查找第三版測試通過：未確認＝unknown、學制分開列或反問、問目前數字要公告直接支持、卡片範圍只縮小候選、計分分開")
