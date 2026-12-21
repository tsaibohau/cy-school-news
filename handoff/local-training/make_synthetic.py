#!/usr/bin/env python3
"""做一套「完全虛構」的試跑資料，讓 smoke_test.sh 不碰真的卡片檔、不碰真的手冊。

產出（都在 --out 資料夾）：
  cards.json        假的意圖卡檔（格式和 repo 的 cysh.json 一樣）。假卡的答案句裡藏一個
                    哨兵字串；試跑結束後只要任何產出出現這個字串，就代表有程式讀了卡片答案。
  school-info.json  假的 school-info（只有 handbook 部分，含網站雜湊）
  pages.json        假的「手冊 PDF」頁面文字（給 00_official_text.py --pages-json）
"""
from __future__ import annotations

import argparse
import json
import sys
from pathlib import Path

SENTINEL = "哨兵卡片答案不可讀取"

PAGES = [
    "虛構學生手冊\n目錄\n測試請假規定 ........ 2\n測試社團規定 ........ 3\n測試宿舍規定 ........ 4",
    "這一頁是封面說明，沒有規定。",
    "測試請假規定\n一、請假要在 3 天內用線上系統\n辦理，逾期以曠課論。\n二、病假連續超過 2 天要附診斷證明。\n三、請假 1 天由導師核准，2 天以上由生活輔導組長核准。",
    "測試社團規定\n一、每位學生每學期參加 1 個社團。\n二、社團活動時間是星期五第 6、7 節。\n三、轉社團要在開學後 14 天內向課外活動組申請。",
    "測試宿舍規定\n一、住宿生晚上 10 點 30 分以前要回到宿舍。\n二、宿舍不得使用電鍋、電熱水壺等高耗電電器。\n三、外宿要在前一天下午 5 點前向舍監請假。",
]

FACTS = [
    ("syn-f1", "cysh-handbook-100-01", "請假 3 天內要上線上系統辦完，不然算曠課。"),
    ("syn-f2", "cysh-handbook-100-01", "病假超過兩天要診斷證明。"),
    ("syn-f3", "cysh-handbook-100-02", "社團每週五第六七節上課。"),
    ("syn-f4", "cysh-handbook-100-02", "開學 14 天內可以找課外活動組轉社團。"),
    ("syn-f5", "cysh-handbook-100-03", "住宿生 10 點 30 分前回宿舍。"),
    ("syn-f6", "cysh-handbook-100-03", "外宿前一天 5 點前跟舍監請假。"),
]

CARDS = [
    ("syn_leave", "請假要怎麼辦", ["syn-f1", "syn-f2"], ["syn_office_disc"]),
    ("syn_club", "社團什麼時候、怎麼轉", ["syn-f3", "syn-f4"], ["syn_office_club"]),
    ("syn_dorm", "宿舍門禁和外宿", ["syn-f5", "syn-f6"], ["syn_office_dorm"]),
    ("syn_wiki", "只有非官方出處的卡", [], []),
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
    if len(items) >= 3:
        items[2]["detail_revision"] = "0" * 64  # 故意讓第三章對不上，測「未驗證就不用」
    info = {"handbook": {"title": handbook["title"], "url": handbook["url"], "file": attachment["name"],
                         "items": items}}
    db = {
        "meta": {"name": "虛構試跑資料"},
        "intents": [{"id": cid, "type": "intent", "title": title, "group": "測試", "answer_kind": "rule",
                     "answer": f"{SENTINEL}：這句只為了偵測有沒有程式讀卡片答案。", "conditions": [SENTINEL],
                     "offices": offs, "fact_refs": refs} for cid, title, refs, offs in CARDS],
        "facts": [{"id": i, "type": "fact", "source": s, "text": t} for i, s, t in FACTS],
        "offices": [
            {"id": "syn_office_disc", "type": "office", "name": "學務處生活輔導組（生輔組）", "contact": "分機 000"},
            {"id": "syn_office_club", "type": "office", "name": "學務處課外活動組（課外組）", "contact": "分機 001"},
            {"id": "syn_office_dorm", "type": "office", "name": "宿舍舍監室（舍監室）", "contact": "分機 002"},
        ],
    }
    (out / "cards.json").write_text(json.dumps(db, ensure_ascii=False, indent=1), encoding="utf-8")
    (out / "school-info.json").write_text(json.dumps(info, ensure_ascii=False, indent=1), encoding="utf-8")
    (out / "pages.json").write_text(json.dumps(PAGES, ensure_ascii=False, indent=1), encoding="utf-8")
    print(json.dumps({"chapters": len(items), "sentinel": SENTINEL}, ensure_ascii=False))


if __name__ == "__main__":
    main()
