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
    assert [u["level"] for u in units] == [1, 2, 2, None], units
    assert units[1]["text"] == "（一）一日者，由導師核准。", units[1]["text"]
    # 2026-12-22.4：「；」後面斷行要接回去；長條文不再被切開
    u2 = L.split_units("九、學期結束前應歸還；\n畢業前應還清。" + "很長的句子。" * 60)
    assert len(u2) == 1 and u2[0]["text"].startswith("九、學期結束前應歸還；畢業前"), u2
    assert L.normalize("四捨五入") == "四捨五入"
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
        line = f"{card['id']:<14} 預期 {exp['expect']:<18} 得到 {got:<6} {rep.get('reject') or ''} " \
               f"{[(e['fact'], e['status'], e.get('score')) for e in rep['locators']]}"
        print(line)
        if got != want:
            fails.append(f"{card['id']}：預期 {want}，得到 {got}（{rep.get('reject')}）")
            continue
        if exp["expect"] == "reject_unverified" and not rep.get("unverified_docs"):
            fails.append(f"{card['id']}：應該因為章節未驗證而不輸出")
        for m in exp["must"]:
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
            "syn-f13": ("ok", "黑色長褲"), "syn-f11": ("ok", "註：週三"), "syn-f12": ("ok", "停借一日"),
            "syn-f14": ("not_ok", None), "syn-f4": ("not_ok", None), "syn-f5": ("not_ok", None),
            # 2026-12-22.4：Dot 驗第三版的 6 種漏法＋獨立一句
            "syn-f15": ("ok", "法定代理人得代為提起"), "syn-f16": ("ok", "非住宿生得申請"),
            "syn-f17": ("ok", "小數點以下四捨五入"), "syn-f18": ("ok", "館藏清查期間"),
            "syn-f19": ("ok", "任期一年"), "syn-f20": ("ok", "書面、言詞或電子郵件"),
            "syn-f21": ("ok", "開館時間內均可辦理還書"), "syn-f22": ("needs_check", None)}
    for fid, (st, must) in want.items():
        r = frows.get(fid)
        got = r["report"].get("status") if r else None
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
    if fails:
        print("\n失敗：\n- " + "\n- ".join(fails))
        sys.exit(1)
    print(f"定位測試通過：{len(db['intents'])} 張假卡都符合預期")


if __name__ == "__main__":
    main()
