"""在官方手冊原文裡找出「卡片引用的那幾條」對應的原文段落（2026-12-22.2 重寫）。

用途：--source official 的輸入只能是官方原文。卡片的資訊條（facts[].text）是整理過的摘要，
只拿來當「定位器」：用它在原文裡找最像的段落，摘要的字一個都不進輸出。

Dot 2026-12-22 09:27 用真手冊實測舊版：118 張候選卡只有 63 張有結果、漏 102 個定位器，
抽查有選錯主題、漏必要段落。舊版問題和這版的對策：

1. 摘要寫阿拉伯數字（「1 天」「8 點 50 分」），手冊原文寫中文數字（「一日」「八時五十分」），
   兩字組重疊很低就判漏。→ 比對前兩邊都「正規化」：中文數字轉阿拉伯數字、天→日、點→時、
   星期／禮拜／周→週、臺→台、去空白。正規化只用來比對，輸出還是原文原字。
2. 只看兩字組重疊，常見字（學生、規定、辦理）把錯主題的句子分數拉高。→ 用整章算的
   稀有度（IDF）加權字和兩字組；定位器有數字時，數字要全部出現在選到的段落裡。
3. 摘要常把兩三句併成一條。→ 除了單一段落，也試連續 2～3 段的視窗。
4. 漏必要段落：選到條列的子項卻沒帶上「下列規定：」那句、選到「：」結尾的引言卻沒帶子項、
   漏掉緊接的「但」書。→ 自動補上引言、子項（有上限）和但書。
5. 寧缺勿錯：最高分太低、和第二名太接近（分不出是哪段）、數字對不上、沒有稀有字當「錨」、
   卡片任何一條資訊條沒定位到（預設涵蓋率要 100%）、補完以後太長，整張卡都不輸出，並記原因。

報表（locate_card 的回傳）只放 id、分數和原因，不放卡片或摘要的文字。
"""
from __future__ import annotations

import math
import re
from collections import Counter

# ------------------------------------------------------------------ 正規化（只用於比對）

CN_DIGITS = {"零": 0, "〇": 0, "一": 1, "二": 2, "兩": 2, "三": 3, "四": 4, "五": 5, "六": 6, "七": 7,
             "八": 8, "九": 9}
CN_UNITS = {"十": 10, "百": 100, "千": 1000}
_CN_RUN = re.compile(r"[零〇一二兩三四五六七八九十百千]+")
# 這些詞裡的中文數字不是數量，不轉
_CN_KEEP = ("一般", "一律", "一起", "一同", "一樣", "一切", "一致", "一併", "統一", "唯一", "一些", "一下",
            "一旦", "一定", "萬一", "一經", "一再", "不一", "一面", "第一線", "四捨五入", "一覽")


def cn_to_int(s: str):
    if not s or any(ch not in CN_DIGITS and ch not in CN_UNITS for ch in s):
        return None
    if all(ch in CN_DIGITS for ch in s):          # 「二〇二六」這種逐字寫法
        return int("".join(str(CN_DIGITS[ch]) for ch in s)) if len(s) > 1 else CN_DIGITS[s]
    total, cur = 0, 0
    for ch in s:
        if ch in CN_DIGITS:
            cur = CN_DIGITS[ch]
        else:
            unit = CN_UNITS[ch]
            total += (cur or 1) * unit
            cur = 0
    return total + cur


def _cn_numbers(t: str) -> str:
    keep = {}
    for i, w in enumerate(_CN_KEEP):
        if w in t:
            tok = f"\u0001{i}\u0002"
            keep[tok] = w
            t = t.replace(w, tok)

    def rep(m):
        g = m.group(0)
        # 「第七八節」「五六年級」是兩個相鄰的數，不是七十八
        if len(g) == 2 and all(ch in CN_DIGITS and CN_DIGITS[ch] > 0 for ch in g) \
                and CN_DIGITS[g[1]] == CN_DIGITS[g[0]] + 1:
            return f"{CN_DIGITS[g[0]]}、{CN_DIGITS[g[1]]}"
        v = cn_to_int(g)
        return str(v) if v is not None else m.group(0)
    t = _CN_RUN.sub(rep, t)
    for tok, w in keep.items():
        t = t.replace(tok, w)
    return t


def normalize(text: str) -> str:
    import unicodedata
    t = unicodedata.normalize("NFKC", text or "")
    t = t.replace("臺", "台").replace("週", "週").replace("周", "週")
    t = re.sub(r"星期|禮拜", "週", t)
    t = _cn_numbers(t)
    t = re.sub(r"\s+", "", t)
    t = re.sub(r"(\d)天", r"\1日", t)
    t = re.sub(r"(\d)點", r"\1時", t)
    t = re.sub(r"(\d):(\d\d)", r"\1時\2分", t)
    t = re.sub(r"(\d)個?(星期|週)", r"\1週", t)
    t = t.replace("以內", "內").replace("以前", "前").replace("以上", "上").replace("以下", "下")
    return t


FUNC_CHARS = set("的之應得者其及與和或並於在要須需為是了可以由將該所此等各即如則亦而就也都把被對向從")
_NUM = re.compile(r"\d+")


def content_chars(t: str) -> list[str]:
    return [c for c in t if ("\u4e00" <= c <= "\u9fff" or c.isalpha()) and c not in FUNC_CHARS]


def bigrams(t: str) -> set:
    """兩字組只在標點之間取（「公假、事假」不產生「假事」這種跨標點的假詞）。"""
    out = set()
    for seg in re.split(r"[^\u4e00-\u9fff0-9A-Za-z]+", t):
        out |= {seg[i:i + 2] for i in range(len(seg) - 1)}
    return out


def numbers(t: str) -> set:
    return set(_NUM.findall(t))


# ------------------------------------------------------------------ 原文切段

# 條列層級：1「一、」 2「（一）」 3「1.」「1、」 4「(1)」；「第 N 條」當 0
_ENUMS = [
    # 2026-12-22.6：「壹、貳、」「第一章／第一節」是比「一、」更上層的大項（之前認不得，下一個大項會被併進前一段）
    # 2026-12-22.7：真手冊 PDF 抽出來的編號常常夾空白（「第 二 章」「第 5 條」「( 四)」），也有「a.」這種小項
    (-1, re.compile(r"^(?:[壹貳參叁肆伍陸柒捌玖拾]+、|第\s*[一二三四五六七八九十百0-9]+\s*[章節編])")),
    (0, re.compile(r"^第\s*[一二三四五六七八九十百0-9０-９]+\s*(?:-\s*[0-9]+\s*)?條(?:\s*之\s*[一二三四五六七八九十0-9]+)?")),
    (1, re.compile(r"^[一二三四五六七八九十]+\s*、")),
    (2, re.compile(r"^[（(]\s*[一二三四五六七八九十]+\s*[)）]")),
    (3, re.compile(r"^[0-9０-９]+\s*[.、．](?!\d)")),
    (4, re.compile(r"^[（(]\s*[0-9０-９]+\s*[)）]")),
    (5, re.compile(r"^[a-zA-Zａ-ｚ]\s*[.．、)）](?![a-zA-Z0-9])")),
]
_ENUM_ANY = re.compile(r"(?:[壹貳參叁肆伍陸柒捌玖拾]+、|第\s*[一二三四五六七八九十百0-9]+\s*[章節編]"
                       r"|第\s*[一二三四五六七八九十百0-9０-９]+\s*(?:-\s*[0-9]+\s*)?條"
                       r"|[一二三四五六七八九十]+\s*、|[（(]\s*[一二三四五六七八九十0-9０-９]+\s*[)）]"
                       r"|[0-9０-９]+\s*[.、．](?!\d)|[a-zA-Z]\s*[.．](?![a-zA-Z0-9]))")
_ENUM_HEAD = re.compile(rf"^\s*{_ENUM_ANY.pattern}")
NOTE = re.compile(r"^(註|附註|備註|說明[：:]|※|＊|\*)")
TIME = re.compile(r"\d{1,2}\s*[:：]\s*\d{2}|[零〇一二三四五六七八九十]{1,3}時[零〇一二三四五六七八九十]{0,3}分?")
PROVISO = re.compile(r"^(但|惟|除|如有|若有|另|前項|前款)")
LEAD_IN = re.compile(r"(：|:|下列|如下|左列)$|下列.{0,12}[：:]?$")


def enum_level(s: str):
    for lv, pat in _ENUMS:
        if pat.match(s):
            return lv
    return None


def _ROWISH(ln: str) -> bool:
    """欄位之間只剩一格空白的表格行（2026-12-22.5）：中文字之間有空白、沒有句子標點、60 字以內、不是條列。
    這種行不和上下行接起來（不然「鞋款 顏色」「皮鞋 黑色」會被接成一行）。"""
    s = ln.strip()
    if not (0 < len(s) <= 80) or _ENUM_HEAD.match(s):
        return False
    gaps = len(re.findall(r"[\u4e00-\u9fff0-9）)](?= +[\u4e00-\u9fff0-9（(])", s))
    # 欄位間隔、沒有句子標點。2026-12-22.7：真手冊 PDF 的一般句子裡也常夾空白（「達 3 次（含以上）者，…」），
    # 所以有逗號、句號的行一律不當表格列
    return gaps >= 1 and not re.search(r"[，。；：:！？]", s)


_ARTICLE_TITLE = re.compile(r"^\s*第[ \t]*[0-9０-９一二三四五六七八九十百]+[ \t]*條(?:之[一二三四五六七八九十])?"
                            r"[ \t]*[\u4e00-\u9fff]{2,12}[ \t]*$")


def split_units(text: str, long_item: int = 10 ** 9) -> list[dict]:
    """把一章原文切成「段落單位」：一個條列項目一段（2026-12-22.4 起長項目不再按句號切，免得條文被切一半）。
    「註：」「備註」「※」開頭的行、看起來像表格的行（有時間、或欄位之間有空白）各自一段。
    PDF 斷行只去掉，字不改。回傳 [{"text","level","item","cont","note","table"}]。"""
    keep = rf"(?:{_ENUM_ANY.pattern}|註|附註|備註|說明[：:]|※|＊)"
    # 2026-12-22.7：拿掉 PDF 的頁碼行（「- 12 -」「12」「第 3 頁」），不然句子會在換頁的地方被切斷（Dot：:270 截在括號中）
    text = re.sub(r"\n[ \t]*(?:[-－—–][ \t]*)?(?:第[ \t]*)?[0-9０-９]{1,3}(?:[ \t]*頁)?(?:[ \t]*[-－—–])?[ \t]*(?=\n|$)", "", text or "")
    t = re.sub(rf"\n\s*(?={keep})", "\u2029", text)
    # 表格的行：有時間，或欄位之間有兩個以上空白，或像表格列（_ROWISH）→ 保留換行。
    # 2026-12-22.6：要在「已經切開的段」裡一行一行看。第五版整行看，條列標題（「一、…如下：」）後面
    # 緊接的表頭會和標題算成同一行、認不出是表格，結果表頭被接到標題後面、和下面的列分家（Dot：第 13 章）。
    segs = []
    for seg in t.split("\u2029"):
        rebuilt = []
        for ln in seg.split("\n"):
            tableish = bool(TIME.search(ln)) or len(re.findall(r"\S\s{2,}\S", ln)) >= 1 or _ROWISH(ln)
            # 「第5條 獎懲標準」這種條名自成一行時保留換行，不和下一行的條文黏成「獎懲標準不負責任者…」
            titled = bool(_ARTICLE_TITLE.match(ln))
            rebuilt.append(("\u2029" if tableish and rebuilt else "") + ln
                           + ("\u2029" if tableish or titled else ""))
        segs.append("\n".join(rebuilt))
    t = "\u2029".join(segs)
    # 中文之間的 PDF 斷行去掉（只吃空白和 tab，不吃上面標的段落界線 \u2029）
    t = re.sub(r"(?<=[\u4e00-\u9fff，、（）「」0-9：；％%)])[ \t]*\n[ \t]*(?=[\u4e00-\u9fff，、（）「」0-9])", "", t)
    units, item = [], -1
    for block in re.split(r"[\u2029\n]+", t):
        raw = block
        block = re.sub(r"[ \t]+", " ", block).strip()
        if len(block) < 2:
            continue
        item += 1
        lv = enum_level(block)
        is_note = bool(NOTE.match(block))
        is_table = (bool(TIME.search(block)) or bool(re.search(r"\S\s{2,}\S", raw)) or _ROWISH(block)) \
            and "。" not in block
        sents = [block] if len(block) <= long_item or is_table else \
            [x.strip() for x in re.split(r"(?<=[。；！？])", block) if x.strip()]
        for k, s in enumerate(sents):
            units.append({"text": s, "level": lv if k == 0 else None, "item": item, "cont": k > 0,
                          "note": is_note and k == 0, "table": is_table})
    return _relevel(units)


def _relevel(units: list[dict]) -> list[dict]:
    """2026-12-22.7：編號的上下層照「這一份文件裡出現的順序」決定，不用固定的層級。
    真手冊有的章是「6、7、8、」在上層、「(一)(二)(三)」在下層（固定層級會把「(三)」當成「7、」的上層，
    hb27-02 就把第 6 項的「(三)」和第 7、8 項混在一起）。做法：遇到沒見過的編號樣式就算更下一層；
    見過的就回到那一層。「壹、」「第一章」這種大項（-1）照舊，遇到它就重新算。"""
    stack = []
    for u in units:
        lv = u["level"]
        if lv is None:
            continue
        if lv < 0:
            stack = []
            continue
        if lv in stack:
            del stack[stack.index(lv) + 1:]
        else:
            stack.append(lv)
        u["style"] = lv
        u["level"] = stack.index(lv)
    return units


# ------------------------------------------------------------------ 計分

class Doc:
    def __init__(self, text: str):
        self.units = split_units(text)
        # 比對時拿掉條列編號（「七、」「（二）」），編號的數字不能當成規定裡的數字
        self.norm = [normalize(_ENUM_HEAD.sub("", u["text"], count=1)) for u in self.units]
        n = max(1, len(self.units))
        df_c, df_b = Counter(), Counter()
        for t in self.norm:
            df_c.update(set(content_chars(t)))
            df_b.update(bigrams(t))
        self.idf_c = {c: math.log((n + 1) / (d + 0.5)) for c, d in df_c.items()}
        self.idf_b = {b: math.log((n + 1) / (d + 0.5)) for b, d in df_b.items()}
        self.max_idf = math.log((n + 1) / 0.5)
        self.n = n
        self._zone = None

    def window_text(self, i: int, j: int) -> str:
        return "".join(self.norm[i:j])

    def score(self, loc_norm: str, i: int, j: int) -> dict:
        w = self.window_text(i, j)
        lc = content_chars(loc_norm)
        wc = set(content_chars(w))
        den = sum(self.idf_c.get(c, self.max_idf) for c in lc) or 1.0
        uni = sum(self.idf_c.get(c, self.max_idf) for c in lc if c in wc) / den
        lb = bigrams(loc_norm)
        wb = bigrams(w)
        bden = sum(self.idf_b.get(b, self.max_idf) for b in lb) or 1.0
        bi = sum(self.idf_b.get(b, self.max_idf) for b in lb if b in wb) / bden
        ln = numbers(loc_norm)
        wn = numbers(w)
        num = (len(ln & wn) / len(ln)) if ln else None
        # 錨：至少一個「稀有」兩字組（出現在不到 1/4 的段落）同時在定位器和視窗裡
        rare = [b for b in lb & wb if self.idf_b.get(b, 0) >= math.log((self.n + 1) / (0.25 * self.n + 0.5))]
        s = 0.45 * uni + 0.4 * bi + 0.15 * (num if num is not None else bi)
        return {"score": s, "uni": uni, "bi": bi, "num": num, "n_nums": len(ln),
                "anchor": len(rare) > 0 or bool(ln & wn)}


DEFAULTS = {
    "min_score": 0.40,       # 最高分低於這個就算沒定位到（用真法規條文試：0.33～0.39 的接受有一半是錯主題）
    "low_score_floor": 0.33,  # 分數在 0.33～0.40 之間，只有遠遠贏過第二名（差 0.20 以上）才接受
    "low_score_margin": 0.20,
    "min_margin": 0.06,      # 最高分和「不重疊的第二名」差距要到這個，否則分不出是哪段
    "min_unit": 0.20,        # 2～3 段的視窗裡，每一段自己也要有這麼像（不能靠鄰段湊數字）
    "window_gain": 0.06,     # 2～3 段視窗要比單段高這麼多才用
    "max_children": 8,       # 選到的是引言時，底下子項不超過這麼多就全部帶上；超過就只帶「補齊檢查」找到的子項
    "max_chars": 700,        # 一段原文輸入的上限（學生模型一次最多讀 768 個字）；超過就不輸出（不截斷）
    "min_coverage": 1.0,     # card 模式：卡片的資訊條要有多少比例定位到才輸出
    "min_complete": 0.80,    # （舊，2026-12-22.3 的整條合計完整度；第四版只留著對照，不再用來放行）
    "clause_min": 0.60,      # 第四版：每一個分句，它的字和詞（照稀有度加權，各半）要有這麼多出現在選到的原文
    "min_vocab": 0.40,       # 第四版：摘要（或一個分句）的兩字詞至少這麼多在這章出現過，才算「字面上找得到」
    "min_vocab_clause": 0.25,  # 同上，一個分句（短句的跨詞假兩字組多，門檻低一點）
    "own_min": 0.80,         # 第四版：分句「自己的詞」（別的分句沒有的）要有這麼多出現在選到的原文
    "max_extra": 3,          # 逐分句檢查最多再往外補幾條
}


def best_window(doc: Doc, loc: str, cfg: dict):
    ln = normalize(loc)
    cands = []
    for i in range(len(doc.units)):
        for width in (1, 2, 3):
            j = i + width
            if j > len(doc.units):
                break
            sc = doc.score(ln, i, j)
            sc["i"], sc["j"] = i, j
            cands.append(sc)
    # 結構視窗：「…如下：」引言連同底下全部子項當成一段（子項各自分數低、合起來才講完一件事）
    for i, u in enumerate(doc.units):
        if LEAD_IN.search(u["text"]):
            kids = _children(doc, i)
            if kids and len(kids) <= cfg["max_children"] and kids == list(range(i + 1, kids[-1] + 1)):
                sc = doc.score(ln, i, kids[-1] + 1)
                sc["i"], sc["j"], sc["group"] = i, kids[-1] + 1, True
                cands.append(sc)
    if not cands:
        return None, None
    singles = [c for c in cands if c["j"] - c["i"] == 1]
    unit_score = {c["i"]: c["score"] for c in singles}
    best1 = max(singles, key=lambda c: c["score"])
    best = best1
    for c in cands:
        if c["j"] - c["i"] > 1 and c["score"] >= best["score"] + cfg["window_gain"] \
                and (c.get("group") or (c["i"] <= best1["i"] < c["j"]
                     and all(unit_score[k] >= cfg["min_unit"] for k in range(c["i"], c["j"])))):
            best = c
    # 第二名：和 best 不重疊的最高分
    others = [c for c in singles if c["j"] <= best["i"] or c["i"] >= best["j"]]
    second = max(others, key=lambda c: c["score"]) if others else None
    return best, second


def accept(best, second, cfg) -> str | None:
    """回傳拒絕原因；None 代表接受。"""
    if best is None:
        return "empty_doc"
    if best["score"] < cfg["min_score"] and not (
            best["score"] >= cfg["low_score_floor"] and second is not None
            and best["score"] - second["score"] >= cfg["low_score_margin"]):
        return "low_score"
    # 定位器的數字要出現在選到的段落裡：兩個以下要全對；三個以上（摘要常把範圍改寫，如「2～4 天」）至少 3/4
    if best["num"] is not None:
        need = 1.0 if best.get("n_nums", 0) <= 2 else 0.75
        if best["num"] < need:
            return "number_mismatch"
    if not best["anchor"]:
        return "no_anchor"
    if second is not None and best["score"] - second["score"] < cfg["min_margin"]:
        return "ambiguous"
    return None


def _salient(doc: "Doc", loc_norm: str) -> dict:
    """定位器裡「原文這章也出現過」的關鍵詞：數字＋稀有兩字組（出現在不到一半段落、不是虛字）。
    原文根本沒有的詞（摘要自己的說法）不算，不然換句話說就永遠補不齊。回傳 {詞: 權重}。"""
    out = {}
    half = math.log((doc.n + 1) / (0.5 * doc.n + 0.5))
    for b in bigrams(loc_norm):
        if any(ch.isdigit() for ch in b) or b not in doc.idf_b or set(b) & FUNC_CHARS:
            continue                          # 數字另外算；原文沒有的詞、含虛字的詞不算
        if doc.idf_b[b] >= half:
            out[b] = doc.idf_b[b]
    for n in numbers(loc_norm):
        out["#" + n] = doc.max_idf          # 數字最重要
    return out


def _covered(doc: "Doc", units: set, sal: dict) -> set:
    text = "".join(doc.norm[k] for k in units)
    nums = numbers(text)
    return {w for w in sal if (w[1:] in nums if w.startswith("#") else w in text)}


def completeness(doc: "Doc", units: set, loc_norm: str) -> float:
    sal = _salient(doc, loc_norm)
    if not sal:
        return 1.0
    cov = _covered(doc, units, sal)
    return sum(sal[w] for w in cov) / sum(sal.values())


def expand(doc: Doc, matched: set, cfg: dict):
    """補必要段落（不連鎖擴張）：
    - 長項目被按句號切開的續句；
    - 子項 → 上一層的引言（只當前後文，不再把引言底下所有兄弟項目都帶進來）；
    - 直接選到的引言 → 底下的子項（子項不超過 max_children 才全帶，否則交給補齊檢查挑）；
    - 緊接的「但」書；
    - 表格的行 → 表格後面緊接的「註」。
    回傳新的段落編號集合。"""
    units = doc.units
    out = set(matched)
    for i in list(matched):
        it = units[i]["item"]
        out |= {k for k, u in enumerate(units) if u["item"] == it}
    base = set(out)
    for i in sorted(base):
        lv = units[i]["level"]
        if lv is not None and lv > 0:
            for k in range(i - 1, max(-1, i - 25), -1):
                lk = units[k]["level"]
                if lk is not None and lk < lv:
                    if LEAD_IN.search(units[k]["text"]) or len(units[k]["text"]) <= 40:
                        out.add(k)
                    break
                if lk is None and not units[k]["cont"] and not units[k]["table"] \
                        and LEAD_IN.search(units[k]["text"]):
                    out.add(k)
                    break
        if i in matched and LEAD_IN.search(units[i]["text"]):
            kids = _children(doc, i)
            if len(kids) <= cfg["max_children"]:
                out |= set(kids)
        j = i + 1
        while j < len(units) and units[j]["level"] is None and PROVISO.match(units[j]["text"]):
            out.add(j)
            j += 1
        if units[i]["table"]:
            # 表格的行 → 帶上表頭（表格第一行）和表格前面的「依下表…：」引言
            st = i
            while st - 1 >= 0 and units[st - 1]["table"]:
                st -= 1
            out.add(st)
            if st - 1 >= 0 and LEAD_IN.search(units[st - 1]["text"]):
                out.add(st - 1)
            j = i + 1
            while j < len(units) and units[j]["table"] and not units[j]["note"]:
                j += 1
            while j < len(units) and units[j]["note"]:
                out.add(j)
                j += 1
    return out


def _children(doc: "Doc", i: int) -> list[int]:
    units = doc.units
    base = units[i]["level"]
    kids, first = [], None
    for k in range(i + 1, len(units)):
        lk = units[k]["level"]
        if lk is not None and lk <= 0:
            break
        if lk is not None and (base is None or lk > base):
            if first is None:
                first = lk
            elif lk < first:
                break
            kids.append(k)
        elif lk is not None:
            break
        elif units[k]["cont"] or units[k]["table"] or units[k]["note"] or \
                (kids and PROVISO.match(units[k]["text"])):
            kids.append(k)
        else:
            break
    return kids


def complete(doc: "Doc", units: set, loc_norm: str, cfg: dict):
    """補齊檢查：定位器說到、而且原文這章也有的關鍵詞，選到的段落裡要有 min_complete 以上。
    不夠就往外找「最能補上缺的詞」的段落（可以不相鄰，例如借書和還書分在兩條），
    每次找到的段落也照 expand 補前後文。回傳（段落集合, 完整度, 補找了幾段）。"""
    sal = _salient(doc, loc_norm)
    if not sal:
        return units, 1.0, 0
    total = sum(sal.values())
    extra = 0
    while True:
        cov = _covered(doc, units, sal)
        score = sum(sal[w] for w in cov) / total
        missing = {w: sal[w] for w in sal if w not in cov}
        if score >= cfg["min_complete"] or extra >= cfg["max_extra"] or not missing:
            return units, score, extra
        best, best_gain = None, 0.0
        for k in range(len(doc.units)):
            if k in units:
                continue
            got = _covered(doc, {k}, missing)
            gain = sum(missing[w] for w in got)
            # 至少補上兩個缺的「詞」（不算數字）才算真的有關；只靠數字對上的段落常常是別的主題，
            # 只有緊鄰已選段落（前後 3 段內）的才可以只補數字
            words = [w for w in got if not w.startswith("#")]
            near = any(abs(k - u) <= 3 for u in units)
            if (len(words) >= 2 or (near and got)) and gain > best_gain:
                best, best_gain = k, gain
        if best is None:
            return units, score, extra
        units = expand(doc, units | {best}, cfg)
        extra += 1


def locate_one(doc: "Doc", text: str, cfg: dict):
    """一個定位器（或分句）→（選到的段落編號集合, 報表項目）。這一步只管「找對地方」，
    完整不完整交給 locate_fact 的逐分句檢查。"""
    best, second = best_window(doc, text, cfg)
    why = accept(best, second, cfg)
    ln = normalize(text)
    units = set(range(best["i"], best["j"])) if best else set()
    if why in (None, "number_mismatch"):
        units = expand(doc, units, cfg)
        if why == "number_mismatch":
            # 數字只能靠前後文（引言、子項、但書）補齊，不能從別段湊
            nums = numbers(ln)
            have = numbers("".join(doc.norm[k] for k in units))
            need = 1.0 if len(nums) <= 2 else 0.75
            if nums and len(nums & have) / len(nums) >= need:
                why = accept(dict(best, num=len(nums & have) / len(nums)), second, cfg)
    entry = {"status": why or "ok",
             "score": round(best["score"], 3) if best else None,
             "second": round(second["score"], 3) if second else None,
             "units": sorted(units) if why is None else ([best["i"], best["j"]] if best else None)}
    return (units if why is None else set()), entry


# ------------------------------------------------------------------ 2026-12-22.4：整條原文＋逐分句檢查
#
# Dot 用真手冊驗第三版：抽 20 段、主題全對，但 6 段漏了重要內容、程式卻判「完整」。共同原因有三個：
#   1. 完整度是「整條摘要的關鍵詞合起來 80%」：摘要一條常講 3～4 件事，漏掉其中一件（任期、還書、
#      四捨五入、申請管道）合計還是 80% 以上。→ 改成逐分句檢查，每一個分句都要在選到的原文裡找得到。
#   2. 只算「原文也有的稀有詞」：摘要換了說法（家長／法定代理人、口頭／言詞、非住宿生），那一句的詞
#      在原文裡找不到，就整句從分母消失，漏了也不扣分。常見詞（申訴、四捨五入）也不算。
#      → 每個分句都要有「自己的證據」（別的分句沒有的詞或數字）出現在選到的原文；整句都找不到證據的，
#      不能當作沒事，標成 needs_check（交給本機開源模型核對，07_check_coverage.py）。少數常見換句話說
#      （家長↔法定代理人）放在 SYNONYMS 裡。
#   3. 選的是「句子」：長條文被切開、PDF 在「；」「。」後斷行就變成兩段，只拿到前半。
#      → 選到某一段，就拿它所在的「整條」（例如「十、」到下一個「十一、」之間全部，含子項、但書、
#      斷行接下來的句子、表格、附註）。整條太長（超過 max_chars）才退到小一層的項目。
#
# 數字也要有「上下文」：分句裡的數字，要在同一條原文裡、而且那一條也有這個分句的詞，才算對上，
# 免得「任期一學年」的「1」靠別條的「高一」湊數。

SYNONYMS = [
    ("家長", "法定代理人", "監護人"),
    ("口頭", "言詞", "言語"),
    ("老師", "教師"),
    ("學校", "本校"),
    ("電子郵件", "電子信箱", "email", "e-mail"),
    ("處罰", "懲處", "懲罰"),
    ("住宿生", "住校生"),
    ("非住宿生", "通學生", "走讀生"),
    ("退件", "駁回"),
]
_LINK_CHARS = set("但而且若因")             # 連接詞：「但不」「而未」這種跨詞兩字組不當證據
_EXAMPLE = re.compile(r"[（(](?:例如|比如|像是|舉例)[^）)]*[）)]|(?:例如|比如|像是|舉例來說)[^，,。；;]*")


def fact_clauses(text: str) -> list[str]:
    """把一條摘要切成分句（；。，？！），括號裡的逗號不切；「例如…」是摘要自己舉的例子，不算。
    太短（少於 4 個字）的併到前一句。"""
    t = _EXAMPLE.sub("", text or "")
    depth, buf, parts = 0, "", []
    for ch in t:
        if ch in "（(":
            depth += 1
        elif ch in "）)":
            depth = max(0, depth - 1)
        if depth == 0 and ch in "；;。，,？?！!":
            parts.append(buf)
            buf = ""
        else:
            buf += ch
    parts.append(buf)
    out = []
    for p in parts:
        p = p.strip()
        if not p:
            continue
        if len(content_chars(normalize(p))) < 4 and out:
            out[-1] += "，" + p
        else:
            out.append(p)
    if out and len(content_chars(normalize(out[0]))) < 4 and len(out) > 1:
        out[1] = out[0] + "，" + out[1]
        out = out[1:]
    return out


def _groups(doc: "Doc", clause: str) -> dict:
    """分句的證據：{組名: (替代寫法們, 權重)}。組＝一個兩字詞，或一組同義詞；權重＝原文裡的稀有度。
    原文這章完全沒有的組不列入（但會記在 absent）。數字另外列在 nums。"""
    cn = normalize(clause)
    groups, absent = {}, set()
    used = set()
    for syn in SYNONYMS:
        alts = [normalize(x) for x in syn]
        if any(a in cn for a in alts):
            w = max((doc.idf_b.get(a[:2], 0) if len(a) >= 2 else 0) for a in alts if any(a in u for u in doc.norm)) \
                if any(any(a in u for u in doc.norm) for a in alts) else 0
            key = "syn:" + alts[0]
            if w > 0:
                groups[key] = (alts, w)
            else:
                absent.add(key)
            for a in alts:
                if a in cn:
                    used |= bigrams(a)
    for b in bigrams(cn):
        if b in used or any(ch.isdigit() for ch in b) or set(b) & (FUNC_CHARS | _LINK_CHARS):
            continue
        if b in doc.idf_b:
            groups[b] = ([b], doc.idf_b[b])
        else:
            absent.add(b)
    rng = {}
    for a, b in re.findall(r"(\d+)(?:～|~|－|-|到|至)(\d+)", cn):
        rng.setdefault(b, set()).add(str(int(b) + 1))
    return {"groups": groups, "absent": absent, "nums": numbers(cn), "text": clause, "range_alt": rng}


def _block(doc: "Doc", a: int) -> list[int]:
    """第 a 段所在的那「一條」從 a 開始的範圍：a 加上後面所有更深層的項目、續句、表格、附註，
    到下一個同層或更上層的條列為止。a 本身沒有條列編號的，就只有自己。"""
    units = doc.units
    lv = units[a]["level"]
    if lv is None:
        return [a]
    out = [a]
    for k in range(a + 1, len(units)):
        lk = units[k]["level"]
        if lk is not None and lk <= lv:
            break
        out.append(k)
    return out


def item_block(doc: "Doc", a: int) -> list[int]:
    """整條模式用的「一條」：和 _block 一樣，但遇到不屬於這一項的表格就停。
    表格前一段（在這一項裡面）不是「…如下表：」這種引言，表格就屬於上一層，不接在這一項後面
    （Dot 2026-12-22：第 13 章服儀表格的裙裝列被接到「外套」子項下面）。
    最上層的項目（沒有祖先）照舊整條都拿，表格本來就在這一條裡。"""
    blk = _block(doc, a)
    if doc.units[a]["level"] is None:
        return blk
    out = []
    for k in blk:
        if k == a:
            out.append(k)
            continue
        if rowlike(doc, k) and k - 1 >= 0 and not rowlike(doc, k - 1) \
                and not (LEAD_IN.search(doc.units[k - 1]["text"]) and "表" in doc.units[k - 1]["text"]):
            break                         # 前一段要是「…如下表：」才算表格的主人；「（二）外套：」不算
        if k != a and (title_line(doc, k) or (doc.units[k]["level"] is None
                                               and FIGURE_WORDS.search(doc.units[k]["text"]))):
            break                         # 2026-12-22.7：小標題、圖或附表說明 → 後面不再算這一條的
        out.append(k)
    return out


def rowlike(doc: "Doc", k: int) -> bool:
    """像表格的一列：切段時認出的表格行，或沒有編號、沒有句子標點的短行（PDF 有時把欄位間的空白縮成一格）。"""
    u = doc.units[k]
    if u["table"]:
        return True
    return u["level"] is None and not u["note"] and _ROWISH(u["text"])


_HISTORY = re.compile(
    r"(?:中華民國|民國)?\s*[0-9〇○零一二三四五六七八九十百]{2,5}\s*年\s*[0-9〇○零一二三四五六七八九十]{1,3}\s*月"
    r"(?:\s*[0-9〇○零一二三四五六七八九十]{1,3}\s*日)?[^。；，\n]{0,40}?"
    r"(?:通過|修正|修訂|訂定|核定|核備|公布|公告|發布|頒布|施行|實施|會議)[^。；，\n]{0,12}")


def is_history(text: str) -> bool:
    """這一段是不是只有修訂紀錄（「中華民國九十三年六月二十一日校務會議通過」「九十八年一月五日修正」）。
    拿掉所有修訂紀錄以後，剩下的字（不算標點、空白、「第○次」）少於 8 個才算。
    「本辦法經校務會議通過後實施」這種沒有日期的施行條文不算修訂紀錄。
    剩下的只是章名（沒有標點、20 字以內）也算：PDF 常把章名和修訂紀錄接成一行。"""
    t = text or ""
    if not _HISTORY.search(t):
        return False
    rest = _HISTORY.sub("", t)
    if re.search(r"[，。；：:]", re.sub(r"[（(][^）)]*[）)]", "", rest)):
        return False                      # 還有句子（規定），不是只有修訂紀錄
    rest = re.sub(r"第[0-9一二三四五六七八九十]+次|[\s、（）()\-－—]", "", rest)
    # 剩下的只有幾個字，或只是章名（PDF 會把章名和修訂紀錄接成一行）
    return len(rest) < 8 or (len(rest) <= 20 and len(rest) * 2 <= len(t))


# ------------------------------------------------------------------ 2026-12-22.6：保守排除
# Dot 用真手冊驗第五版：第五版的表格和修訂紀錄修法在真手冊上沒生效（真 PDF 抽出來的樣子和假資料不同：
# 「（二）外套：」這種子項也以冒號結尾、被當成表格引言；修訂紀錄的日期寫法不一樣；表格列裡有標點、
# 「同上」）。Dot 建議：讀不確定的表格、修訂紀錄、沒有上下文的段落整段不用，寧可少學也不要學錯。

_DATE = (r"(?:(?:中華)?民國)?\s*[0-9０-９〇○零一二三四五六七八九十百]{2,5}\s*"
         r"(?:年\s*[0-9０-９〇○零一二三四五六七八九十]{1,3}\s*月(?:\s*[0-9０-９〇○零一二三四五六七八九十]{1,3}\s*日)?"
         r"|[./．\-－][0-9０-９]{1,2}[./．\-－][0-9０-９]{1,2})")
_HIST_VERB = r"(?:通過|修正|修訂|訂定|核定|核備|公布|公告|發布|頒布|施行|實施|會議|增訂|廢止)"
_HISTORY_ANY = re.compile(_DATE + r"[^。；\n]{0,40}?" + _HIST_VERB)


def has_history(text: str) -> bool:
    """有沒有「日期＋通過／修正／實施…」這種修訂紀錄（不管旁邊還有什麼）。整條模式遇到就整段不用。"""
    return bool(_HISTORY_ANY.search(text or ""))


TABLE_WORDS = re.compile(r"同上|仝上|〃|附表|下表|上表|如表|列表|表列|欄")
REF_START = re.compile(r"^(?:原文：)?(?:但|惟|前項|前條|前款|前開|同上|上述|如上|依上|依前|其他|另)")


def table_signals(text: str) -> bool:
    """看起來有表格（或提到表格）：表格字眼、一行裡有兩個以上「中文 空白 中文」的欄位間隔。"""
    if TABLE_WORDS.search(text or ""):
        return True
    return any(len(re.findall(r"[\u4e00-\u9fff0-9）)](?= +[\u4e00-\u9fff0-9（(])", _ENUM_HEAD.sub("", ln, count=1))) >= 2
               and "。" not in ln for ln in (text or "").splitlines())


def table_certain(doc: "Doc", ks: list[int]) -> bool:
    """一串表格行讀得確不確定：要有表頭（第一列）、每一列的欄數和表頭一樣、沒有「同上」、
    列和列之間沒有夾別的句子。不確定就整段不用。"""
    rows = [k for k in ks if rowlike(doc, k)]
    if len(rows) < 2:
        return False
    if rows != list(range(rows[0], rows[-1] + 1)):
        return False                      # 表格中間夾了別的段落
    def cols(k):
        return len(re.split(r"\s+", doc.units[k]["text"].strip()))
    n = cols(rows[0])
    if n < 2 or any(cols(k) != n for k in rows[1:]):
        return False
    if any(re.search(r"同上|仝上|〃", doc.units[k]["text"]) for k in rows):
        return False
    return True


FIGURE_WORDS = re.compile(r"附表|下表|如表|上表|下圖|如圖|圖示|附圖|示意圖|流程圖|樣式圖|格式如|示範圖|圖樣|圖式")
# 有編號的「表格標題」（Dot：第 35 章「一、向學類指數表」底下是表格的附註和殘列，不是條文）
TABLE_TITLE = re.compile(r"指數表|一覽表|對照表|統計表|計分表|換算表|配分表|評分表|核算表|積分表")


def title_line(doc: "Doc", k: int) -> bool:
    """像小標題的行：沒有編號、不是註、不是表格列、20 字以內、沒有句子標點（例如「學生制服樣式」）。"""
    u = doc.units[k]
    return (u["level"] is None and not u["note"] and not rowlike(doc, k) and len(u["text"]) <= 20
            and not re.search(r"[，。；：:、！？]", u["text"]))


def breaker(doc: "Doc", k: int) -> bool:
    """會把上下文切斷的東西：小標題、圖或附表的說明、表格列、註。跨過它，後面的項目就不一定屬於前面那一條。"""
    u = doc.units[k]
    return u["level"] is None and (title_line(doc, k) or rowlike(doc, k) or u["note"]
                                   or bool(FIGURE_WORDS.search(u["text"])))


def chain_ok(doc: "Doc", i: int) -> bool:
    """第 i 段和它每一個祖先之間，沒有被小標題、圖表、註隔開（2026-12-22.7，Dot：第 13 章胸襟刺繡條款
    隔著一張圖被接到「服儀變更證明」那一條下面）。"""
    # 表格列或表下的註：從整串表格的第一列往上看（同一張表的其他列不算隔開）
    start = i
    if rowlike(doc, i) or doc.units[i]["note"]:
        while start - 1 >= 0 and (rowlike(doc, start - 1) or doc.units[start - 1]["note"]):
            start -= 1
    for a in _ancestors(doc, i):
        if (doc.units[a]["level"] or 0) < 0:
            continue
        if any(breaker(doc, k) for k in range(a + 1, start)):
            return False
    return True


def article_roots(doc: "Doc", units) -> set:
    """選到的段落各屬於哪一「條」（最上層、層級 0 以上的祖先）。沒有編號也沒有祖先的段落不算。"""
    roots = set()
    for k in units:
        chain = [k] + _ancestors(doc, k)
        top = [a for a in chain if doc.units[a]["level"] is not None and doc.units[a]["level"] >= 0]
        # 「壹、貳、」大項也要一樣（Dot 標準：不同上層標題要分開；例：參 的「八、」和 肆 的整句不能混在一起）。
        # 大項是把整章切成一段一段，所以往前找最近的大項就是它所屬的大項
        sec = next((a for a in range(k, -1, -1)
                    if doc.units[a]["level"] is not None and doc.units[a]["level"] < 0), None)
        if top or sec is not None:
            roots.add((top[-1] if top else None, sec))
    return roots


def figure_zone(doc: "Doc") -> set:
    """圖表區（2026-12-22.7，看真手冊第 13 章找到的）：PDF 裡的圖樣、示範圖、多欄說明表抽出來是一堆零碎的
    說明文字和數字（「冬季外套－」「5 1 0999」「(入學年)」），夾在條文中間。從第一個「表格列／小標題／圖或附表說明」
    開始（不算有「…如下表：」引言、讀得確定的表格），到下一個和它上層同級或更上層的編號項目為止，整區都不用。
    章首（第一個編號項目之前：章名、修訂紀錄）另外處理，不算圖表區。"""
    if getattr(doc, "_zone", None) is not None:
        return doc._zone
    units = doc.units
    first = next((k for k, u in enumerate(units) if u["level"] is not None), len(units))
    z, end_level, k = set(), None, first + 1
    while k < len(units):
        u = units[k]
        if end_level is not None:
            if u["level"] is not None and u["level"] <= end_level:
                end_level = None
                continue
            z.add(k)
            k += 1
            continue
        if u["level"] is not None and TABLE_TITLE.search(u["text"]):
            blk = _block(doc, k)               # 表格標題那一項整塊（含底下的編號附註）都不用
            z |= set(blk)
            k = blk[-1] + 1
            continue
        if u["level"] is None and (rowlike(doc, k) or title_line(doc, k) or FIGURE_WORDS.search(u["text"])):
            if rowlike(doc, k):
                a, b = k, k
                while b + 1 < len(units) and rowlike(doc, b + 1):
                    b += 1
                if table_run_ok(doc, list(range(a, b + 1))):
                    k = b + 1
                    continue
            anc = _ancestors(doc, k)
            end_level = min((units[x]["level"] for x in anc), default=0)
            end_level = min(end_level, 0)
            z.add(k)
        k += 1
    doc._zone = z
    return z


def add_ancestor_heads(doc: "Doc", units: set) -> tuple[set, str | None]:
    """選到的每一段都帶上它所有的上層標題（「第六條…：」「（一）…類：」）；「壹、」這種大項不算。
    上層標題太長（超過 150 字）回傳 no_context；和上層之間被小標題、圖表、註隔開回傳 context_uncertain。"""
    out = set(units)
    for k in sorted(units):
        if not chain_ok(doc, k):
            return out, "context_uncertain"
        for a_ in _ancestors(doc, k):
            if (doc.units[a_]["level"] or 0) < 0 or a_ in out:
                continue
            if len(doc.units[a_]["text"]) > 150:
                return out, "no_context"
            out.add(a_)
        lead = list_lead(doc, k)
        if lead is not None and lead not in out:
            if len(doc.units[lead]["text"]) > 150:
                return out, "no_context"
            out.add(lead)
    return out, None


_INTRO = re.compile(r"下列|如下|左列|以下")


def list_lead(doc: "Doc", k: int) -> int | None:
    """第 k 段所在的最上層清單（「一、二、三、…」）前面那句「除下列…外」「…如下：」引言。
    2026-12-22.7（真手冊第 19 章）：「三、持有…證明，須利用午休外出之同學。」單獨拿出來看不懂，
    要帶上「參、實施規定：」底下那句說明「下列同學可以離開教室」的引言。只認明白在介紹清單的句子。"""
    units = doc.units
    chain = [k] + _ancestors(doc, k)
    tops = [a for a in chain if units[a]["level"] is not None and units[a]["level"] >= 0]
    if not tops:
        return None
    top = tops[-1]
    j = top - 1
    while j >= 0:
        u = units[j]
        if u["level"] is not None and u["level"] >= 0:
            j -= 1
            continue
        if u["level"] is None and any((units[a]["level"] or 0) >= 0 for a in _ancestors(doc, j)
                                      if units[a]["level"] is not None):
            j -= 1
            continue
        break
    if j < 0 or j != top - 1 and not chain_ok(doc, top):
        return None
    t = units[j]["text"]
    if units[j]["note"] or rowlike(doc, j):
        return None
    if LEAD_IN.search(t) or _INTRO.search(t):
        return j
    return None


def table_run_ok(doc: "Doc", run: list[int]) -> bool:
    """一整串表格列（在原文裡連續的）能不能用：
    1. table_certain（有表頭、欄數一致、沒有「同上」）；
    2. 前面要有主人：前一段是「…：」「…如下」這種引言，或是章名（沒有標點的短標題）；
       跟在一般句子或沒有冒號的子項（「（一）外套：冬季得穿外套。」）後面的表格，不知道是誰的 → 不用；
    3. 同一條裡沒有被別的段落隔開的另一串表格列（表頭和列分家，Dot：第 13 章表頭 :25 和 :27 分開）。"""
    if not run or not table_certain(doc, run):
        return False
    p = run[0] - 1
    if p >= 0:
        pt = doc.units[p]["text"]
        title = doc.units[p]["level"] is None and len(pt) <= 20 and not re.search(r"[，。；：、]", pt)
        if not (LEAD_IN.search(pt) or title):
            return False
    anc = _ancestors(doc, run[0])
    root = anc[-1] if anc else None
    scope = _block(doc, root) if root is not None else range(len(doc.units))
    others = [k for k in scope if rowlike(doc, k) and k not in run]
    if root is not None and others:
        return False
    if root is None and any(abs(k - run[0]) <= 3 or abs(k - run[-1]) <= 3 for k in others):
        return False
    return True


def _ancestors(doc: "Doc", i: int) -> list[int]:
    """第 i 段往上的條列祖先（近的在前）。沒有編號的段落，祖先是它前面最近的條列項目。"""
    units = doc.units
    chain, cur = [], units[i]["level"]
    for k in range(i - 1, -1, -1):
        lk = units[k]["level"]
        if lk is None:
            continue
        if cur is None or lk < cur:
            chain.append(k)
            cur = lk
            if lk <= 0:
                break
    return chain


def whole_items(doc: "Doc", units: set, max_chars: int) -> tuple[set, str]:
    """把選到的段落換成它們所在的整條。先試最上層的整條；總長超過 max_chars 就逐層往下退。
    回傳（段落集合, 拿到哪一層：article／sub／item／as_selected）。"""
    if not units:
        return units, "as_selected"
    # 「壹、」「第一章」這種大項（層級 -1）不往上爬：選句模式只拿到「條」為止（2026-12-22.6）
    chains = {i: [i] + [a for a in _ancestors(doc, i) if (doc.units[a]["level"] or 0) >= 0] for i in units}
    depth = max(len(c) for c in chains.values())
    for d in range(depth - 1, -1, -1):          # d 越大越上層
        out = set()
        for i, chain in chains.items():
            root = chain[min(d, len(chain) - 1)]
            out |= set(_block(doc, root))
            if root != i:
                out.add(i)
        out |= units
        size = sum(len(doc.units[k]["text"]) for k in out)
        if size <= max_chars:
            name = "article" if d == depth - 1 else ("item" if d == 0 else "sub")
            return out, name
    return units, "as_selected"


def _root(doc: "Doc", i: int) -> int:
    anc = _ancestors(doc, i)
    return anc[-1] if anc else i


def _blocks_text(doc: "Doc", units: set) -> list[str]:
    """選到的段落，按「整條」分組後的文字（數字要和分句的詞在同一條裡才算）。"""
    groups, seen = [], set()
    for i in sorted(units):
        if i in seen:
            continue
        anc = _ancestors(doc, i)
        root = anc[-1] if anc else i
        blk = [k for k in _block(doc, root) if k in units] or [i]
        if i not in blk:
            blk = [i]
        seen |= set(blk)
        groups.append("".join(doc.norm[k] for k in blk))
    return groups


def clause_status(doc: "Doc", units: set, ev: dict, own: set, cfg: dict) -> str:
    """一個分句在選到的原文裡：covered／missing／unverifiable（整句在原文這章都找不到證據）。"""
    groups, nums = ev["groups"], ev["nums"]
    # 自己的證據要「這章裡不算到處都有」的詞（出現在不到一半段落），到處都有的詞（申訴、學生）證明不了什麼
    half = math.log((doc.n + 1) / (0.5 * doc.n + 0.5))
    own_groups = {g for g in groups if g in own and groups[g][1] >= half}
    own_nums = {n for n in nums if "#" + n in own}
    if not own_groups and not own_nums:
        return "unverifiable"
    # 分句的詞大多在這章根本沒出現（摘要換了說法，或講的是別章的事）→ 字面上證明不了
    n_abs = len(ev.get("absent", ()))
    if groups and len(groups) / (len(groups) + n_abs) < cfg["min_vocab_clause"] and not own_nums:
        return "unverifiable"
    blocks = _blocks_text(doc, units)
    text = "".join(blocks)

    def has(g):
        return any(a in text for a in groups[g][0])
    total = sum(w for _a, w in groups.values()) or 1.0
    got = sum(w for g, (_a, w) in groups.items() if has(g))
    # 數字：要在同一條原文裡、那一條也有這個分句的詞才算。兩個以下要全部對上；三個以上至少 3/4。
    # 摘要把「二日以上未滿五日」寫成「2～4 天」：範圍的上限 b 在原文寫成「未滿 b+1」也算對上
    def num_ok(n):
        alts = {n} | ev.get("range_alt", {}).get(n, set())
        return any(alts & numbers(b) and (not groups or any(any(a in b for a in groups[g][0]) for g in groups))
                   for b in blocks)
    hit = sum(1 for n in nums if num_ok(n))
    if nums and hit < (len(nums) if len(nums) <= 2 else math.ceil(0.75 * len(nums))):
        return "missing"
    # 自己的證據：別的分句沒有的詞，照稀有度加權要有 own_min 以上出現（不能只對上一個就算）
    # （兩字詞和單字各半：摘要的兩字組常常跨詞，像「每學期」的「每學」、「該科學期」的「科學」）
    if own_groups:
        ow = sum(groups[g][1] for g in own_groups)
        bi_own = sum(groups[g][1] for g in own_groups if has(g)) / ow
        def alt_of(g):                      # 同義詞組：用原文裡出現的那個寫法算字
            return next((a for a in groups[g][0] if a in text), groups[g][0][0])
        oc = {c for g in own_groups for c in alt_of(g) if c in doc.idf_c and c not in FUNC_CHARS}
        oct_ = sum(doc.idf_c[c] for c in oc)
        ch_own = sum(doc.idf_c[c] for c in oc if c in text) / oct_ if oct_ else bi_own
        if 0.5 * bi_own + 0.5 * ch_own < cfg["own_min"]:
            return "missing"
    elif not (own_nums and all(num_ok(n) for n in own_nums)):
        return "missing"
    # 用詞覆蓋率：兩字詞（照稀有度加權）和單字（照稀有度加權）各半。只看兩字詞會被摘要的說法
    # 帶偏（「學期成績」對上「學期學業成績」少了「期成」，「該科學期」多出假詞「科學」）
    cc = [c for c in content_chars(normalize(ev.get("text", ""))) if c in doc.idf_c]
    ctot = sum(doc.idf_c[c] for c in cc)
    cgot = sum(doc.idf_c[c] for c in cc if c in text)
    cov = 0.5 * (got / total if groups else 1.0) + 0.5 * (cgot / ctot if ctot else 1.0)
    if (groups or cc) and cov < cfg["clause_min"]:
        return "missing"
    return "covered"


def _candidate_blocks(doc: "Doc", max_chars: int) -> list[list[int]]:
    """補找用的候選：每一個條列項目的整條（太長就只取項目本身），和沒有編號的單段。"""
    out = []
    for i, u in enumerate(doc.units):
        blk = _block(doc, i)
        if sum(len(doc.units[k]["text"]) for k in blk) > max_chars:
            blk = [i]
        out.append(blk)
    return out


def locate_fact(doc: "Doc", text: str, cfg: dict | None = None):
    """一條資訊條 → （原文段落列表 or None, 報表項目）。
    1. 找地方：整句找；整句不行就拆「；」「。」分句，每個分句都要找得到。
    2. 拿整條：選到的段落換成所在的整條（含子項、但書、斷行後的句子、表格、附註）。
    3. 逐分句檢查：摘要切成分句，每個分句都要有自己的證據出現在選到的原文；缺的就到同一章找
       「最能補上這一句」的整條加進來（最多 max_extra 次，優先找靠近已選段落的）。
    結果：ok（每句都對上）、needs_check（有的分句換了說法、原文找不到字面證據，要本機開源模型核對）、
    partial（有分句確定沒找到）、too_long、或找地方時的拒絕原因。"""
    cfg = {**DEFAULTS, **(cfg or {})}
    text = _EXAMPLE.sub("", text or "")        # 摘要自己舉的例子（例如考 80 分記 70 分）不拿來找
    units, entry = locate_one(doc, text, cfg)
    if entry["status"] != "ok":
        # 整句找不到就拆開找：先按「；」「。」拆，拆不開再按分句拆。只要有一部分確定找到，
        # 就先拿那一部分；其他部分交給下面的逐分句檢查去補或判「找不全」。
        parts = [p for p in re.split(r"[；;。]|——", text) if len(re.sub(r"\W", "", p)) >= 8]
        if len(parts) < 2:
            parts = [p for p in fact_clauses(text) if len(re.sub(r"\W", "", p)) >= 6]
        if len(parts) >= 2:
            all_units, sub = set(), []
            for ptxt in parts:
                u2, e2 = locate_one(doc, ptxt, cfg)
                sub.append(e2["status"])
                all_units |= u2
            if 2 * sum(x == "ok" for x in sub) >= len(sub):      # 至少一半的部分確定找到
                units, entry = all_units, dict(entry, status="ok", split=len(parts), split_status=sub)
            else:
                entry = dict(entry, split_status=sub)
    if entry["status"] != "ok":
        return None, entry
    units, whole = whole_items(doc, units, cfg["max_chars"])
    clauses = fact_clauses(text)
    evs = [_groups(doc, c) for c in clauses]
    owns = []
    for i, ev in enumerate(evs):
        others = set()
        for j, e2 in enumerate(evs):
            if j != i:
                others |= set(e2["groups"]) | {"#" + n for n in e2["nums"]}
        mine = set(ev["groups"]) | {"#" + n for n in ev["nums"]}
        owns.append(mine - others)          # 沒有自己的證據（全是和別句共用的詞）→ 這句沒辦法單獨確認
    extra, cands = 0, None
    while True:
        st = [clause_status(doc, units, ev, own, cfg) for ev, own in zip(evs, owns)]
        missing = [k for k, s in enumerate(st) if s == "missing"]
        if not missing or extra >= cfg["max_extra"]:
            break
        if cands is None:
            cands = _candidate_blocks(doc, cfg["max_chars"])
        best, best_key = None, None
        for blk in cands:
            if set(blk) <= units:
                continue
            trial = units | set(blk)
            # 補進來的這一條自己要有缺的那一句的「自己的詞」至少兩個（不能只靠零散的單字湊）
            btxt = "".join(doc.norm[k] for k in blk)
            fixed = sum(1 for k in missing
                        if sum(1 for g in owns[k] if not g.startswith("#") and g in evs[k]["groups"]
                               and any(a in btxt for a in evs[k]["groups"][g][0]))
                        >= min(2, sum(1 for g in owns[k] if g in evs[k]["groups"]))
                        and clause_status(doc, trial, evs[k], owns[k], cfg) == "covered")
            if not fixed:
                continue
            dist = min(abs(blk[0] - u) for u in units)
            key = (fixed, -dist, -len(blk))
            if best_key is None or key > best_key:
                best, best_key = blk, key
        if best is None:
            break
        units = units | set(best)
        units, whole2 = whole_items(doc, units, cfg["max_chars"])
        whole = whole2 if whole2 != "article" else whole
        extra += 1
    # 修剪：拆開找的時候，某一部分可能找到別的條；整條拿掉以後每個分句的結果都不變，就拿掉它
    pruned = 0
    for root in sorted({_root(doc, k) for k in units}, reverse=True):
        blk = {k for k in units if _root(doc, k) == root}
        rest = units - blk
        if rest and [clause_status(doc, rest, ev, own, cfg) for ev, own in zip(evs, owns)] == st:
            units = rest
            pruned += 1
    # 2026-12-22.6：選到表格的某一列，就拿整張表（表頭＋所有列＋表下的註），表格不只拿一半
    for k in sorted(units):
        if rowlike(doc, k):
            a = k
            while a - 1 >= 0 and rowlike(doc, a - 1):
                a -= 1
            b = k
            while b + 1 < len(doc.units) and rowlike(doc, b + 1):
                b += 1
            while b + 1 < len(doc.units) and doc.units[b + 1]["note"]:
                b += 1
            units = units | set(range(a, b + 1))
    # 2026-12-22.7（Dot：hb20-05 只留了子項，漏了「第六條…」和「（一）…類：」引言）：
    # 每一段的上層標題（引言）都要一起帶上；上層標題太長、或中間被小標題／圖表隔開，就不用。
    # 2026-12-22.7（Dot：hb39-02 第 4／5 條混在一起；選句要拒絕跨條混段）：選到的段落要在同一條裡
    # （在補上層標題和清單引言之前算；引言本身不算另一條）
    many = len(article_roots(doc, units)) > 1
    units, ctx_why = add_ancestor_heads(doc, units)
    if not ctx_why and many:
        ctx_why = "multi_article"
    if not ctx_why and units & figure_zone(doc):
        ctx_why = "figure_zone"
    n_cov = sum(1 for s in st if s == "covered")
    entry = dict(entry, clauses=len(clauses), clauses_covered=n_cov,
                 clauses_missing=[k for k, s in enumerate(st) if s == "missing"],
                 clauses_unverifiable=[k for k, s in enumerate(st) if s == "unverifiable"],
                 complete=round(n_cov / len(clauses), 3) if clauses else 1.0,
                 extra_units=extra, pruned=pruned, whole=whole, units=sorted(units))
    if entry["clauses_missing"]:
        return None, dict(entry, status="partial")
    if ctx_why:
        return None, dict(entry, status=ctx_why)
    # 整條摘要的詞，這章要有一定比例（別章的事常常整條都對不上，只靠一兩個字湊到）
    allg = _groups(doc, text)
    docnums = set().union(*(numbers(u) for u in doc.norm)) if doc.norm else set()
    hit_n = len(allg["nums"] & docnums)
    voc = (len(allg["groups"]) + hit_n) / max(1, len(allg["groups"]) + len(allg["absent"]) + len(allg["nums"]))
    entry["vocab"] = round(voc, 2)
    if voc < cfg["min_vocab"]:
        return None, dict(entry, status="unverifiable")
    nu = len(entry["clauses_unverifiable"])
    if nu and (nu > max(1, len(clauses) // 3) or n_cov == 0):
        return None, dict(entry, status="unverifiable")
    passages = [doc.units[k]["text"] for k in sorted(units)]
    if sum(len(p) for p in passages) > cfg["max_chars"]:
        return None, dict(entry, status="too_long")
    if entry["clauses_unverifiable"]:
        return passages, dict(entry, status="needs_check")
    return passages, entry


def locate_card(locators: list[tuple[str, str, str]], docs: dict, cfg: dict | None = None,
                total_refs: int | None = None):
    """card 模式：一張卡的全部資訊條都要 locate_fact 成功（涵蓋率 min_coverage）才輸出。
    locators: [(fact_id, doc_id, 摘要文字)]；docs: {doc_id: Doc}。報表只有 id、分數、原因。"""
    cfg = {**DEFAULTS, **(cfg or {})}
    report = {"locators": [], "reject": None}
    picked: dict[str, set] = {}
    for fid, did, text in locators:
        doc = docs.get(did)
        if doc is None:
            report["locators"].append({"fact": fid, "doc": did, "status": "no_doc"})
            continue
        passages, entry = locate_fact(doc, text, dict(cfg, max_chars=10 ** 9))
        entry.update({"fact": fid, "doc": did})
        report["locators"].append(entry)
        if passages is not None and entry["status"] == "ok":
            picked.setdefault(did, set()).update(entry["units"] if isinstance(entry["units"], list) else [])
    total = total_refs if total_refs is not None else len(locators)
    ok = sum(1 for e in report["locators"] if e["status"] == "ok")
    report["coverage"] = round(ok / total, 3) if total else 0.0
    report["located"], report["total"] = ok, total
    if all(e["status"] == "no_doc" for e in report["locators"]):
        report["reject"] = "no_official_source"
        return None, report
    if not picked:
        report["reject"] = "nothing_located"
        return None, report
    if report["coverage"] < cfg["min_coverage"]:
        report["reject"] = "coverage"
        return None, report
    passages = []
    for did, units in picked.items():
        passages += [docs[did].units[k]["text"] for k in sorted(units)]
    if sum(len(p) for p in passages) > cfg["max_chars"]:
        report["reject"] = "too_long"
        return None, report
    report["units_out"] = len(passages)
    return passages, report
