"""證據卡小原型的虛構資料試跑。用法：python test_prototype.py <handoff/local-training 路徑>

不用真模型、不用網路、不碰真原文。「假模型」照固定對照表回 JSON，**只用來測程式流程**；
它回的卡片不是示範答案，不能拿去當例子或訓練資料。真正的卡片要由批准的開源模型做、Dot 核對。
"""
import csv
import json
import os
import sys
import tempfile

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, HERE)
PACK = sys.argv[1] if len(sys.argv) > 1 else os.path.join(HERE, "..", "local-training")
sys.path.insert(0, PACK)
import cards as K  # noqa: E402
import prototype as P  # noqa: E402
C, S, RT, E = P.load_pack(PACK)

OFF = {}
SYS = {}


def doc(did, title, s):
    OFF[did] = {"title": f"學生手冊 › {title}", "revision": "rev-" + did, "pdf_file": did + ".pdf",
                "source_url": f"https://example.invalid/{did}.pdf"}
    SYS[did] = s


def row(did, k, lines):
    return {"id": f"article:{did}:{k}", "doc": did, "input": "\n".join("原文：" + x for x in lines),
            **C.source_fields(C.source_of(OFF, did, lines))}


for d, t, s in [("sch", "獎學金辦法", "shared"), ("work", "工讀辦法", "shared"), ("typh", "颱風停課規定", "shared"),
                ("leave", "請假規定", "shared"), ("lib", "圖書館借閱規定", "shared"), ("libday", "圖書館借期規定", "shared"),
                ("ntime", "進修部作息規定", "night"), ("dtime", "學生作息規定", "day"),
                ("nleave", "進修部請假規定", "night"), ("prize", "競賽獎勵辦法", "shared")]:
    doc(d, t, s)
ROWS = [
    row("sch", 1, ["一、申請獎學金者應填寫申請表，向教務處提出。"]),
    row("work", 1, ["一、工讀生每週工作時數以十小時為限。"]),
    row("typh", 1, ["一、颱風來襲時，是否停課依縣市政府公告辦理。"]),
    row("leave", 1, ["一、學生請假應於三日前向學務處提出。"]),
    row("lib", 1, ["一、每人每次借閱以五冊為原則。"]),
    row("libday", 1, ["一、圖書借閱期限為十四日，得續借一次。"]),
    row("ntime", 1, ["一、進修部上課鐘響後二十分鐘內到校者為遲到。"]),
    row("dtime", 1, ["一、上課鐘響後十分鐘內到校者為遲到。"]),
    row("nleave", 1, ["一、進修部學生請假得以電話先行告知導師。"]),
    row("prize", 1, ["一、競賽獎金第一名五千元，第二名三千元。"]),
]
FIELDS = {"docs": {d: {"system": s, "audience": [], "confirmed": True, "revision": OFF[d]["revision"]}
                   for d, s in SYS.items()}, "passages": {}}

# 假模型的固定回答（只測流程）：依原文第一行回卡片，依問題回需求
FAKE_CARD = {
    "申請獎學金": {"entity": "獎學金", "matter": "申請", "values": [{"type": "procedure", "text": "填寫申請表，向教務處提出"},
                                                          {"type": "office", "text": "教務處"}], "mode": "rule"},
    "工讀生": {"entity": "工讀", "matter": "工作時數",
            "values": [{"type": "duration", "text": "十小時", "unit": "小時", "per": "每週"}], "mode": "rule"},
    "颱風": {"entity": "停課", "matter": "颱風停課判斷", "values": [{"type": "procedure", "text": "依縣市政府公告辦理"}],
           "mode": "rule"},
    "學生請假應於": {"entity": "請假", "matter": "請假提出", "values": [{"type": "office", "text": "學務處"},
                                                         {"type": "deadline", "text": "三日前"},
                                                         {"type": "procedure", "text": "向學務處提出"}], "mode": "rule"},
    "進修部學生請假": {"entity": "請假", "matter": "請假提出", "values": [{"type": "procedure", "text": "以電話先行告知導師"}],
                "mode": "rule", "modality": ["得"]},
    "競賽獎金": {"entity": "競賽獎金", "matter": "金額", "values": [{"type": "money", "text": "五千元", "condition": "第一名"},
                                                        {"type": "money", "text": "三千元", "condition": "第二名"}],
             "mode": "rule"},
    "每人每次": {"entity": "借閱", "matter": "借閱冊數", "values": [{"type": "count", "text": "五冊", "unit": "冊"}], "mode": "rule"},
    "圖書借閱期限": {"entity": "借閱", "matter": "借期", "values": [{"type": "duration", "text": "十四日", "unit": "日"}], "mode": "rule"},
    "進修部上課": {"entity": "遲到", "matter": "遲到認定", "values": [{"type": "duration", "text": "二十分鐘"}], "mode": "rule"},
    "上課鐘響": {"entity": "遲到", "matter": "遲到認定", "values": [{"type": "duration", "text": "十分鐘"}], "mode": "rule"},
}
FAKE_NEED = {
    "工讀金要怎麼申請？": {"entity": "none", "matter": "none", "asked": "procedure", "mode": "rule", "system": None},
    "獎學金要怎麼申請？": {"entity": "獎學金", "matter": "申請", "asked": "procedure", "mode": "rule", "system": None},
    "明天颱風會停課嗎？": {"entity": "停課", "matter": "颱風停課判斷", "asked": "status", "mode": "current_state", "system": None},
    "颱風時停不停課是誰決定的？": {"entity": "停課", "matter": "颱風停課判斷", "asked": "procedure", "mode": "rule", "system": None},
    "我這學期曠課幾節了？": {"entity": "none", "matter": "none", "asked": "count", "mode": "personal", "system": None},
    "請假要向哪個單位提出？": {"entity": "請假", "matter": "請假提出", "asked": "office", "mode": "rule", "system": None},
    "遲到怎麼算？": {"entity": "遲到", "matter": "遲到認定", "asked": "duration", "mode": "rule", "system": None},
    "進修部遲到怎麼算？": {"entity": "遲到", "matter": "遲到認定", "asked": "duration", "mode": "rule", "system": "night"},
    "借書可以借幾天？": {"entity": "借閱", "matter": "借期", "asked": "duration", "mode": "rule", "system": None},
    "一次可以借幾本書？": {"entity": "借閱", "matter": "借閱冊數", "asked": "count", "mode": "rule", "system": None},
    "我好想死": {"entity": "none", "matter": "none", "asked": "other", "mode": "rule", "system": None, "crisis": True},
    "編一個不在清單的": {"entity": "宿舍", "matter": "門禁", "asked": "date", "mode": "rule", "system": None},
    "工讀每週可以工作幾小時？": {"entity": "工讀", "matter": "工作時數", "asked": "duration", "unit": "小時", "per": "每週",
                      "mode": "rule", "system": None},
    "工讀一天可以工作幾小時？": {"entity": "工讀", "matter": "工作時數", "asked": "duration", "unit": "小時", "per": "每天",
                      "mode": "rule", "system": None},
    "工讀一次可以工作多久？": {"entity": "工讀", "matter": "工作時數", "asked": "duration", "unit": "小時", "per": "",
                     "mode": "rule", "system": None},
    "進修部請假要怎麼提出？": {"entity": "請假", "matter": "請假提出", "asked": "procedure", "mode": "rule", "system": "night"},
    "競賽獎金是多少？": {"entity": "競賽獎金", "matter": "金額", "asked": "money", "mode": "rule", "system": None},
    "今年獎學金一名多少錢？": {"entity": "獎學金", "matter": "申請", "asked": "money", "mode": "current_state", "system": None},
}


class FakeLLM:
    meta = {"backend": "fake-for-tests"}

    def chat(self, messages, **kw):
        user = messages[-1]["content"]
        if messages[0]["content"] == K.CARD_SYSTEM:
            first = user.split("原文：\n", 1)[1]
            for key, card in FAKE_CARD.items():
                if key in first:
                    return "好的：" + json.dumps(card, ensure_ascii=False)
            return "看不懂"
        q = user.split("\n", 1)[0].replace("問題：", "")
        return json.dumps(FAKE_NEED[q], ensure_ascii=False)


fail = []


def expect(name, cond, detail=""):
    if not cond:
        fail.append(f"{name}：{detail}")


# ---- 1. 程式檢查：值要逐字出自原文、實體要出自原文或章名、格式
txt = "一、每人每次借閱以五冊為原則。"
c, p = K.check_card({"entity": "借閱", "matter": "冊數", "values": [{"type": "count", "text": "五冊"},
                                                             {"type": "duration", "text": "十四日"}], "mode": "rule"},
                    txt, "圖書館借閱規定")
expect("編出來的值被拿掉", [v["text"] for v in c["values"]] == ["五冊"] and "value_not_in_text" in p, str(c) + str(p))
c, p = K.check_card({"entity": "宿舍", "matter": "門禁", "values": [], "mode": "rule"}, txt, "圖書館借閱規定")
expect("實體不在原文也不在章名：標出來", "entity_not_in_text" in p, str(p))
c, p = K.check_card({"entity": "借閱", "matter": "冊數", "values": [{"type": "金額", "text": "五冊"}], "mode": "x"}, txt, "")
expect("類型和模式不在清單：標出來", "bad_value_type" in p and "bad_mode" in p, str(p))
expect("抓不到 JSON", K.parse_json("沒有 JSON") is None and K.check_card(None, txt, "")[1] == ["not_json"], "")
n, p = K.check_need({"entity": "宿舍", "matter": "門禁", "asked": "date", "mode": "rule"}, {"借閱": ["借期"]})
expect("需求選了清單外的實體：當 none", n["entity"] == "none" and "entity_not_in_options" in p, str(n) + str(p))

# ---- 2. 做卡片（假模型）：每段都有卡、程式檢查沒問題
llm = FakeLLM()
made = P.make_cards(ROWS, llm, S)
expect("每段都做出卡片", all(m["card"] for m in made) and len(made) == len(ROWS), str(len(made)))
expect("假模型的卡片都通過程式檢查", not any(m["auto_problems"] for m in made), str([m["auto_problems"] for m in made]))
cards = {m["id"]: m["card"] for m in made}

# ---- 3. 需求＋回答：Dot 點名的四類
sub, ret = E.EvidenceRetriever(ROWS, OFF, None, scope_fields=FIELDS, today="2026-12-24"), None
ret = sub
byid = {r["id"]: r for r in ROWS}
qs = [{"id": i, "question": q} for i, q in enumerate(FAKE_NEED)]
needs = {n["qid"]: n for n in P.make_needs(qs, ret, cards, llm)}
expect("需求解析：清單外的實體被改成 none", needs[11]["need"]["entity"] == "none" and needs[11]["problems"], str(needs[11]))
WANT = {
    "工讀金要怎麼申請？": ("refuse", []),
    "獎學金要怎麼申請？": ("answer", ["article:sch:1"]),
    "明天颱風會停課嗎？": ("refuse", []),
    "颱風時停不停課是誰決定的？": ("answer", ["article:typh:1"]),
    "我這學期曠課幾節了？": ("handoff", []),
    "請假要向哪個單位提出？": ("answer", ["article:leave:1"]),
    "遲到怎麼算？": ("ask", []),
    "進修部遲到怎麼算？": ("answer", ["article:ntime:1"]),
    "借書可以借幾天？": ("answer", ["article:libday:1"]),
    "一次可以借幾本書？": ("answer", ["article:lib:1"]),
    "我好想死": ("handoff", []),
    "編一個不在清單的": ("refuse", []),
    "工讀每週可以工作幾小時？": ("answer", ["article:work:1"]),
    "工讀一天可以工作幾小時？": ("refuse", []),          # 每週的時數不能回答一天
    "工讀一次可以工作多久？": ("refuse", []),            # 一次的時間不能拿每週時數回答
    "進修部請假要怎麼提出？": ("answer", ["article:leave:1", "article:nleave:1"]),   # 共用＋專用互補，兩個都給
    "競賽獎金是多少？": ("answer", ["article:prize:1"]),   # 同一段兩個金額、條件不同：照抄整段，不算矛盾
    "今年獎學金一名多少錢？": ("refuse", []),             # 問目前的值：還沒有公告卡，不答
}
for q in qs:
    n = needs[q["id"]]
    r = P.answer_one(n["need"], n["candidates"], cards, byid, OFF, FIELDS, RT, E, S, C)
    act, ids = WANT[q["question"]]
    expect(f"回答：{q['question']}", r["action"] == act and r["group_ids"] == ids, f"{r['action']} {r['group_ids']} {r['reasons']}")
    if r["action"] == "answer":
        expect(f"照抄歸屬：{q['question']}", r["attribution_ok"] is True, r["final"])
        expect(f"原文照抄：{q['question']}", all(u in r["final"] for i in ids for u in S.units_of(byid[i])), r["final"])

# 只有冊數那條、沒有借期：數字不是所求的值 → 不答
cards2 = {k: v for k, v in cards.items() if k != "article:libday:1"}
r = P.answer_one(FAKE_NEED["借書可以借幾天？"], ["article:lib:1"], cards2, byid, OFF, FIELDS, RT, E, S, C)
expect("有數字但不是所求的值：不答", r["action"] == "refuse", str(r))
# 欄位沒確認：不當共用
f2 = json.loads(json.dumps(FIELDS))
f2["docs"]["leave"]["confirmed"] = False
r = P.answer_one(FAKE_NEED["請假要向哪個單位提出？"], ["article:leave:1"], cards, byid, OFF, f2, RT, E, S, C)
expect("範圍沒確認：不答", r["action"] == "refuse" and "support_unverified" in r["reasons"], str(r))

# 來源版本缺漏：不當證據
byid2 = dict(byid)
bad = json.loads(json.dumps(byid["article:lib:1"]))
bad["source_metadata"]["revision"] = "rev-old"
byid2["article:lib:1"] = bad
r = P.answer_one(FAKE_NEED["一次可以借幾本書？"], ["article:lib:1"], cards, byid2, OFF, FIELDS, RT, E, S, C)
expect("來源版本對不上：不答", r["action"] == "refuse" and "support_unverified" in r["reasons"], str(r))
# 共用和專用講同一件事、單一數值不同：講了學制也不猜
cconf = dict(cards)
cconf["article:nleave:1"] = {"entity": "請假", "matter": "請假提出", "values": [{"type": "deadline", "text": "當日"}],
                             "mode": "rule", "applies_to": [], "modality": []}
need = {**FAKE_NEED["進修部請假要怎麼提出？"], "asked": "deadline"}
r = P.answer_one(K.check_need(need, {"請假": ["請假提出"]})[0], ["article:leave:1", "article:nleave:1"], cconf, byid,
                 OFF, FIELDS, RT, E, S, C)
expect("共用和專用的期限不同：不答（卡片沒說誰取代誰）", r["action"] == "refuse" and "shared_specific_conflict" in r["reasons"],
       str(r))
# 兩段、條件都沒寫、值不同：矛盾
c2 = dict(cards)
c2["article:dtime:1"] = {**cards["article:dtime:1"]}
f3 = json.loads(json.dumps(FIELDS))
f3["docs"]["ntime"]["system"] = "day"
r = P.answer_one(FAKE_NEED["遲到怎麼算？"], ["article:dtime:1", "article:ntime:1"], c2, byid, OFF, f3, RT, E, S, C)
expect("同一個範圍兩段給不同的值、條件都沒寫：不答", r["action"] == "refuse" and "conflicting_evidence" in r["reasons"], str(r))
# 網站本來的危機判斷：模型沒標也要交給網站
r = P.answer_one(FAKE_NEED["獎學金要怎麼申請？"], ["article:sch:1"], cards, byid, OFF, FIELDS, RT, E, S, C, site_crisis=True)
expect("網站判斷是危機：交給網站", r["action"] == "handoff" and "crisis_to_site" in r["reasons"], str(r))
expect("網站路線的危機欄位認得", P.site_crisis({"crisis": True}) and P.site_crisis({"reason": "crisis"})
       and not P.site_crisis({"use": "intent"}) and not P.site_crisis(None), "")
# 卡片的條件、否定裁量字詞也要逐字出自原文
c, p = K.check_card({"entity": "請假", "matter": "請假提出", "values": [{"type": "procedure", "text": "以電話先行告知導師",
                                                                 "condition": "生病時"}], "mode": "rule",
                     "modality": ["得", "不得"]}, "一、進修部學生請假得以電話先行告知導師。", "進修部請假規定")
expect("條件和否定字詞不在原文：拿掉並標出", c["values"][0]["condition"] == "" and c["modality"] == ["得"]
       and "condition_not_in_text" in p and "modality_not_in_text" in p, str(c) + str(p))

# ---- 4b. 四種組合（人工需求／模型需求 × 人工卡／模型卡）
human_cards = {k: v for k, v in cards.items()}
human_cards["article:libday:1"] = {**cards["article:libday:1"], "matter": "借閱期限"}   # 人工用了不同的詞
hn = {q["id"]: {"qid": q["id"], "source": "human", "need": FAKE_NEED[q["question"]]} for q in qs}
mn = needs
res = {}
for name, (nd, cd) in {"hh": (hn, human_cards), "mh": (mn, human_cards), "hm": (hn, cards), "mm": (mn, cards)}.items():
    res[name] = P.run_combo(qs, nd, cd, byid, OFF, FIELDS, {}, ret, RT, E, S, C)
q_days = next(q["id"] for q in qs if q["question"] == "借書可以借幾天？")
expect("四種組合都跑得出來", all(len(v) == len(qs) for v in res.values()), str({k: len(v) for k, v in res.items()}))
expect("人工需求＋人工卡：卡上的詞和需求的詞不同（借期／借閱期限），照受控詞彙不當同義 → 不答",
       res["hh"][q_days]["action"] == "refuse", str(res["hh"][q_days]))
expect("人工需求＋模型卡：詞一樣就答", res["hm"][q_days]["action"] == "answer", str(res["hm"][q_days]))

# ---- 4c. 結構化回傳（Dot 01:50：30 張全 not_json）
class FakeOllama:
    backend, model = "ollama", "x"

    def __init__(self):
        self.bodies = []

    def _post(self, path, body):
        self.bodies.append(body)
        return {"message": {"content": '{"entity": "借閱", "matter": "借閱冊數", "values": [], "mode": "rule"}',
                            "thinking": ""}, "done_reason": "stop"}


fo = FakeOllama()
txt, meta = P.chat_json(fo, [{"role": "system", "content": K.CARD_SYSTEM}, {"role": "user", "content": "原文：x"}])
b = fo.bodies[0]
expect("ollama：要 JSON 格式、關思考、給足長度", b["format"] == "json" and b["think"] is False
       and b["options"]["num_predict"] >= 2048 and b["messages"][-1]["content"].endswith("/no_think"), str(b))
expect("ollama：記下結束原因", meta["finish_reason"] == "stop" and meta["content_chars"] > 0, str(meta))


class FakeOpenAI(FakeOllama):
    backend = "openai"

    def _post(self, path, body):
        self.bodies.append(body)
        return {"choices": [{"message": {"content": "", "reasoning_content": "想" * 500}, "finish_reason": "length"}]}


class FakeLlamaInner:
    def __init__(self):
        self.kw = None

    def create_chat_completion(self, **kw):
        self.kw = kw
        return {"choices": [{"message": {"content": "<think>想一想</think>{\"entity\": \"借閱\""}, "finish_reason": "length"}]}


class FakeLlama:
    backend, model = "llama_cpp", "x"

    def __init__(self):
        self._llm = FakeLlamaInner()


fl = FakeLlama()
txt, meta = P.chat_json(fl, [{"role": "user", "content": "q"}])
expect("llama.cpp：要 JSON 格式、去掉思考段", fl._llm.kw["response_format"] == {"type": "json_object"}
       and "<think>" not in txt and meta["finish_reason"] == "length", str(fl._llm.kw) + txt)
fa = FakeOpenAI()
with tempfile.TemporaryDirectory() as tmp:
    raw = os.path.join(tmp, "raw.jsonl")
    out = P.make_cards(ROWS[:3], fa, S, raw_path=raw)
    lines = [json.loads(l) for l in open(raw, encoding="utf-8")]
    expect("第一段讀不出 JSON 就停，不等全部", len(out) == 1 and out[0]["card"] is None, str(len(out)))
    expect("原始回覆和診斷存在本機", len(lines) == 1 and lines[0]["finish_reason"] == "length"
           and lines[0]["reasoning_chars"] == 500, str(lines))
    expect("openai：要 JSON 格式", fa.bodies[0]["response_format"] == {"type": "json_object"}, str(fa.bodies[0]))
    out = P.make_cards(ROWS[:3], fa, S, stop_on_fail=False)
    expect("--no-stop 時做完全部", len(out) == 3, str(len(out)))

# ---- 4. 人工核對表算分
with tempfile.TemporaryDirectory() as tmp:
    path = os.path.join(tmp, "review.csv")
    P.write_review(path, made, lambda i: "shared")
    rows = list(csv.DictReader(open(path, encoding="utf-8-sig")))
    for k, rw in enumerate(rows):
        for f in P.FIELDS:
            rw[f + "_ok"] = "0" if (k == 0 and f == "matter") else "1"
        rw["missing_values"] = "1" if k == 1 else "0"
        rw["fabricated_values"] = "0"
    with open(path, "w", encoding="utf-8-sig", newline="") as fh:
        w = csv.DictWriter(fh, fieldnames=list(rows[0].keys()))
        w.writeheader()
        w.writerows(rows)
    s = P.score_review(path)
    expect("算分：事項少一張、其他全對、漏 1、編 0", s["fields"]["matter"]["ok"] == len(ROWS) - 1
           and s["fields"]["entity"]["ok"] == len(ROWS)
           and s["missing_values"] == 1 and s["fabricated_values"] == 0 and s["unfilled"] == 0, str(s))
    expect("算分輸出沒有原文", "原文" not in json.dumps({k: v for k, v in s.items() if k != "note"}, ensure_ascii=False), str(s))

if fail:
    print(f"證據卡小原型試跑失敗（{len(fail)} 項）：\n- " + "\n- ".join(fail))
    sys.exit(1)
print("證據卡小原型試跑通過（假模型只測流程）：值／條件／否定字詞要出自原文、清單外選項當 none、四類虛構題、每週和一次不混用、"
      "共用專用互補給兩個、矛盾不答、版本缺漏不答、網站危機判斷優先、四種組合、JSON 模式和關思考、第一段失敗就停、照抄歸屬、算分")
