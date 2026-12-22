#!/usr/bin/env python3
"""用 make_synthetic.py 的假卡、假手冊檢查原文定位（不需要模型、不需要 GPU、不讀真資料）。

每張假卡都有預期：該輸出的要輸出、而且要包含引言／子項／但書；陷阱卡（錯主題、摘要數字寫錯、
涵蓋率不足、雜湊對不上、分不出是哪段）一定要整張不輸出。任一不符就失敗（exit 1）。

用法：python test_locator.py --syn out/smoke/syn --official out/smoke/official
"""
from __future__ import annotations

import argparse
import json
import sys
from pathlib import Path

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE))
import lt_common as C  # noqa: E402
import locator as L  # noqa: E402


def unit_tests():
    n = L.normalize
    assert n("請假一日") == "請假1日", n("請假一日")
    assert n("二十二時三十分") == "22時30分", n("二十二時三十分")
    assert n("22:30") == "22時30分"
    assert n("十四日內") == "14日內"
    assert n("1 天") == "1日"
    assert n("星期五") == n("週五") == n("周五") == "週5"
    assert n("一般規定") == "一般規定"
    assert L.cn_to_int("一百二十") == 120 and L.cn_to_int("十") == 10 and L.cn_to_int("二〇二六") == 2026
    units = L.split_units("三、核准權責如下：\n（一）一日者，\n由導師核准。\n（二）二日者，由組長核准。\n但住院者另計。")
    assert [u["level"] for u in units] == [0, 1, 1, None], units   # 2026-12-22.7 起層級照文件裡出現的順序
    assert units[1]["text"] == "（一）一日者，由導師核准。", units[1]["text"]
    # 2026-12-22.4：「；」後面斷行要接回去；長條文不再被切開
    u2 = L.split_units("九、學期結束前應歸還；\n畢業前應還清。" + "很長的句子。" * 60)
    assert len(u2) == 1 and u2[0]["text"].startswith("九、學期結束前應歸還；畢業前"), u2
    assert L.normalize("四捨五入") == "四捨五入"
    assert L.is_history("中華民國九十三年六月二十一日校務會議通過") and L.is_history("一○二年八月二十八日修正")
    assert L.is_history("學生自治組織辦法中華民國九十三年六月二十一日校務會議通過九十八年一月五日修正")
    assert not L.is_history("本辦法經校務會議通過後實施，修正時亦同。")
    assert not L.is_history("一、學生於一百年一月一日起應依本規定辦理請假。")
    # 2026-12-22.6：各種日期寫法的修訂紀錄；條列標題後面緊接的表頭要自己成一行；有逗號的三欄表格列
    assert L.has_history("學生獎懲辦法93.06.21 校務會議通過") and L.has_history("民國102年8月28日修正第三條")
    assert not L.has_history("第三條 本辦法經校務會議通過後實施，修正時亦同。")
    u3 = L.split_units("一、服裝規定如下：\n項目 男生 女生\n裙子 無 百褶裙，長度及膝\n長褲 黑色長褲 黑色長褲")
    assert [u["text"] for u in u3] == ["一、服裝規定如下：", "項目 男生 女生", "裙子 無 百褶裙，長度及膝",
                                       "長褲 黑色長褲 黑色長褲"], u3
    u4 = L.split_units("壹、總則\n一、甲。\n貳、選舉\n一、乙。")
    assert [u["level"] for u in u4] == [-1, 0, -1, 0], u4
    # 「6、」在上層、「(一)」在下層的章（hb27-02）：(三) 要是 6、的子項，7、和 6、同一層
    u7 = L.split_units("6、 學生代表產生方式：\n(一)甲。\n(三)丙。\n7、 權責區分：乙。\n8、 本辦法施行。")
    assert [u["level"] for u in u7] == [0, 1, 1, 0, 0], u7
    u5 = L.split_units("第 4 條 甲。\n第 5 條 乙。\n第十七條之一 丙。\n第17-1條 丁。")
    assert [u["level"] for u in u5] == [0, 0, 0, 0], u5
    u6 = L.split_units("三、應檢附文件（含戶籍謄本\n- 12 -\n，影本亦可）。")
    assert len(u6) == 1 and u6[0]["text"] == "三、應檢附文件（含戶籍謄本，影本亦可）。", u6
    assert L.normalize("第七八節") == "第7、8節" and L.normalize("一百二十") == "120"
    cl = L.fact_clauses("病假超過 60 分打五折（例如考 80 分記 70 分）；四捨五入到整數。")
    assert len(cl) == 2 and "80" not in "".join(cl), cl
    # 整條：選到子項，要拿到它所在的整條（含斷行後的句子）
    d = L.Doc("一、甲規定如下：\n（一）子項一。\n（二）子項二。\n補充說明句子在這。\n二、乙規定。")
    got, how = L.whole_items(d, {2}, 700)
    assert sorted(got) == [0, 1, 2, 3] and how == "article", (sorted(got), how, d.units)


def main():
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--syn", required=True)
    ap.add_argument("--official", required=True)
    args = ap.parse_args()
    unit_tests()
    db = C.load_db(Path(args.syn) / "cards.json")
    expected = json.load(open(Path(args.syn) / "expected.json", encoding="utf-8"))
    official = C.load_official(args.official)
    fails = []
    for card in db["intents"]:
        exp = expected[card["id"]]
        text, rep = C.card_input_official(card, db, official)
        got = "ok" if text else "reject"
        want = "reject" if exp["expect"].startswith("reject") else "ok"
        if exp["expect"] == "either":
            want = got
        line = f"{card['id']:<14} 預期 {exp['expect']:<18} 得到 {got:<6} {rep.get('reject') or ''} " \
               f"{[(e['fact'], e['status'], e.get('score')) for e in rep['locators']]}"
        print(line)
        if got != want:
            fails.append(f"{card['id']}：預期 {want}，得到 {got}（{rep.get('reject')}）")
            continue
        if exp["expect"] == "reject_unverified" and not rep.get("unverified_docs"):
            fails.append(f"{card['id']}：應該因為章節未驗證而不輸出")
        for m in (exp["must"] if text else []):
            if m not in text:
                fails.append(f"{card['id']}：漏了必要段落「{m}」")
        for m in exp["must_not"]:
            if m in text:
                fails.append(f"{card['id']}：多選了不相關的「{m}」")
        if "哨兵" in text:
            fails.append(f"{card['id']}：輸出含卡片答案或標題")
    # fact 模式（訓練單位）：每條資訊條自己算
    frows = {r["fact_id"]: r for r in C.official_fact_passages(db, official)}
    want = {"syn-f8": ("no_official_source", None), "syn-f6": ("unverified_doc", None),
            "syn-f13": ("either", "黑色長褲"), "syn-f11": ("ok", "註：週三"),
            "syn-f14": ("not_ok", None), "syn-f4": ("not_ok", None), "syn-f5": ("not_ok", None),
            # 2026-12-22.4：Dot 驗第三版的 6 種漏法＋獨立一句
            # 跨了兩條原文的（2026-12-22.7 起拒絕跨條混段）：可以擋下；如果輸出，一定要完整
            "syn-f15": ("either", "法定代理人得代為提起"), "syn-f16": ("either", "非住宿生得申請"),
            "syn-f17": ("either", "小數點以下四捨五入"), "syn-f18": ("ok", "館藏清查期間"),
            "syn-f19": ("either", "任期一年"), "syn-f20": ("either", "書面、言詞或電子郵件"),
            "syn-f21": ("either", "開館時間內均可辦理還書"), "syn-f22": ("needs_check", None),
            "syn-f12": ("either", "停借一日"),
            "syn-f23": ("not_ok", None),
            "syn-f25": ("ok", "第 5 條"), "syn-f26": ("not_ok", None)}
    for fid, (st, must) in want.items():
        r = frows.get(fid)
        got = r["report"].get("status") if r else None
        if st == "either":
            if r and r["ok"] and must and must not in r["input"]:
                fails.append(f"{fid}（fact 模式）：輸出了卻漏了「{must}」")
            continue
        if st == "not_ok":
            if r and r["ok"]:
                fails.append(f"{fid}（fact 模式）：不該輸出，卻輸出了")
        elif got != st:
            fails.append(f"{fid}（fact 模式）：預期 {st}，得到 {got}")
        if st == "needs_check" and r and r["ok"]:
            fails.append(f"{fid}（fact 模式）：換了說法的句子沒證據，不能直接算 ok")
        if must and r and must not in r["input"]:
            fails.append(f"{fid}（fact 模式）：漏了「{must}」")
    print(f"fact 模式：{sum(r['ok'] for r in frows.values())}/{len(frows)} 條資訊條有原文段落")
    # 2026-12-22.7：像 hb20-05，整條放不下（上限 110 字）退到子項時，要帶上「第六條…」和「（一）…類：」引言
    d17 = C.official_docs(official)["cysh-handbook-100-17"]
    got17, why17 = L.add_ancestor_heads(d17, {3, 4, 5})
    if why17 or sorted(got17) != [1, 2, 3, 4, 5]:
        fails.append(f"像 hb20-05：只選到子項時沒帶上「第六條」「（一）違反秩序類」引言（{sorted(got17)}，{why17}）")
    # 整條模式（2026-12-22.5）：Dot 驗第四版抓到的兩種問題
    for mc in (160, 700):
        st = {}
        arts = C.official_article_passages(official, max_chars=mc, stats=st)
        texts = [a["input"] for a in arts]
        for t in texts:
            if "百褶裙" in t:
                if "外套" in t:
                    fails.append(f"整條模式（上限 {mc}）：裙裝表格被接到外套說明後面")
                for need in ("季節", "註：裙裝為選擇性穿著"):
                    if need not in t:
                        fails.append(f"整條模式（上限 {mc}）：表格段落缺「{need}」（表頭或附註）")
            if "球鞋 白色或黑色" in t:
                if "鞋款 顏色" not in t:
                    fails.append(f"整條模式（上限 {mc}）：欄位只用一格空白的表格缺表頭")
                if "拖鞋" in t:
                    fails.append(f"整條模式（上限 {mc}）：單格空白的表格被接到前一個子項後面")
            if "九十三年六月" in t or "一百零二年八月" in t:
                fails.append(f"整條模式（上限 {mc}）：修訂紀錄被當成規定")
            if "（二）外套" in t and mc < 700 and "學生服裝規定如下" not in t:
                fails.append(f"整條模式（上限 {mc}）：子項沒帶上引言")
        # 2026-12-22.6：第十章的裙裝、鞋款表格跟在「（二）外套：…。」「（三）鞋襪：…。」這種一般子項後面，
        # 看不出是誰的表 → 寧可不用（第五版會把它們拆出來，第六版整張排除）。有「依下表」引言的第七章表格要留著。
        if not any("冬季 白色長袖襯衫 黑色長褲" in t and "季節 上衣 下身" in t for t in texts):
            fails.append(f"整條模式（上限 {mc}）：有「依下表」引言的確定表格不見了")
        if not any("第一條" in t for t in texts) or not any("修正時亦同" in t for t in texts):
            fails.append(f"整條模式（上限 {mc}）：修訂紀錄後面的條文不見了")
        # 2026-12-22.6：照 Dot 描述的真手冊樣子
        for t in texts:
            if "外套" in t and ("裙子" in t or "運動鞋" in t or "上衣 白色襯衫" in t):
                fails.append(f"整條模式（上限 {mc}）：表格列被接到外套後面（像第 13 章 :27／:49）")
            if "裙子 無" in t or "運動鞋 白色或黑色" in t:
                fails.append(f"整條模式（上限 {mc}）：讀不確定的表格（表頭被隔開、欄數不一、只有一列）沒有排除")
            if "93.06.21" in t or "98.01.05" in t or "102年8月28日" in t:
                fails.append(f"整條模式（上限 {mc}）：點號日期的修訂紀錄沒有排除（像第 28 章 :0）")
            if "附表二" in t:
                fails.append(f"整條模式（上限 {mc}）：附表標題（沒有表格內容）被當成規定（像第 35 章 :36）")
            if "但申請證明影本" in t and "在學證明" not in t:
                fails.append(f"整條模式（上限 {mc}）：只剩但書、沒有上下文")
            if "全體學生組成" in t and "候選人應於" in t:
                fails.append(f"整條模式（上限 {mc}）：下一個大項（貳、）被併進來（像第 13 章 :16）")
            if "同上" in t:
                fails.append(f"整條模式（上限 {mc}）：有「同上」的表格沒有排除")
        # 2026-12-22.7
        for t in texts:
            if "註：第一類限低收入戶" in t or "第三類學生依實際情形核發" in t:
                fails.append(f"整條模式（上限 {mc}）：被擋表格留下的附註或表內句子沒有排除（像第 35 章 :117）")
            if "服儀變更證明" in t and "胸前左側" in t:
                fails.append(f"整條模式（上限 {mc}）：隔著小標題和圖的刺繡條款被接到服儀變更證明下（像第 13 章 :63）")
            if "胸前左側" in t:
                fails.append(f"整條模式（上限 {mc}）：隔著小標題和圖、不知道屬於哪一條的條款沒有排除")
            if ("（含戶籍謄本" in t) != ("影本亦可）" in t):
                fails.append(f"整條模式（上限 {mc}）：括號句被換頁切斷（像第 35 章 :270）")
            if "第 5 條" in t and "共同推派" in t:
                fails.append(f"整條模式（上限 {mc}）：第 5 條被接到第 4 條後面（像 hb39-02）")
        for t in texts:
            if "同一年同一事件" in t or "其他服務事蹟" in t or "全國賽 第一名" in t:
                fails.append(f"整條模式（上限 {mc}）：「指數表」底下的表格附註或殘列沒有排除（像第 35 章 :117）")
        if not any("第 6 條 表現特別傑出" in t for t in texts) or not any("品性端正" in t for t in texts):
            fails.append(f"整條模式（上限 {mc}）：指數表前後的正常條文不見了")
        if not any("得獎學生應出席頒獎典禮" in t for t in texts):
            fails.append(f"整條模式（上限 {mc}）：被擋表格後面的正常條文不見了")
        if not any("（含戶籍謄本，影本亦可）" in t for t in texts):
            fails.append(f"整條模式（上限 {mc}）：換頁頁碼拿掉後，括號句應該接回完整一句")
        if not any("第一條 本辦法依學生獎懲" in t for t in texts):
            fails.append(f"整條模式（上限 {mc}）：修訂紀錄後面的條文不見了")
        if not any("會長由全體學生直接選舉" in t for t in texts):
            fails.append(f"整條模式（上限 {mc}）：「貳、」下面的條文不見了")
        if st.get("history_only", 0) < 1:
            fails.append(f"整條模式（上限 {mc}）：只有修訂紀錄的段落沒被排除")
    print(f"整條模式：{len(arts)} 段（上限 700 字），排除：{ {k: v for k, v in st.items() if v} }")
    if fails:
        print("\n失敗：\n- " + "\n- ".join(fails))
        sys.exit(1)
    print(f"定位測試通過：{len(db['intents'])} 張假卡都符合預期")


if __name__ == "__main__":
    main()
