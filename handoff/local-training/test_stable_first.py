"""穩定優先原型的合成反例測試（2026-12-23.15）。不用模型、不用網路、不碰真原文。
用法：python test_stable_first.py

測的是 Dot 12/23 13:20 要的那些情況：
- 從嚴 A/B：資格、獎懲、金額、數量、期限、否定、強制、例外、裁量、會變的日期、沒有可信來源 → 一律 B
- 基準：原文原字＋程式附的出處；B 多一行「以最新公告為準」
- 鎖完整語意單位：缺記號、重複、換順序、別條的記號、記號和字黏在一起、引導詞有「一定」數字條號、抄原文內容 → 回退
- 手冊版本更新、沒有出處物件 → 不給舊原文
- 「得不納入」那句話不經過模型，所以不可能變成「一定不納入」
"""
import json
import os
import sys

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import lt_common as C  # noqa: E402
import stable_first as S  # noqa: E402

OFF = {
    "syn-purpose": {"title": "學生手冊 › 假社團宗旨", "revision": "aaaa1111bbbb2222", "pdf_file": "a.pdf",
                    "source_url": "https://example.invalid/a.pdf"},
    "syn-discretion": {"title": "學生手冊 › 假成績規定", "revision": "cccc3333dddd4444", "pdf_file": "c.pdf",
                       "source_url": "https://example.invalid/c.pdf"},
}


def row(did, lines, rid=None):
    return {"id": rid or f"article:{did}:1", "input": "\n".join(f"原文：{x}" for x in lines),
            **C.source_fields(C.source_of(OFF, did, lines))}


PURPOSE = row("syn-purpose", ["一、本社以培養合作精神、增進同學情誼為宗旨。", "二、本社設社長、副社長、文書組。"])
DISC = row("syn-discretion", ["三、經學生事務會議通過後，請假時數得不納入計算。"])

fail = []


def expect(name, cond, detail=""):
    if not cond:
        fail.append(f"{name} {detail}")


# ---------------------------------------------------------------- 1. 從嚴 A/B
expect("宗旨段落要是 A", S.classify_risk(PURPOSE["input"]) == ("A", []), str(S.classify_risk(PURPOSE["input"])))
cases = [
    ("eligibility", "具備下列資格者，可以參加甄選。"),
    ("reward_penalty", "上課睡覺，記警告一次。"),
    ("money", "每人收取報名費。"),
    ("quantity", "缺課達三分之一，扣考。"),
    ("deadline", "請於考試結束前辦理。"),
    ("mandate_negative", "教室內不得飲食。"),
    ("mandate", "學生應穿著制服。"),
    ("exception", "除颱風停課外，照常上課。"),
    ("discretion", "得視情形調整。"),
    ("negation", "未經登記者，以缺席論。"),
    ("date", "115年3月5日起實施。"),
    ("announce", "實際時間以公告為準。"),
    ("eligibility", "學生憑學生證借閱。"),            # 需要證件或身分才可以做的事
    ("quantity", "共設十一組，各組幹部一員。"),       # 組數、員額也是數量
    ("scope_definition", "本規範所稱服裝，係指制服。"),  # 定義規定管到哪裡
    ("safety", "上下學騎車請注意，坡道下車。"),         # 交通安全要求
    ("mandate", "同學要遵守秩序。"),                   # 遵守、嚴守也是強制
]
expect("條號「第三條」不算數量", S.classify_risk("第三條 本社以增進情誼為宗旨。") == ("A", []),
       str(S.classify_risk("第三條 本社以增進情誼為宗旨。")))
for code, text in cases:
    k, why = S.classify_risk(text)
    expect(f"「{code}」要判 B", k == "B" and code in why, f"結果 {k} {why}")
expect("空白要判 B（unknown）", S.classify_risk("") == ("B", ["unknown"]))
expect("要求出處但沒有，要判 B", S.classify_risk("本社以增進情誼為宗旨。", None, require_source=True)[0] == "B")
expect("「得不納入」要判 B", S.classify_risk(DISC["input"])[0] == "B")

# ---------------------------------------------------------------- 2. 基準：原文＋出處，不用模型
base = S.template_answer(PURPOSE)
expect("基準要有每一行原文原字", all(u in base for u in S.units_of(PURPOSE)))
expect("基準要有程式附的出處", PURPOSE["citation"] in base and "版本 aaaa1111" in base, base)
expect("A 的基準不加提醒", "以學校最新公告" not in base)
bd = S.template_answer(DISC)
expect("B 的基準要加提醒和原文網址", "以學校最新公告或原文為準" in bd and "example.invalid/c.pdf" in bd, bd)
expect("基準自動忠實", S.faithful_auto(PURPOSE, base) and S.faithful_auto(DISC, bd))

# ---------------------------------------------------------------- 3. 鎖完整語意單位
good = "這個社團的規定：\n- 〔規1〕\n- 〔規2〕"
r = S.assemble(PURPOSE, good, OFF)
expect("合規的版面要過", r["ok"], str(r))
expect("過了以後每一行原文原字、照順序", r["final"].find(S.units_of(PURPOSE)[0]) < r["final"].find(S.units_of(PURPOSE)[1])
       and all(u in r["final"] for u in S.units_of(PURPOSE)), r["final"])
expect("過了以後出處由程式附上", r["final"].endswith(PURPOSE["citation"]))
expect("過了以後自動忠實", S.faithful_auto(PURPOSE, r["final"]))

bad = [
    ("缺記號", "重點：\n- 〔規1〕", "missing_token"),
    ("重複記號", "重點：\n- 〔規1〕\n- 〔規1〕\n- 〔規2〕", "duplicate_token"),
    ("換順序", "重點：\n- 〔規2〕\n- 〔規1〕", "order_changed"),
    ("別條的記號", "重點：\n- 〔規1〕\n- 〔規2〕\n- 〔規9〕", "foreign_token"),
    ("記號和字黏在一起", "重點：\n- 〔規1〕這一條要遵守\n- 〔規2〕", "token_not_alone"),
    ("引導詞寫「一定」", "以下一定要做到：\n- 〔規1〕\n- 〔規2〕", "glue_certainty"),
    ("引導詞寫數字", "共2點：\n- 〔規1〕\n- 〔規2〕", "glue_quantity"),
    ("引導詞寫條號", "第3條：\n- 〔規1〕\n- 〔規2〕", "glue_citation"),
    ("引導詞寫「可以」", "你可以參考：\n- 〔規1〕\n- 〔規2〕", "glue_discretion"),
    ("引導詞抄規定內容", "培養合作精神、增進同學情誼：\n- 〔規1〕\n- 〔規2〕", "copies_rule_text"),
    ("引導詞太長", "這是學校社團組織的相關說明，請同學們仔細閱讀並且好好記住，有疑問的話也歡迎找老師聊聊看看喔，謝謝大家的配合與支持，祝大家學習愉快順利平安喜樂：\n- 〔規1〕\n- 〔規2〕", "glue_too_long"),
]
for name, glue, want in bad:
    r = S.assemble(PURPOSE, glue, OFF)
    expect(f"{name}要回退", not r["ok"] and r["fallback"] == "original" and want in r["reasons"], str(r["reasons"]))
    expect(f"{name}回退後是基準答案", r["final"] == S.template_answer(PURPOSE))

# ---------------------------------------------------------------- 4. 出處失效、沒有可信來源
newer = json.loads(json.dumps(OFF))
newer["syn-purpose"]["revision"] = "ffff9999eeee8888"
r = S.assemble(PURPOSE, good, newer)
expect("手冊版本更新要判沒有可信來源", r["fallback"] == "no_trusted_source" and "source_revision_changed" in r["reasons"]
       and r["final"] == S.NO_SOURCE_ANSWER, str(r))
r = S.assemble({**PURPOSE, "source_metadata": None}, good, OFF)
expect("沒有出處物件不能給答案", r["fallback"] == "no_trusted_source" and r["final"] == S.NO_SOURCE_ANSWER, str(r))
r = S.assemble({**PURPOSE, "source_ref": "syn-purpose#九、@aaaa1111bbbb"}, good, OFF)
expect("出處代號被改要判失效", r["fallback"] == "no_trusted_source", str(r))

# ---------------------------------------------------------------- 5. 裁量不能被改成必然
r = S.assemble(DISC, "重點：\n- 〔規1〕", OFF)
expect("B 段落不用模型版面，直接給原文", not r["ok"] and r["reasons"] == ["risk_B"], str(r))
expect("「得不納入」原字保留", "得不納入" in r["final"] and "一定" not in r["final"], r["final"])
fake = S.template_answer(DISC).replace("得不納入", "一定不納入")
expect("把「得」換成「一定」要被自動忠實檢查抓到", not S.faithful_auto(DISC, fake))

# ---------------------------------------------------------------- 6. 基準檢索：找得到、找不到
rows = [PURPOSE, DISC]
ret = S.Retriever(rows, OFF, min_score=0.2, min_margin=0.02)
a = ret.answer("社團的宗旨是什麼？想增進同學情誼")
expect("問宗旨要找到宗旨段落", a["answerable"] and a["id"] == PURPOSE["id"], str(a))
a = ret.answer("營養午餐怎麼訂？")
expect("手冊沒有的要說找不到", not a["answerable"] and a["final"] == S.NO_SOURCE_ANSWER, str(a))

stale = S.Retriever(rows, newer, min_score=0.2, min_margin=0.02)
a = stale.answer("社團的宗旨是什麼？想增進同學情誼")
expect("手冊版本更新後，基準也不能給舊原文", not a["answerable"] and a["final"] == S.NO_SOURCE_ANSWER
       and a.get("reasons") == ["source_revision_changed"], str(a))
nomd = S.Retriever([{**PURPOSE, "source_metadata": None}, DISC], OFF, min_score=0.2, min_margin=0.02)
a = nomd.answer("社團的宗旨是什麼？想增進同學情誼")
expect("沒有出處物件，基準也不能回答", not a["answerable"] and a.get("reasons") == ["source_no_source_metadata"], str(a))
a = S.Retriever(rows, None, min_score=0.2, min_margin=0.02).answer("社團的宗旨是什麼？想增進同學情誼")
expect("沒給目前手冊就無法確認版本，不能回答", not a["answerable"], str(a))

# ---------------------------------------------------------------- 7. 分開量的數字
m = S.metrics([
    {"expected_id": "x", "id": "x", "answerable": True, "faithful": True, "final": "a\nb", "fallback": None},   # 找對
    {"expected_id": "x", "id": "z", "answerable": True, "faithful": True, "final": "c", "fallback": None},      # 找錯
    {"expected_id": "y", "id": None, "answerable": False, "faithful": None, "final": S.NO_SOURCE_ANSWER,
     "fallback": "no_trusted_source", "reasons": ["source_doc_missing"]},                                      # 有答案卻拒答
    {"expected_id": None, "id": None, "answerable": False, "faithful": None, "final": S.NO_SOURCE_ANSWER},       # 正確拒答
    {"expected_id": None, "id": "w", "answerable": True, "faithful": True, "final": "d"},                       # 沒答案卻亂答
])
expect("有答案的題分開算找對、找錯、拒答", m["with_answer"] == {"n": 3, "correct": 1, "wrong": 1, "refused": 1}, str(m))
expect("沒答案的題分開算正確拒答、亂答", m["no_answer"] == {"n": 2, "correct_refusal": 1, "wrong_answer": 1}, str(m))
expect("拒答不算忠實的證據", m["faithful_auto_answered"] == 1.0 and m["answerable_rate"] == 3 / 5, str(m))
expect("錯答率把找錯和亂答一起算", abs(m["wrong_answer_rate"] - 2 / 5) < 1e-9, str(m))
expect("回退原因分開記", m["fallback_reasons"] == {"source_doc_missing": 1}, str(m))
m2 = S.metrics([{"expected_id": None, "answerable": False, "final": S.NO_SOURCE_ANSWER}])
expect("全部拒答時，忠實要是「沒有資料」，不是 100%", m2["faithful_auto_answered"] is None, str(m2))

if fail:
    print("穩定優先原型測試失敗：\n- " + "\n- ".join(fail))
    sys.exit(1)
print(f"穩定優先原型測試通過：分類 {len(cases) + 4} 種、版面回退 {len(bad)} 種、出處失效 3 種、基準出處防線 3 種、計分 6 種都照預期")
