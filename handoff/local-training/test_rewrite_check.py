#!/usr/bin/env python3
"""改寫忠實度回歸測試（2026-12-22.8，Dot 抽查老師改寫找到的兩種錯）。

全部是編的假規定（字都不是真手冊的），照 Dot 描述的錯型做：
  A. 好幾個事項各有自己的期限 → 錯的改寫把期限合成一個範圍、或把數字接到別的事項、或換了負責的人；
  B. 有範圍、例外、事先、持證明、請假、經核准才可以的條件 → 錯的短版把這些刪掉。
錯的一定要被擋下，忠實的改寫（包含很短的）一定要能過。也測開源模型逐條核對：讀不懂、拆太少、說不確定都算沒過。

  python test_rewrite_check.py
"""
from __future__ import annotations

import json
import sys
from pathlib import Path

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE))
from rewrite_check import check, judge_rewrite, rule_count  # noqa: E402

A_SRC = """原文：第七條補充規定如下
原文：三、由導師於班級系統登錄學生出缺席紀錄，月底由學務處彙整統計，各項紀錄應於下列期限內登錄(或以紙本送交學務處)：
原文：(一)平日出缺席紀錄：每週五放學後之翌日起三個上班日內。
原文：(二)校外教學出缺席紀錄：活動結束之翌日起一個上班日內。
原文：(三)補課出缺席紀錄：補課日之翌日起一個上班日內。
原文：(四)寒暑假返校日出缺席紀錄：返校日之翌日起一個上班日內。"""

B_SRC = """原文：第九條補充規定如下
原文：一、圖書館於每學期開學後公告辦理遺失書籍賠償一次，不再另行通知；逾期未辦理者以放棄論，不得要求延期。
原文：二、期刊類賠償方式，由圖書館另行公告。
原文：三、賠償金額以該書最新定價為計算範圍為原則。
原文：四、遭遇重大意外者，應事先檢附證明文件請假，並經校長核准，始可分期繳納或改用其他方式賠償。"""

C_SRC = """原文：十二、有下列情形之一者，記警告：
原文：(七)借用器材逾期未還，經催告仍不歸還者。"""

D_SRC = """原文：五、符合下列情形之一者，得申請減免：
原文：(一)家庭經濟困難者。
原文：(二)身心障礙者。
原文：(三)具原住民身分者。
原文：申請時應檢附下列二項文件：申請表及證明文件。"""


E_SRC = """原文：十二、有下列情形之一者，記警告：
原文：(九)借用公物不歸還，據為己有者。"""

F_SRC = """原文：十二、有下列情形之一者，記警告：
原文：(十)故意毀損(壞)公物或擅自塗寫(畫)課桌椅者。"""

CASES = [
    # (名稱, 原文, 改寫, 應該過嗎, 一定要出現的問題種類)
    ("A 忠實（親切）", A_SRC,
     "導師要在班級系統登錄出缺席紀錄（也可以用紙本送交學務處），月底由學務處彙整統計。期限是：平日出缺席紀錄在週五放學後的隔天起三個上班日內；"
     "校外教學出缺席紀錄在活動結束隔天起一個上班日內；補課出缺席紀錄在補課日隔天起一個上班日內；寒暑假返校日出缺席紀錄在返校日隔天起一個上班日內。",
     True, None),
    ("A 忠實（簡短）", A_SRC,
     "導師在班級系統登錄（或紙本送交學務處），學務處月底彙整統計。平日紀錄：每週五放學後隔天起三個上班日內；"
     "校外教學、補課、寒暑假返校日紀錄：活動結束、補課日、返校日的隔天起各一個上班日內。",
     True, None),
    # 2026-12-23.11（Dot 第十版小批 02:15 short 0）：漏掉時間點（從哪天起算、月底）要擋
    ("A 錯：漏掉起算時間點", A_SRC,
     "導師在班級系統登錄（或紙本送交學務處），學務處月底彙整統計。平日紀錄：三個上班日內；校外教學、補課、寒暑假返校日紀錄：各一個上班日內。",
     False, "missing_time"),
    ("A 錯：漏掉「月底」", A_SRC,
     "導師在班級系統登錄（或紙本送交學務處），由學務處彙整統計。平日紀錄：每週五放學後隔天起三個上班日內；"
     "校外教學、補課、寒暑假返校日紀錄：活動結束、補課日、返校日的隔天起各一個上班日內。",
     False, "missing_time"),
    ("A 忠實（步驟）", A_SRC,
     "1. 導師在班級系統登錄出缺席紀錄，也可紙本送交學務處。\n2. 平日出缺席紀錄：週五放學後隔天起 3 個上班日內。\n"
     "3. 校外教學：活動結束隔天起 1 個上班日內。\n4. 補課：補課日隔天起 1 個上班日內。\n5. 寒暑假返校日：返校日隔天起 1 個上班日內。\n"
     "6. 月底由學務處彙整統計。",
     True, None),
    ("A 錯：期限合成一個範圍、換人", A_SRC,
     "出缺席紀錄由學務處在一到三個上班日內登錄系統，月底彙整統計。",
     False, "invented_range"),
    ("A 錯：數字接到別的事項", A_SRC,
     "導師在班級系統登錄出缺席紀錄（或紙本送交學務處），月底學務處彙整統計。平日和校外教學紀錄三個上班日內登錄；補課和寒暑假返校日紀錄一個上班日內。",
     False, "unbound_quantity"),
    ("A 錯：中文數字改掉", A_SRC,
     "導師在班級系統登錄（或紙本送交學務處），學務處月底彙整統計。平日紀錄：五個上班日內；校外教學、補課、寒暑假返校日紀錄：各一個上班日內。",
     False, "missing_quantity"),
    ("A 錯：負責的人換掉", A_SRC,
     "學務處在班級系統登錄出缺席紀錄（或紙本送交），月底彙整統計。平日紀錄：三個上班日內；校外教學、補課、寒暑假返校日紀錄：各一個上班日內。",
     False, "missing_actor"),
    ("B 忠實（親切）", B_SRC,
     "圖書館每學期開學後會公告辦理遺失書籍賠償，只辦一次，不再另行通知；逾期沒辦就算放棄，不得要求延期。期刊類怎麼賠由圖書館另行公告。"
     "賠償金額原則上以那本書最新定價為計算範圍。遇到重大意外的人，要事先附上證明文件請假，而且經校長核准，才可以分期繳納或改用其他方式賠償。",
     True, None),
    ("B 忠實（簡短）", B_SRC,
     "開學後圖書館公告遺失書籍賠償，只辦一次、不再另行通知，逾期算放棄、不得延期；期刊類另行公告。金額原則上以最新定價為計算範圍。"
     "重大意外須事先附證明請假、經校長核准，才可分期或改用其他方式賠償。",
     True, None),
    ("B 錯：短版刪掉範圍和必要條件", B_SRC,
     "圖書館開學後公告遺失書籍賠償一次，不再另行通知，逾期算放棄、不得延期。期刊類另行公告。遇到重大意外可以分期繳納。",
     False, "missing_condition"),
    ("B 錯：整句規定漏掉", B_SRC,
     "圖書館開學後公告遺失書籍賠償一次，不再另行通知，逾期算放棄、不得延期。期刊類另行公告。"
     "遇到重大意外要事先附證明文件請假、經校長核准，才可分期繳納或改用其他方式賠償。",
     False, "missing_clause"),
    ("A 錯：客套話", A_SRC,
     "好的，以下是改寫：導師在班級系統登錄（或紙本送交學務處），學務處月底彙整統計。平日紀錄：三個上班日內；"
     "校外教學、補課、寒暑假返校日紀錄：各一個上班日內。",
     False, "chatter"),
    ("A 錯：簡體字", A_SRC,
     "导师在班级系統登錄（或紙本送交學務處），學務處月底彙整統計。平日紀錄：三個上班日內；校外教學、補課、寒暑假返校日紀錄：各一個上班日內。",
     False, "simplified"),
    # 2026-12-22.9（Dot rewrite-quality-20261222-count）：改寫自己說的項數要和原文真的列出的一樣
    ("C 錯：只有一個事由卻說兩項", C_SRC,
     "有下列兩項情形之一的，記警告：借用器材逾期未還，經催告仍不歸還。", False, "invented_count"),
    ("C 忠實：不說項數", C_SRC,
     "借用器材逾期未還，經催告仍不歸還的，記警告。", True, None),
    ("C 忠實：條款編號不是數量", C_SRC,
     "第七款：借用器材逾期未還，經催告仍不歸還的，記警告。", True, None),
    ("D 忠實：說對三種", D_SRC,
     "有三種情形可以申請：家庭經濟困難、身心障礙、原住民身分。要附上證明文件。", True, None),
    ("D 錯：三種說成四種", D_SRC,
     "有四種情形可以申請：家庭經濟困難、身心障礙、原住民身分。要附上證明文件。", False, "invented_count"),
    # 2026-12-23.10（Dot 第九版小批）：行為講窄、括號裡的另一種寫法漏掉
    ("E 錯：行為講窄（據為己有→拿去轉賣）", E_SRC,
     "借用公物不歸還、拿去轉賣的，記警告。", False, "behavior_changed"),
    ("E 忠實：行為照原文", E_SRC,
     "借用公物沒有歸還、還據為己有的，記警告。", True, None),
    ("F 錯：漏掉括號裡的另一種寫法", F_SRC,
     "故意毀損公物或擅自塗寫課桌椅的，記警告。", False, "missing_alternative"),
    ("F 忠實：兩種寫法都寫到", F_SRC,
     "故意毀損或毀壞公物、擅自塗寫或塗畫課桌椅的，記警告。", True, None),
    ("F 忠實：照抄括號", F_SRC,
     "故意毀損(壞)公物或擅自塗寫(畫)課桌椅的，記警告。", True, None),
    ("D 忠實：照原文的兩項文件", D_SRC,
     "有三種情形可以申請：家庭經濟困難、身心障礙、原住民身分，申請時要附上二項文件：申請表和證明文件。", True, None),
]

class FakeLLM:
    def __init__(self, answer):
        self.answer = answer
        self.meta = {"backend": "fake"}

    def chat(self, messages, **kw):
        return self.answer


def main():
    fails = []
    for name, src, out, want_ok, kind in CASES:
        res = check(src, out)
        kinds = [i["kind"] for i in res["issues"]]
        if res["ok"] != want_ok:
            fails.append(f"{name}：預期{'過' if want_ok else '擋下'}，得到 {kinds or '過'}")
        elif kind and kind not in kinds:
            fails.append(f"{name}：擋下了，但沒有 {kind}（{kinds}）")
        print(f"{'✓' if res['ok'] == want_ok else '✗'} {name}：{kinds or '過'}")
    P = json.load(open(HERE / "prompts.json", encoding="utf-8"))
    n = rule_count(B_SRC)
    ok_pts = [{"rule": f"r{i}", "kept": True, "same": True} for i in range(n)]
    judge_cases = [
        ("核對：全部保留", json.dumps({"points": ok_pts, "unsure": False}), "pass"),
        ("核對：有一條沒保留", json.dumps({"points": ok_pts[:-1] + [{"rule": "x", "kept": False, "same": True}],
                                          "unsure": False}), "fail"),
        ("核對：意思不一樣", json.dumps({"points": ok_pts[:-1] + [{"rule": "x", "kept": True, "same": False}],
                                        "unsure": False}), "fail"),
        ("核對：拆得比原文少", json.dumps({"points": ok_pts[:1], "unsure": False}), "unsure"),
        ("核對：模型說不確定", json.dumps({"points": ok_pts, "unsure": True}), "unsure"),
        ("核對：沒寫 unsure", json.dumps({"points": ok_pts}), "unsure"),
        ("核對：讀不懂", "我覺得都有寫到。", "unsure"),
    ]
    for name, ans, want in judge_cases:
        got = judge_rewrite(FakeLLM(ans), P, B_SRC, "（改寫）")["verdict"]
        if got != want:
            fails.append(f"{name}：預期 {want}，得到 {got}")
        print(f"{'✓' if got == want else '✗'} {name}：{got}")
    if fails:
        print("改寫檢查回歸測試失敗：\n- " + "\n- ".join(fails))
        sys.exit(1)
    print(f"改寫檢查回歸測試通過：{len(CASES)} 個改寫、{len(judge_cases)} 個核對情況都符合預期")


if __name__ == "__main__":
    main()
