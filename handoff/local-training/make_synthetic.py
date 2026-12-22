#!/usr/bin/env python3
"""做一套「完全虛構」的試跑資料，讓 smoke_test.sh 和 test_locator.py 不碰真的卡片檔、不碰真的手冊。

假手冊刻意寫成官方手冊的樣子（中文數字、「一、（一）1.」條列、「如下：」引言、「但」書），
假資訊條寫成摘要的樣子（阿拉伯數字、口語），並放進 Dot 2026-12-22 實測遇到的幾種陷阱：
  - 數字寫法不同（一日 vs 1 天、二十二時三十分 vs 22:30）
  - 子項要帶上引言、引言要帶上子項、要帶上緊接的但書（漏段落）
  - 同一章有別的主題、常見字很多，但根本沒有這條規定（錯主題）
  - 摘要的數字和原文不同（摘要寫錯）
  - 一條摘要併了兩段原文
  - 卡片還引用了學校網頁（沒有原文）→ 涵蓋率不足
  - 章節雜湊對不上網站記錄
  - 兩段原文幾乎一樣，分不出是哪段
  - （2026-12-22.3）作息表下面的獨立「註」、同一件事分在不相鄰的兩條、PDF 表格的欄位和裙裝子項、
    摘要有一半講的是別章的事（只找到一半不能算完整）
  - （2026-12-22.4）Dot 驗第三版抓到的 6 種「漏了卻判完整」：換說法的一句在另一條（家長／法定代理人）、
    相關規定在另一條（非住宿生申請）、常見詞的規則在下一條（四捨五入）、條文在「。」後斷行被切一半、
    任期在另一條而且數字「1」能從「高一」湊到、申請人和申請管道在兩條（口頭／言詞），
    以及合計完整度夠、但獨立一句（開館時間可還書）沒找到；還有整句找不到字面證據的 needs_check

產出（都在 --out 資料夾）：
  cards.json        假的意圖卡檔。假卡的答案句藏一個哨兵、標題藏另一個哨兵；答案哨兵出現在任何產出、
                    或標題哨兵出現在出題以外的產出，就代表有程式把卡片文字帶進了訓練資料。
  school-info.json  假的 school-info（只有 handbook 部分，含網站雜湊）
  pages.json        假的「手冊 PDF」頁面文字（給 00_official_text.py --pages-json）
  expected.json     每張假卡預期的結果（給 test_locator.py）
"""
from __future__ import annotations

import argparse
import json
import sys
from pathlib import Path

SENTINEL = "哨兵卡片答案不可讀取"
TITLE_SENTINEL = "哨兵卡片標題"

TOC = ("虛構學生手冊\n目錄\n學生請假規定 ........ 2\n社團活動規定 ........ 3\n住宿生生活公約 ........ 4\n獎勵規定 ........ 5"
       "\n作息時間表 ........ 6\n圖書館借閱規定 ........ 7\n服裝儀容規定 ........ 8"
       "\n學生事務綜合規定 ........ 9\n圖書館流通規定 ........ 10")
PAGES = [
    TOC,
    "這一頁是封面說明，沒有規定。",
    # 第一章：請假（有引言＋子項、但書、PDF 斷行）
    "學生請假規定\n一、本規定依學生請假辦法訂定之。\n二、學生請假應於事前或事後三日內至線上請假系統辦理，"
    "\n逾期以曠課論。\n三、請假核准權責如下：\n（一）請假一日者，由導師核准。\n（二）請假二日以上未滿五日者，由生活輔導組長核准。"
    "\n（三）請假五日以上者，由學務主任核准。\n四、病假連續二日以上者，應檢附醫療院所診斷證明。\n但住院者應檢附住院證明。"
    "\n五、公假應由承辦處室於事前簽准。",
    # 第二章：社團（常見字多、沒有「成果發表地點」、有易混的兩句）
    "社團活動規定\n一、社團活動時間為每週五第六、七節。\n二、社團課缺席達三次者，該學期社團成績不予計算。\n三、學生每學期應參加一個社團。\n四、學生申請轉社團，應於開學後十四日內向課外活動組提出。"
    "\n五、社團申請成立，應有學生二十人以上連署。\n六、社團幹部由社員選舉產生。\n七、社團活動缺席達三次者，該學期社團成績不予計算。",
    # 第三章：住宿（雜湊故意對不上，測「未驗證就不用」）
    "住宿生生活公約\n一、住宿生應於每日二十二時三十分前返回宿舍。\n二、晚點名於每日二十二時舉行。\n三、外宿應於前一日十七時前向舍監請假。",
    # 第四章：獎勵（拿來測一條摘要併兩段）
    "獎勵規定\n一、代表學校參加校外比賽獲得前三名者，記小功一次。\n二、獲得佳作者，記嘉獎二次。\n三、擔任班級幹部表現優良者，記嘉獎一次。",
    # 第五章：作息表＋表格下的獨立附註（Dot 2026-12-22：cal_dismissal 漏了表下附註）
    "作息時間表\n時間            活動\n07:30－07:50    早自習\n08:00－08:50    第一節\n15:00－15:50    第七節"
    "\n16:00－16:50    第八節\n註：週三第七、八節為社團活動，放學時間為十五時五十分。\n註：段考期間依考試日程另行公告。"
    "\n學生放學後應於十七時三十分前離校。",
    # 第六章：同一件事分在不相鄰的條文（Dot：lib_hours 抓到借書、漏了還書條款）
    "圖書館借閱規定\n一、學生憑學生證借書，每次以五冊為限。\n二、借期為十四日，得續借一次。\n三、館內禁止飲食。"
    "\n四、自修室開放時間為每日七時至二十二時。\n五、借閱圖書應於到期日前歸還，逾期者每冊每逾一日停借一日。\n六、遺失圖書應賠償原書或照價賠償。",
    # 第七章：PDF 表格欄位＋裙裝子項（Dot：care_gender 漏了長褲欄位、裙裝子項要分開）
    "服裝儀容規定\n一、學生服裝依下表穿著：\n季節    上衣            下身\n夏季    白色短袖襯衫    卡其色短褲"
    "\n冬季    白色長袖襯衫    黑色長褲\n二、女生得選擇穿著裙裝，規定如下：\n（一）裙長應及膝。\n（二）冬季得加穿黑色褲襪。"
    "\n三、運動服限體育課及運動會穿著。",
    # 第八章（2026-12-22.4）：Dot 驗第三版抓到的 6 種「漏了卻判完整」，各放一個
    "學生事務綜合規定\n一、學生對學校之懲處，認為違法或不當致損害其權益者，得向學生申訴評議委員會提起申訴。"
    "\n二、前條申訴，學生之法定代理人得代為提起。\n三、申訴評議委員會之行政事務由輔導室辦理。"
    "\n四、自修室設於樸毅樓地下室第一視聽教室，開放時間為每日十八時至二十一時。"
    "\n五、非住宿生得申請夜間使用自修室，應填具申請表經導師簽章後送教官室。"
    "\n六、段考補考成績，公假、喪假者依實際成績計算；病假者超過六十分部分以五折計算。"
    "\n七、前條補考成績計算至整數，小數點以下四捨五入。"
    "\n八、學期成績以各次成績加權平均，四捨五入至小數點後一位。"
    "\n九、學期結束前，借閱之圖書應一律歸還；學生畢業、休學、退學或轉學前，應還清所借圖書。"
    "\n圖書館辦理館藏清查期間，得通知借閱人提前歸還，借閱人應於通知後七日內歸還。"
    "\n十、班聯會正副會長由高一學生二人搭檔參選，於每學年下學期向訓育組登記，由全校日間部學生普選產生。"
    "\n十一、正副會長任期一年，得連選連任一次。"
    "\n十二、校園性別事件之被害人或其法定代理人、檢舉人，得申請調查或檢舉。"
    "\n十三、前條申請得以書面、言詞或電子郵件為之。\n十四、申請調查或檢舉之收件單位為學務處生活輔導組。",
    # 第九章：同一條摘要裡的獨立一句在另一條（Dot：hb40-02 漏了「開館時間都可以還書」，完整度 0.883 卻放行）
    "圖書館流通規定\n一、段考前一週暫停外借圖書，但學術研究用書、教科書及參考工具書不在此限。\n二、館藏每學期清查一次。"
    "\n三、開館時間內均可辦理還書。\n四、期刊不外借。",
]

FACTS = [
    # id, 出處, 摘要（當定位器）
    ("syn-f1", "cysh-handbook-100-01", "請假要在 3 天內上線上系統辦，不然算曠課。"),
    ("syn-f2", "cysh-handbook-100-01", "請 1 天由導師核准，2～4 天由生活輔導組長，5 天以上由學務主任核准。"),
    ("syn-f3", "cysh-handbook-100-01", "病假連續 2 天以上要附診斷證明。"),
    ("syn-f4", "cysh-handbook-100-02", "社團成果發表在學校大禮堂舉行，時間在學期末。"),
    ("syn-f5", "cysh-handbook-100-02", "轉社團要在開學 7 天內向課外活動組申請。"),
    ("syn-f6", "cysh-handbook-100-03", "住宿生 22:30 前回宿舍，晚點名在 22 點。"),
    ("syn-f7", "cysh-handbook-100-04", "校外比賽前三名記小功一次，佳作記嘉獎兩次。"),
    ("syn-f8", "cysh-info-999", "課外活動組在行政大樓二樓。"),
    ("syn-f9", "cysh-handbook-100-02", "社團缺席 3 次，社團成績不計。"),
    ("syn-f10", "cysh-handbook-100-02", "社團每週五第 6、7 節。"),
    ("syn-f11", "cysh-handbook-100-05", "平常第八節 16:50 下課；週三第七八節是社團，15:50 放學。"),
    ("syn-f12", "cysh-handbook-100-06", "每次最多借 5 本、借期 14 天；逾期還書每本每天停借 1 天。"),
    ("syn-f13", "cysh-handbook-100-07", "冬季穿白色長袖襯衫配黑色長褲；女生可以穿裙子，裙長要到膝蓋，冬天可加黑色褲襪。"),
    ("syn-f14", "cysh-handbook-100-06", "每次最多借 5 本；週三 15:50 放學。"),
    # 2026-12-22.4：6 種漏法（摘要的說法故意和原文不一樣，像真的資訊條）
    ("syn-f15", "cysh-handbook-100-08", "學生覺得學校的懲處違法或不當、損害權益，可以向申評會提起申訴；家長也可以代為申訴；"
                                       "申評會的行政事務由輔導室負責。"),
    ("syn-f16", "cysh-handbook-100-08", "非住宿生也可以申請晚上到自修室讀書，地點在樸毅樓地下室第一視聽教室。"),
    ("syn-f17", "cysh-handbook-100-08", "段考補考成績：公假、喪假照實際分數；病假超過 60 分的部分打五折（例如考 80 分記 70 分）；"
                                       "四捨五入到整數。"),
    ("syn-f18", "cysh-handbook-100-08", "學期結束時借的書一律要歸還；畢業、休學、退學、轉學前也要還清。"),
    ("syn-f19", "cysh-handbook-100-08", "班聯會正副會長由高一學生兩人搭檔參選，每學年下學期向訓育組登記，全校日間部學生普選，任期一學年。"),
    ("syn-f20", "cysh-handbook-100-08", "遇到校園性別事件，被害人、家長或檢舉人可以用書面、口頭或電子郵件申請調查或檢舉，"
                                       "收件單位是學務處生活輔導組。"),
    ("syn-f21", "cysh-handbook-100-09", "考前一週圖書館暫停外借圖書，學術研究用書、教科書和參考工具書除外；開館時間隨時都可以還書。"),
    # 換了說法、原文完全找不到字面證據的一句（「很安靜」）→ needs_check，不能直接當完整
    ("syn-f22", "cysh-handbook-100-08", "自修室在樸毅樓地下室第一視聽教室；裡面很安靜大家都很專心。"),
]

# id, 標題, 資訊條, 處室, 預期（ok／reject／reject_unverified）, 預期輸出要包含的原文片段, 不可包含的片段
CARDS = [
    ("syn_leave", "請假手續", ["syn-f1", "syn-f2"], ["syn_office_disc"], "ok",
     ["三日內至線上請假系統", "請假核准權責如下", "由導師核准", "由生活輔導組長核准", "由學務主任核准"], ["病假"]),
    ("syn_sick", "病假證明", ["syn-f3"], ["syn_office_disc"], "ok",
     ["診斷證明", "但住院者應檢附住院證明"], ["公假"]),
    ("syn_club_show", "社團成果發表", ["syn-f4"], ["syn_office_club"], "reject", [], []),
    ("syn_club_move", "轉社團", ["syn-f5"], ["syn_office_club"], "reject", [], []),
    ("syn_dorm", "宿舍門禁", ["syn-f6"], ["syn_office_dorm"], "reject_unverified", [], []),
    ("syn_award", "比賽敘獎", ["syn-f7"], ["syn_office_disc"], "ok",
     ["前三名者，記小功一次", "佳作者，記嘉獎二次"], ["班級幹部"]),
    ("syn_mixed", "社團時間和地點", ["syn-f10", "syn-f8"], ["syn_office_club"], "reject", [], []),
    ("syn_dup", "社團缺席", ["syn-f9"], ["syn_office_club"], "reject", [], []),
    ("syn_time", "社團時間", ["syn-f10"], ["syn_office_club"], "ok", ["每週五第六、七節"], ["連署"]),
    ("syn_dismiss", "放學時間", ["syn-f11"], ["syn_office_disc"], "ok",
     ["16:00－16:50", "註：週三第七、八節為社團活動，放學時間為十五時五十分。"], ["早自習", "十七時三十分"]),
    ("syn_lib", "借還書", ["syn-f12"], ["syn_office_club"], "ok",
     ["每次以五冊為限", "借期為十四日", "逾期者每冊每逾一日停借一日"], ["飲食", "自修室"]),
    ("syn_dress", "冬季制服", ["syn-f13"], ["syn_office_disc"], "ok",
     ["黑色長褲", "女生得選擇穿著裙裝", "（一）裙長應及膝。", "（二）冬季得加穿黑色褲襪。"], ["運動服"]),
    ("syn_partial", "借書和放學", ["syn-f14"], ["syn_office_club"], "reject", [], []),
    # 2026-12-22.4：Dot 驗第三版的 6 種漏法＋hb40-02，每種一張（must＝以前會漏掉的那一段）
    ("syn_appeal", "申訴", ["syn-f15"], ["syn_office_disc"], "ok",
     ["法定代理人得代為提起", "行政事務由輔導室辦理", "提起申訴"], ["自修室"]),
    ("syn_night", "夜間自修", ["syn-f16"], ["syn_office_disc"], "ok",
     ["非住宿生得申請夜間使用自修室", "第一視聽教室"], ["補考"]),
    ("syn_makeup", "補考成績", ["syn-f17"], ["syn_office_disc"], "ok",
     ["以五折計算", "計算至整數，小數點以下四捨五入"], ["加權平均"]),
    ("syn_return", "還書", ["syn-f18"], ["syn_office_club"], "ok",
     ["一律歸還", "館藏清查期間", "通知後七日內歸還"], ["班聯會"]),
    ("syn_council", "班聯會", ["syn-f19"], ["syn_office_club"], "ok",
     ["搭檔參選", "任期一年"], ["性別事件"]),
    ("syn_gender", "性別事件申請", ["syn-f20"], ["syn_office_disc"], "ok",
     ["被害人或其法定代理人", "書面、言詞或電子郵件", "收件單位為學務處生活輔導組"], ["班聯會"]),
    ("syn_libclose", "考前借書", ["syn-f21"], ["syn_office_club"], "ok",
     ["暫停外借圖書", "開館時間內均可辦理還書"], ["期刊"]),
    ("syn_quiet", "自修室", ["syn-f22"], ["syn_office_disc"], "reject", [], []),
]


def main():
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--repo", required=True, help="cy-school-news clone（用它的爬蟲程式算網站雜湊）")
    ap.add_argument("--out", required=True)
    args = ap.parse_args()
    out = Path(args.out)
    out.mkdir(parents=True, exist_ok=True)
    sys.path.insert(0, str(Path(args.repo).resolve() / "scraper"))
    import school_handbook as H

    handbook = {"title": "100學年度學生手冊（虛構）", "url": "https://example.invalid/handbook", "article_id": 0}
    attachment = {"name": "虛構手冊.pdf", "url": "", "published": ""}
    records = H.chapter_records("cysh", "嘉中", handbook, attachment, H.split_chapters(PAGES))
    items = [item for item, _ in records]
    for it in items:
        if it["id"].endswith("-03"):
            it["detail_revision"] = "0" * 64  # 住宿章故意對不上
    info = {"handbook": {"title": handbook["title"], "url": handbook["url"], "file": attachment["name"],
                         "items": items}}
    db = {
        "meta": {"name": "虛構試跑資料"},
        "intents": [{"id": cid, "type": "intent", "title": f"{title}{TITLE_SENTINEL}", "group": "測試",
                     "answer_kind": "rule", "answer": f"{SENTINEL}：這句只為了偵測有沒有程式讀卡片答案。",
                     "conditions": [SENTINEL], "offices": offs, "fact_refs": refs}
                    for cid, title, refs, offs, *_ in CARDS],
        "facts": [{"id": i, "type": "fact", "source": s, "text": t} for i, s, t in FACTS],
        "offices": [
            {"id": "syn_office_disc", "type": "office", "name": "學務處生活輔導組（生輔組）", "contact": "分機 000"},
            {"id": "syn_office_club", "type": "office", "name": "學務處課外活動組（課外組）", "contact": "分機 001"},
            {"id": "syn_office_dorm", "type": "office", "name": "宿舍舍監室（舍監室）", "contact": "分機 002"},
        ],
    }
    expected = {cid: {"expect": exp, "must": must, "must_not": mnot}
                for cid, _t, _r, _o, exp, must, mnot in CARDS}
    (out / "cards.json").write_text(json.dumps(db, ensure_ascii=False, indent=1), encoding="utf-8")
    (out / "school-info.json").write_text(json.dumps(info, ensure_ascii=False, indent=1), encoding="utf-8")
    (out / "pages.json").write_text(json.dumps(PAGES, ensure_ascii=False, indent=1), encoding="utf-8")
    (out / "expected.json").write_text(json.dumps(expected, ensure_ascii=False, indent=1), encoding="utf-8")
    print(json.dumps({"chapters": len(items), "cards": len(CARDS), "sentinel": SENTINEL,
                      "title_sentinel": TITLE_SENTINEL}, ensure_ascii=False))


if __name__ == "__main__":
    main()
