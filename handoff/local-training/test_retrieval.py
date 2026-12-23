"""原文查找第二版的合成反例測試（2026-12-23.17）。不用真模型、不用網路、不碰真原文。
用法：python test_retrieval.py

語意模型用一個假的（照關鍵詞給向量），只測流程和規則，不測真模型的品質。
"""
import os
import sys

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import lt_common as C  # noqa: E402
import retrieval as RT  # noqa: E402
import stable_first as S  # noqa: E402

REV = "0123456789abcdef"
OFF = {}


def doc(did, title):
    OFF[did] = {"title": f"學生手冊 › {title}", "revision": REV + did[-4:], "pdf_file": f"{did}.pdf",
                "source_url": f"https://example.invalid/{did}.pdf"}


def row(did, k, lines):
    return {"id": f"article:{did}:{k}", "doc": did, "input": "\n".join(f"原文：{x}" for x in lines),
            **C.source_fields(C.source_of(OFF, did, lines))}


for did, title in [("d-lib", "圖書館借閱規定"), ("d-club", "社團活動辦法"), ("d-phone", "行動載具使用規定"),
                   ("d-class", "上課秩序規定"), ("d-leave", "請假規定"), ("d-order", "校園秩序規範"),
                   ("d-park", "交通車輛規定"), ("d-sch", "獎學金辦法"), ("d-night", "進修部生活須知")]:
    doc(did, title)

ROWS = [
    row("d-lib", 1, ["一、每人每次借閱以五冊為原則。"]),
    row("d-club", 1, ["一、社團每學期至少辦理活動一次，每次由社長提出。"]),
    row("d-phone", 1, ["一、上課期間行動載具應關機收妥。"]),
    row("d-class", 1, ["一、上課鐘響應即進入教室就座，上課期間保持安靜。"]),
    row("d-leave", 1, ["三、請假手續如下：", "（一）病假應於返校後三日內完成請假手續。"]),
    row("d-leave", 2, ["三、請假手續如下：", "（二）事假應於事前完成請假手續。"]),
    row("d-leave", 3, ["四、公假之請假手續如下：", "（一）公假由承辦處室於事前完成請假手續。"]),
    row("d-order", 1, ["一、為維護校園安寧及秩序，訂定本規範。"]),
    row("d-park", 1, ["一、停車：機車停放於地下室。"]),
    row("d-sch", 1, ["一、獎學金每名新臺幣三千元，每學期頒發一次。"]),
    row("d-night", 1, ["一、進修部學生上課前應刷卡。"]),
]

KEYS = [["手機", "行動載具"], ["教室", "就座", "鐘響"], ["圖書", "借閱", "書"], ["社團"], ["請假", "病假", "事假", "公假"],
        ["校園", "秩序", "安寧"], ["停車", "機車"], ["獎學金"], ["進修部"]]


class FakeEmbedder:
    def _v(self, t):
        v = [1.0 if any(k in t for k in ks) else 0.0 for ks in KEYS] + [0.05]
        n = sum(x * x for x in v) ** 0.5
        return [x / n for x in v]

    def passages(self, texts):
        return [self._v(t) for t in texts]

    def query(self, t):
        return self._v(t)


fail = []


def expect(name, cond, detail=""):
    if not cond:
        fail.append(f"{name}：{detail}")


def R(**kw):
    return RT.HybridRetriever(ROWS, OFF, kw.pop("emb", FakeEmbedder()), **kw)


# 1. 主題只寫在章名：段落沒有「圖書館」，有了章名上下文才找得到
a = R().answer("圖書館每次可以借幾冊書？")
expect("主題只在章名也要找到", a["answerable"] and a["id"] == "article:d-lib:1", str(a))
a0 = RT.HybridRetriever(ROWS, OFF, None, ctx_weight=0.0).answer("圖書館每次可以借幾冊書？")
expect("沒有章名上下文時，分數比較低", (a0.get("score") or 0) < (a.get("score") or 0), f"{a0.get('score')} vs {a.get('score')}")

# 2. 字詞和語意意見不同：寧可不答，不能答成字詞比較像的那段
Q2 = "上課鐘響後可以用手機嗎？"
lex_only = RT.HybridRetriever(ROWS, OFF, None).answer(Q2)
expect("（對照）只用字詞會答成上課秩序那段", lex_only["answerable"] and lex_only["id"] == "article:d-class:1", str(lex_only))
hyb = R().answer(Q2)
expect("加上語意後，意見不一致就不能答成上課秩序", not (hyb["answerable"] and hyb["id"] == "article:d-class:1"), str(hyb))
expect("兩個名次都要記下來，可以分開量", hyb["top"]["lex"] and hyb["top"]["sem"] and hyb["top"]["fused"], str(hyb["top"]))
expect("語意把行動載具那段拉到合併後第一", hyb["top"]["fused"][0] == "article:d-phone:1", str(hyb["top"]))
a = R().answer("上課期間可以用手機嗎？")
expect("兩邊一致時可以答", a["answerable"] and a["id"] == "article:d-phone:1", str(a))

# 3. 同一條引言下的相連小項一起回答，引言只寫一次，原文照抄
a = R().answer("病假和事假的請假手續要怎麼完成？")
expect("同引言的相連小項成組", a["answerable"] and a["group_ids"] == ["article:d-leave:1", "article:d-leave:2"], str(a))
expect("引言只寫一次", a["final"].count("三、請假手續如下：") == 1, a["final"])
expect("成組答案每一行原文都在", RT.faithful_group([ROWS[4], ROWS[5]], a["final"]), a["final"])
expect("不同引言的段落不能拼進來", "公假由承辦處室" not in a["final"], a["final"])

# 4. 不同組、分數太接近：不答（門檻和差距沒有降）；語意剛好平手不能當成「兩邊一致」
a = R().answer("請假手續要怎麼完成？")
expect("一般請假和公假的引言不同、又一樣像，要拒答", not a["answerable"] and "ambiguous" in a["reasons"], str(a))
r = R()
expect("門檻沒有降", r.min_score == 0.18 and r.min_margin == 0.03, f"{r.min_score} {r.min_margin}")

# 5. 對象不符：問進修部，最像的段落沒有進修部 → 不答
a = R(emb=None).answer("進修部的病假要在返校後幾天內完成請假手續？")
expect("對象不符要拒答", not a["answerable"] and "audience_mismatch" in a["reasons"], str(a))
a = R().answer("進修部學生上課前要做什麼？")
expect("對象相符可以答", a["answerable"] and a["id"] == "article:d-night:1", str(a))

# 6. 事項不符：問「停車」，字詞最像的段落沒有停車 → 不答
a = R(emb=None).answer("停車會不會影響校園安寧及秩序規範？")
expect("事項標題不符要拒答", (not a["answerable"] and "event_mismatch" in a["reasons"]) or a.get("id") == "article:d-park:1",
       str(a))

# 7. 手冊版本換了：不給舊原文
newer = {k: dict(v) for k, v in OFF.items()}
newer["d-lib"]["revision"] = "ffffffffffffffff"
a = RT.HybridRetriever(ROWS, newer, FakeEmbedder()).answer("圖書館每次可以借幾冊書？")
expect("版本換了要拒答", not a["answerable"] and a["reasons"] == ["source_revision_changed"], str(a))

# 8. 會變的內容（金額）：要有還有效的官方公告才答
ANN = [{"id": "cysh-1", "school": "cysh", "title": "115學年度獎學金申請公告", "date": "2026-10-01",
        "url": "https://example.invalid/a1"},
       {"id": "cysh-2", "school": "cysh", "title": "114學年度獎學金申請公告", "date": "2025-10-01",
        "url": "https://example.invalid/a2"},
       {"id": "other-1", "school": "other", "title": "獎學金公告", "date": "2026-11-01", "url": "https://example.invalid/x"}]
a = R(today="2026-12-23").answer("獎學金一名多少錢？")
expect("沒有公告資料時不答", not a["answerable"] and a["fallback"] == "stale_volatile", str(a))
a = R(today="2026-12-23", announcements=ANN, announce_status={"cysh-1": "UNCONFIRMED", "cysh-2": "ACTIVE"}).answer("獎學金一名多少錢？")
expect("公告未確認、或是上學年的，都不算", not a["answerable"] and a["fallback"] == "stale_volatile", str(a))
a = R(today="2026-12-23", announcements=ANN, announce_status={"cysh-1": "ACTIVE", "other-1": "ACTIVE"}).answer("獎學金一名多少錢？")
expect("有本學年還有效的嘉中公告才答，並列出公告", a["answerable"] and [x["id"] for x in a["fresh"]] == ["cysh-1"]
       and "https://example.invalid/a1" in a["final"] and "以學校最新公告" in a["final"], str(a))

# 9. 手冊沒有的問題：拒答
a = R().answer("營養午餐的菜單在哪裡看？")
expect("手冊沒有的要拒答", not a["answerable"] and a["final"] == S.NO_SOURCE_ANSWER, str(a))

# 10. 每個回答都是原文原字＋程式附的出處
for q in ["圖書館每次可以借幾冊書？", "進修部學生上課前要做什麼？"]:
    a = R().answer(q)
    rows = [x for x in ROWS if x["id"] in a["group_ids"]]
    expect(f"「{q}」原文照抄、出處在", RT.faithful_group(rows, a["final"]) and all(x["citation"] in a["final"] for x in rows),
           a["final"])

if fail:
    print("原文查找第二版測試失敗：\n- " + "\n- ".join(fail))
    sys.exit(1)
print("原文查找第二版測試通過：章名上下文、語意分歧不亂答、同引言成組、對象和事項覆核、版本失效、時效公告、找不到都照預期")
