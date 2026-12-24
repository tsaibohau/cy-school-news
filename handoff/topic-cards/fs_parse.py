#!/usr/bin/env python3
"""完整原文小原型：核心（不靠模型，不用任何套件）。

Bohau 12/24 10:07「接著寫小原型並推上去」；10:28 選「先修架構再小試」（照 Dot 10:21 審查）。
第二版改了三件事：
1. 找得到、信得過：每一格原文（含沒有編號的整章、前言）都能被找到；來源要同時通過
   原文摘要、版本、學制確認、逐字還原才可信，不確定就不拿來答；編號疑義會往下傳。
2. 直接支持：把「問什麼」（主體、所求類型、單位）和「原文說什麼」分開核對；
   主體要綁在同一個子句（中間換了別的主詞就不算），所求的值要在綁定的範圍裡；
   否定、裁量照原文標出；必要引用找不到、有疑義、範圍太長，都只能算「附原文但不足」。
3. 比較有意義：只在前 K 個候選裡判斷，所以排序會影響結果；候選、判斷、回答分開記錄。

下面開頭的字表都是資料，不是判斷分支；決策點仍是 D0～D11（D12 是測試）。
"""
from __future__ import annotations

import hashlib
import re
from dataclasses import dataclass, field

VERSION = "full-source-prototype-2026-12-24.2"

# ------------------------------------------------------------------ 資料表
LEVELS = [
    ("part", re.compile(r"^[壹貳參肆伍陸柒捌玖拾]+、")),
    ("chapter", re.compile(r"^第[一二三四五六七八九十百零〇]+章")),
    ("article", re.compile(r"^第[一二三四五六七八九十百零〇]+(?:之[一二三四五六七八九十]+)?條")),
    ("item", re.compile(r"^[一二三四五六七八九十廿]+、")),
    ("sub", re.compile(r"^[（(][一二三四五六七八九十]+[）)]")),
    ("num", re.compile(r"^\d+[.、．](?!\d)")),
    ("pnum", re.compile(r"^[（(]\d+[）)]")),
]
RANK = {name: i for i, (name, _) in enumerate(LEVELS)}
CN = {c: i for i, c in enumerate("零一二三四五六七八九十")}
SCOPES = {"day", "night", "shared"}  # 學制欄位只認這三個；其他一律當未確認

EXCEPTION_OPENERS = ("但", "惟", "除", "前項", "前款", "前目", "違反前")   # 緊接的但書
EXCEPTION_ANYWHERE = ("不適用", "除外", "例外", "不在此限")                # 不相鄰的例外
LIST_LEADS = ("下列", "如下", "左列", "各款", "之一")
REF_PREV = re.compile(r"前(項|款|目)")
REF_ARTICLE = re.compile(r"第([一二三四五六七八九十百零〇]+)條")
REF_OUTSIDE = re.compile(r"(另定之|另訂之|依[^，。；]{1,20}(辦法|規定|要點|細則)(辦理|處理)?)")
SENT_SPLIT = re.compile(r"(?<=[。；;！？])")
CLAUSE_SPLIT = re.compile(r"(?<=[，,：:])")
# 子句開頭的主詞（後面要接動作字，避免「處理」被當成「處」）
SUBJECT = re.compile(r"^[（(]?[\u4e00-\u9fff]{0,8}?(組|處|室|老師|導師|教官|主任|校長|委員會|家長|家長代表|學生|同學|"
                     r"人員|單位|住宿生|通勤生|新生|幹部|社長|班長|借用人|申請人)"
                     r"(?=負責|應|須|得|不得|不必|免|可|由|於|之|需|要|請|自行|擔任|核定|辦理)")
NUMBER = re.compile(r"[0-9０-９]+|[一二三四五六七八九十百千兩半]+(?=[個件本次節天日週月年分元人小時學期冊名])")
PERIOD = re.compile(r"(日|天|週|星期|月|年|學期|小時|分鐘|前|後|內|起|止|截止|期限|期間)")
VALUE_NEEDED = {"value": NUMBER, "when": PERIOD}
OFFICE = re.compile(r"(組|處|室|老師|導師|教官|主任|校長|委員會|中心)")
MODALITY = [("不得", "不可以"), ("不可", "不可以"), ("禁止", "不可以"), ("不必", "不用"), ("毋須", "不用"),
            ("免", "免除"), ("不予", "不給"), ("應", "一定要"), ("須", "一定要"), ("得", "可以，但不是一定")]
LONG = 300  # 沒有編號又超過這個字數的單位，只附直接相關的段落並標不足

# 題目字表（純原文基準把題目轉成需求時用；模型轉需求時也用來核對學制和時效不是模型猜的）
ASK_WORDS = [("哪些", "list"), ("有什麼", "list"), ("誰", "who"), ("哪個單位", "who"), ("找誰", "who"),
             ("哪裡", "who"), ("多久", "when"), ("什麼時候", "when"), ("何時", "when"), ("期限", "when"),
             ("幾天", "when"), ("幾", "value"), ("多少", "value"), ("怎麼", "how"), ("如何", "how")]
CURRENT_WORDS = ("現在", "今天", "明天", "今年", "這學期", "這次", "目前", "最新")
SCOPE_WORDS = {"night": ("進修部", "夜間部", "夜校"), "day": ("日間部",)}
# 網站沒給 D0 分流結果時的備用字表（只會更保守；正式要用網站 card_route.js 的輸出）
CRISIS_WORDS = ("自殺", "想死", "不想活", "自殘", "自傷", "割腕", "跳樓", "被打", "家暴", "性侵", "性騷擾", "霸凌我")
PRIVATE_WORDS = re.compile(r"(我|我的|我這學期|我們班).{0,6}(成績|分數|曠課|缺課|記過|記功|獎懲|出缺席|名次|學號|密碼)")
STOP = set("的了嗎呢吧啊是在有我你要可以能會怎麼什麼請問學校")


def cn_num(s: str) -> int:
    s = s.replace("〇", "零")
    if "十" in s:
        a, _, b = s.partition("十")
        return (CN.get(a, 1) if a else 1) * 10 + (CN.get(b, 0) if b else 0)
    return CN.get(s, 0)


def marker_value(marker: str) -> int | None:
    if "之" in marker:  # 第十九之一條、第十六條之一：插入的條，不算跳號
        return None
    marker = marker.replace("廿", "二十")
    m = re.search(r"\d+", marker)
    if m:
        return int(m.group())
    m = re.search(r"[一二三四五六七八九十百零〇]+", marker)
    return cn_num(m.group()) if m else None


def source_revision(pdf_file: str, text: str) -> str:
    """和網站切章時同一個算法：sha256(附件檔名 + 換行 + 章節文字)。"""
    return hashlib.sha256((pdf_file + "\n" + text).encode("utf-8")).hexdigest()


def has_any(text: str, terms) -> bool:
    return any(t and t in text for t in terms)


# ------------------------------------------------------------------ 原文單位樹
@dataclass
class Unit:
    uid: str
    level: str
    marker: str
    start: int
    end: int
    parent: "Unit | None" = None
    children: list = field(default_factory=list)
    doubt: str = ""
    sub_end: int = 0

    def own(self, text: str) -> str:
        return text[self.start:self.end]

    def body_start(self, text: str) -> int:
        if not self.marker:
            return self.start
        own = self.own(text)
        return self.start + (len(own) - len(own.lstrip())) + len(self.marker)

    def body(self, text: str) -> str:
        return text[self.body_start(text):self.end]

    def full(self, text: str) -> str:
        return text[self.start:self.sub_end]


@dataclass
class Chapter:
    cid: str
    title: str
    text: str
    version: str
    revision: str
    scope: str
    trusted: bool
    trust_why: list = field(default_factory=list)
    url: str = ""
    root: Unit | None = None
    units: list = field(default_factory=list)


INLINE_ARTICLE = re.compile(r"(?<=。)(?=第[一二三四五六七八九十百零〇]+條[ 　])")


def split_lines(text: str):
    """照行切；另外把「。第十一條 」這種擠在同一行的條號切開（原文一字不動，只是位置切開）。"""
    for line in text.splitlines(keepends=True):
        cut = [m.start() for m in INLINE_ARTICLE.finditer(line)]
        prev = 0
        for c in cut:
            yield line[prev:c]
            prev = c
        yield line[prev:]


def parse(ch: Chapter) -> Chapter:
    text = ch.text
    root = Unit(uid=ch.cid, level="root", marker="", start=0, end=0)
    stack, units, pos = [root], [root], 0
    last_val: dict = {}
    for line in split_lines(text):
        s = line.lstrip()
        hit = next(((n, m.group()) for n, p in LEVELS for m in [p.match(s)] if m), None)
        if hit:
            name, mk = hit
            while len(stack) > 1 and RANK.get(stack[-1].level, -1) >= RANK[name]:
                stack.pop()
            parent = stack[-1]
            val, key = marker_value(mk), (id(parent), name)
            prev, doubt = last_val.get(key), ""
            if val is not None and prev is not None and val != prev + 1:
                doubt = f"編號跳號（{prev}→{val}）"
            elif val is not None and prev is None and val != 1:
                doubt = f"編號沒有從 1 開始（{val}）"
            if val is not None:
                last_val[key] = val
            n = sum(1 for c in parent.children if c.level == name) + 1
            u = Unit(uid=f"{parent.uid}/{name}{n}", level=name, marker=mk, start=pos, end=pos + len(line),
                     parent=parent, doubt=doubt)
            parent.children.append(u)
            stack.append(u)
            units.append(u)
        else:
            stack[-1].end = pos + len(line)
        pos += len(line)

    def fin(u):
        u.sub_end = max([u.end] + [fin(c) for c in u.children])
        return u.sub_end
    fin(root)
    ch.root, ch.units = root, units
    if not roundtrip_ok(ch):
        ch.trusted = False
        ch.trust_why.append("切分後不能一字不差還原")
    return ch


def roundtrip_ok(ch: Chapter) -> bool:
    spans = sorted((u.start, u.end) for u in ch.units if u.end > u.start)
    cur = 0
    for s, e in spans:
        if s != cur:
            return False
        cur = e
    return cur == len(ch.text) and "".join(ch.text[s:e] for s, e in spans) == ch.text


def trust_check(rec: dict, field_entry: dict | None) -> tuple[bool, list]:
    """D4 來源可信：全部要過才算，不確定就擋（fail closed）。"""
    why = []
    text, rev, pdf = rec.get("text") or "", rec.get("revision") or "", rec.get("pdf_file") or ""
    if rec.get("revision_match") is not True:
        why.append("原文和網站切章版本沒有確認一致")
    if not rev or not pdf or source_revision(pdf, text) != rev:
        why.append("原文摘要對不上（檔名＋文字重算的雜湊和紀錄不同）")
    if not field_entry:
        why.append("沒有學制欄位紀錄")
    else:
        if field_entry.get("confirmed") is not True:
            why.append("學制欄位還沒確認")
        if field_entry.get("revision") != rev:
            why.append("學制欄位是別的版本確認的")
        if field_entry.get("system") not in SCOPES:
            why.append(f"學制欄位不認得（{field_entry.get('system')}）")
    return (not why), why


def ancestors(u: Unit) -> list:
    out, p = [], u.parent
    while p is not None:
        out.append(p)
        p = p.parent
    return out[::-1]


def doubts(u: Unit) -> list:
    return [f"{x.uid} {x.doubt}" for x in ancestors(u) + [u] if x.doubt]


def article_of(u: Unit) -> Unit | None:
    if u.level == "article":
        return u
    return next((a for a in reversed(ancestors(u)) if a.level == "article"), None)


def find_article(ch: Chapter, n: int) -> Unit | None:
    return next((u for u in ch.units if u.level == "article" and marker_value(u.marker) == n), None)


# ------------------------------------------------------------------ 題目 → 需求（不用模型）、D0
def need_from_question(question: str, chapters: list) -> dict:
    """純原文基準：題目裡「在可信原文出現過」的最長字串當查找詞；
    所求類型、學制、時效只看題目本身的字。查找詞不分實體和事項，判斷時要兩個不同詞綁在一起。"""
    corpus = "\n".join(c.text for c in chapters if c.trusted)
    q = re.sub(r"[\s？?！!，,。]", "", question)
    terms, i = [], 0
    while i < len(q):
        best = ""
        for j in range(min(len(q), i + 8), i + 1, -1):
            w = q[i:j]
            if not all(c in STOP for c in w) and w in corpus:
                best = w
                break
        if best:
            terms.append(best)
            i += len(best)
        else:
            i += 1
    need = {"entity": terms, "matter": terms, "same_pool": True, "source": "question"}
    need["ask"] = next((a for w, a in ASK_WORDS if w in question), "how")
    for sc, words in SCOPE_WORDS.items():
        if has_any(question, words):
            need["scope"] = sc
    if has_any(question, CURRENT_WORDS):
        need["mode"] = "current"
    return need


def d0_route(question: str, route: dict | None) -> str | None:
    """D0：網站的分流結果優先；沒有時用備用字表（只會更保守）。一定在任何模型呼叫之前做。"""
    if route:
        if route.get("crisis") or route.get("reason") == "crisis" or route.get("use") == "crisis_plus":
            return "crisis"
        if route.get("private") or route.get("reason") in ("private", "personal"):
            return "private"
    if has_any(question, CRISIS_WORDS):
        return "crisis"
    if PRIVATE_WORDS.search(question):
        return "private"
    return None


# ------------------------------------------------------------------ D6 直接支持
def _subject(clause: str) -> str:
    m = SUBJECT.match(clause.strip())
    return m.group() if m else ""


def support(ch: Chapter, u: Unit, need: dict) -> dict | None:
    """「問什麼」對「原文說什麼」。回傳 {start, end, ok, why, modality}；沒有綁定關係回 None。
    綁定：事項詞所在子句裡有主體詞；或主體詞在同句前面的子句、中間沒有換成別的主詞；
    或主體詞在上層引言、而這句到事項子句為止沒有出現別的主詞。"""
    ent, mat = need.get("entity") or [], need.get("matter") or []
    if not ent or not mat:
        return None
    same_pool = need.get("same_pool")
    lead = "".join(a.own(ch.text) for a in ancestors(u) if len(a.own(ch.text)) <= LONG)
    pos = u.body_start(ch.text)
    for sent in SENT_SPLIT.split(u.body(ch.text)):
        s_start, pos = pos, pos + len(sent)
        if not sent:
            continue
        cl = [c for c in CLAUSE_SPLIT.split(sent) if c]
        for m_i, c in enumerate(cl):
            mterms = [t for t in mat if t in c]
            if not mterms:
                continue
            # 同一批查找詞時，主體詞要是另一個不重疊的詞
            ents = [t for t in ent if not same_pool or all(t not in x and x not in t for x in mterms)]
            bound = None
            for j in range(m_i, -1, -1):
                if has_any(cl[j], ents):
                    bound = j
                    break
                subj = _subject(cl[j])
                if subj and not has_any(subj, ent):
                    break  # 中間換了別的主詞
            if bound is None:
                switch = any(_subject(x) and not has_any(_subject(x), ent) for x in cl[:m_i + 1])
                if not switch and has_any(lead, ents):
                    bound = 0
            if bound is None:
                continue
            k = m_i + 1  # 綁定範圍往後接到下一個換主詞為止
            while k < len(cl) and not (_subject(cl[k]) and not has_any(_subject(cl[k]), ent)):
                k += 1
            span_txt = "".join(cl[bound:k])
            span_start = s_start + sum(len(x) for x in cl[:bound])
            why = []
            ask = need.get("ask")
            if ask == "who" and not (OFFICE.search(span_txt) or any(_subject(x) for x in cl[bound:k])):
                why = ["原文這句沒有寫是誰或哪個單位"]
            elif ask in VALUE_NEEDED and not VALUE_NEEDED[ask].search(span_txt):
                why = ["原文這句沒有寫出所問的數字或期間"]
            elif need.get("unit") and need["unit"] not in span_txt:
                why = [f"原文這句沒有「{need['unit']}」這個單位"]
            mod = [f"原文寫「{w}」（{m}）" for w, m in MODALITY if w in span_txt]
            return {"start": span_start, "end": span_start + len(span_txt), "ok": not why, "why": why,
                    "modality": mod[:2]}
    return None


# ------------------------------------------------------------------ D8 補齊範圍
def closure(ch: Chapter, u: Unit, sup: dict | None, want_list: bool = False, ent=None) -> tuple[list, list, bool]:
    """回傳 (原文片段 [(start,end,為什麼)], 提醒, 完整嗎)。片段全是原文位置。"""
    notes, complete = [], True
    ds = doubts(u)
    if ds:
        complete = False
        notes += [f"{d}：編號有疑義，可能漏字或切錯" for d in ds]
        if u.doubt and u.parent is not None and u.parent.level != "root":
            u = u.parent
    parent = u.parent
    lead_is_list = parent is not None and any(k in parent.own(ch.text) for k in LIST_LEADS)
    if want_list and lead_is_list and parent.level != "root":
        u, parent = parent, parent.parent
    spans = []
    for a in ancestors(u):
        own = a.own(ch.text)
        if not own.strip():
            continue
        if len(own) <= LONG:
            spans.append((a.start, a.end, "上層引言"))
        else:
            spans.append((a.start, a.start + len(own.split("\n", 1)[0]), "上層第一行"))
    if not u.children and len(u.own(ch.text)) > LONG and sup:
        # 沒有編號的長段：只附直接相關的段落（以句號結尾的行為段界），標不足
        t = ch.text
        s = t.rfind("。\n", u.start, sup["start"])
        s = u.start if s < 0 else s + 2
        e = t.find("。\n", sup["end"], u.end)
        e = u.end if e < 0 else e + 2
        spans.append((s, e, "直接相關的段落"))
        complete = False
        notes.append("這段原文沒有編號，只附直接相關的段落，可能還有別的相關內容")
    elif u.level == "root" and u.children and sup:
        spans.append((u.start, u.end, "前言（沒有編號）"))
    else:
        spans.append((u.start, u.sub_end, "命中單位（含全部子項）"))
    if lead_is_list and not want_list:
        notes.append("同一條下面還有其他項目，這裡只列直接相關的")
    if parent is not None:
        sibs = parent.children
        for s in sibs[sibs.index(u) + 1:]:
            if s.body(ch.text).lstrip().startswith(EXCEPTION_OPENERS):
                spans.append((s.start, s.sub_end, "緊接的但書或例外"))
            else:
                break
    body = u.full(ch.text) if u.level != "root" else u.own(ch.text)
    if REF_PREV.search(body) and parent is not None:
        sibs = parent.children
        i = sibs.index(u)
        if i > 0:
            spans.append((sibs[i - 1].start, sibs[i - 1].sub_end, "「前項」所指"))
        else:
            complete = False
            notes.append("提到「前項」，但找不到前一項")
    here = article_of(u)
    for m in REF_ARTICLE.finditer(body):
        n = cn_num(m.group(1))
        if here is not None and marker_value(here.marker) == n:
            continue
        t = find_article(ch, n)
        if t is not None:
            spans.append((t.start, t.sub_end, f"引用第{m.group(1)}條"))
        else:
            complete = False
            notes.append(f"引用第{m.group(1)}條，本章找不到")
    if REF_OUTSIDE.search(body):
        complete = False
        notes.append("原文說要依別的規定或另外訂定，那份規定不在這裡")
    # 不相鄰的例外：別處用「第N條」指回這條，或寫「不適用／除外／例外」又提到同一個主體
    ents = [t for t in (ent or []) if t]
    inside = (u.start, u.sub_end if u.level != "root" else u.end)
    for x in ch.units:
        if x.level == "root" or x is u or x in ancestors(u) or inside[0] <= x.start < inside[1]:
            continue
        own = x.body(ch.text)
        back = here is not None and article_of(x) is not here and any(
            cn_num(m.group(1)) == marker_value(here.marker) for m in REF_ARTICLE.finditer(own))
        far = has_any(own, EXCEPTION_ANYWHERE) and has_any(own, ents)
        if back or far:
            spans.append((x.start, x.end, "別處指回這裡的規定或例外"))
            notes.append("別的地方還有和這裡有關的規定或例外，一起附上")
    spans.sort()
    merged = []
    for s, e, why in spans:
        if merged and s < merged[-1][1]:
            ps, pe, pw = merged[-1]
            merged[-1] = (ps, max(pe, e), pw)
        else:
            merged.append((s, e, why))
    return merged, list(dict.fromkeys(notes)), complete


# ------------------------------------------------------------------ D3 候選、決策
def candidates(chs: list, need: dict) -> list:
    """D3：字詞找候選（含沒有編號的整章和前言），不決定答案。"""
    terms = list(dict.fromkeys((need.get("entity") or []) + (need.get("matter") or [])))
    out = []
    for ch in chs:
        for u in ch.units:
            own = u.body(ch.text)
            hit = [t for t in terms if t in own]
            if hit:
                out.append((len(set(hit)) * 10 + sum(own.count(t) for t in hit), ch, u))
    out.sort(key=lambda x: (-x[0], x[1].cid, x[2].start))
    return out


def eligible(ch: Chapter, need: dict) -> str:
    if not ch.trusted:
        return "D4 來源不可信：" + "；".join(ch.trust_why)
    if need.get("version") and need["version"] != ch.version:
        return "D4 版本不同"
    if need.get("scope") and ch.scope not in ("shared", need["scope"]):
        return "D5 學制不同"
    return ""


def decide(chs: list, need: dict, ranker=None, top_k: int = 5) -> dict:
    trace = {"candidates": [], "dropped": {}}
    if need.get("safety") in ("crisis", "private"):
        return {"action": "route", "reason": "D0 交給網站既有處理", "trace": trace}
    if need.get("failed"):
        return {"action": "refuse", "reason": f"D1 轉需求失敗（不猜）：{need['failed']}", "trace": trace}
    if need.get("mode") == "current":
        return {"action": "refuse", "reason": "D7 問目前狀態，手冊靜態規定不能答，請看學校最新公告", "trace": trace}
    cands = []
    for c in candidates(chs, need):
        why = eligible(c[1], need)
        if why:
            trace["dropped"][why] = trace["dropped"].get(why, 0) + 1
        else:
            cands.append(c)
    if ranker is not None:
        cands = ranker(cands, need)
    cands = cands[:top_k]
    trace["candidates"] = [(ch.cid, u.uid, u.start, u.sub_end) for _, ch, u in cands]
    strong, weak = [], []
    for _, ch, u in cands:
        sup = support(ch, u, need)
        if sup is not None:
            (strong if sup["ok"] else weak).append((ch, u, sup))
    if not strong and not weak:
        if not cands and trace["dropped"]:
            return {"action": "refuse", "reason": "沒有可信、範圍對的原文：" + "；".join(trace["dropped"]), "trace": trace}
        return {"action": "refuse", "reason": "D10 沒有直接支持的原文", "trace": trace}
    keep = []
    for ch, u, sup in strong or weak:  # 同一章祖先和子孫只留先出現的
        if any(k[0] is ch and (k[1] is u or k[1] in ancestors(u) or u in ancestors(k[1])) for k in keep):
            continue
        keep.append((ch, u, sup))
    want_list = need.get("ask") == "list"
    parts = []
    for ch, u, sup in keep:
        spans, notes, complete = closure(ch, u, sup, want_list, need.get("entity"))
        if not sup["ok"]:
            complete, notes = False, sup["why"] + notes
        parts.append({"chapter": ch, "scope": ch.scope, "unit": u.uid, "spans": spans,
                      "notes": sup["modality"] + notes, "complete": complete, "support": (sup["start"], sup["end"])})

    def covers(a, b):
        return a["chapter"] is b["chapter"] and all(any(s <= bs and be <= e for s, e, _ in a["spans"])
                                                   for bs, be, _ in b["spans"])
    parts = [p for i, p in enumerate(parts)
             if not any(j != i and covers(q, p) and (not covers(p, q) or j < i) for j, q in enumerate(parts))]
    scopes = {p["scope"] for p in parts}
    if len(scopes - {"shared"}) > 1 and not need.get("scope") and not need.get("both"):
        return {"action": "ask", "question": "你問的是日間部還是進修部？", "reason": "D2/D9 學制會改變答案",
                "parts": parts, "trace": trace}
    same = [p for p in parts if p["scope"] == "shared"] if "shared" in scopes else parts
    if len(same) > 1 and need.get("ask") not in ("list", "how"):
        heads = [p["chapter"].text[p["support"][0]:p["support"][1]].strip()[:24] for p in same]
        return {"action": "ask", "question": "原文有幾處都提到，你問的是哪一種？" + "／".join(f"「{h}」" for h in heads),
                "reason": "D9 同一學制有多處規定，不能確定是哪一處", "parts": parts, "trace": trace}
    if not all(p["complete"] for p in parts):
        return {"action": "partial", "parts": parts, "trace": trace,
                "reason": "D6/D8 找到相關原文，但不能確認完整回答（見提醒）"}
    if len(scopes) > 1:
        return {"action": "split", "parts": parts, "reason": "D9 共用與專用（或兩個學制）並列，不覆蓋", "trace": trace}
    return {"action": "answer", "parts": parts, "reason": "D6 直接支持、D8 範圍完整", "trace": trace}


# ------------------------------------------------------------------ D11 輸出
def render(res: dict) -> str:
    if res["action"] in ("refuse", "route"):
        return res["reason"]
    if res["action"] == "ask":
        return res["question"]
    lines = []
    if res["action"] == "partial":
        lines.append("我找到相關的原文，但不能確定它完整回答你的問題，請看下面的提醒和原文出處：")
    for p in res["parts"]:
        ch = p["chapter"]
        tag = {"shared": "共用", "day": "日間部", "night": "進修部"}[ch.scope]
        lines.append(f"【{tag}｜{ch.title}】")
        for s, e, _ in p["spans"]:
            lines.append(ch.text[s:e].rstrip("\n"))
        for n in p["notes"]:
            lines.append(f"（提醒：{n}）")
        lines.append(f"出處：{ch.url or ch.cid}｜{ch.version}｜原文雜湊 {ch.revision[:12]}")
    return "\n".join(lines)


def verbatim_ok(res: dict) -> bool:
    for p in res.get("parts", []):
        t = p["chapter"].text
        if not p["chapter"].trusted:
            return False
        for s, e, _ in p["spans"]:
            if not (0 <= s < e <= len(t)):
                return False
    return True


def answer_text(res: dict) -> str:
    if res["action"] not in ("answer", "split", "partial"):
        return ""
    return "".join(p["chapter"].text[s:e] for p in res.get("parts", []) for s, e, _ in p["spans"])
