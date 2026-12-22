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
            "一旦", "一定", "萬一", "一經", "一再", "不一", "一面", "第一線")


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
        v = cn_to_int(m.group(0))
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
    (0, re.compile(r"^第[一二三四五六七八九十百0-9]+條")),
    (1, re.compile(r"^[一二三四五六七八九十]+、")),
    (2, re.compile(r"^[（(][一二三四五六七八九十]+[)）]")),
    (3, re.compile(r"^[0-9０-９]+[.、．]")),
    (4, re.compile(r"^[（(][0-9０-９]+[)）]")),
]
_ENUM_ANY = re.compile(r"(?:第[一二三四五六七八九十百0-9]+條|[一二三四五六七八九十]+、|[（(][一二三四五六七八九十0-9０-９]+[)）]|[0-9０-９]+[.、．](?!\d))")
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


def split_units(text: str, long_item: int = 220) -> list[dict]:
    """把一章原文切成「段落單位」：一個條列項目一段；太長的項目再按句號切，後面的句子標成同一項的續句。
    「註：」「備註」「※」開頭的行、看起來像表格的行（有時間、或欄位之間有空白）各自一段。
    PDF 斷行只去掉，字不改。回傳 [{"text","level","item","cont","note","table"}]。"""
    keep = rf"(?:{_ENUM_ANY.pattern}|註|附註|備註|說明[：:]|※|＊)"
    t = re.sub(rf"\n\s*(?={keep})", "\u2029", text)
    lines = t.split("\n")
    # 表格的行：有時間，或欄位之間有兩個以上空白 → 保留換行
    rebuilt = []
    for ln in lines:
        tableish = bool(TIME.search(ln)) or len(re.findall(r"\S\s{2,}\S", ln)) >= 1
        rebuilt.append(("\u2029" if tableish and rebuilt else "") + ln + ("\u2029" if tableish else ""))
    t = "\n".join(rebuilt)
    # 中文之間的 PDF 斷行去掉（只吃空白和 tab，不吃上面標的段落界線 \u2029）
    t = re.sub(r"(?<=[\u4e00-\u9fff，、（）「」0-9：])[ \t]*\n[ \t]*(?=[\u4e00-\u9fff，、（）「」0-9])", "", t)
    units, item = [], -1
    for block in re.split(r"[\u2029\n]+", t):
        raw = block
        block = re.sub(r"[ \t]+", " ", block).strip()
        if len(block) < 2:
            continue
        item += 1
        lv = enum_level(block)
        is_note = bool(NOTE.match(block))
        is_table = (bool(TIME.search(block)) or bool(re.search(r"\S\s{2,}\S", raw))) and "。" not in block
        sents = [block] if len(block) <= long_item or is_table else \
            [x.strip() for x in re.split(r"(?<=[。；！？])", block) if x.strip()]
        for k, s in enumerate(sents):
            units.append({"text": s, "level": lv if k == 0 else None, "item": item, "cont": k > 0,
                          "note": is_note and k == 0, "table": is_table})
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
    "min_complete": 0.80,    # 補齊檢查：定位器裡「原文也有的關鍵詞」要有這麼多比例出現在選到的段落
    "max_extra": 3,          # 補齊檢查最多再往外找幾段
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
        if lk == 0:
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
    """一個定位器（或分句）→（選到的段落編號集合, 報表項目）。只有「定位到而且補齊」才算 ok。"""
    best, second = best_window(doc, text, cfg)
    why = accept(best, second, cfg)
    ln = normalize(text)
    units = set(range(best["i"], best["j"])) if best else set()
    comp, extra = None, 0
    if why in (None, "number_mismatch"):
        units = expand(doc, units, cfg)
        if why == "number_mismatch":
            # 數字只能靠前後文（引言、子項、但書）補齊，不能從別段湊
            nums = numbers(ln)
            have = numbers("".join(doc.norm[k] for k in units))
            need = 1.0 if len(nums) <= 2 else 0.75
            if nums and len(nums & have) / len(nums) >= need:
                why = accept(dict(best, num=len(nums & have) / len(nums)), second, cfg)
        if why is None:
            units, comp, extra = complete(doc, units, ln, cfg)
            if comp < cfg["min_complete"]:
                why = "partial"
    entry = {"status": why or "ok",
             "score": round(best["score"], 3) if best else None,
             "second": round(second["score"], 3) if second else None,
             "complete": round(comp, 3) if comp is not None else None,
             "extra_units": extra,
             "units": sorted(units) if why is None else ([best["i"], best["j"]] if best else None)}
    return (units if why is None else set()), entry


def locate_fact(doc: "Doc", text: str, cfg: dict | None = None):
    """一條資訊條 → （原文段落列表 or None, 報表項目）。整句不行就拆分句，每個分句都要 ok。"""
    cfg = {**DEFAULTS, **(cfg or {})}
    units, entry = locate_one(doc, text, cfg)
    if entry["status"] != "ok":
        parts = [p for p in re.split(r"[；;。]|——", text) if len(re.sub(r"\W", "", p)) >= 8]
        if len(parts) >= 2:
            all_units, sub = set(), []
            for ptxt in parts:
                u2, e2 = locate_one(doc, ptxt, cfg)
                sub.append(e2["status"])
                all_units |= u2
            if all(x == "ok" for x in sub):
                comp = completeness(doc, all_units, normalize(text))
                if comp >= cfg["min_complete"]:
                    units, entry = all_units, dict(entry, status="ok", split=len(parts), complete=round(comp, 3),
                                                   units=sorted(all_units))
                else:
                    entry = dict(entry, split_status=sub, complete=round(comp, 3))
            else:
                entry = dict(entry, split_status=sub)
    if entry["status"] != "ok":
        return None, entry
    passages = [doc.units[k]["text"] for k in sorted(units)]
    if sum(len(p) for p in passages) > cfg["max_chars"]:
        return None, dict(entry, status="too_long")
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
        if passages is not None:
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
