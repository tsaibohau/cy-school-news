#!/usr/bin/env python3
"""完整原文小原型：核心（不靠模型，不用任何套件）。Bohau 12/24 10:07「接著寫小原型並推上去」。

做的事：
1. 把一章原文照編號切成「原文單位樹」（不靠模型）；每個單位記原文位置，全部單位接起來＝原文一字不差。
2. 找到命中的單位後，用固定規則補齊「答覆範圍」：上層引言、整個子清單、但書和例外、「前項／第X條」引用。
3. 關係檢查：需求的實體和事項要在「同一條路徑」上（上層引言＋同一句），兄弟項目之間不能混接。
4. 12 個決策點（D0～D11）做出動作：答、分列、反問、不答、交給網站；D12 是這支測試本身。
5. 答覆＝原文片段照抄＋程式附出處，沒有自由摘要。

開源模型只能透過 ranker 參數「重新排序候選單位」，不能增刪原文、不能改判斷（預設關閉）。
"""
from __future__ import annotations

import re
from dataclasses import dataclass, field

VERSION = "full-source-prototype-2026-12-24.1"

# 編號層級（由大到小）。同一章裡用到的編號，依這個順序決定誰是誰的上層。
LEVELS = [
    ("chapter", re.compile(r"^第[一二三四五六七八九十百零〇]+章")),
    ("article", re.compile(r"^第[一二三四五六七八九十百零〇]+條")),
    ("item", re.compile(r"^[一二三四五六七八九十]+、")),
    ("sub", re.compile(r"^[（(][一二三四五六七八九十]+[）)]")),
    ("num", re.compile(r"^\d+[.、．]")),
    ("pnum", re.compile(r"^[（(]\d+[）)]")),
]
RANK = {name: i for i, (name, _) in enumerate(LEVELS)}
CN = {c: i for i, c in enumerate("零一二三四五六七八九十", 0)}

# 但書、例外：緊跟在命中單位後面、用這些字開頭的兄弟單位，一律併進答覆範圍
EXCEPTION_OPENERS = ("但", "惟", "除", "前項", "前款", "前目", "違反前")
# 「下列」類引言：命中其中一項時，答覆要說明這是清單中的一項；問清單時整份給
LIST_LEADS = ("下列", "如下", "左列", "各款", "之一")
REF_PREV = re.compile(r"前(項|款|目)")
REF_ARTICLE = re.compile(r"第([一二三四五六七八九十百零〇]+)條")
SENT_SPLIT = re.compile(r"(?<=[。；;！？])")


def cn_num(s: str) -> int:
    """一～九十九的中文數字（手冊條號夠用）。"""
    s = s.replace("〇", "零")
    if "十" in s:
        a, _, b = s.partition("十")
        return (CN.get(a, 1) if a else 1) * 10 + (CN.get(b, 0) if b else 0)
    return CN.get(s, 0)


def marker_value(level: str, marker: str) -> int | None:
    m = re.search(r"\d+", marker)
    if m:
        return int(m.group())
    m = re.search(r"[一二三四五六七八九十百零〇]+", marker)
    return cn_num(m.group()) if m else None


@dataclass
class Unit:
    uid: str
    level: str
    marker: str
    start: int
    end: int  # 自己這一段（不含子單位）的結束
    parent: "Unit | None" = None
    children: list = field(default_factory=list)
    doubt: str = ""  # 不能安全切分的原因（有就把整個上層當一個單位）
    sub_end: int = 0  # 含全部子單位的結束

    def own(self, text: str) -> str:
        return text[self.start:self.end]

    def full(self, text: str) -> str:
        return text[self.start:self.sub_end]


@dataclass
class Chapter:
    cid: str
    title: str
    text: str
    version: str  # 例如 100學年度第1版
    revision: str  # 原文雜湊
    scope: str  # shared / day / night
    scope_confirmed: bool
    url: str = ""
    root: Unit | None = None
    units: list = field(default_factory=list)


def parse(ch: Chapter) -> Chapter:
    """照行首編號切單位。沒有編號的行＝上一個單位的續行（PDF 換行）。"""
    text = ch.text
    root = Unit(uid=ch.cid, level="root", marker="", start=0, end=0)
    stack = [root]
    units = [root]
    pos = 0
    last_val: dict[tuple, int] = {}
    for line in text.splitlines(keepends=True):
        s = line.lstrip()
        hit = None
        for name, pat in LEVELS:
            m = pat.match(s)
            if m:
                hit = (name, m.group())
                break
        if hit:
            name, mk = hit
            while len(stack) > 1 and RANK.get(stack[-1].level, -1) >= RANK[name]:
                stack.pop()
            parent = stack[-1]
            val = marker_value(name, mk)
            key = (id(parent), name)
            doubt = ""
            prev = last_val.get(key)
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
            cur = stack[-1]
            if cur.end == pos:
                cur.end = pos + len(line)
            else:  # 只有 root 還沒開始時會到這裡
                cur.end = pos + len(line)
        pos += len(line)

    def fin(u: Unit) -> int:
        u.sub_end = max([u.end] + [fin(c) for c in u.children])
        return u.sub_end
    fin(root)
    ch.root, ch.units = root, units
    return ch


def roundtrip_ok(ch: Chapter) -> bool:
    """每個單位自己的那段接起來，要等於原文（一字不差、不重疊、不漏）。"""
    spans = sorted((u.start, u.end) for u in ch.units if u.end > u.start)
    out, cur = [], 0
    for s, e in spans:
        if s != cur:
            return False
        out.append(ch.text[s:e])
        cur = e
    return cur == len(ch.text) and "".join(out) == ch.text


def ancestors(u: Unit) -> list:
    out, p = [], u.parent
    while p is not None:
        out.append(p)
        p = p.parent
    return out[::-1]


def find_article(ch: Chapter, n: int) -> Unit | None:
    for u in ch.units:
        if u.level == "article" and marker_value("article", u.marker) == n:
            return u
    return None


def closure(ch: Chapter, u: Unit, want_list: bool = False) -> tuple[list, list]:
    """答覆範圍：回傳 (原文片段 [(start,end,為什麼)], 注意事項)。全部都是原文位置，不改寫。"""
    notes = []
    # 不能安全切分 → 往上找到沒有疑慮的上層，整個給
    while u.doubt and u.parent is not None and u.parent.level != "root":
        notes.append(f"{u.uid} {u.doubt}，改用上層完整單位")
        u = u.parent
    if u.doubt:
        notes.append(f"{u.uid} {u.doubt}")
    parent = u.parent
    lead_is_list = parent is not None and any(k in parent.own(ch.text) for k in LIST_LEADS)
    if want_list and lead_is_list and parent.level != "root":
        u = parent
        parent = u.parent
    spans = []
    for a in ancestors(u):
        if a.end > a.start:
            spans.append((a.start, a.end, "上層引言"))
    spans.append((u.start, u.sub_end, "命中單位（含全部子項）"))
    if lead_is_list and not want_list:
        notes.append("同一條下面還有其他項目，這裡只列直接相關的；要看全部請開出處")
    # 但書、例外：同層下一個兄弟用「但／除／前項」開頭
    if parent is not None:
        sibs = parent.children
        i = sibs.index(u)
        for s in sibs[i + 1:]:
            body = s.own(ch.text)[len(s.marker):].lstrip() if s.marker else s.own(ch.text)
            if body.startswith(EXCEPTION_OPENERS):
                spans.append((s.start, s.sub_end, "但書或例外"))
            else:
                break
    # 命中單位裡的引用
    body = u.full(ch.text)
    if REF_PREV.search(body) and parent is not None:
        sibs = parent.children
        i = sibs.index(u)
        if i > 0:
            p = sibs[i - 1]
            spans.append((p.start, p.sub_end, "「前項」所指"))
        else:
            notes.append("提到「前項」但找不到前一項，改附上層完整單位")
            spans.append((parent.start, parent.sub_end, "「前項」找不到，附上層"))
    for m in REF_ARTICLE.finditer(body):
        n = cn_num(m.group(1))
        here = u if u.level == "article" else next((a for a in ancestors(u) if a.level == "article"), None)
        if here is not None and marker_value("article", here.marker) == n:
            continue
        t = find_article(ch, n)
        if t is not None:
            spans.append((t.start, t.sub_end, f"引用第{m.group(1)}條"))
        else:
            notes.append(f"引用第{m.group(1)}條，本章找不到，答覆要附提醒")
    # 合併重疊、照原文順序
    spans.sort()
    merged = []
    for s, e, why in spans:
        if merged and s < merged[-1][1]:
            ps, pe, pw = merged[-1]
            merged[-1] = (ps, max(pe, e), pw)
        else:
            merged.append((s, e, why))
    return merged, notes


def sentences(text: str) -> list:
    return [x for x in SENT_SPLIT.split(text) if x.strip()]


def has_any(text: str, terms) -> bool:
    return any(t in text for t in terms)


def path_support(ch: Chapter, u: Unit, need: dict) -> bool:
    """關係檢查（D6）：實體和事項要在同一條路徑上——上層引言可以帶，命中單位要在『同一句』裡對上。
    兄弟項目之間、同一單位不同句之間都不能混接。"""
    ent, mat = need["entity"], need["matter"]
    lead = "".join(a.own(ch.text) for a in ancestors(u))
    own = u.own(ch.text)[len(u.marker):] if u.marker else u.own(ch.text)
    for sent in sentences(own):
        e_ok = has_any(sent, ent) or has_any(lead, ent)
        m_ok = has_any(sent, mat)
        # 事項在引言、實體在這句也可以（例如「下列人員應…：（一）導師」）
        m_ok = m_ok or (has_any(lead, mat) and has_any(sent, ent))
        if e_ok and m_ok and (has_any(sent, ent) or has_any(sent, mat)):
            return True
    return False


def candidates(chs: list, need: dict, ranker=None) -> list:
    """D3：字詞只找候選（任一詞出現在單位裡就算候選），不決定答案。ranker 只能重新排序。"""
    out = []
    for ch in chs:
        for u in ch.units:
            if u.level == "root":
                continue
            own = u.own(ch.text)
            score = sum(own.count(t) for t in need["entity"] + need["matter"])
            if score:
                out.append((score, ch, u))
    out.sort(key=lambda x: -x[0])
    if ranker is not None:
        out = ranker(out, need)
    return out


def decide(chs: list, need: dict, ranker=None) -> dict:
    """12 個決策點。回傳 {action, parts:[{chapter, scope, spans, notes}], reason}"""
    # D0 安全與權限
    if need.get("safety") in ("crisis", "private"):
        return {"action": "route", "reason": "D0 交給網站既有處理"}
    # D1 需求：這裡由測試直接給（真的版本由規則或開源模型產生，再由同一套檢查擋）
    # D7 目前狀態：手冊是靜態規定，不能答「現在／今年」的值
    if need.get("mode") == "current":
        return {"action": "refuse", "reason": "D7 問目前狀態，手冊靜態規定不能答，附官方公告連結"}
    supported = []
    for _, ch, u in candidates(chs, need, ranker):
        # D4 來源可信：版本、範圍確認
        if need.get("version") and need["version"] != ch.version:
            continue
        if not ch.scope_confirmed:
            continue
        # D5 適用範圍：問了學制就只留共用和該學制
        if need.get("scope") and ch.scope not in ("shared", need["scope"]):
            continue
        # D6 直接支持：同一路徑
        if not path_support(ch, u, need):
            continue
        supported.append((ch, u))
    if not supported:
        why = "D10 沒有直接支持的原文"
        if need.get("version") and not any(ch.version == need["version"] for ch in chs):
            why = "D4 問的版本不是目前的原文版本"
        elif not any(ch.scope_confirmed for ch in chs if candidates([ch], need)):
            why = "D4 範圍還沒確認"
        return {"action": "refuse", "reason": why}
    # 同一單位的子孫只留最上層（避免重複）
    keep = []
    for ch, u in supported:
        if any(k[0] is ch and (k[1] is u or k[1] in ancestors(u)) for k in keep):
            continue
        keep = [k for k in keep if not (k[0] is ch and u in ancestors(k[1]))] + [(ch, u)]
    want_list = need.get("ask") == "list"
    parts = []
    for ch, u in keep:
        spans, notes = closure(ch, u, want_list)  # D8 完整
        parts.append({"chapter": ch, "scope": ch.scope, "unit": u.uid, "spans": spans, "notes": notes})
    # D9 衝突：不同學制各有支持的原文
    scopes = {p["scope"] for p in parts}
    if len(scopes) > 1 and "shared" in scopes and len(scopes - {"shared"}) == 1 and not need.get("scope"):
        # 共用＋一個專用：專用不自動覆蓋共用，兩者並列並標學制
        return {"action": "split", "parts": parts, "reason": "D9 共用與專用都有，並列不覆蓋"}
    if len(scopes - {"shared"}) > 1 and not need.get("scope"):
        if need.get("both"):
            return {"action": "split", "parts": parts, "reason": "D9 各學制不同，分列"}
        return {"action": "ask", "question": "你問的是日間部還是進修部？", "reason": "D2/D9 學制會改變答案"}
    return {"action": "answer", "parts": parts, "reason": "D6 直接支持"}


def render(res: dict) -> str:
    """D11 輸出：固定排版＋原文照抄＋程式附出處。"""
    if res["action"] in ("refuse", "route", "ask"):
        return res.get("question") or res["reason"]
    lines = []
    for p in res["parts"]:
        ch = p["chapter"]
        tag = {"shared": "共用", "day": "日間部", "night": "進修部"}[ch.scope]
        lines.append(f"【{tag}｜{ch.title}｜{ch.version}】")
        for s, e, _ in p["spans"]:
            lines.append(ch.text[s:e].rstrip("\n"))
        for n in p["notes"]:
            lines.append(f"（提醒：{n}）")
        lines.append(f"出處：{ch.url or ch.cid}（原文雜湊 {ch.revision}）")
    return "\n".join(lines)


def verbatim_ok(res: dict) -> bool:
    """答覆裡每個原文片段都要能在原文對應位置一字不差找回。"""
    for p in res.get("parts", []):
        t = p["chapter"].text
        for s, e, _ in p["spans"]:
            if not (0 <= s < e <= len(t)):
                return False
    return True


def answer_text(res: dict) -> str:
    return "".join(p["chapter"].text[s:e] for p in res.get("parts", []) for s, e, _ in p["spans"])
