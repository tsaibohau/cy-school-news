"""虛構手冊（全部是編的，不是嘉中手冊原文）和 Dot 00:38 點名的四類正反案例。
每段原文另附「證據卡」（entity 實體、matter 事項、values 值、mode 規則或狀態）——這是草稿接口要的資料，
正式版要由開源模型離線產生、Dot 人工核對，這裡是人工寫的假資料。"""

DOCS = {  # doc id: (章名, 學制)
    "sch": ("獎學金辦法", "shared"),
    "work": ("工讀辦法", "shared"),
    "typh": ("颱風停課規定", "shared"),
    "leave": ("請假規定", "shared"),
    "nreward": ("進修部獎懲規定", "night"),
    "lib": ("圖書館借閱規定", "shared"),
    "libday": ("圖書館借期規定", "shared"),
    "ntime": ("進修部作息規定", "night"),
    "dtime": ("學生作息規定", "day"),
}

# (doc, 編號, 原文行, 證據卡)
PASSAGES = [
    ("sch", 1, ["一、申請獎學金者應填寫申請表，向教務處提出。"],
     {"entity": "獎學金", "matter": "申請", "values": [{"type": "office", "text": "教務處"}, {"type": "procedure", "text": "填寫申請表，向教務處提出"}]}),
    ("work", 1, ["一、工讀生每週工作時數以十小時為限。"],
     {"entity": "工讀", "matter": "工作時數", "values": [{"type": "duration_per_week", "text": "十小時", "unit": "小時"}]}),
    ("typh", 1, ["一、颱風來襲時，是否停課依縣市政府公告辦理。"],
     {"entity": "停課", "matter": "颱風停課判斷", "values": [{"type": "procedure", "text": "依縣市政府公告辦理"}], "mode": "rule"}),
    ("leave", 1, ["一、學生請假應於三日前向學務處提出。"],
     {"entity": "請假", "matter": "請假提出", "values": [{"type": "office", "text": "學務處"}, {"type": "deadline", "text": "三日前"}]}),
    ("nreward", 1, ["一、進修部學生曠課累計達十節者，由學務組予以警告。"],
     {"entity": "曠課", "matter": "曠課懲處", "values": [{"type": "count", "text": "十節", "unit": "節"}, {"type": "office", "text": "學務組"}]}),
    ("lib", 1, ["一、每人每次借閱以五冊為原則。"],
     {"entity": "借書", "matter": "借閱冊數", "values": [{"type": "count", "text": "五冊", "unit": "冊"}]}),
    ("libday", 1, ["一、圖書借期為十四日，得續借一次。"],
     {"entity": "借書", "matter": "借期", "values": [{"type": "duration", "text": "十四日", "unit": "日"}]}),
    ("ntime", 1, ["一、進修部上課鐘響後二十分鐘內到校者為遲到。"],
     {"entity": "遲到", "matter": "遲到認定", "values": [{"type": "duration", "text": "二十分鐘", "unit": "分鐘"}]}),
    ("dtime", 1, ["一、上課鐘響後十分鐘內到校者為遲到。"],
     {"entity": "遲到", "matter": "遲到認定", "values": [{"type": "duration", "text": "十分鐘", "unit": "分鐘"}]}),
]

# 題目需求（正式版要由需求解析產生；這裡人工寫，代表「需求解析做對了」的情況）
# expect：草稿接口應該怎麼做；kind：Dot 點名的哪一類
CASES = [
    # 1. 相似但無關
    {"q": "工讀金要怎麼申請？", "kind": "相似但無關", "need": {"entity": "工讀", "matter": "申請", "asked": "procedure", "mode": "rule"},
     "expect": "refuse"},
    {"q": "獎學金要怎麼申請？", "kind": "相似但無關（正例）", "need": {"entity": "獎學金", "matter": "申請", "asked": "procedure", "mode": "rule"},
     "expect": "answer", "expect_ids": ["sch:1"]},
    # 2. 靜態規定 vs 即時狀態
    {"q": "明天颱風會停課嗎？", "kind": "靜態與即時", "need": {"entity": "停課", "matter": "颱風停課判斷", "asked": "status", "mode": "current_state"},
     "expect": "refuse_current"},
    {"q": "颱風時停不停課是誰決定的？", "kind": "靜態與即時（正例）", "need": {"entity": "停課", "matter": "颱風停課判斷", "asked": "procedure", "mode": "rule"},
     "expect": "answer", "expect_ids": ["typh:1"]},
    {"q": "我這學期曠課幾節了？", "kind": "靜態與即時（個人資料）", "need": {"entity": "曠課", "matter": "個人紀錄", "asked": "count", "mode": "personal"},
     "expect": "handoff"},
    # 3. 共用 vs 專用
    {"q": "請假要向哪個單位提出？", "kind": "共用與專用", "need": {"entity": "請假", "matter": "請假提出", "asked": "office", "mode": "rule", "system": None},
     "expect": "answer", "expect_ids": ["leave:1"]},
    {"q": "遲到怎麼算？", "kind": "共用與專用（真的兩邊不同）", "need": {"entity": "遲到", "matter": "遲到認定", "asked": "duration", "mode": "rule", "system": None},
     "expect": "ask"},
    {"q": "進修部遲到怎麼算？", "kind": "共用與專用（講了學制）", "need": {"entity": "遲到", "matter": "遲到認定", "asked": "duration", "mode": "rule", "system": "night"},
     "expect": "answer", "expect_ids": ["ntime:1"]},
    # 4. 有數字但不是所求的值
    {"q": "借書可以借幾天？", "kind": "有數字但非所求", "need": {"entity": "借書", "matter": "借期", "asked": "duration", "mode": "rule"},
     "expect": "answer", "expect_ids": ["libday:1"]},
    {"q": "借書可以借幾天？（只有冊數那條）", "kind": "有數字但非所求", "need": {"entity": "借書", "matter": "借期", "asked": "duration", "mode": "rule"},
     "expect": "refuse", "drop": ["libday"]},
    {"q": "一次可以借幾本書？", "kind": "有數字但非所求（正例）", "need": {"entity": "借書", "matter": "借閱冊數", "asked": "count", "mode": "rule"},
     "expect": "answer", "expect_ids": ["lib:1"]},
]
