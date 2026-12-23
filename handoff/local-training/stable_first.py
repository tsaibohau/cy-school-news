"""穩定優先的新架構（2026-12-23.15，照 Dot 12/23 13:20 的 architecture-stable-first 設計判斷）。

原則：規定照抄原文，模型不能動內容。
1. 資料和模型分開：每一段原文都帶程式產生的出處（source_metadata／source_ref／citation，見 lt_common）。
2. A/B 從嚴分流（classify_risk）：只有「長期穩定、低風險、不影響權益」的段落算 A。牽涉資格、獎懲處分、金額、
   數量門檻、期限、否定或強制規定、例外、裁量、會變的日期與公告的，一律 B；判不出來也算 B。
   B 不進第一批老師改寫或訓練，只顯示學校原文加出處，並提醒以最新公告為準。
3. 基準（template_answer）：完全不用模型，直接給原文加出處。模型版要比它好才值得用。
4. 鎖完整語意單位（lock_units／assemble）：原文每一行是一個鎖住的單位（主體＋行為＋條件／例外＋數值／時間／
   裁量＋結果都在同一行裡，原字不動）。模型只能寫不含規範意義的引導詞和排版，用〔規1〕〔規2〕這種記號擺位置，
   每個記號自己一行。程式再把記號換回原文原句。缺記號、重複、換順序、別條的記號、引導詞裡出現規範詞、數字、
   條號、抄原文內容、出處版本對不上、沒有可信來源，一律回退成基準答案（原文加出處）。
   這樣「得不納入」不可能被寫成「一定不納入」：那句話根本不經過模型。

這個檔案只放規則和組裝，不放任何手冊原文。報表只寫識別碼和原因代碼。
"""
from __future__ import annotations

import math
import re
from collections import Counter

import lt_common as C

VERSION = "2026-12-23.16"

# ------------------------------------------------------------------ A/B 從嚴分類

# 原因代碼 → 規則。任何一個中了就是 B。寧可多擋，不可漏擋。
RISK = [
    ("eligibility", r"資格|符合|具備|申請|錄取|甄選|遴選|推薦|適用|對象|限於|始得|方得|才能|才可|身分|身份|專供|僅供|假|編班|轉班|分組|選組|憑|持有|出示|攜帶|證件|證明|學生證|員工證|身分證|借書證"),
    ("reward_penalty", r"懲處|懲戒|處分|處罰|記過|大過|小過|警告|申誡|退學|休學|開除|轉學|留校察看|扣分|沒收|賠償|"
                       r"嘉獎|記功|大功|小功|獎懲|獎勵|銷過|改過|議獎|敘獎|違規|違反|校規|處理|愛校服務|勞動服務|心得寫作|勞作教育|適性輔導"),
    ("grading", r"及格|補考|重修|補修|分數|評分|扣|加分|成績(?!評量)|學分|畢業(?:資格|條件|學分|門檻)|升級|留級|節數|時數"),
    ("money", r"\d[\d,]*\s*元|[一二三四五六七八九十百千萬]+元|費|金額|獎金|補助|獎學金|助學金|罰款|繳交|繳納|退費|收費|新臺幣|新台幣"),
    ("quantity", r"(?<!第)(?<!第\s)\d|(?<![第0-9零〇一二兩三四五六七八九十百千])[零〇一二兩三四五六七八九十百千半][零〇一二兩三四五六七八九十百千]*\s*"
                 r"(?:分之|%|％|分|次|節|日|天|週|周|個月|月|年|小時|時|學分|人|名|員|位|組|項|類|種|條|款|級|班|座|間|件|份|本|冊|堂|科|門|頁|張|公尺|倍|成|至|到|以上|以下|以內)"),
    ("deadline", r"期限|截止|逾期|以前|之前|期間|起算|屆滿|為止|內(?=[辦完提申繳，。；])|前(?=[辦完提申繳向])|當日|當天|即日"),
    ("negation", r"不(?!同|斷|僅|但|論)|未|非|無(?!論)|否"),
    ("mandate_negative", r"不得|禁止|嚴禁|不准|不可|不能|不應|不宜|勿|非經|未經|不予|不受理|無效"),
    ("mandate", r"應|須|必須|務必|需|一律|強制|遵守|嚴守|依.{0,6}規定|規定辦理"),
    ("exception", r"除|但|惟|例外|不在此限|另有規定|另訂|另定|特殊情形|特殊情況"),
    ("sensitive", r"性別|性平|身心障礙|特殊教育|特教|個別化|性別事件|性騷擾|性侵|性霸凌|霸凌|申訴|救濟|調查|隱私|個人資料|保密"),
    ("safety", r"交通|安全|下車|步行|騎乘|騎車|機車|腳踏車|自行車|行車|陡坡|危險"),
    ("emergency", r"災害|災防|停止上課|停課|颱風|地震|變故|緊急"),
    ("announce", r"公告|宣布|為準|另行通知|另行|隨時|視情況"),
    ("effect", r"施行|生效|廢止|修正|修訂"),
    ("scope_definition", r"所稱|係指|係以|適用範圍|範圍為|範圍|以下簡稱|定義"),
    ("discretion", r"(?<![獲取記心覺值懂使])得(?![到知])|(?<![許認])可(?!能|愛)|視|酌|斟酌|核准|核定|同意|審核|審查|"
                   r"決定|認定|裁量|准予|准許|經.{0,12}?(?:通過|核准|同意)"),
]
_RISK = [(k, re.compile(p)) for k, p in RISK]

REASON_ZH = {
    "eligibility": "資格或適用對象", "reward_penalty": "獎懲或處分", "money": "金額或費用",
    "quantity": "數量或門檻", "deadline": "期限", "mandate_negative": "禁止或不得", "mandate": "應該或必須",
    "exception": "例外", "negation": "否定的說法", "grading": "成績或考試", "sensitive": "申訴或調查",
    "emergency": "災害或停課", "safety": "交通或安全", "announce": "公告", "effect": "規定生效或修改", "scope_definition": "規定適用的範圍或定義", "discretion": "可以由學校決定的部分", "unknown": "來源不確定",
    "date": "日期", "school_year": "學年度", "phone": "電話", "web": "網址", "this_term": "本學期的安排",
    "announced_values": "以公告為準的內容",
}


def _plain(text: str) -> str:
    return re.sub(r"^原文[：:]", "", text or "", flags=re.M)


def classify_risk(text: str, source_metadata=None, require_source: bool = False) -> tuple:
    """回傳（"A" 或 "B", [原因代碼]）。B 的原因可能有好幾個；A 的原因是空的。"""
    t = _plain(text).strip()
    why = []
    if not t:
        why.append("unknown")
    if require_source and not (isinstance(source_metadata, dict) and source_metadata.get("revision")):
        why.append("unknown")
    _, vol = C.classify_stability(t)
    why += vol
    for k, r in _RISK:
        if r.search(t):
            why.append(k)
    why = list(dict.fromkeys(why))
    return ("B" if why else "A"), why


# ------------------------------------------------------------------ 基準：原文＋出處，不用模型

def units_of(row: dict) -> list[str]:
    """一段原文的每一行（拿掉「原文：」前綴，原字不動）。"""
    return [_plain(x) for x in (row.get("input") or "").split("\n") if _plain(x).strip()]


def template_answer(row: dict, risk: tuple | None = None) -> str:
    """固定模板，不經模型。B 段落多一行提醒：以學校最新公告或原文為準（附原文網址）。"""
    risk = risk or classify_risk(row.get("input", ""))
    md = row.get("source_metadata") or {}
    cite = row.get("citation") or (C.citation_text(md) if md else "")
    out = "學生手冊這樣寫：\n" + "\n".join(units_of(row)) + ("\n" + cite if cite else "")
    if risk[0] == "B":
        zh = "、".join(dict.fromkeys(REASON_ZH.get(w, w) for w in risk[1][:3]))
        url = md.get("source_url") or ""
        out += f"\n這條牽涉{zh}，可能會更新，請以學校最新公告或原文為準" + (f"：{url}" if url else "。")
    return out


NO_SOURCE_ANSWER = "學生手冊裡找不到可以確認的原文，請直接問學校的承辦處室。"


# ------------------------------------------------------------------ 鎖住完整語意單位

def lock_units(row: dict) -> list[dict]:
    """每一行原文是一個鎖住的單位，記號依原文順序編號：〔規1〕〔規2〕…"""
    return [{"token": f"〔規{i + 1}〕", "n": i + 1, "text": u} for i, u in enumerate(units_of(row))]


_TOKEN = re.compile(r"〔規(\d+)〕")
_BULLET = r"(?:[-•・‧*]\s*)?"
# 引導詞裡不准出現的：所有 B 類詞（規範、數量、期限、例外、裁量……）、改變語氣的詞、條號和出處
_GLUE_BANNED = [(k, r) for k, r in _RISK] + [
    ("certainty", re.compile(r"一定|必定|必然|絕對|肯定|就會|就不|不會|不用|不必|都要|全部|只要|只有|才|總是|永遠|一概|完全")),
    ("negation", re.compile(r"不|沒|無|非|否|別|莫")),
    ("citation", re.compile(r"第\s*[0-9０-９一二三四五六七八九十百]+\s*[條款項點章節目]|出處|版本|條文|法規|辦法第")),
    ("chinese_numeral", re.compile(r"[一二三四五六七八九十百千萬兩半]")),
]
MAX_GLUE_CHARS = 60      # 引導詞（記號以外的字）全部加起來的上限
MAX_COPY = 5             # 引導詞和原文連續相同超過這麼多字，就算在抄規定內容


def _longest_common(a: str, b: str) -> int:
    best = 0
    for i in range(len(a)):
        for j in range(i + best + 1, len(a) + 1):
            if a[i:j] in b:
                best = j - i
            else:
                break
    return best


def check_glue(glue: str, units: list[dict]) -> list[str]:
    """引導詞＋記號的版面合不合規。回傳問題代碼（空的就是過）。"""
    issues = []
    nums = [int(n) for n in _TOKEN.findall(glue or "")]
    want = [u["n"] for u in units]
    if any(n not in want for n in nums):
        issues.append("foreign_token")
    if len(set(nums)) != len(nums):
        issues.append("duplicate_token")
    if set(want) - set(nums):
        issues.append("missing_token")
    seen = [n for n in nums if n in want]
    if not issues and seen != sorted(seen):
        issues.append("order_changed")
    lines = (glue or "").split("\n")
    for ln in lines:
        if _TOKEN.search(ln) and not re.fullmatch(rf"\s*{_BULLET}〔規\d+〕\s*", ln):
            issues.append("token_not_alone")     # 記號和別的字黏在同一行，可能把條件、語氣接到規定上
            break
    issues += text_issues(_TOKEN.sub("", glue or ""), "".join(u["text"] for u in units))
    return list(dict.fromkeys(issues))


def text_issues(text: str, rule_text: str = "") -> list[str]:
    """記號以外的字：不准有規範詞、數字、改變語氣的詞、條號出處；不准太長；不准抄規定內容。"""
    plain = re.sub(r"\s", "", re.sub(rf"(?m)^\s*{_BULLET}", "", text or ""))
    out = ["glue_" + k for k, r in _GLUE_BANNED if r.search(plain)]
    if len(plain) > MAX_GLUE_CHARS:
        out.append("glue_too_long")
    if plain and rule_text and _longest_common(plain, re.sub(r"\s", "", rule_text)) > MAX_COPY:
        out.append("copies_rule_text")
    return out


def assemble(row: dict, glue: str | None, official: dict | None) -> dict:
    """把模型寫的版面換回原文。任何一關不過就回退成基準答案（原文加出處）。
    回傳 {"ok", "final", "fallback", "reasons"}；ok=True 代表用了模型的版面。"""
    risk = classify_risk(row.get("input", ""))
    if not isinstance(row.get("source_metadata"), dict):
        return {"ok": False, "final": NO_SOURCE_ANSWER, "fallback": "no_trusted_source", "reasons": ["no_source_metadata"]}
    valid, why = C.source_still_valid(row, official or {})
    if not valid:
        # 出處對不上目前的手冊：舊原文可能已經改了，連原文都不能直接給
        return {"ok": False, "final": NO_SOURCE_ANSWER, "fallback": "no_trusted_source", "reasons": ["source_" + why]}
    if risk[0] == "B":
        return {"ok": False, "final": template_answer(row, risk), "fallback": "original", "reasons": ["risk_B"]}
    units = lock_units(row)
    if glue is None:
        return {"ok": False, "final": template_answer(row, risk), "fallback": "original", "reasons": ["no_glue"]}
    issues = check_glue(glue, units)
    if issues:
        return {"ok": False, "final": template_answer(row, risk), "fallback": "original", "reasons": issues}
    by = {u["token"]: u["text"] for u in units}
    body = _TOKEN.sub(lambda m: by[m.group(0)], glue).strip()
    final = body + ("\n" + row["citation"] if row.get("citation") else "")
    return {"ok": True, "final": final, "fallback": None, "reasons": []}


def faithful_auto(row: dict, final: str) -> bool:
    """自動忠實檢查：每一行原文都原字出現在答案裡、順序不變；答案多出來的字（扣掉固定模板和出處）
    沒有規範詞、數字、改變語氣的詞。這只是機器檢查，Dot 還要人工對照。"""
    if final == NO_SOURCE_ANSWER:
        return True
    pos, rest = 0, final
    for u in units_of(row):
        i = final.find(u, pos)
        if i < 0:
            return False
        pos = i + len(u)
        rest = rest.replace(u, "", 1)
    for s_ in [row.get("citation") or "", "學生手冊這樣寫："]:
        rest = rest.replace(s_, "", 1)
    rest = re.sub(r"這條牽涉.*$", "", rest, flags=re.S)
    return not [i for i in text_issues(rest) if i != "glue_too_long"]


# ------------------------------------------------------------------ 找原文（基準用的簡單檢索，不用模型）

def _grams(t: str) -> list[str]:
    import locator as L
    n = L.normalize(t)
    return list(L.content_chars(n)) + list(L.bigrams(n))


class Retriever:
    """IDF 加權的字和兩字組比對。分數太低或和第二名太接近就說找不到（寧缺勿錯）。"""

    def __init__(self, rows: list[dict], official: dict | None = None, min_score: float = 0.18, min_margin: float = 0.03):
        self.rows = rows
        self.official = official
        self.min_score, self.min_margin = min_score, min_margin
        self.docs = [Counter(_grams(_plain(r["input"]))) for r in rows]
        df = Counter(g for d in self.docs for g in d)
        n = max(1, len(rows))
        self.idf = {g: math.log((n + 1) / (c + 0.5)) for g, c in df.items()}

    def search(self, question: str, k: int = 2) -> list[tuple]:
        q = set(_grams(question))
        if not q:
            return []
        qw = sum(self.idf.get(g, math.log(len(self.rows) + 1)) for g in q)
        scored = []
        for i, d in enumerate(self.docs):
            s = sum(self.idf.get(g, 0) for g in q if g in d) / qw
            scored.append((s, i))
        scored.sort(reverse=True)
        return scored[:k]

    def answer(self, question: str) -> dict:
        top = self.search(question)
        if not top or top[0][0] < self.min_score or (len(top) > 1 and top[0][0] - top[1][0] < self.min_margin):
            return {"answerable": False, "id": None, "score": round(top[0][0], 3) if top else 0.0,
                    "final": NO_SOURCE_ANSWER}
        r = self.rows[top[0][1]]
        # 2026-12-23.16（Dot 14:50／15:22）：基準也要走出處防線。手冊版本換了、章不見了、沒有出處物件，
        # 就算找到了也不能給舊原文，只能說找不到可以確認的原文。
        valid, why = C.source_still_valid(r, self.official or {}) if isinstance(r.get("source_metadata"), dict) \
            else (False, "no_source_metadata")
        if not valid:
            return {"answerable": False, "id": None, "candidate_id": r["id"], "score": round(top[0][0], 3),
                    "final": NO_SOURCE_ANSWER, "fallback": "no_trusted_source", "reasons": ["source_" + why]}
        return {"answerable": True, "id": r["id"], "score": round(top[0][0], 3),
                "final": template_answer(r), "risk": classify_risk(r["input"])}


# ------------------------------------------------------------------ 分開量的數字

def metrics(results: list[dict]) -> dict:
    """分開算（2026-12-23.16，Dot 14:50）：
    - 有答案的題（expected_id 是段落 id）：找對、找錯、拒答各幾題。
    - 沒有答案的題（expected_id 明寫成 null）：正確拒答、亂答各幾題。
    - 沒寫 expected_id 的題不算進找對（不知道標準答案）。
    - 自動忠實只算「真的給了原文答案」的題，拒答不算忠實的證據。
    - 回退率、易讀近似（每行平均字數；真正易讀要人看）。"""
    n = len(results)
    if not n:
        return {"n": 0}
    gold = [r for r in results if "expected_id" in r and r["expected_id"] is not None]
    nogold = [r for r in results if "expected_id" in r and r["expected_id"] is None]
    answered = [r for r in results if r.get("answerable", True) and r.get("final") != NO_SOURCE_ANSWER]

    def ans(r):
        return r.get("answerable", True) and r.get("final") != NO_SOURCE_ANSWER

    has = {
        "n": len(gold),
        "correct": sum(1 for r in gold if ans(r) and r.get("id") == r["expected_id"]),
        "wrong": sum(1 for r in gold if ans(r) and r.get("id") != r["expected_id"]),
        "refused": sum(1 for r in gold if not ans(r)),
    }
    none = {"n": len(nogold), "correct_refusal": sum(1 for r in nogold if not ans(r)),
            "wrong_answer": sum(1 for r in nogold if ans(r))}
    out = {
        "n": n,
        "with_answer": has,
        "no_answer": none,
        "retrieval_correct": has["correct"] / has["n"] if has["n"] else None,
        "wrong_answer_rate": (has["wrong"] + none["wrong_answer"]) / max(1, has["n"] + none["n"]) if (has["n"] or none["n"]) else None,
        "answerable_rate": len(answered) / n,
        "faithful_auto_answered": (sum(bool(r.get("faithful")) for r in answered) / len(answered)) if answered else None,
        "fallback_rate": sum(1 for r in results if r.get("fallback")) / n,
        "fallback_reasons": dict(Counter(x for r in results for x in (r.get("reasons") or []))),
        "readability_proxy": {
            "avg_line_chars": round(sum(_avg_line(r.get("final", "")) for r in answered) / max(1, len(answered)), 1),
            "note": "只是自動近似（每行平均字數）；易讀要 Dot 和人工另外打分",
        },
    }
    return out


def _avg_line(t: str) -> float:
    ls = [x for x in (t or "").split("\n") if x.strip()]
    return sum(len(x) for x in ls) / max(1, len(ls))


# ------------------------------------------------------------------ 給模型的提示（只寫引導詞和版面）

GLUE_SYSTEM = (
    "你是排版助手，只負責替學校規定加一句不含規定內容的引導詞和排版。"
    "規定本身用〔規1〕〔規2〕這種記號代表，程式之後會換回原文，你看不到也不能改。\n"
    "規則：\n1. 每個記號都要用到，而且只用一次，照原本順序，每個記號自己一行（前面可以加「- 」）。\n"
    "2. 你寫的字只能是引導和排版，例如「這條規定的重點：」「關於這件事，手冊這樣寫：」。\n"
    "3. 不准寫數字、期限、條件、例外、可以、應該、不得、一定、必須、條號或出處，也不准重寫規定內容。\n"
    "4. 用繁體中文，引導詞不超過二十個字。只輸出排版結果，不要解釋，不要寫章名。\n"
    "例子：記號是〔規1〕、〔規2〕時，輸出：\n這條規定的重點：\n- 〔規1〕\n- 〔規2〕"
)


def glue_messages(row: dict, units: list[dict]) -> list[dict]:
    md = row.get("source_metadata") or {}
    title = (md.get("title") or "").replace("學生手冊 › ", "")
    user = f"章名：{title}\n記號（依原文順序）：" + "、".join(u["token"] for u in units) + "\n請輸出排版："
    return [{"role": "system", "content": GLUE_SYSTEM}, {"role": "user", "content": user}]
