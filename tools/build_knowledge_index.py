"""把公開語料（tools/public_corpus.py 的輸出）整理成問校務用的知識索引。

學生在問校務裡問學科題（「洋流是什麼」）或法律題（「騎車沒戴安全帽罰多少」）時，
助理要能指出「這屬於高中地球科學『海水的運動』」或引出法條，再請學生去問老師或教官。

輸出到 docs/data/knowledge/：
- syllabus.json：國中、高中的課綱條目 [科目, 學段, 主題, 內容]，以及各科目的「問誰」
- laws.json：學生常碰到的法規條文，逐項一列 [法規, 條號, 內文, 第幾項（只有一項時為 0）]
- manifest.json：來源與資料日期

兩者都是著作權法第 9 條不受保護的法律、命令（課綱以教育部令發布）。

    python tools/public_corpus.py --out ~/.cache/cy-corpus
    python tools/build_knowledge_index.py --corpus ~/.cache/cy-corpus
"""

import argparse
import sys
import json
import re
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
OUT = ROOT / "docs" / "data" / "knowledge"

# 課綱：檔名關鍵字 → 領域；只收學科領域（本土語文、新住民語文、手語、生活課程、總綱、進修部規範不收）
DOMAINS = [
    ("自然科學領域", "自然"), ("社會領域", "社會"), ("數學領域", "數學"), ("科技領域", "科技"),
    ("綜合活動領域", "綜合"), ("藝術領域", "藝術"), ("健康與體育領域", "健體"),
    ("語文領域-國語文", "國語文"), ("語文領域─英語文", "英語文"), ("第二外國語文", "第二外國語文"),
    ("全民國防教育", "全民國防"),
]
# 學習內容代碼的科目字首
PREFIX = {
    "社會": {"地": "地理", "歷": "歷史", "公": "公民與社會"},
    "科技": {"資": "資訊科技", "運": "資訊科技", "設": "生活科技", "生": "生活科技"},
    "綜合": {"家": "家政", "輔": "輔導活動", "童": "童軍", "生": "生命教育", "涯": "生涯規劃"},
    "藝術": {"音": "音樂", "視": "美術", "美": "美術", "表": "表演藝術", "藝": "藝術生活"},
}
NATURE_HIGH = {"P": "物理", "C": "化學", "B": "生物", "E": "地球科學"}
DOMAIN_SUBJECT = {"自然": "自然科學", "社會": "社會", "數學": "數學", "科技": "科技", "綜合": "綜合活動",
                  "藝術": "藝術", "健體": "健康與體育", "國語文": "國文", "英語文": "英文",
                  "第二外國語文": "第二外語", "全民國防": "全民國防教育"}
ASK = {"地理": "地理老師", "歷史": "歷史老師", "公民與社會": "公民老師", "社會": "社會科老師",
       "物理": "物理老師", "化學": "化學老師", "生物": "生物老師", "地球科學": "地球科學老師", "自然科學": "自然科老師",
       "數學": "數學老師", "資訊科技": "資訊科技老師", "生活科技": "生活科技老師", "科技": "科技老師",
       "家政": "家政老師", "輔導活動": "輔導老師", "童軍": "童軍老師", "生命教育": "生命教育老師", "生涯規劃": "生涯規劃老師",
       "綜合活動": "綜合活動老師", "音樂": "音樂老師", "美術": "美術老師", "表演藝術": "表演藝術老師",
       "藝術生活": "藝術生活老師", "藝術": "藝術老師", "健康與體育": "健康與護理或體育老師",
       "國文": "國文老師", "英文": "英文老師", "第二外語": "第二外語老師", "全民國防教育": "全民國防教育老師"}

ROMAN = {"Ⅳ": 4, "IV": 4, "Ⅴ": 5, "V": 5, "Ⅲ": 3, "III": 3, "Ⅱ": 2, "II": 2, "Ⅰ": 1, "I": 1}
CODE = re.compile(r"^[※◎＊*]?(?P<pre>[^\sA-Za-z0-9\-]{0,2}\d?)(?P<letters>[A-Za-z]{1,4})-(?P<stage>Ⅰ|Ⅱ|Ⅲ|Ⅳ|Ⅴ|IV|V|III|II|I)(?P<track>[a-z]?)-\d+\s*(?P<rest>.*)$")
CODE_DIGIT = re.compile(r"^[※◎]?(?P<pre>\d)?(?P<letters>[a-z])-(?P<stage>Ⅰ|Ⅱ|Ⅲ|Ⅳ|Ⅴ|IV|V|III|II|I)-\d+\s*(?P<rest>.*)$")
HEADER = re.compile(r"^(?P<name>[^（(]{2,24})[（(](?P<code>[A-Za-z]{1,3})[）)]$")
NOISE = re.compile(r"^(\d+-\d+|[\d\s\-、.]+|第[一二三四五六]學習階段.*|學習(內容|表現|重點)|說明|備註|類別|主題|項目|條目|編碼)$")
WINDOW = 40  # 代碼出現後幾行內的文字才算課綱條目
KEEP_START = re.compile(r"^(伍、學習重點|附錄[一二三四五六七]：.*(學習內容說明|補充說明))$")
STOP = re.compile(r"^(陸、實施要點|附錄[一二三四五六七]：.*)$")


def subject_of(domain, pre, letters, stage):
    if domain == "自然":
        if stage == 5 and letters[:1] in NATURE_HIGH:
            return NATURE_HIGH[letters[:1]]
        return "自然科學"
    table = PREFIX.get(domain)
    if table:
        for key, name in table.items():
            if key in pre:
                return name
    return DOMAIN_SUBJECT[domain]


def syllabus_entries(docs):
    """回傳 (rows, sources)；row = [科目, 學段(4 國中／5 高中), 主題, 內容, 出處編號]。"""
    rows, sources = [], []
    for doc in docs:
        domain = next((d for key, d in DOMAINS if key in doc["doc"]), None)
        if not domain:
            continue
        source = len(sources)
        sources.append({"title": re.sub(r"^\(\d+學年度實施\)", "", doc["doc"]), "url": "https://www.naer.edu.tw/PageSyllabus?fid=52"})
        subject = stage = None
        since = WINDOW + 1
        header = ""
        keep = False
        for line in doc["lines"]:
            # 只讀正文的「伍、學習重點」與附錄的「學習內容說明」；目錄行尾有頁碼，不會相符
            if KEEP_START.match(line):
                keep, header, since = True, "", WINDOW + 1
                continue
            if STOP.match(line):
                keep = False
                continue
            if not keep:
                continue
            m = CODE.match(line) or CODE_DIGIT.match(line)
            if m:
                stage = ROMAN[m.group("stage")]
                subject = subject_of(domain, m.group("pre") or "", m.group("letters"), stage)
                since = 0
                line = m.group("rest").strip()
                if not line:
                    continue
            else:
                since += 1
            h = HEADER.match(line)
            if h:
                header = h.group("name").strip()
                continue
            if since > WINDOW or stage not in (4, 5) or NOISE.match(line):
                continue
            # 至少 4 個中文字（「氣候類型。」要留下）；冒號結尾的是引言（「這一項目建議擇要討論：」）
            if len(re.findall(r"[\u4e00-\u9fff]", line)) < 4 or line.endswith(("：", ":")):
                continue
            rows.append([subject, stage, header, line[:240], source])
    # 同一科目、同一學段的重複條目只留一次
    seen, out = set(), []
    for row in rows:
        key = (row[0], row[1], row[3])
        if key not in seen:
            seen.add(key)
            out.append(row)
    return out, sources


# 學生常碰到的法規（法規名稱完全相符才收）
LAWS = [
    "中華民國憲法", "中華民國憲法增修條文", "民法", "中華民國刑法", "少年事件處理法", "社會秩序維護法",
    "兒童及少年福利與權益保障法", "兒童及少年性剝削防制條例", "性別平等教育法", "性騷擾防治法", "性侵害犯罪防治法",
    "家庭暴力防治法", "跟蹤騷擾防制法", "道路交通管理處罰條例", "道路交通安全規則", "菸害防制法", "毒品危害防制條例",
    "個人資料保護法", "著作權法", "消費者保護法", "勞動基準法", "兵役法", "公職人員選舉罷免法", "全民健康保險法",
    "高級中等教育法", "學生輔導法", "教育基本法", "特殊教育法", "強迫入學條例", 
    "高級中等學校學生學習評量辦法", "校園性別事件防治準則",
    "校園霸凌防制準則", "槍砲彈藥刀械管制條例", "電子遊戲場業管理條例",
    "身心障礙者權益保障法", "傳染病防治法", "精神衛生法", "自殺防治法",
    # 2026-12-19 補收：高中生在校常碰到的教育部命令（學籍、獎懲、申訴、輔導、假期、收費、衛生、補助、停課、兵役）
    "高級中等教育法施行細則", "高級中等學校學生學籍管理辦法", "高級中等學校學生輔導辦法",
    "教育部主管之高級中等學校學生獎懲委員會組織及運作辦法", "高級中等以下學校學生申訴及再申訴評議委員會組織及運作辦法",
    "各級學校學生學年學期假期辦法", "高級中等學校向學生收取費用辦法", "學校衛生法", "學生健康檢查實施辦法",
    "教育部主管各級學校緊急傷病處理準則", "學生輔導法施行細則", "性別平等教育法施行細則",
    "高級中等學校經濟弱勢學生就學費用補助辦法", "低收入戶學生及中低收入戶學生就讀高級中等以上學校學雜費減免辦法",
    "高級中等以上學校學生就學貸款辦法", "各級學校全民國防教育課程內容及實施辦法", "身心障礙學生考試服務辦法",
    "特殊教育法施行細則", "天然災害停止上班及上課作業辦法", "免役禁役緩徵緩召實施辦法", "兵役法施行法",
]


def law_entries(corpus: Path):
    wanted = set(LAWS)
    rows, found, amended = [], {}, {}
    with open(corpus / "laws.jsonl", encoding="utf-8") as fh:
        for raw in fh:
            r = json.loads(raw)
            if r["law"] not in wanted or not r["article"]:
                continue
            found[r["law"]] = r["pcode"]
            amended[r["law"]] = r.get("updated") or ""
            # 逐項切開：長條文（道路交通管理處罰條例第 31 條有 7 項）只引用相關的那一項；
            # 「一、」「二、」開頭的款併回上一項，免得只剩一句「五、在夜間行車未開啟燈光」
            paragraphs = []
            for line in (l.strip() for l in r["text"].split("\n")):
                if not line:
                    continue
                if paragraphs and re.match(r"^[一二三四五六七八九十]+、|^（[一二三四五六七八九十]+）", line):
                    paragraphs[-1] += line
                else:
                    paragraphs.append(line)
            for n, text in enumerate(paragraphs, 1):
                rows.append([r["law"], r["article"], text[:500], n if len(paragraphs) > 1 else 0])
    return rows, found, amended


def read_json(path: Path):
    return json.loads(path.read_text(encoding="utf-8")) if path.exists() else None


def iso_date(text: str) -> str:
    m = re.search(r"(\d{4})(\d{2})(\d{2})", text or "")
    return f"{m.group(1)}-{m.group(2)}-{m.group(3)}" if m else ""


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--corpus", type=Path, default=Path.home() / ".cache" / "cy-corpus")
    ap.add_argument("--laws-only", action="store_true", help="只更新法規；課綱保留網站上現有的 syllabus.json")
    ap.add_argument("--changes", type=Path, help="把這次有修正的法規寫成 Markdown 清單（給 Actions 摘要與提交訊息用）")
    args = ap.parse_args()
    manifest = read_json(args.corpus / "manifest.json")
    old_manifest = read_json(OUT / "manifest.json") or {}
    old_laws = read_json(OUT / "laws.json") or {}
    problems = []

    laws, codes, amended = law_entries(args.corpus)
    missing = sorted(set(LAWS) - set(codes))
    # 來源壞掉（鏡像改格式、抓到一半）時不能把網站上的法條清空：少了法規或條文大減就停下來。
    if len(codes) < len(LAWS) - 2:
        problems.append(f"只找到 {len(codes)}／{len(LAWS)} 部法規")
    if old_laws.get("rows") and len(laws) < 0.8 * len(old_laws["rows"]):
        problems.append(f"條文從 {len(old_laws['rows'])} 項減為 {len(laws)} 項")

    if args.laws_only:
        syllabus_json = read_json(OUT / "syllabus.json")
        syllabus_meta = old_manifest.get("syllabus")
        if not syllabus_json or not syllabus_meta:
            problems.append("--laws-only 需要網站上已有 syllabus.json 與 manifest.json")
    else:
        docs = read_json(args.corpus / "syllabus.json")
        syllabus, sources = syllabus_entries(docs)
        old_rows = (old_manifest.get("syllabus") or {}).get("rows") or 0
        if len(syllabus) < 0.8 * old_rows:
            problems.append(f"課綱條目從 {old_rows} 條減為 {len(syllabus)} 條")
        syllabus_json = {"ask": ASK, "sources": sources, "rows": syllabus}
        syllabus_meta = {"source": manifest["syllabus"]["source"], "rows": len(syllabus)}

    if problems:
        sys.exit("不更新：" + "；".join(problems))

    data_date = iso_date(manifest["laws"]["data"])
    before = old_laws.get("amended") or {}
    changed = sorted(law for law, day in amended.items() if before and before.get(law) != day)
    OUT.mkdir(parents=True, exist_ok=True)
    (OUT / "syllabus.json").write_text(json.dumps(syllabus_json, ensure_ascii=False, separators=(",", ":")),
                                       encoding="utf-8")
    (OUT / "laws.json").write_text(json.dumps({"data": data_date, "pcodes": codes, "amended": amended, "rows": laws},
                                              ensure_ascii=False, separators=(",", ":")), encoding="utf-8")
    (OUT / "manifest.json").write_text(json.dumps({
        "syllabus": syllabus_meta,
        "laws": {"source": manifest["laws"]["source"], "data": manifest["laws"]["data"], "laws": len(codes),
                 "rows": len(laws)},
    }, ensure_ascii=False, indent=2), encoding="utf-8")
    print("課綱條目", len(syllabus_json["rows"]), "法規", len(codes), "條文", len(laws), "資料日期", data_date)
    if missing:
        print("找不到的法規（名稱不符或已廢止）：", "、".join(missing))
    if changed:
        print("有修正的法規：", "、".join(changed))
    if args.changes:
        lines = [f"- {law}（修正日期 {iso_date(amended[law])}）" for law in changed]
        lines += [f"- 找不到：{law}（名稱不符或已廢止，請更新 LAWS 清單）" for law in missing]
        args.changes.write_text("\n".join(lines) + ("\n" if lines else ""), encoding="utf-8")


if __name__ == "__main__":
    main()
