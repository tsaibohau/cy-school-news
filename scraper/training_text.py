"""Text preparation for the announcement classifier (docs/qa-language-model-training-plan.md §3, §4.4).

Everything that goes into training passes through ``mask_pii`` first: e-mail addresses, phone
numbers, ID-card numbers, long digit runs (student numbers) and personal names next to a
title such as 同學／老師, or in a 、-separated list, become ○○○.  The name rules are
heuristics: they mask a little too much rather than too little, and class or grade words
(高一同學, 301班) are kept because they carry meaning for the category.

Pure Python, standard library only.
"""

from __future__ import annotations

import re
import unicodedata

MASK = "○○○"

# Common surnames in Taiwan (single character).  Used only to decide whether a 2-3
# character run next to a title or inside a list looks like a personal name.
SURNAMES = (
    "王李張劉陳楊黃趙吳周徐孫馬朱胡郭何高林羅鄭梁謝宋唐許韓馮鄧曹彭曾蕭田董袁潘蔡蔣余于杜葉程"
    "魏蘇呂丁任沈姚盧姜崔鍾譚陸汪范金石廖賈夏韋傅方白鄒孟熊秦邱江尹薛閻段雷侯龍史陶黎賀顧毛"
    "郝龔邵萬錢嚴武戴莫孔向湯游詹賴洪溫柯翁施莊簡紀凃涂歐連卓藍巫鐘饒"
)
_NOT_GIVEN = "一二三四五六七八九十年級班全體各位們生部校處室組科系所隊社團會市縣區鄉鎮"  # 高一同學, 林老師們 are not names
_SUR = "[" + SURNAMES + "]"
_GIVEN = "[^\\W\\d_A-Za-z" + _NOT_GIVEN + "]"
_CJK_NAME = _SUR + "(?![" + _NOT_GIVEN + "])" + _GIVEN + "{1,2}"

_EMAIL = re.compile(r"[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}")
_ID_CARD = re.compile(r"(?<![A-Za-z0-9])[A-Z][12]\d{8}(?![0-9])")
_PHONE = re.compile(r"(?<!\d)(?:09\d{2}[- ]?\d{3}[- ]?\d{3}|\(?0\d{1,2}\)?[- ]?\d{3,4}[- ]?\d{3,4})(?:\s*(?:#|分機)\s*\d{1,5})?(?!\d)")
_LONG_DIGITS = re.compile(r"(?<!\d)\d{6,}(?!\d)")
_NAME_TITLE = re.compile(_CJK_NAME + r"(?=\s*(?:同學|老師|教師|校長|主任|組長|教官|先生|女士|君|等[0-9０-９一二三四五六七八九十]+名))")
_NAME_LIST = re.compile(r"(?:" + _CJK_NAME + r"\s*[、，,]\s*){1,}" + _CJK_NAME + r"(?![^\W\d_A-Za-z])")


def normalize(text: str) -> str:
    """NFKC (full-width ASCII → half-width), unify whitespace."""
    text = unicodedata.normalize("NFKC", str(text or ""))
    return re.sub(r"\s+", " ", text).strip()


def _mask_list(match: re.Match) -> str:
    parts = re.split(r"(\s*[、，,]\s*)", match.group(0))
    return "".join(MASK if i % 2 == 0 else sep for i, sep in enumerate(parts))


def mask_pii(text: str) -> str:
    text = normalize(text)
    text = _EMAIL.sub(MASK, text)
    text = _ID_CARD.sub(MASK, text)
    text = _PHONE.sub(MASK, text)
    text = _LONG_DIGITS.sub(MASK, text)
    text = _NAME_LIST.sub(_mask_list, text)
    text = _NAME_TITLE.sub(MASK, text)
    return text


def feature_text(title: str, office: str = "", body: str = "") -> str:
    """The one string a model sees: title | office | first 200 characters of the body."""
    parts = [mask_pii(title), mask_pii(office)]
    body = mask_pii(body)[:200]
    if body:
        parts.append(body)
    return " ｜ ".join(parts)
