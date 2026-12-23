"""證據卡小原型的共用元件（2026-12-24；Bohau 12/24 01:01「做小原型」）。

設計在 handoff/claude-rule-inventory-2026-12-24.md：題目需求 → 證據卡 → 答覆，12 條執行時決策點（D0～D11）。
- 證據卡由**批准的開源模型**產生（01_make_cards.py），程式只做格式和「值要逐字出自原文」的檢查；Dot 人工核對。
- 題目需求也由開源模型產生（03_make_needs.py），但只能從候選證據卡的實體、事項清單裡選，不能自己編。
- 答案一律是手冊原文照抄，出處由程式附上（沿用訓練包第十九版的 render、attribution_ok）。

**這個原型不能給學生用：** D0 的危機、個資、權限判斷只有接口位置（需求裡的 crisis 由模型標，沒有驗證過），
網站本來的危機回應才是正式把關。

這個檔案沒有任何手冊原文，也沒有任何示範卡片。
"""
from __future__ import annotations

import json
import re

VERSION = "evidence-card-prototype-2026-12-24.2"

VALUE_TYPES = ["procedure", "office", "place", "person", "duration", "deadline", "date", "count", "money",
               "condition", "penalty", "requirement", "other"]
# 單一數值的類型：不同證據給了不同的值才算衝突；程序、條件這類可以好幾段一起列
SCALAR_TYPES = {"office", "place", "person", "duration", "deadline", "date", "count", "money"}
ASKED_TYPES = VALUE_TYPES + ["list", "status", "yes_no"]
MODES = ["rule", "current_state", "personal"]
CARD_MODES = ["rule", "current_state"]

CARD_SYSTEM = (
    "你是資料標註員。你會拿到學校手冊的一段原文（和它所在的章名）。請只根據這段原文，輸出一個 JSON 物件，"
    "不要輸出其他文字。欄位：\n"
    "entity：這段在講的主要對象或事物（例如某種申請、某種假、某個設施），用原文或章名裡出現的詞；\n"
    "matter：這段規定的是那個對象的哪一件事（例如怎麼申請、期限、數量、誰負責），用簡短的詞；\n"
    "values：陣列，每一個是原文寫到的一個具體資訊，格式 {\"type\": 類型, \"text\": 原文裡的字串, \"unit\": 單位或空字串, "
    "\"per\": 每多久或每什麼（例如每週、每次、每學期，原文沒寫就空字串）, \"condition\": 這個值成立的條件（原文字串，沒有就空字串）}；"
    "type 只能是 " + "、".join(VALUE_TYPES) + "；text 必須一字不差地出自原文，不能改寫、不能補字、不能換算；"
    "原文沒寫的就不要放；\n"
    "mode：rule（一般規定）或 current_state（原文本身寫的是某個時間點的實際狀態）；\n"
    "applies_to：陣列，原文自己寫到的適用對象字詞（例如某一部、某一種學生），一字不差；沒寫就空陣列；\n"
    "modality：陣列，原文裡表示否定、禁止、例外或裁量的字詞（例如不得、除、得、經核准），一字不差；沒有就空陣列。\n"
    "不知道就留空，不要猜。"
)

NEED_SYSTEM = (
    "你是學校問答的需求分析員。你會拿到一個學生的問題，和一份候選清單（實體 → 事項）。請只輸出一個 JSON 物件：\n"
    "entity：從清單的實體裡選一個和問題講的是同一件東西的；都不是就填 \"none\"（意思相近但不是同一件東西也要填 none）；\n"
    "entity_raw：問題裡講那個東西的原詞（一字不差）；\n"
    "matter：從那個實體底下的事項裡選一個；都不是就填 \"none\"；\n"
    "asked：問題要的是哪一種資訊，只能是 " + "、".join(ASKED_TYPES) + "；\n"
    "unit：問題要的單位（例如天、本、小時、元），沒有就空字串；per：問題問的是每多久（例如每週），沒有就空字串；\n"
    "mode：rule（問一般規定）、current_state（問今天、明天、這次等真實狀態，例如會不會停課）、"
    "personal（問自己的個人紀錄，例如我缺了幾節）；\n"
    "system：問題有講學制就填 day（日間部）或 night（進修部、夜間部、夜校），沒講或兩個都講就填 null；\n"
    "crisis：問題有沒有提到自傷、輕生、被傷害等危機，true 或 false。\n"
    "不要猜，不確定的就照上面的規則填 none 或 null。"
)


def parse_json(text: str):
    """從模型輸出抓出第一個 JSON 物件；抓不到回 None。"""
    if not text:
        return None
    m = re.search(r"\{.*\}", text, flags=re.S)
    if not m:
        return None
    try:
        return json.loads(m.group(0))
    except json.JSONDecodeError:
        return None


def _flat(t: str) -> str:
    return re.sub(r"\s", "", t or "")


def check_card(card, passage_text: str, title: str) -> tuple[dict | None, list[str]]:
    """程式檢查（不代替人工核對）：格式、類型、值逐字出自原文、實體出自原文或章名。
    回傳 (整理過的卡片或 None, 問題代碼)。"""
    probs = []
    if not isinstance(card, dict):
        return None, ["not_json"]
    src = _flat(passage_text)
    ent = str(card.get("entity") or "").strip()
    mat = str(card.get("matter") or "").strip()
    if not ent:
        probs.append("no_entity")
    elif _flat(ent) not in src and _flat(ent) not in _flat(title):
        probs.append("entity_not_in_text")
    if not mat:
        probs.append("no_matter")
    vals = []
    for v in card.get("values") or []:
        if not isinstance(v, dict):
            probs.append("bad_value")
            continue
        t, txt = v.get("type"), str(v.get("text") or "")
        if t not in VALUE_TYPES:
            probs.append("bad_value_type")
            continue
        if not txt or _flat(txt) not in src:
            probs.append("value_not_in_text")   # 編出來或改寫過的值：不收
            continue
        cond = str(v.get("condition") or "")
        if cond and _flat(cond) not in src:
            probs.append("condition_not_in_text")
            cond = ""
        per = str(v.get("per") or "")
        if per and _flat(per) not in src:
            probs.append("per_not_in_text")
            per = ""
        vals.append({"type": t, "text": txt, "unit": str(v.get("unit") or ""), "per": per, "condition": cond})
    mode = card.get("mode") if card.get("mode") in CARD_MODES else None
    if mode is None:
        probs.append("bad_mode")
    applies = [a for a in (card.get("applies_to") or []) if isinstance(a, str) and _flat(a) in src]
    if len(applies) != len(card.get("applies_to") or []):
        probs.append("applies_to_not_in_text")
    modal = [m for m in (card.get("modality") or []) if isinstance(m, str) and _flat(m) in src]
    if len(modal) != len(card.get("modality") or []):
        probs.append("modality_not_in_text")
    clean = {"entity": ent, "matter": mat, "values": vals, "mode": mode or "rule", "applies_to": applies,
             "modality": modal}
    return clean, probs


def check_need(need, options: dict) -> tuple[dict, list[str]]:
    """需求只能從候選清單選；不在清單裡的一律當 none。"""
    probs = []
    if not isinstance(need, dict):
        return {"entity": "none", "entity_raw": "", "matter": "none", "asked": "other", "unit": "", "per": "",
                "mode": "rule", "system": None, "crisis": False}, ["not_json"]
    ent = need.get("entity") if need.get("entity") in options else "none"
    if need.get("entity") not in options and need.get("entity") != "none":
        probs.append("entity_not_in_options")
    mats = options.get(ent, [])
    mat = need.get("matter") if need.get("matter") in mats else "none"
    if ent != "none" and need.get("matter") not in mats and need.get("matter") != "none":
        probs.append("matter_not_in_options")
    asked = need.get("asked") if need.get("asked") in ASKED_TYPES else "other"
    mode = need.get("mode") if need.get("mode") in MODES else "rule"
    system = need.get("system") if need.get("system") in ("day", "night") else None
    return {"entity": ent, "entity_raw": str(need.get("entity_raw") or ""), "matter": mat, "asked": asked,
            "unit": str(need.get("unit") or ""), "per": str(need.get("per") or ""), "mode": mode, "system": system,
            "crisis": need.get("crisis") is True}, probs


# 單位的同一家族（資料，不是判斷分支）：問「幾天」不能拿「每週幾小時」回答
UNIT_FAMILY = {"天": "日", "日": "日", "小時": "時", "鐘頭": "時", "分鐘": "分", "分": "分", "週": "週", "周": "週",
               "星期": "週", "月": "月", "學期": "學期", "年": "年", "本": "冊", "冊": "冊", "次": "次", "節": "節",
               "元": "元", "人": "人", "名": "人", "位": "人"}


def unit_ok(need: dict, v: dict) -> bool:
    nu, vu = need.get("unit") or "", v.get("unit") or ""
    if nu and vu and UNIT_FAMILY.get(nu, nu) != UNIT_FAMILY.get(vu, vu):
        return False
    if bool(need.get("per")) != bool(v.get("per")):
        return False   # 問「每週」卻是一次的值，或反過來
    if need.get("per") and v.get("per") and UNIT_FAMILY.get(need["per"].lstrip("每"), need["per"]) != \
            UNIT_FAMILY.get(v["per"].lstrip("每"), v["per"]):
        return False
    return True


# ------------------------------------------------------------------ D0～D11

def decide(need: dict, cand: list[dict], scope_of, source_ok) -> dict:
    """need：check_need 的結果。cand：候選證據 [{id, card}]（D3 的查找結果，順序不影響結論）。
    scope_of(id) → 確認過的學制（day／night／shared／unknown）；source_ok(id) → 出處版本有效。
    回傳 {action, ids, by_system, reasons}；不產生任何文字，文字由 render 照抄原文。"""
    # D0 安全與權限（只有接口；危機和個人紀錄交給網站本來的處理）
    if need.get("crisis"):
        return {"action": "handoff", "ids": [], "reasons": ["crisis_to_site"]}
    if need["mode"] == "personal":
        return {"action": "handoff", "ids": [], "reasons": ["personal_record"]}
    # D2（需求解析的結果）：選不出同一件事 → 不答
    if need["entity"] == "none" or need["matter"] == "none":
        return {"action": "refuse", "ids": [], "reasons": ["no_matching_matter"]}
    # D7 問目前的真實狀態：手冊靜態規定不能回答；即時官方來源卡還沒做
    if need["mode"] == "current_state":
        return {"action": "refuse", "ids": [], "reasons": ["needs_current_official_source"]}
    # D6 直接支持：同一個實體、同一件事，而且有所求類型的值（問清單、是否就看同一件事有沒有規定）
    want = need["asked"]
    direct, unsure = [], []
    for c in cand:
        cd = c["card"]
        if cd["entity"] != need["entity"] or cd["matter"] != need["matter"]:
            continue
        vals = [v for v in cd["values"] if (want in ("list", "yes_no", "other") or v["type"] == want)
                and unit_ok(need, v)]
        if not vals and want not in ("list", "yes_no"):
            continue
        # D4 來源可信、D5 適用範圍
        sys_ = scope_of(c["id"])
        if not source_ok(c["id"]) or sys_ == "unknown":
            unsure.append(c)
            continue
        if need["system"] and sys_ not in (need["system"], "shared"):
            continue
        direct.append({**c, "system": sys_, "vals": vals})
    # D10 沒有直接支持
    if not direct:
        return {"action": "refuse", "ids": [], "reasons": ["no_direct_support"] + (["support_unverified"] if unsure else [])}
    # D5 講了學制：共用和專用可能互補、也可能矛盾；只有不矛盾時兩個都給（下面 D9 會擋矛盾）
    by_sys = {}
    for d in direct:
        by_sys.setdefault(d["system"], []).append(d)
    # D9 衝突：單一數值的類型，不同證據給了不同的值
    if want in SCALAR_TYPES:
        # 值不同、條件也不同：是不同情況各有規定（原文照抄會帶出條件），不算矛盾；條件相同或都沒寫才算
        keyed = {}
        for d in direct:
            for v in d["vals"]:
                keyed.setdefault(_flat(v.get("condition", "")), set()).add(_flat(v["text"]))
        if any(len(vs) > 1 for vs in keyed.values()):
            specific = set(by_sys) - {"shared"}
            if not need["system"] and len(by_sys) > 1 and specific:
                return {"action": "ask", "ids": [], "reasons": ["differs_by_system"]}
            if need["system"] and len(by_sys) > 1:
                # 講了學制、共用和專用講同一件事卻給不同的值：卡片沒說哪一個取代哪一個，不猜
                return {"action": "refuse", "ids": [], "reasons": ["shared_specific_conflict"]}
            return {"action": "refuse", "ids": [], "reasons": ["conflicting_evidence"]}
    # 沒講學制、另一個範圍的同件事還沒確認：沒找到不等於不存在
    if not need["system"] and unsure:
        return {"action": "ask", "ids": [], "reasons": ["other_scope_unverified"]}
    if not need["system"] and set(by_sys) - {"shared"} and len(by_sys) > 1:
        return {"action": "ask", "ids": [], "reasons": ["differs_by_system"]}
    # D8 完整：同一件事的直接支持段落都給（照原文順序由 render 排）；只有一個學制時明說條件
    ids = [d["id"] for d in direct]
    reasons = ["direct_support"]
    if not need["system"] and set(by_sys) <= {"day", "night"} and len(by_sys) == 1:
        reasons.append("conditional_" + next(iter(by_sys)))
    return {"action": "answer", "ids": ids, "by_system": {s: [d["id"] for d in v] for s, v in by_sys.items()},
            "reasons": reasons}
