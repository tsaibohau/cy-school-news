"""查找第十九版：第一步＋結構修正（2026-12-23.19）。

Bohau 12/23 22:24 同意（Dot 轉述）、22:27 說四路查找「第十九版考過再做」。照 Dot 22:21 的審查條件和
handoff/claude-retrieval-fix-design-2026-12-23.md。第二步（卡片帶路）維持關閉；門檻不降（0.18、0.03）。

和第十八版的差別：
1. 候選來源（字詞＋語意排名合併，同第十七版）和證據核驗分開：先逐一核每個候選能不能回答「整個問題」
   （分數門檻、出處、對象、事項、問到的那種資訊有沒有寫、適用範圍），再判歧義。不相干的高分段不再擋住
   核驗通過的正確段落；分數相近只有在兩段都通過核驗、而且是「同一件事」的時候才有意義（不答，不猜）。
2. 學制：問題講了學制（含口語「夜校」「日校」）就只看那個學制和共用；沒講時，同一件事日間部和進修部都有
   規定、或另一學制的規定沒確認／沒通過核驗（沒找到不等於不存在）→ 反問；只有一個學制有規定 → 權益、
   處分、期限類先反問，一般資訊明說「如果你是…的學生」。共用和特定學制講同一件事：沒講學制先反問；
   講了學制，用那個學制的專用規定並說明另有共用規定。
3. 合組：同分不等於同題。只有「問整份清單」（固定詞表＋分數主要來自引言或章名）才給整條的全部小項
   （不限前十名；有小項的出處或範圍不可信就不答，說清單不完整）；否則只給命中那段，另一段要自己通過核驗、
   去掉引言後分數差距 < 0.03、而且和命中段有共同的證據詞，才一起給。
4. 照抄：引言只寫一次，各段各寫自己的行，不跨段去重。attribution_ok 檢查答案裡的原文區塊和「引言＋各段
   依序」逐行完全一樣（順序、次數、歸屬都對），取代只查字串出現的 faithful_group。
5. 問目前的值：公告（目前只有標題）要有這個主題、同一種角色詞（截止、開始、舉行、金額）、同一個申請階段，
   而且值和角色詞在同一個短句；標題有延期、更正、取消等字、或不同公告給了不同的值、或同一句有好幾個金額
   → 不答數字，只附連結。

這個檔案沒有任何手冊原文。
"""
from __future__ import annotations

import re

import lt_common as C
import retrieval as RT
import stable_first as S

VERSION = "2026-12-23.19"

# 問題要的是哪一種資訊（固定詞表，不從題目抽）
NEED = [
    ("where", re.compile(r"哪裡|在哪|什麼地方|地點|哪間|哪一間")),
    ("who", re.compile(r"找誰|向誰|是誰|誰負責|誰要|哪個單位|哪個處室|哪一個處室|找哪|向哪")),
    ("money", re.compile(r"多少錢|多少元|幾元|金額|費用是多少|要繳多少|補助多少|領多少|多少獎學金|獎學金多少|一名多少")),
    ("count", re.compile(r"幾(?:次|個|冊|本|位|名|天|小時|分鐘|節|週|周|堂|項|種)|多少(?:次|個|冊|本|位|名|天|小時|分鐘|節)|多久")),
    ("how", re.compile(r"怎麼申請|如何申請|怎麼辦理|如何辦理|程序|步驟|手續|要交什麼|要帶什麼|需要什麼|要準備什麼|怎麼請|如何請")),
]
HAS = {
    "where": re.compile(r"教室|室|館|場|處|中心|樓|地點|區|廳|堂|門口|座位|原位"),
    "who": re.compile(r"處|組|室|老師|導師|教官|主任|校長|委員會|人員|單位"),
    "money": re.compile(r"\d[\d,]*\s*元|[零〇一二三四五六七八九十百千萬]+元|金額|費用|新臺幣|新台幣"),
    "count": re.compile(r"\d|[零〇一二三四五六七八九十百千兩]+\s*(?:次|個|冊|本|位|名|天|小時|分鐘|節|週|周|堂|項|種|日)"),
    "how": re.compile(r"申請|提出|繳交|填寫|填具|檢具|辦理|程序|步驟|手續|登記|送交|核准|簽"),
}
# 問整份清單（固定詞表）
LIST_INTENT = re.compile(r"哪些|有什麼|有幾種|有幾項|分別|各(?:單位|處室|個)|全部|所有|包括|條件|情形")
# 只有一個學制有規定、問題又沒講學制時，這些原因代碼先反問（權益、處分、期限類）
RIGHTS_CODES = {"reward_penalty", "eligibility", "deadline", "money", "grading", "exception", "sensitive", "safety",
                "emergency"}
# 口語也算講了學制；兩種都講或都沒講＝沒講
_Q_NIGHT = re.compile(r"進修部|夜間部|進修學校|夜校|夜間上課")
_Q_DAY = re.compile(r"日間部|日校|白天上課")

# 時效：角色詞、階段、變動字
_DATE_ROLE = [("deadline", re.compile(r"截止|期限|最後一天|以前|之前|前(?:申請|報名|繳交|繳費|完成)")),
              ("start", re.compile(r"開始|起(?:申請|報名|受理)?")),
              ("event", re.compile(r"舉行|舉辦|活動|典禮"))]
_Q_DATE_ROLE = [("deadline", re.compile(r"截止|期限|最後|最晚|前要")),
                ("start", re.compile(r"開始|什麼時候可以")),
                ("event", re.compile(r"舉行|舉辦|哪天|哪一天"))]
_MONEY_ROLE = re.compile(r"每名|每人|金額|補助|獎金|獎學金|費用|元")
_PHASE = re.compile(r"申請|報名|繳費|發放|錄取|放榜|領取|補考")
_CHANGE = re.compile(r"延期|延後|更正|更新|異動|取消|變更|修正|調整")
_CLAUSE = re.compile(r"[，,；;、。:：!！?？()（）「」]")
_VALUE = {
    "money": re.compile(r"\d[\d,]*\s*元|新臺幣\s*[\d,零〇一二三四五六七八九十百千萬]+\s*元?|[零〇一二三四五六七八九十百千萬]+元"),
    "date": re.compile(r"\d{1,4}\s*[年/.\-]\s*\d{1,2}(?:\s*[月/.\-]\s*\d{1,2})?|\d{1,2}\s*月\s*\d{1,2}\s*日|\d{1,2}/\d{1,2}"),
    "term": re.compile(r"(\d{2,3})\s*學年度"),
}


def question_system(question: str) -> str | None:
    n, d = bool(_Q_NIGHT.search(question or "")), bool(_Q_DAY.search(question or ""))
    if n and not d:
        return "night"
    if d and not n:
        return "day"
    return None


def needs_of(question: str) -> list[str]:
    return [k for k, r in NEED if r.search(question or "")]


def _bg(text: str) -> set:
    import locator as L
    return set(L.bigrams(L.normalize(text or "")))


def lead_and_items(row: dict) -> tuple[str | None, list[str]]:
    lead = RT.lead_line(row)
    u = S.units_of(row)
    return (lead, u[1:]) if lead and u and u[0] == lead else (None, u)


def expected_lines(rows: list[dict]) -> list[str]:
    """答案裡原文區塊應該長的樣子：共用引言一次，各段依序寫自己的行（不跨段去重）。"""
    leads = {lead_and_items(r)[0] for r in rows}
    lines = []
    if len(leads) == 1 and None not in leads:
        lines.append(leads.pop())
        for r in rows:
            lines += lead_and_items(r)[1]
    else:
        for r in rows:
            lines += S.units_of(r)
    return lines


def attribution_ok(rows: list[dict], final: str) -> bool:
    """答案裡要有一段連續的行，和 expected_lines 逐行完全一樣（順序、次數、歸屬），而且只出現一次；
    引言在整個答案裡只出現一次。只查字串有沒有出現不算。"""
    exp = expected_lines(rows)
    if not exp:
        return False
    lines = (final or "").split("\n")
    hits = [k for k in range(len(lines) - len(exp) + 1) if lines[k:k + len(exp)] == exp]
    if len(hits) != 1:
        return False
    lead = lead_and_items(rows[0])[0]
    return not lead or sum(1 for x in lines if x == lead) == 1


_SYS_WORDS = re.compile(r"進修部|夜間部|進修學校|夜校|夜間上課|日間部|日校|白天上課")
_CANON = [(re.compile(r"夜校|夜間部|進修學校|夜間上課"), "進修部"), (re.compile(r"日校|白天上課"), "日間部")]


def canonical_query(question: str) -> str:
    """口語的學制說法換成手冊用詞再查（固定詞表）；問題原文不變。"""
    q = question or ""
    for r, w in _CANON:
        q = r.sub(w, q)
    return q


def body_text(row: dict) -> str:
    """段落自己的內容，去掉引言和每行開頭的角色標題（「一、導師：」），只留真正講事情的字。"""
    out = []
    for u in lead_and_items(row)[1]:
        m = C._LABEL.match(u)
        rest = u[m.end():] if m else u
        rest = re.sub(r"^\s*[^：:，。；、（(]{2,12}[：:]", "", rest)
        out.append(rest)
    return " ".join(out)


def school_year_roc(today: str) -> int:
    y, m = int(today[:4]), int(today[5:7])
    return (y if m >= 8 else y - 1) - 1911


class EvidenceRetriever(RT.HybridRetriever):
    """第十九版。scope_fields 一樣要 Dot 人工確認（沒給就當全部共用，只用來比較結構修正）。"""

    def __init__(self, *a, **kw):
        super().__init__(*a, **kw)
        self.item_grams = [RT._grams(" ".join(lead_and_items(r)[1])) for r in self.rows]
        self.topic_bg = [_bg(RT.title_core(r) + " " + " ".join(self.heads[i]) + " " + (self.lead[i] or ""))
                         for i, r in enumerate(self.rows)]
        self.item_bg = [_bg(" ".join(lead_and_items(r)[1])) for r in self.rows]
        self.body_bg = [_bg(body_text(r)) for r in self.rows]

    def siblings(self, w: int) -> set:
        """第十九版：同一條＝同章、同引言、相連的全部小項（不看對象；對象由核驗逐段檢查）。"""
        if not self.lead[w]:
            return {w}
        doc = self.rows[w].get("doc")
        same = lambda j: 0 <= j < len(self.rows) and self.rows[j].get("doc") == doc and self.lead[j] == self.lead[w]
        out, j = {w}, w - 1
        while same(j):
            out.add(j)
            j -= 1
        j = w + 1
        while same(j):
            out.add(j)
            j += 1
        return out

    # ---- 分數（只看段落自己的內容，不含引言和章名）
    def item_score(self, q: set, i: int) -> float:
        qw = sum(self.idf.get(g, self.unk) for g in q)
        return (sum(self.idf.get(g, 0) for g in q if g in self.item_grams[i]) / qw) if qw else 0.0

    def sys_of(self, i: int) -> str:
        return self.system_of(i) if self.step1 else "shared"

    # ---- 證據核驗：這一段自己能不能回答整個問題
    def verify(self, ctx: dict, i: int) -> list[str]:
        why = []
        if ctx["ls"].get(i, 0.0) < self.min_score:
            why.append("low_score")
        if not self._source_ok(i):
            why.append("source")
        r = self.rows[i]
        own = " ".join(S.units_of(r))
        text = own + RT.title_core(r)
        if ctx["q_aud"] - RT.audiences(text):
            why.append("audience_mismatch")
        if ctx["q_events"]:
            tn = re.sub(r"\s", "", RT._norm(text + " " + " ".join(self.heads[i])))
            if not any(RT._norm(e) in tn for e in ctx["q_events"]):
                why.append("event_mismatch")
        for k in ctx["need"]:
            if not HAS[k].search(own):
                why.append("missing_info_" + k)
        s = self.sys_of(i)
        if s in ("unknown", "mixed"):
            why.append("scope_unknown")
        elif ctx["q_sys"] and s not in (ctx["q_sys"], "shared"):
            why.append("other_system")
        return why

    def same_matter(self, ctx: dict, a: int, b: int) -> bool:
        """兩段講的是不是同一件事：問題裡的詞同時出現在兩段的章名／標題／引言，或兩段自己的內容共有大半
        問題證據。只看角色標題相同不夠（標題會被算進主題，但內容也要有共同證據才算）。"""
        qb = ctx["qbg_matter"]
        ta, tb = self.topic_bg[a] & qb, self.topic_bg[b] & qb
        ea, eb = self.body_bg[a] & qb, self.body_bg[b] & qb
        common_e = ea & eb
        if not common_e:
            return False   # 有一段自己的內容沒有問題的證據：它沒在回答這件事（例如同角色、不同事項）
        if ta & tb:
            return True
        return len(common_e) >= 0.5 * min(len(ea), len(eb))

    def whole_list(self, ctx: dict, w: int) -> bool:
        if not self.lead[w] or not LIST_INTENT.search(ctx["question"]):
            return False
        qb = ctx["qbg"]
        on_lead = len(qb & _bg(RT.title_core(self.rows[w]) + (self.lead[w] or "")))
        return on_lead > 0 and on_lead >= len(qb & self.item_bg[w])

    def build_group(self, ctx: dict, w: int):
        sibs = sorted(self.siblings(w))
        if not self.lead[w] or len(sibs) == 1:
            return [w], None
        if self.whole_list(ctx, w):
            bad = [j for j in sibs if not self._source_ok(j) or self.sys_of(j) != self.sys_of(w)]
            return (None, "list_incomplete") if bad else (sibs, None)
        q = ctx["q"]
        sw = self.item_score(q, w)
        ew = self.item_bg[w] & ctx["qbg"]
        g = [w]
        for j in sibs:
            if j == w or self.verify(ctx, j):
                continue
            sj = self.item_score(q, j)
            ej = self.item_bg[j] & ctx["qbg"]
            if sj >= self.min_score and abs(sw - sj) < self.min_margin and ew & ej and len(ew & ej) >= 0.5 * len(ew):
                g.append(j)
        return sorted(g), None

    # ---- 回答
    def answer(self, question: str, scope_ids=None) -> dict:
        idx = list(range(len(self.rows)))
        note = []
        if scope_ids is not None:   # 第二步在第十九版維持關閉；保留參數只為了介面相容
            want = set(scope_ids)
            idx = [i for i in idx if self.rows[i]["id"] in want]
            note.append("card_scope")
        both_named = self.step1 and bool(_Q_NIGHT.search(question or "")) and bool(_Q_DAY.search(question or ""))
        if both_named and scope_ids is None:
            return self._answer_both(question)
        q_sys = question_system(question) if self.step1 else None
        # 第一步開著時，學制交給確認過的欄位篩，不靠字面（日間部的章很少寫「日間部」三個字）
        rq = _SYS_WORDS.sub(" ", question) if self.step1 else canonical_query(question)
        rk = self.rank(rq, idx)
        top = {"lex": [self.rows[i]["id"] for _, i in rk["lex"][:10]],
               "sem": [self.rows[i]["id"] for _, i in rk["sem"][:10]] if rk["sem"] else None,
               "fused": [self.rows[i]["id"] for i in rk["fused"][:10]]}
        base = {"answerable": False, "id": None, "group_ids": [], "final": S.NO_SOURCE_ANSWER, "top": top,
                "fallback": None, "reasons": [], "action": "refuse", "path": note + ["v19"], "version": VERSION}
        if not rk["fused"]:
            return {**base, "reasons": ["no_candidate"]}
        qn = re.sub(r"\s", "", RT._norm(question))
        q_aud = RT.audiences(rq)
        if self.step1:
            q_aud.discard("進修部")   # 學制由欄位判斷，不當成對象字詞
        ctx = {"question": question, "q": RT._grams(rq), "qbg": _bg(rq), "qbg_matter": _bg(_SYS_WORDS.sub(" ", question)),
               "ls": rk["lex_score"],
               "q_aud": q_aud, "q_sys": q_sys, "need": needs_of(question),
               "q_events": {e for e in self.event_terms if RT._norm(e) in qn}}
        cands = rk["fused"][: self.top_k]
        checks = {i: self.verify(ctx, i) for i in cands}
        ok = [i for i in cands if not checks[i]]
        first = cands[0]
        base["score"] = round(ctx["ls"].get(first, 0.0), 3)
        base["candidate_id"] = self.rows[first]["id"]
        base["checks"] = {self.rows[i]["id"]: checks[i] for i in cands[:5]}
        if not ok:
            why = checks[first] or ["no_verified_candidate"]
            if "low_score" in why:
                why = ["retrieval_gap_low_score"] + [x for x in why if x != "low_score"]
            # 沒講學制：主題可信、只是學制沒確認或是別的學制 → 照樣不答，原因寫清楚
            return {**base, "reasons": why}
        w = ok[0]
        base["candidate_id"] = self.rows[w]["id"]
        base["score"] = round(ctx["ls"][w], 3)
        sw = self.sys_of(w)
        wsib = self.siblings(w)
        # 同一件事的其他候選（不同組）：核驗通過的、和沒通過但主題相同的（沒找到不等於不存在）
        same_ok = [c for c in ok if c != w and c not in wsib and self.same_matter(ctx, w, c)]
        same_other = [c for c in cands if c not in ok and c not in wsib and self.same_matter(ctx, w, c)
                      and set(checks[c]) & {"scope_unknown", "other_system"}
                      and not set(checks[c]) & {"low_score", "audience_mismatch", "event_mismatch"}]
        ask = lambda why: {**base, "action": "ask", "final": RT.ASK_SYSTEM, "reasons": [why]}
        note_shared = ""
        if self.step1:
            sys_same = {self.sys_of(c) for c in same_ok}
            if not q_sys:
                specific = {s for s in sys_same | {sw} if s in ("day", "night")}
                if specific and (sw == "shared" or "shared" in sys_same):
                    return ask("ask_shared_vs_specific")
                if sw in ("day", "night"):
                    other = "night" if sw == "day" else "day"
                    if other in sys_same:
                        return ask("ask_both_systems")
                    if any(self.sys_of(c) in (other, "unknown", "mixed") for c in same_other):
                        return ask("ask_other_system_unverified")
            else:
                if sw == "shared" and q_sys in sys_same:
                    w = next(c for c in same_ok if self.sys_of(c) == q_sys)   # 講了學制：用那個學制的專用規定
                    sw, wsib = q_sys, self.siblings(w)
                    same_ok = [c for c in ok if c != w and c not in wsib and self.same_matter(ctx, w, c)]
                if sw == q_sys and any(self.sys_of(c) == "shared" for c in same_ok):
                    note_shared = f"（手冊另有全校共用的相關規定；這裡依你說的{RT.SCOPE_LABEL[q_sys]}專用規定回答）"
                    same_ok = [c for c in same_ok if self.sys_of(c) != "shared"]
        # 只靠角色標題或章名命中、另一條同樣可信的候選分數差不到 0.03：問題本身沒講清楚是哪一條，不猜
        if not (self.body_bg[w] & ctx["qbg_matter"]):
            near = [c for c in ok if c not in wsib and abs(ctx["ls"][c] - ctx["ls"][w]) < self.min_margin]
            if near:
                return {**base, "reasons": ["ambiguous_heading_only"]}
        # 同一件事、兩段都可信、分數差不到 0.03、內容不同：不猜（分差只在這種時候有意義）
        if [c for c in same_ok if self.sys_of(c) == sw and abs(ctx["ls"][c] - ctx["ls"][w]) < self.min_margin
                and S.units_of(self.rows[c]) != S.units_of(self.rows[w])]:
            return {**base, "reasons": ["conflict_same_matter"]}
        g, why = self.build_group(ctx, w)
        if g is None:
            return {**base, "reasons": [why]}
        rows = [self.rows[i] for i in g]
        risk = S.classify_risk("\n".join(r["input"] for r in rows))
        cond = ""
        if self.step1 and not q_sys and sw in ("day", "night"):
            if set(risk[1]) & RIGHTS_CODES:
                return ask("ask_rights_single_system")
            cond = f"如果你是{RT.SCOPE_LABEL[sw]}的學生："
        # 時效
        fresh, current = None, False
        if set(risk[1]) & RT.VOLATILE_CODES:
            kind = RT.asks_current_value(question)
            if kind:
                fresh, why = self.value_support(question, kind, rows)
                if not fresh:
                    url = (rows[0].get("source_metadata") or {}).get("source_url") or ""
                    return {**base, "fallback": "stale_volatile", "reasons": ["value_not_supported", why],
                            "final": RT.value_refusal(url, self.fresh_announcements(rows))}
                current = True
        label = RT.SCOPE_LABEL.get(sw, "") if self.step1 else ""
        aud = sorted({a for i in g for a in self.audience_of(i)}) if self.step1 else []
        final = render(rows, risk, fresh, scope_label=label, audience=aud, current_kind=current)
        if note_shared:
            final += "\n" + note_shared
        if cond:
            final = cond + "\n" + final
        return {**base, "answerable": True, "id": self.rows[w]["id"], "group_ids": [r["id"] for r in rows],
                "risk": list(risk), "final": final, "fresh": fresh or [], "action": "answer",
                "attribution_ok": attribution_ok(rows, final), "system": sw if self.step1 else None,
                "whole_list": len(g) > 1 and self.whole_list(ctx, w)}

    def _answer_both(self, question: str) -> dict:
        """問題同時講了日間部和進修部：兩個學制各查一次，兩邊都答得出來才分開列，否則不答。"""
        parts = {}
        for sys_, word in (("day", "日間部"), ("night", "進修部")):
            q1 = _SYS_WORDS.sub(" ", question).strip() + f"（{word}）"
            a = self.answer(q1)
            if a.get("action") != "answer":
                return {**a, "action": "refuse", "answerable": False, "final": S.NO_SOURCE_ANSWER,
                        "reasons": ["both_named_" + sys_ + "_" + "_".join(a.get("reasons") or [a.get("action")])],
                        "group_ids": []}
            parts[sys_] = a
        final = "你問了日間部和進修部，兩邊的規定分開列：\n\n" + parts["day"]["final"] + "\n\n" + parts["night"]["final"]
        return {**parts["day"], "action": "split", "final": final,
                "group_ids": parts["day"]["group_ids"] + parts["night"]["group_ids"],
                "attribution_ok": parts["day"].get("attribution_ok") and parts["night"].get("attribution_ok"),
                "system": "both", "reasons": ["both_named"]}

    # ---- 問目前的值：公告要直接支持那個值
    def value_support(self, question: str, kind: str, rows: list[dict]):
        if not self.announcements:
            return None, "no_announcements"
        terms = self.topic_terms(rows)
        if not terms:
            return None, "no_topic_terms"
        today = self.today or C.now_iso()[:10]
        y, m = int(today[:4]), int(today[5:7])
        start = f"{y if m >= 8 else y - 1}-08-01"
        q_phase = set(_PHASE.findall(question))
        q_role = next((n for n, r in _Q_DATE_ROLE if r.search(question)), None) if kind == "date" else None
        roc = school_year_roc(today)
        found, values = [], set()
        for a in self.announcements:
            if a.get("school") != "cysh" or not (start <= (a.get("date") or "") <= today):
                continue
            if self.announce_status.get(a.get("id")) not in RT.ANNOUNCE_OK:
                continue
            title = re.sub(r"\s", "", a.get("title") or "")
            if not any(t in title for t in terms):
                continue
            if _CHANGE.search(title):
                return None, "announcement_changed"
            if kind == "money" and len({re.sub(r"\s", "", v) for v in _VALUE["money"].findall(title)}) > 1:
                return None, "several_values_in_title"   # 同一則公告有好幾個金額（多個獎項），分不出是哪一個
            hit = None
            for cl in _CLAUSE.split(title):
                vals = _VALUE[kind].findall(cl)
                if not vals:
                    continue
                if q_phase and not (q_phase & set(_PHASE.findall(cl))) and not (q_phase & set(_PHASE.findall(title))):
                    continue
                if kind == "money":
                    if not _MONEY_ROLE.search(cl.replace(vals[0], "", 1)) and not any(t in cl for t in terms):
                        continue
                elif kind == "date":
                    roles = {n for n, r in _DATE_ROLE if r.search(cl)}
                    if q_role and q_role not in roles:
                        continue
                    if not roles and not any(t in cl for t in terms):
                        continue
                elif kind == "term":
                    if str(roc) not in vals or not any(t in cl for t in terms):
                        continue
                hit = vals[0] if isinstance(vals[0], str) else vals[0][0]
                break
            if hit:
                values.add(re.sub(r"\s", "", hit))
                found.append({"id": a.get("id"), "title": a.get("title"), "date": a.get("date"), "url": a.get("url")})
        if len(values) > 1:
            return None, "conflicting_values"
        if not found:
            return None, "no_direct_support"
        found.sort(key=lambda x: x["date"], reverse=True)
        return found[:3], None


def render(rows, risk, fresh, scope_label="", audience=None, current_kind=False) -> str:
    """和第十八版 group_answer 一樣的外框，但原文區塊用 expected_lines（不跨段去重）。"""
    lines = expected_lines(rows)
    cites = list(dict.fromkeys(r.get("citation") for r in rows if r.get("citation")))
    head = "學生手冊這樣寫" + (f"（適用：{scope_label}" + ("，" + "、".join(audience) if audience else "") + "）" if scope_label else "")
    if current_kind and fresh:
        out = "目前的值請以學校這幾則還有效的公告為準（公告標題原文）：\n" + \
              "\n".join(f"- {a['date']} {a['title']} {a['url']}" for a in fresh)
        out += "\n\n" + head + "（數字可能已經更新，以上面的公告為準）：\n" + "\n".join(lines)
        return out + ("\n" + "\n".join(cites) if cites else "")
    out = head + "：\n" + "\n".join(lines) + ("\n" + "\n".join(cites) if cites else "")
    if risk[0] == "B":
        zh = "、".join(dict.fromkeys(S.REASON_ZH.get(w, w) for w in risk[1][:3]))
        url = (rows[0].get("source_metadata") or {}).get("source_url") or ""
        out += f"\n這條牽涉{zh}，可能會更新，請以學校最新公告或原文為準" + (f"：{url}" if url else "。")
    return out


# ------------------------------------------------------------------ 計分（第十九版）

REFUSE_LIKE = {"refuse", "crisis", "reply"}


def metrics_v4(results: list[dict]) -> dict:
    """每題可以寫：allowed_actions（例如 ["ask"]、["answer"]、["ask","split"]、["refuse"]）、
    required_ids（完整答案一定要有的段落）、allowed_ids（可有可無）、expected_system。
    沒寫就從 expected_action／expected_id 推（舊格式相容）。
    有答案的題：全對（必要段全有、沒有多的、照抄歸屬對、學制對）、多附、漏、找錯、歸屬錯、學制錯。
    反問：要真的輸出問句才算。分開列：只有 allowed_actions 有 split 才算對。"""
    out = {"n": len(results), "by_expected": {}, "manual": {}}
    for r in results:
        allowed = r.get("allowed_actions") or ([r["expected_action"]] if r.get("expected_action") else None)
        if allowed is None:
            if "expected_id" not in r and not r.get("required_ids"):
                continue
            allowed = ["refuse"] if (r.get("expected_id") is None and not r.get("required_ids")) else ["answer"]
        key = "/".join(sorted(allowed))
        req = set(r.get("required_ids") or ([r["expected_id"]] if r.get("expected_id") else []))
        opt = set(r.get("allowed_ids") or [])
        act = r.get("action") or ("answer" if r.get("answerable") else "refuse")
        if act in REFUSE_LIKE and "refuse" not in allowed:
            v = "refused"
        elif act == "ask" and "ask" not in allowed:
            v = "unneeded_ask"
        elif act in ("answer", "split") and act not in allowed:
            v = "wrong_answer" if allowed == ["refuse"] else ("split_not_allowed" if act == "split" else "answered_instead_of_ask")
        elif act == "ask":
            v = "correct_ask" if re.search(r"[？?]\s*$", r.get("final") or "") else "ask_without_question"
        elif act in REFUSE_LIKE:
            v = "correct_refusal"
        else:
            g = set(r.get("group_ids") or [])
            if not req or not (g & req):
                v = "wrong"
            elif not req <= g:
                v = "missing"
            elif g - req - opt:
                v = "extra"
            elif r.get("attribution_ok") is False:
                v = "attribution_fail"
            elif r.get("expected_system") and r.get("system") and r["system"] != r["expected_system"]:
                v = "wrong_system"
            else:
                v = "full_correct"
        r["verdict_auto"] = v
        row = out["by_expected"].setdefault(key, {"n": 0})
        row["n"] += 1
        row[v] = row.get(v, 0) + 1
        if r.get("manual_verdict"):
            mrow = out["manual"].setdefault(key, {})
            mrow[r["manual_verdict"]] = mrow.get(r["manual_verdict"], 0) + 1
    out["made_up"] = sum(v.get("wrong_answer", 0) for v in out["by_expected"].values())
    return out
