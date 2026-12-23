#!/usr/bin/env python3
"""檢查改寫有沒有掉資料或多出資料。

老師模型的改寫要先過這關才能當訓練資料；學生模型的輸出也用同一套評測。
網站上真的要用學生模型時，也應該用同樣的檢查，沒過就退回卡片原文。

檢查項目：
  missing_numbers   原文的數字（電話、分機、日期、時間、金額、學分數……）改寫裡沒有
  extra_numbers     改寫裡出現原文沒有的數字
  missing_offices   原文提到的處室，改寫裡一個名字都沒有（全名或簡稱都算）
  extra_offices     改寫提到資料庫裡別的處室
  not_chinese       改寫幾乎沒有中文
  too_short / too_long  長度和原文差太多
  simplified        出現常見簡體字（2026-12-22.8 起算沒過）
  chatter           「好的，以下是…」「希望對你有幫助」這種客套話（2026-12-22.8）
  missing_quantity / invented_range / unbound_quantity / missing_clause / missing_condition /
  missing_actor / actor_swapped   忠實度檢查（2026-12-22.8，見 faithful_issues）
  invented_count    改寫說「有兩項／三種」，但原文沒寫這個數、也沒真的列出這麼多項（2026-12-22.9）
  missing_alternative  原文括號裡的另一種寫法（「塗改(鴉)」的塗鴉）改寫沒寫到（2026-12-23.10）
  exception_reversed  原文是「除…，方得」（只有這樣才可以），改寫卻用「除…外」（這些以外的才可以），方向可能反了（2026-12-23.12）
  citation_in_output  改寫寫了原文條文內容裡沒有的條號／款號（出處由程式附上，模型不能寫或改）（2026-12-23.13）
  label_in_output   改寫行首寫了「十五、」「(十四)」這種編號（出處由程式附上）（2026-12-23.13）
  missing_time      原文的時間點（學期末、月底、翌日、放學後…）改寫沒寫到（2026-12-23.11）
  behavior_changed  獎懲條文的行為描述有一小段整個不見或被換掉（「據為己有」被講成某一種去向）（2026-12-23.10）

CLI：
  python rewrite_check.py --db cysh.json --in out/teacher_pairs.jsonl [--input-field input --output-field output]
"""
from __future__ import annotations

import argparse
import json
import re
import sys
import unicodedata
from collections import Counter
from pathlib import Path

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE))
import lt_common as C  # noqa: E402

CN_DIGIT = {"零": 0, "〇": 0, "一": 1, "二": 2, "兩": 2, "三": 3, "四": 4, "五": 5,
            "六": 6, "七": 7, "八": 8, "九": 9}
NUM = re.compile(r"\d+(?:[-.:：/]\d+)*")
SIMPLIFIED = set("们这说时会问请发经还从为处级学务长场则专业东动当总觉报电话课"
                 "补违规项间罚记过习读书馆证应须个与对关门开医办达绩输计节转选举资优艺体卫组导师视费单类该还无么")
# 2026-12-22.8：老師模型的客套話（「好的，以下是…」「希望對你有幫助」）不能進訓練目標
CHATTER = re.compile(r"^(?:好的|當然|沒問題|以下是|以下為)|按照您|依照您的要求|改寫(?:如下|的版本)|希望(?:這|对|對).{0,8}(?:幫助|需求)|"
                     r"如果(?:您|你)?有(?:其他|任何)(?:問題|需求)|隨時(?:告訴|詢問)", re.M)


def norm(s: str) -> str:
    return unicodedata.normalize("NFKC", s or "")


def cn_small_to_int(tok: str):
    """一到九十九的中文數字轉阿拉伯數字（「兩週」「十二點」這類）。"""
    if not tok:
        return None
    if tok == "十":
        return 10
    if "十" in tok:
        a, _, b = tok.partition("十")
        tens = CN_DIGIT.get(a, 1) if a else 1
        ones = CN_DIGIT.get(b, 0) if b else 0
        if (a and a not in CN_DIGIT) or (b and b not in CN_DIGIT):
            return None
        return tens * 10 + ones
    if len(tok) == 1 and tok in CN_DIGIT:
        return CN_DIGIT[tok]
    return None


def number_set(text: str) -> set:
    t = norm(text)
    s = set()
    for m in NUM.finditer(t):
        tok = m.group(0).replace("：", ":")
        s.add(tok)
        for part in re.split(r"[-.:/]", tok):
            if part:
                s.add(part.lstrip("0") or "0")
    for m in re.finditer(r"[零〇一二兩三四五六七八九十]{1,3}", t):
        v = cn_small_to_int(m.group(0))
        if v is not None:
            s.add(str(v))
    # 電話號碼拿掉連字號也算同一個
    for m in re.finditer(r"\d{2,4}-\d{5,8}", t):
        s.add(m.group(0).replace("-", ""))
    return s


def strict_numbers(text: str) -> set:
    """原文裡「一定要保留」的數字：阿拉伯數字寫的那些（整串）。"""
    t = norm(text)
    return {m.group(0).replace("：", ":") for m in NUM.finditer(t)}


def office_names(db: dict) -> dict:
    out = {}
    for o in db.get("offices", []):
        out[o["id"]] = C.office_short_names(o)
    return out


def check(src: str, out: str, db: dict | None = None, card_offices: list | None = None) -> dict:
    src_n, out_n = norm(src), norm(out)
    issues = []
    out_nums = number_set(out_n)
    missing = []
    # 2026-12-22.8：條名行（「第1條 班級幹部成員」）和項目編號（「(二)」「1.」）的數字不用照抄；規定句裡的數字（含「第 31 點」）要
    need_txt = "\n".join(_rule_lines(src_n) + [l for l in src_n.splitlines() if l.startswith(("處室：", "處室:"))])
    for tok in sorted(strict_numbers(need_txt)):
        if tok in out_nums or tok.replace("-", "") in out_nums:
            continue
        parts = [p.lstrip("0") or "0" for p in re.split(r"[-.:/]", tok) if p]
        if len(parts) > 1 and all(p in out_nums for p in parts):
            continue
        missing.append(tok)
    if missing:
        issues.append(("missing_numbers", missing))
    src_nums = number_set(src_n)
    extra = [t for t in sorted(strict_numbers(out_n))
             if t not in src_nums and t.replace("-", "") not in src_nums
             and not all((p.lstrip("0") or "0") in src_nums for p in re.split(r"[-.:/]", t) if p)]
    # 「1. 2. 3.」這種步驟編號不算多出來的數字
    extra = [t for t in extra if not re.search(rf"(?m)^\s*{re.escape(t)}[.、)）]", out_n)]
    if extra:
        issues.append(("extra_numbers", extra))
    if db is not None:
        names = office_names(db)
        body = "\n".join(l for l in src_n.splitlines() if not l.startswith(("處室：", "處室:")))
        if card_offices:
            # 只要求答案本文裡提到的處室要留著；「處室：」那幾行是參考，可以不提
            miss_off = [oid for oid in card_offices
                        if oid in names and not any(n in out_n for n in names[oid])
                        and any(n in body for n in names[oid])]
            if miss_off:
                issues.append(("missing_offices", miss_off))
        mentioned_src = {oid for oid, ns in names.items() if any(n in src_n for n in ns)}
        extra_off = [oid for oid, ns in names.items()
                     if oid not in mentioned_src and any(len(n) >= 3 and n in out_n for n in ns)]
        if extra_off:
            issues.append(("extra_offices", extra_off))
    cjk = len(C.CJK.findall(out_n))
    if cjk < max(4, 0.3 * len(out_n)):
        issues.append(("not_chinese", cjk))
    body_len = len(re.sub(r"^.*?[：:]", "", src_n, flags=re.M))
    if len(out_n) < 0.25 * body_len:
        issues.append(("too_short", len(out_n)))
    if len(out_n) > 2.5 * body_len + 80:
        issues.append(("too_long", len(out_n)))
    issues.extend(faithful_issues(src, out))
    issues.extend(count_issues(src, out))
    issues.extend(scope_issues(src, out))
    issues.extend(time_issues(src, out))
    issues.extend(citation_issues(src, out))
    simp = sorted(ch for ch in set(out_n) if ch in SIMPLIFIED and ch not in src_n)
    if simp:
        issues.append(("simplified", simp))  # 2026-12-22.8 起簡體字算沒過（學生模型會學走）
    if CHATTER.search(out_n.strip()):
        issues.append(("chatter", CHATTER.search(out_n.strip()).group(0)))
    warn = []
    return {"ok": not issues, "check_version": CHECK_VERSION, "issues": [{"kind": k, "detail": d} for k, d in issues],
            "warnings": ({"simplified": sorted(warn)} if warn else {})}


# ---------------------------------------------------------------- 2026-12-22.8 忠實度檢查
# Dot 抽查老師改寫（第七版整條模式）：7 個過了程式檢查的 train 改寫有 2 個重大錯漏——
#   1. 補考規定的短版漏掉「命題範圍」和「事先持證明請假、經校長核准」這些必要條件；
#   2. 成績輸入期限的短版把四個事項各自的期限混成一個不存在的範圍，還把責任放錯人。
# 原本只看阿拉伯數字和處室名稱，抓不到中文數字、條件、例外、範圍和誰負責。下面幾項專門補這些，
# 寧可多退、不放過：看不出來就算沒保留。

CHECK_VERSION = "2026-12-23.13"

_CN_NUM = "零〇一二兩三四五六七八九十百"
# 數量的單位（長的放前面）。同義的單位算同一種。
_UNITS = ["上班日", "工作天", "工作日", "上課日", "個月", "星期", "小時", "分鐘", "學分", "公分",
          "日", "天", "週", "周", "月", "年", "節", "次", "人", "元", "倍", "名", "件", "張", "分", "歲", "頁"]
_UNIT_SYN = {"天": "日", "工作天": "工作日", "星期": "週", "周": "週", "個月": "月"}
_QTY = re.compile(rf"(\d+|[{_CN_NUM}]+)\s*(?:個)?\s*({'|'.join(_UNITS)})")
_PCT = re.compile(rf"百分之\s*(\d+|[{_CN_NUM}]+)|(\d+)\s*[%％]")
_RANGE = re.compile(rf"(\d+|[{_CN_NUM}]+)\s*(?:個)?\s*(?:{'|'.join(_UNITS)})?\s*(?:到|至|~|～|－|-|—)\s*"
                    rf"(\d+|[{_CN_NUM}]+)\s*(?:個)?\s*({'|'.join(_UNITS)})")
# 誰負責：原文提到的人或單位，改寫裡要在；同義寫法算同一個
_ACTORS = {
    "校長": r"校長", "教務處": r"教務處", "學務處": r"學務處|學生事務處", "總務處": r"總務處",
    "輔導室": r"輔導室|輔導處", "圖書館": r"圖書館", "教官室": r"教官室|教官", "生活輔導組": r"生活輔導組|生輔組",
    "註冊組": r"註冊組", "實研組": r"實研組", "訓育組": r"訓育組", "衛生組": r"衛生組", "體育組": r"體育組",
    "導師": r"導師", "任課教師": r"任課教師|任課老師|授課教師|授課老師|科任老師|任課的老師|(?<!導)老師|(?<!導)教師",
    "家長": r"家長|法定代理人|監護人", "舍監": r"舍監", "委員會": r"委員會", "監考人員": r"監考人員|監考老師|監考",
}
_ACTOR_SRC = {"任課教師": r"任課教師|任課老師|授課教師|科任老師", "家長": r"家長|法定代理人|監護人",
              "學務處": r"學務處|學生事務處", "生活輔導組": r"生活輔導組|生輔組", "監考人員": r"監考人員|監考老師"}
# 規定用語：原文有（左），改寫就要有右邊其中一個（提示裡也要求保留原詞）
_TERMS = [
    ("approval", r"核准|核可|簽准|同意", r"核准|核可|簽准|同意|批准|准許|允許"),
    ("in_advance", r"事先|事前|預先", r"事先|事前|預先|提前|之前|以前|前先"),
    ("proof", r"證明", r"證明"),
    ("leave", r"請假", r"請假|假單"),
    ("scope", r"範圍", r"範圍"),
    ("prohibit", r"不得|不可|禁止|嚴禁|不准", r"不得|不可|不能|禁止|嚴禁|不准|不行|不會|無法|沒辦法"),
    ("exception", r"除(?!了解|夕).{0,40}?外|除非", r"除|除非|只有|才|例外|否則|不然|以外"),
    ("only_if", r"方得|始得|方可|始可|才能|才可", r"才|方得|始得|方可|始可|必須|須|只有"),
    ("principle", r"為原則|原則上", r"原則"),
    ("limit", r"為限", r"為限|限|只能|最多|只有|僅|只"),
    ("forfeit", r"放棄", r"放棄"),
    ("no_notice", r"不再.{0,4}通知|不另.{0,2}通知", r"不再|不會再|不另|不另外|不會另外"),
    ("announce", r"公告|公布", r"公告|公布"),
    ("proviso", r"但", r"但|不過|可是|除非|例外|如果|若"),
]
_STOPCH = set("之的為於及與或者其此該等由應須得在將並以而各如")
_STOPBI = {"學生", "本校", "學校", "規定", "辦理", "相關", "可以", "需要", "應該"}
_ENUM_LINE = re.compile(r"^\s*(?:第[\d一二三四五六七八九十百]+[條章節款]|[壹貳參肆伍陸柒捌玖拾]+、|"
                        r"[一二三四五六七八九十百]+、|[（(]\s*[一二三四五六七八九十百\d]+\s*[)）]|\d+[、.．]|[a-zA-Z][.．])\s*")


def _cn_to_int(tok: str):
    if tok.isdigit():
        return int(tok)
    if any(c not in _CN_NUM for c in tok):
        return None
    if tok in ("零", "〇"):
        return 0
    total, cur = 0, 0
    for c in tok:
        if c in CN_DIGIT:
            cur = CN_DIGIT[c] if c not in ("零", "〇") else cur
        elif c == "十":
            total += (cur or 1) * 10
            cur = 0
        elif c == "百":
            total += (cur or 1) * 100
            cur = 0
    total += cur
    return total


def _qty_list(text: str):
    """[(值, 單位, 起點, 終點)]。「第一次」這種序數也收（值一樣就算保留）。"""
    out = []
    for m in _QTY.finditer(text):
        v = _cn_to_int(m.group(1))
        if v is None:
            continue
        u = _UNIT_SYN.get(m.group(2), m.group(2))
        out.append((v, u, m.start(), m.end()))
    for m in _PCT.finditer(text):
        v = _cn_to_int(m.group(1) or m.group(2))
        if v is not None:
            out.append((v, "%", m.start(), m.end()))
    return out


def _ranges(text: str):
    out = set()
    for m in _RANGE.finditer(text):
        a, b = _cn_to_int(m.group(1)), _cn_to_int(m.group(2))
        if a is not None and b is not None:
            out.add((a, b, _UNIT_SYN.get(m.group(3), m.group(3))))
    return out


def _rule_lines(src: str) -> list[str]:
    """原文拆成一句句規定：去掉「原文：」，去掉主題／處室行；條名、只有標題的行（短、沒有標點）不算。"""
    lines = []
    for ln in norm(src).splitlines():
        ln = ln.strip()
        if ln.startswith(("主題：", "處室：", "主題:", "處室:")):
            continue
        ln = re.sub(r"^(?:原文|資料|答案|補充)[：:]", "", ln).strip()
        if not ln:
            continue
        body = _ENUM_LINE.sub("", ln, count=1)
        if len(body) <= 20 and not re.search(r"[，。；：:、]", body):
            continue  # 條名／標題
        if len(body) <= 20 and re.fullmatch(r"[^，。；：:、,;]+[：:]", body):
            continue  # 2026-12-23.12：「實施要點：」「請假期限及規定：」這種只有冒號的小標題也不算規定（Dot：15:19、45:51、19:7 被誤退）
        if re.search(r"補充規定如下$|規定如下[：:]?$", body) and len(body) <= 20:
            continue
        lines.append(body)
    return lines


def _flat(text: str) -> str:
    """「重(補)修」→「重補修」：三個字以內的括號拿掉括號本身。"""
    return re.sub(r"[（(]([^）)]{1,3})[)）]", r"\1", text)


def _bigrams(text: str) -> set:
    """只在連續的中文字裡取兩字詞（不跨標點、空白、數字）；含數字字的不算。"""
    out = set()
    for seg in re.findall(r"[\u4e00-\u9fff]+", _flat(text)):
        for i in range(len(seg) - 1):
            g = seg[i:i + 2]
            if re.search(rf"[{_CN_NUM}]", g):
                continue
            out.add(g)
    return out


def _anchors(clauses: list[str]) -> list[set]:
    grams = [_bigrams(re.sub(_QTY, " ", c)) for c in clauses]
    out = []
    for i, g in enumerate(grams):
        others = set().union(*(grams[j] for j in range(len(grams)) if j != i)) if len(grams) > 1 else set()
        out.append({x for x in g - others if not (x[0] in _STOPCH or x[1] in _STOPCH) and x not in _STOPBI})
    return out


def _sentences(text: str) -> list[str]:
    return [s for s in re.split(r"[。；;！!？?\n]+", text) if s.strip()]


def _bound(sent: str, anchors: set, qty: tuple, others: set) -> bool:
    """這一句裡有沒有某個錨點和這個數量挨在一起：中間沒有「別句規定的」數量
    （others＝原文其他句的數量；同一句裡本來就有好幾個數量，例如「5 日以上至 7 日，週輔 1 次」）。"""
    qs = [(v, u, a, b) for v, u, a, b in _qty_list(sent)]
    hits = [(v, u, a, b) for v, u, a, b in qs if (v, u) == qty]
    if not hits:
        return False
    for an in anchors:
        for m in re.finditer(re.escape(an), sent):
            p = m.start()
            for _, _, a, b in hits:
                lo, hi = (p, a) if p < a else (b, p)
                between = [(v, u) for v, u, x, y in qs if x >= lo and y <= hi]
                if not any((v, u) != qty and (v, u) in others for v, u in between):  # noqa: E501
                    return True
    return False


def faithful_issues(src: str, out: str) -> list[tuple]:
    issues = []
    src_n, out_n = norm(src), norm(out)
    clauses = _rule_lines(src_n)
    body = "\n".join(clauses)
    out_flat = _flat(out_n)
    # 1. 中文數字寫的數量（「五個上班日」「兩次」「百分之三十」）也要留著
    src_q = {(v, u) for v, u, _, _ in _qty_list(body)}
    out_q = {(v, u) for v, u, _, _ in _qty_list(out_flat)}
    miss_q = sorted(f"{v}{u}" for v, u in src_q - out_q)
    if miss_q:
        issues.append(("missing_quantity", miss_q))
    # 2. 改寫自己湊出原文沒有的範圍（「二到五個上班日」）
    extra_r = sorted(f"{a}-{b}{u}" for a, b, u in _ranges(out_flat) - _ranges(body))
    if extra_r:
        issues.append(("invented_range", extra_r))
    # 3. 每個數量要跟原文那一句的事項接在一起（期中考五個上班日、期末考兩個上班日……）
    anc = _anchors(clauses)
    sents = _sentences(out_flat)
    unbound = []
    for c, an in zip(clauses, anc):
        qs = {(v, u) for v, u, _, _ in _qty_list(c)}
        if not qs or not an:
            continue
        others = src_q - qs
        for q in qs:
            if q not in out_q:
                continue  # 已經算 missing_quantity
            if not any(_bound(s, an, q, others) for s in sents):
                unbound.append(f"{q[0]}{q[1]}←{c[:12]}")
    if unbound:
        issues.append(("unbound_quantity", unbound))
    # 4. 每一句規定至少要留下它自己的一個關鍵詞（整句漏掉＝漏規定）
    miss_c = [c[:16] for c, an in zip(clauses, anc) if an and not any(a in out_flat for a in an)]
    if miss_c:
        issues.append(("missing_clause", miss_c))
    # 5. 規定用語：條件、例外、範圍、核准、事先、不得……原文有，改寫就要有
    miss_t = [k for k, s_re, o_re in _TERMS if re.search(s_re, body) and not re.search(o_re, out_flat)]
    if miss_t:
        issues.append(("missing_condition", miss_t))
    # 2026-12-23.12（Dot：02:35 short2）：原文「除特殊重大事故…經核准後，方得補考」是「只有這樣才可以」；
    # 改寫寫成「除…者外，方得…」就變成「這些人以外的才可以」，方向反了。原文沒有「除…外」，改寫就不能自己用「除…外」。
    exc = r"(?<![消排去解刪免革拆清廢剔扣切摒割])除(?!非|了解|夕)[^。；;！!？?\n]{0,60}?外"
    if re.search(exc, out_flat) and not re.search(exc, body):
        issues.append(("exception_reversed", re.search(exc, out_flat).group(0)[:20]))
    # 6. 誰負責：原文提到的人／單位要在；做某件事的人不能換成別人
    src_actors = [a for a in _ACTORS if re.search(_ACTOR_SRC.get(a, _ACTORS[a]), body)]
    miss_a = [a for a in src_actors if not re.search(_ACTORS[a], out_flat)]
    if miss_a:
        issues.append(("missing_actor", miss_a))
    subs = [s for c in clauses for s in re.split(r"[，,；;：:。!?！？]", c) if s.strip()]
    all_actor = "|".join(_ACTORS[a] for a in src_actors) or "(?!)"
    sub_anc = _anchors([re.sub(all_actor, "，", s) for s in subs])
    swapped = []
    for s, an in zip(subs, sub_anc):
        own = [a for a in src_actors if re.search(_ACTOR_SRC.get(a, _ACTORS[a]), s)]
        if len(own) != 1:
            continue
        a = own[0]
        an = {x for x in an if not re.search(_ACTORS[a], x)}
        for sent in sents:
            bare = re.sub(all_actor, "，", sent)
            if not any(x in bare for x in an):
                continue
            if re.search(_ACTORS[a], sent):
                continue
            wrong = [b for b in src_actors if b != a and re.search(_ACTORS[b], sent)]
            if wrong:
                swapped.append(f"{a}→{wrong[0]}")
    if swapped:
        issues.append(("actor_swapped", sorted(set(swapped))))
    return issues


# 2026-12-22.9（Dot rewrite-quality-20261222-count：article:cysh-handbook-115-14:154 friendly 改寫說「兩項」，原文只有一個事由）
# 改寫說「有幾項／幾種／幾類…」，數字要對得上：原文自己寫的數量（「下列二項」），或原文真的列出來的項目數。
# 條款序號（「第十四款」「(十四)」）不是數量。原文沒列出的項數不能自己說。
_COUNT = re.compile(rf"(?<![第\d{_CN_NUM}])(\d+|[{_CN_NUM}]+)\s*(?:個|大)?"
                    r"(項|種|類|款|條(?!例)|個?條件|種?情形|種?情況|個?步驟|個?重點|件事|大原則)")
_STYLE_RE = [
    ("paren_cn", r"[（(][一二三四五六七八九十]+[)）]"), ("paren_num", r"[（(]\d+[)）]"),
    ("cn_dun", r"[一二三四五六七八九十]+、"), ("num_dot", r"\d+[、.．]"), ("art", r"第[\d一二三四五六七八九十百]+[條款]"),
    ("big", r"[壹貳參肆伍陸柒捌玖拾]+、"), ("latin", r"[a-zA-Z][.．]"),
]


def _list_sizes(src: str) -> set:
    """原文真的列出的項目數：同一種編號連續出現幾個（遇到上一層的編號就重算）。"""
    sizes, first, runs = set(), {}, {}
    for ln in norm(src).splitlines():
        ln = re.sub(r"^(?:原文|資料|答案|補充)[：:]", "", ln.strip()).strip()
        st = next((k for k, r_ in _STYLE_RE if re.match(rf"\s*{r_}", ln)), None)
        if st is None:
            continue
        first.setdefault(st, len(first))
        for k in list(runs):  # 上一層（比較早出現的樣式）出現 → 下層重算
            if first[k] > first[st]:
                sizes.add(runs.pop(k))
        runs[st] = runs.get(st, 0) + 1
    sizes.update(runs.values())
    return sizes


def count_issues(src: str, out: str) -> list[tuple]:
    src_n, out_n = norm(src), norm(out)
    allowed = {1} | _list_sizes(src_n)
    for m in _COUNT.finditer(src_n):
        v = _cn_to_int(m.group(1))
        if v is not None and not re.search(r"第\s*$", src_n[:m.start()]):
            allowed.add(v)
    bad = []
    for m in _COUNT.finditer(out_n):
        v = _cn_to_int(m.group(1))
        if re.search(r"第\s*$", out_n[:m.start()]):
            continue  # 「第 10 條」（中間有空格）是條號，不是項數（2026-12-23.12）
        if v is not None and v not in allowed:
            bad.append(m.group(0))
    return [("invented_count", bad)] if bad else []


# 2026-12-23.10（Dot rewrite-quality-20261222-count 第九版小批：3 個意思改變）
# 1. 括號裡的另一種寫法被漏掉：「塗改(鴉)」＝塗改或塗鴉，改寫只寫塗改；
# 2. 違規／獎勵的行為被講窄：「據為己有」被改成某一種具體的去向。
# 獎懲、處分這種「做了什麼就怎樣」的條文，行為描述的每一小段都要留下自己的關鍵詞；括號裡的替代字要留下。
_PAREN_SKIP = {"含", "不含", "以上", "以下", "下同", "同上", "均同", "註", "附", "略"}
_PENAL = re.compile(r"記(?:小|大)?過|警告|嘉獎|記功|小功|大功|處分|懲處|懲罰|勒令|退宿|銷過|週輔|愛校服務|獎勵|獎懲")


def paren_alternatives(src: str) -> list[tuple]:
    """「塗改(鴉)點名簿」→ 要找的寫法 {塗鴉, 鴉點, 改鴉}；「附醫院（診所）」→ {診所}。"""
    out = []
    for m in re.finditer(r"([\u4e00-\u9fff]{1,3})[（(]([\u4e00-\u9fff]{1,2})[)）]([\u4e00-\u9fff]?)", norm(src)):
        a, y, b = m.group(1), m.group(2), m.group(3)
        if y in _PAREN_SKIP or re.fullmatch(rf"[{_CN_NUM}]+", y):
            continue
        if len(y) >= 2:
            cands = {y}
        else:
            cands = {a[-1] + y}
            if len(a) >= 2:
                cands.add(a[-2] + y)
            if b:
                cands.add(y + b)
        out.append((m.group(0), cands))
    return out


def scope_issues(src: str, out: str) -> list[tuple]:
    issues = []
    out_flat = _flat(norm(out))
    miss_p = [whole for whole, cands in paren_alternatives(src) if not any(c in out_flat for c in cands)]
    if miss_p:
        issues.append(("missing_alternative", miss_p))
    clauses = _rule_lines(norm(src))
    body = "\n".join(clauses)
    if not _PENAL.search(body):
        return issues
    narrowed = []
    for c in clauses:
        if _PENAL.search(c) and not c.rstrip("。").endswith("者"):
            continue  # 這是「有下列情形之一者，記警告」這種引言，不是行為描述
        # 行為描述切成小段（逗號、頓號、或、及），每一小段要留下至少一個自己的兩字詞
        c0 = re.sub(r"[（(][^）)]{0,12}[)）]", "", c)
        c0 = re.sub(r"(?:經勸導|經查證|情節(?:輕微|嚴重|重大)).*$", "", c0)
        for part in re.split(r"[，,、；;。]|或|及|與|並", c0):
            part = re.sub(r"者$", "", part.strip())
            grams = {g for g in _bigrams(part) if not (g[0] in _STOPCH or g[1] in _STOPCH) and g not in _STOPBI}
            if len(part) >= 3 and grams and not any(g in out_flat for g in grams):
                narrowed.append(part[:12])
    if narrowed:
        issues.append(("behavior_changed", narrowed))
    return issues


# 2026-12-23.11（Dot 第十版小批，02:15）：改寫漏了「學期末」這個時間點卻過關。
# 原文有的時間點，改寫要留下（可以用同義的說法）。長的先比，比過的字不再算第二次。
_TIMES = [
    (r"上、下學期|上下學期", r"上、下學期|上下學期|上學期.{0,8}下學期|每學期|每個學期|兩個學期"),
    (r"學期末|學期結束", r"學期末|學期結束|期末時|學期最後"),
    (r"學年末|學年結束", r"學年末|學年結束|學年最後"),
    (r"學期初|學期開始", r"學期初|學期開始|開學"),
    (r"學年初|學年開始", r"學年初|學年開始|新學年"),
    (r"開學", r"開學|學期初|學期開始"),
    (r"寒暑假", r"寒暑假|寒假.{0,6}暑假"), (r"寒假", r"寒假"), (r"暑假", r"暑假"),
    (r"月底", r"月底|每月最後|月末"), (r"月初", r"月初|每月一開始"),
    (r"每週", r"每週|每星期|每個星期|每周|(?:週|星期|禮拜)[一二三四五六日天]"), (r"每月", r"每月|每個月"), (r"每日|每天", r"每日|每天"),
    (r"翌日|次日|隔日", r"翌日|次日|隔日|隔天|第二天|後一天"),
    (r"當日|當天", r"當日|當天|那天|同一天|同天"),
    (r"前一日|前一天", r"前一日|前一天|前天"),
    (r"假日", r"假日"), (r"上班日", r"上班日|工作日"), (r"上課日", r"上課日|上課的日子"),
    (r"放學", r"放學"), (r"午休", r"午休"), (r"早自習", r"早自習"), (r"晚自習", r"晚自習"),
    (r"中午", r"中午|午休"), (r"上午", r"上午|早上"), (r"下午", r"下午"), (r"晚上|夜間", r"晚上|夜間|夜裡"),
    (r"期限內|期限前", r"期限|以前|之前|前|內"),
]


def time_issues(src: str, out: str) -> list[tuple]:
    body = "\n".join(_rule_lines(norm(src)))
    out_flat = _flat(norm(out))
    miss = []
    for s_re, o_re in _TIMES:
        if re.search(s_re, body):
            body = re.sub(s_re, "\u3000", body)  # 比過的時間點拿掉，免得「學期末」又被「期末」算一次
            if not re.search(o_re, out_flat):
                miss.append(s_re.split("|")[0])
    return [("missing_time", miss)] if miss else []


# 2026-12-23.13（Bohau 經 Dot 轉述：條號鎖定，不交給模型）：出處、條號、款號由程式附上。
# 改寫裡出現的條號／款號／項目編號，必須是原文「條文內容」裡本來就有的引用（例如「依第八條所定」），
# 行首的編號（「十五、」「(十四)」「第五條」）是出處，不能寫進改寫；原文沒有的條號更不行（Dot：45:51 short0 把子項編號寫成別條條號）。
_REF = re.compile(rf"第\s*([0-9０-９{_CN_NUM}]+)\s*([條章節款項點目](?:之[一二三四五六七八九十])?)")
_HEADLAB = re.compile(r"(?m)^\s*(?:[壹貳參肆伍陸柒捌玖拾]+、|[一二三四五六七八九十百]+、(?![一二三四五六七八九十0-9])|[（(]\s*[一二三四五六七八九十百]+\s*[)）])")


def _refs(text: str) -> set:
    out = set()
    for m in _REF.finditer(text):
        v = _cn_to_int(re.sub(r"\s", "", m.group(1)))
        if v is not None:
            out.add((v, m.group(2)[0]))
    return out


def citation_issues(src: str, out: str) -> list[tuple]:
    issues = []
    content = "\n".join(_ENUM_LINE.sub("", re.sub(r"^(?:原文|資料|答案|補充)[：:]", "", l.strip()), count=1)
                        for l in norm(src).splitlines())
    out_n = norm(out)
    extra = sorted(f"第{v}{u}" for v, u in _refs(out_n) - _refs(content))
    if extra:
        issues.append(("citation_in_output", extra))
    heads = [m.group(0).strip() for m in _HEADLAB.finditer(out_n)]
    if heads:
        issues.append(("label_in_output", heads[:5]))
    return issues


def rule_count(src: str) -> int:
    """核對時至少要拆出幾條：規定句的數目，但「有下列情形之一者，記警告：」這種引言和它下面的事由可以合成一條，
    所以引言不另算（2026-12-23.12，Dot：14:154 八筆因 only_1_of_2_rules 被誤退）。引言的內容仍由程式檢查管。"""
    lines = _rule_lines(norm(src))
    rest = [l for l in lines if not (re.search(r"[：:]$", l) or re.search(r"下列|如下|左列", l))]
    return max(1, len(rest))


def judge_rewrite(llm, P: dict, src: str, out: str, seed: int | None = None) -> dict:
    """第二道關：本機開源模型逐條核對改寫（2026-12-22.8）。拆出來的規定比原文句數少、JSON 讀不懂、
    任何一條沒保留或意思不一樣、模型自己說不確定 → 都算沒過（不確定就拒）。"""
    # 2026-12-23.11：條名、標題行（「第四條補充規定如下」）不給核對的模型看，免得它把標題當成一條沒保留的規定
    keep = set(_rule_lines(norm(src)))
    shown = "\n".join(l for l in src.splitlines()
                       if not re.sub(r"^(?:原文|資料|答案|補充)[：:]", "", norm(l).strip()).strip()
                       or _ENUM_LINE.sub("", re.sub(r"^(?:原文|資料|答案|補充)[：:]", "", norm(l).strip()).strip(), count=1) in keep
                       or norm(l).startswith(("主題", "處室"))) or src
    msgs = [{"role": "system", "content": P["judge_system"]},
            {"role": "user", "content": P["judge_user"].format(source=shown, rewrite=out)}]
    raw = llm.chat(msgs, temperature=0.0, max_tokens=900, seed=seed)
    need = rule_count(src)
    m = re.search(r"\{.*\}", raw or "", re.S)
    try:
        js = json.loads(m.group(0)) if m else None
    except Exception:
        js = None
    if not isinstance(js, dict) or not isinstance(js.get("points"), list):
        return {"verdict": "unsure", "why": "unreadable", "raw": (raw or "")[:300]}
    pts = [p for p in js["points"] if isinstance(p, dict)]
    if js.get("unsure") is not False:
        return {"verdict": "unsure", "why": "model_unsure", "points": len(pts)}
    if len(pts) < need:
        return {"verdict": "unsure", "why": f"only_{len(pts)}_of_{need}_rules", "points": len(pts)}
    bad = [str(p.get("rule", ""))[:40] for p in pts if p.get("kept") is not True or p.get("same") is not True]
    if bad:
        return {"verdict": "fail", "why": "not_kept_or_changed", "rules": bad}
    return {"verdict": "pass", "points": len(pts)}


def main():
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--db", required=True)
    ap.add_argument("--in", dest="inp", required=True)
    ap.add_argument("--input-field", default="input")
    ap.add_argument("--output-field", default="output")
    ap.add_argument("--show", type=int, default=5, help="印出幾個沒過的例子")
    args = ap.parse_args()
    db = C.load_db(args.db)
    cards = {c["id"]: c for c in db["intents"]}
    rows = C.read_jsonl(args.inp)
    kinds, bad = Counter(), []
    for r in rows:
        offs = (cards.get(r.get("card_id")) or {}).get("offices")
        res = check(r[args.input_field], r[args.output_field], db, offs)
        if not res["ok"]:
            bad.append((r, res))
            for i in res["issues"]:
                kinds[i["kind"]] += 1
    n = len(rows)
    print(json.dumps({"rows": n, "passed": n - len(bad), "pass_rate": round((n - len(bad)) / n, 4) if n else None,
                      "failures_by_kind": dict(kinds)}, ensure_ascii=False, indent=1))
    for r, res in bad[: args.show]:
        print("---", r.get("card_id"), json.dumps(res["issues"], ensure_ascii=False))
        print(r[args.output_field][:200])


if __name__ == "__main__":
    main()
