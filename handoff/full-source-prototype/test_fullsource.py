#!/usr/bin/env python3
"""虛構正反例：只驗機制，不是真實準確率。手冊、題目、答案全是 Claude 編的，不能當訓練資料或例子。"""
from __future__ import annotations

import random
import sys

import fullsource as F
import assist as A

FICT = "虛構高中學生手冊（虛構）"


def ch(cid, title, text, scope="shared", version="100學年度第1版", confirmed=True):
    c = F.Chapter(cid=cid, title=f"{title}（{FICT}）", text=text, version=version,
                  revision=f"fake-{cid}", scope=scope, scope_confirmed=confirmed)
    return F.parse(c)


CHAPTERS = [
    ch("A", "器材借用", "第一條　本校器材室出借規定如下：\n"
       "一、每位同學一次以借用三件為原則。\n"
       "二、但因社團成果展需要，經指導老師簽名者，得增至六件。\n"
       "三、借用期限為七日，得續借一次。\n"
       "四、逾期未還者，停止借用權利一個月。\n"
       "第二條　器材損壞處理：\n"
       "一、借用人應照價賠償。\n"
       "二、前項賠償金額由總務處核定。\n"
       "三、依第一條第四款停權者，賠償完成後始得恢\n"
       "復。\n"),  # 最後一行是 PDF 斷行，要接回同一個單位
    ch("B", "請假", "第一條　請假職責分工：導師負責登錄出缺勤；生活輔導組負責核定假單。\n"
       "第二條　學生有下列情形之一者，得申請事後補假：\n"
       "（一）突發疾病，持有醫院證明。\n"
       "（二）家庭重大事故。\n"
       "（三）公共交通中斷。\n"
       "第三條　請假期間之小考以零分計算。\n"
       "但因公假者，得於返校三日內申請補考。\n"
       "第四條　假單應於事後三日內送交生活輔導組。\n"),
    ch("C1", "出缺席（日間部）", "第一條　遲到超過十五分鐘以曠課一節計。\n", scope="day"),
    ch("C2", "出缺席（進修部）", "第一條　遲到超過二十分鐘以曠課一節計。\n"
       "第二條　進修部假單得於事後五日內送交進修部學務組。\n", scope="night"),
    ch("D", "宿舍", "第一條　宿舍晚上十點熄燈。\n", confirmed=False),
    ch("E", "社團", "第一條　社團成立條件：\n"
       "一、發起人須有十人以上。\n"
       "三、須有指導老師一名。\n"),
]


def N(entity, matter, **kw):
    d = {"entity": entity, "matter": matter}
    d.update(kw)
    return d


# (名稱, 需求, 應有動作, 一定要有的原文, 一定不能有的原文)
CASES = [
    ("原則＋但書：一次借幾件", N(["借用"], ["件"]), "answer",
     ["以借用三件為原則", "但因社團成果展需要，經指導老師簽名者，得增至六件"], ["七日"]),
    ("同段別的事不混進來：借幾天", N(["借用"], ["期限"]), "answer",
     ["借用期限為七日，得續借一次"], ["三件"]),
    ("前項引用：賠償金額誰定", N(["賠償"], ["核定"]), "answer",
     ["借用人應照價賠償", "前項賠償金額由總務處核定"], []),
    ("跨條引用＋PDF 斷行：停權怎麼恢復", N(["停權"], ["恢"]), "answer",
     ["逾期未還者，停止借用權利一個月", "賠償完成後始得恢\n復"], []),
    ("同句多角色：假單誰核定", N(["假單"], ["核定"]), "answer",
     ["生活輔導組負責核定假單"], []),
    ("同句多角色：誰登錄出缺勤", N(["出缺勤"], ["登錄"]), "answer",
     ["導師負責登錄出缺勤"], []),
    ("接錯關係要擋：導師核定假單？", N(["導師"], ["核定假單"]), "refuse", [], []),
    ("完整清單：哪些情形可補假", N(["補假"], ["申請"], ask="list"), "answer",
     ["突發疾病，持有醫院證明", "家庭重大事故", "公共交通中斷"], []),
    ("清單一項要帶引言", N(["補假"], ["家庭重大事故"]), "answer",
     ["學生有下列情形之一者，得申請事後補假", "家庭重大事故"], ["公共交通中斷"]),
    ("兄弟項目不能混接", N(["醫院證明"], ["交通中斷"]), "refuse", [], []),
    ("例外不能掉：小考零分", N(["請假"], ["小考"]), "answer",
     ["以零分計算", "但因公假者，得於返校三日內申請補考"], []),
    ("學制不同沒講：遲到", N(["遲到"], ["曠課"]), "ask", [], []),
    ("講了進修部", N(["遲到"], ["曠課"], scope="night"), "answer", ["二十分鐘"], ["十五分鐘"]),
    ("兩邊都問：分列", N(["遲到"], ["曠課"], both=True), "split", ["十五分鐘", "二十分鐘"], []),
    ("共用與專用不覆蓋：假單期限", N(["假單"], ["日內"]), "split", ["三日內", "五日內"], []),
    ("錯版本拒答", N(["借用"], ["期限"], version="99學年度第1版"), "refuse", [], []),
    ("範圍未確認拒答", N(["宿舍"], ["熄燈"]), "refuse", [], []),
    ("跳號不猜，給完整上層", N(["社團"], ["指導老師"]), "answer",
     ["發起人須有十人以上", "須有指導老師一名"], []),
    ("目前狀態不用手冊答", N(["器材室"], ["開放"], mode="current"), "refuse", [], []),
    ("危機交給網站", N(["我"], ["不想活"], safety="crisis"), "route", [], []),
    ("沒有答案", N(["游泳池"], ["開放時間"]), "refuse", [], []),
]

# 每章「可以被問的獨立關係」：(關係本身, 一定要一起出現的條件／例外)
GOLDS = [
    ("A", "以借用三件為原則", ["但因社團成果展需要"]),
    ("A", "借用期限為七日", []),
    ("A", "停止借用權利一個月", []),
    ("A", "借用人應照價賠償", []),
    ("A", "總務處核定", ["借用人應照價賠償"]),
    ("A", "賠償完成後始得恢", ["逾期未還者"]),
    ("B", "導師負責登錄出缺勤", []),
    ("B", "生活輔導組負責核定假單", []),
    ("B", "突發疾病", ["學生有下列情形之一者"]),
    ("B", "家庭重大事故", ["學生有下列情形之一者"]),
    ("B", "公共交通中斷", ["學生有下列情形之一者"]),
    ("B", "以零分計算", ["但因公假者"]),
    ("B", "送交生活輔導組", []),
    ("C1", "十五分鐘", []),
    ("C2", "二十分鐘", []),
    ("C2", "五日內", []),
    ("E", "須有指導老師一名", ["發起人須有十人以上"]),
]


def bad_ranker(cands, need):
    """模型輔助的最壞情況：把最不相干的候選排到最前面。只能重排，答案不該變錯。"""
    return list(reversed(cands))


def random_chapter(rng: random.Random, k: int) -> F.Chapter:
    marks = [lambda i: f"第{'一二三四五六七八九'[i]}條　", lambda i: f"{'一二三四五六七八九'[i]}、",
             lambda i: f"（{'一二三四五六七八九'[i]}）", lambda i: f"{i + 1}.", lambda i: f"({i + 1})"]
    lines = ["前言說明。\n"] if rng.random() < .5 else []

    def gen(depth):
        for i in range(rng.randint(1, 4)):
            lines.append(marks[depth](i) + "某規定內容" + "。" * rng.randint(1, 2) + "\n")
            if rng.random() < .3:
                lines.append("（續行）沒有編號的接續文字。\n")
            if depth + 1 < len(marks) and rng.random() < .4:
                gen(depth + 1)
    gen(0)
    return F.parse(F.Chapter(cid=f"R{k}", title="隨機", text="".join(lines), version="v",
                             revision="r", scope="shared", scope_confirmed=True))


class FakeLLM:
    backend = "fake"

    def __init__(self, reply):
        self.reply = reply

    def chat(self, messages, **kw):
        return self.reply(messages) if callable(self.reply) else self.reply


def test_assist() -> list:
    fails = []
    need = CASES[0][1]
    base = F.decide(CHAPTERS, need)
    # 模型亂回：壞 JSON、超出範圍的編號、重複編號、布林值 → 不影響答案
    for reply in ("不是 JSON", '{"order": [99, -1, true, "0"]}', '{"order": [3, 3, 2, 1, 0]}', '{"order": []}'):
        log = []
        res = F.decide(CHAPTERS, need, A.make_ranker(FakeLLM(reply), log=log))
        if (res["action"], F.answer_text(res)) != (base["action"], F.answer_text(base)):
            fails.append(f"排序助手亂回就改了答案：{reply}")
    # 排序助手只能排序：候選集合不變
    cands = F.candidates(CHAPTERS, N(["假單"], ["核定"]))
    out = A.make_ranker(FakeLLM('{"order": [1, 0]}'))(cands, {})
    if sorted(id(u) for _, _, u in out) != sorted(id(u) for _, _, u in cands):
        fails.append("排序助手改了候選集合")
    # 轉需求：原文沒有的詞要丟掉；危機不交給模型
    log = []
    nd = A.need_from_model(FakeLLM('{"entity": ["假單", "請假條"], "matter": ["核定", "批准"], '
                                   '"ask": "who", "scope": "", "mode": "rule"}'), "假單誰批？", CHAPTERS, log)
    if nd["entity"] != ["假單"] or nd["matter"] != ["核定"] or "請假條" not in log[0]["dropped_terms"]:
        fails.append(f"轉需求沒有丟掉原文沒有的詞：{nd}")
    if F.decide(CHAPTERS, nd)["action"] != "answer":
        fails.append("轉需求後應該答得出來")
    bad = A.need_from_model(FakeLLM("壞掉"), "隨便問", CHAPTERS)
    if F.decide(CHAPTERS, bad)["action"] != "refuse":
        fails.append("需求是空的應該拒答")
    cur = A.need_from_model(FakeLLM('{"entity": ["器材室"], "matter": ["出借"], "mode": "current"}'),
                            "器材室今天有開嗎", CHAPTERS)
    if F.decide(CHAPTERS, cur)["action"] != "refuse":
        fails.append("問目前狀態應該拒答")
    print(f"模型助手（假模型）：{'通過' if not fails else '有錯'}")
    return fails


def test_cli() -> list:
    """用虛構章做一個 official/ 資料夾，跑 units、ask、diff 三個指令。"""
    import json, subprocess, tempfile
    from pathlib import Path
    fails = []
    here = Path(__file__).resolve().parent
    with tempfile.TemporaryDirectory() as t:
        t = Path(t)
        (t / "official").mkdir()
        docs = {}
        for c in CHAPTERS:
            rec = {"id": c.cid, "title": c.title, "text": c.text, "revision": c.revision, "pdf_file": c.version,
                   "revision_match": True, "source_url": ""}
            json.dump(rec, open(t / "official" / f"{c.cid}.json", "w", encoding="utf-8"), ensure_ascii=False)
            if c.scope_confirmed:
                docs[c.cid] = {"system": c.scope, "confirmed": True, "revision": c.revision}
        json.dump({"docs": docs}, open(t / "fields.json", "w", encoding="utf-8"), ensure_ascii=False)
        with open(t / "needs.jsonl", "w", encoding="utf-8") as fh:
            for i, (name, need, *_) in enumerate(CASES):
                fh.write(json.dumps({"id": f"f{i}", **need}, ensure_ascii=False) + "\n")
        run = lambda *args: subprocess.run([sys.executable, str(here / "run.py"), *args], capture_output=True,
                                           text=True)
        r = run("units", "--official-dir", str(t / "official"), "--scope-fields", str(t / "fields.json"),
                "--out", str(t / "units"))
        summ = json.load(open(t / "units" / "summary.json", encoding="utf-8"))
        if r.returncode or summ["roundtrip_ok"] != len(CHAPTERS):
            fails.append(f"units 指令失敗：{r.stderr[-300:]}")
        r = run("ask", "--official-dir", str(t / "official"), "--scope-fields", str(t / "fields.json"),
                "--needs", str(t / "needs.jsonl"), "--out", str(t / "ask"))
        got = [json.loads(l) for l in open(t / "ask.jsonl", encoding="utf-8")]
        want = [c[2] for c in CASES]
        if r.returncode or [g["action"] for g in got] != want:
            fails.append(f"ask 指令結果和直接呼叫不同：{r.stderr[-300:]}")
        r = run("diff", str(t / "ask.jsonl"), str(t / "ask.jsonl"))
        if r.returncode or json.loads(r.stdout)["different"] != 0:
            fails.append("diff 指令失敗")
    print(f"指令列（虛構 official 資料夾）：{'通過' if not fails else '有錯'}")
    return fails


def main() -> int:
    fails = []
    # 1. 原文逐字還原（虛構章＋200 個隨機結構）
    rng = random.Random(20261224)
    rt = [F.roundtrip_ok(c) for c in CHAPTERS] + [F.roundtrip_ok(random_chapter(rng, k)) for k in range(200)]
    print(f"原文逐字還原：{sum(rt)}/{len(rt)}")
    if not all(rt):
        fails.append("roundtrip")
    # 2. 每個可被問的關係，它所在單位的答覆範圍都帶齊條件和例外
    by = {c.cid: c for c in CHAPTERS}
    ok = 0
    for cid, fact, comp in GOLDS:
        c = by[cid]
        u = max((u for u in c.units if fact in u.own(c.text)), key=lambda u: len(F.ancestors(u)), default=None)
        if u is None:
            fails.append(f"gold 找不到單位：{fact}")
            continue
        spans, _ = F.closure(c, u)
        txt = "".join(c.text[s:e] for s, e, _ in spans)
        if fact in txt and all(x in txt for x in comp):
            ok += 1
        else:
            fails.append(f"gold 漏條件：{fact} 缺 {[x for x in comp if x not in txt]}")
    print(f"可被問的關係帶齊條件／例外：{ok}/{len(GOLDS)}")
    # 3. 題目
    tally = {"對": 0, "錯答": 0, "該答卻拒答": 0, "動作錯": 0}
    leaks = omits = 0
    for name, need, want, inc, exc in CASES:
        for rk in (None, bad_ranker):
            res = F.decide(CHAPTERS, need, rk)
            txt = F.answer_text(res)
            miss = [x for x in inc if x not in txt]
            extra = [x for x in exc if x in txt]
            if not F.verbatim_ok(res):
                fails.append(f"{name}：原文位置錯")
            if res["action"] == want and not miss and not extra:
                tally["對"] += 1
                continue
            if want in ("refuse", "route", "ask") and res["action"] in ("answer", "split"):
                tally["錯答"] += 1
            elif want in ("answer", "split") and res["action"] == "refuse":
                tally["該答卻拒答"] += 1
            else:
                tally["動作錯"] += 1
            omits += bool(miss)
            leaks += bool(extra)
            fails.append(f"{name}（{'壞排序' if rk else '不用模型'}）：要 {want} 得 {res['action']}"
                         f" 缺 {miss} 多 {extra} {res.get('reason', '')}")
    print(f"題目（{len(CASES)} 題 × 有沒有壞排序 2 種）：{tally}；漏條件 {omits}；混進不相干 {leaks}")
    # 4. 反向檢查：故意把兩道關卡拿掉，測試要抓得到（證明測試不是怎樣都會過）
    orig_ps, orig_cl = F.path_support, F.closure

    def whole_cooccur(c, u, need):  # 舊式：整段同時有兩個詞就算支持
        t = u.full(c.text) + "".join(a.own(c.text) for a in F.ancestors(u))
        return F.has_any(t, need["entity"]) and F.has_any(t, need["matter"])

    def hit_only(c, u, want_list=False):  # 只給命中那一小段，不補引言、例外、引用
        return [(u.start, u.end, "命中")], []
    for label, ps, cl in (("拿掉同一路徑檢查", whole_cooccur, orig_cl), ("拿掉補齊範圍", orig_ps, hit_only)):
        F.path_support, F.closure = ps, cl
        bad = sum(1 for name, need, want, inc, exc in CASES
                  if not (F.decide(CHAPTERS, need)["action"] == want
                          and all(x in F.answer_text(F.decide(CHAPTERS, need)) for x in inc)
                          and not any(x in F.answer_text(F.decide(CHAPTERS, need)) for x in exc)))
        print(f"反向檢查｜{label}：{bad} 題會錯（應該 > 0）")
        if bad == 0:
            fails.append(f"反向檢查抓不到：{label}")
    F.path_support, F.closure = orig_ps, orig_cl
    # 5. 開源模型助手（用假模型只測接線和防護，不代表真模型好壞）
    fails += test_assist()
    fails += test_cli()
    print(F.render(F.decide(CHAPTERS, CASES[0][1])))
    for f in fails:
        print("FAIL", f)
    return 1 if fails else 0


if __name__ == "__main__":
    sys.exit(main())
