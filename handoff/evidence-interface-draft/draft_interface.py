"""草稿：「題目需求 → 官方證據 → 答覆」共用接口（只為了驗證設計，不是訓練包程式）。

三個資料結構：
- Need（題目需求）：entity 實體、matter 事項、asked 所求資訊類型、mode（rule 一般規定／current_state 目前真實狀態／
  personal 個人資料）、system 學制（沒講＝None）、missing 會影響答案卻沒講的條件。
- Evidence（官方證據）：passage_id、source_ok（版本有效）、scope（學制、是否確認）、card（實體、事項、值）、
  support（這段是否直接支持「這個實體、這件事、這種值」，以及支持的那個值）。
- Reply（答覆）：action（answer／split／ask／refuse／handoff）、blocks（每個適用範圍一組原文段落）、reasons。

決策點（每一點對應 Dot 00:38 的一條原則；細節放在資料：證據卡、學制欄位、單位表）：
D1 權限與安全（原則1）：personal → 交給有權限的管道；危機訊息沿用網站原本的處理（這個草稿沒有實作危機判斷）。
D2 狀態問題（原則2、3）：current_state 需要「目前有效的官方即時來源」，手冊靜態規定不能回答。
D3 來源可信（原則3）：版本有效、學制欄位已確認；不然不當證據。
D4 適用範圍（原則3）：講了學制就只收那個學制和共用；沒講時記下各證據的學制。
D5 直接支持（原則4）：證據卡的實體和事項要等於需求的實體和事項，而且卡上有「所求類型」的值；名次、分數、字詞只用來找候選。
D6 衝突與分列（原則6）：多個直接支持的證據給出不同的值 → 能用學制分開就（問了兩邊時）分列、沒講學制就反問；同一範圍內衝突 → 不答。
D7 沒有直接支持 → 不答（原則6）。
D8 完整與歸屬（原則5）：只放直接支持的段落，原文照抄、出處由程式附（這個草稿只回傳段落識別碼）。
"""

UNIT_TYPE = {  # 所求類型 → 證據值可接受的類型（資料，不是判斷分支）
    "procedure": {"procedure"},
    "office": {"office"},
    "duration": {"duration", "duration_per_week"},
    "count": {"count"},
    "status": set(),          # 目前狀態只有即時來源能回答，手冊卡片永遠沒有這種值
}


def evidence_for(need, passages, fields, live_sources=None):
    out = []
    for p in passages:
        doc = p["doc"]
        f = fields.get(doc) or {}
        ev = {"id": p["id"], "doc": doc, "source_ok": p.get("source_ok", True),
              "system": f.get("system") if f.get("confirmed") else "unknown", "card": p["card"]}
        c = p["card"]
        same_thing = c["entity"] == need["entity"] and c["matter"] == need["matter"]
        vals = [v for v in c["values"] if v["type"] in UNIT_TYPE.get(need["asked"], set())]
        ev["support"] = vals[0]["text"] if same_thing and vals else None
        out.append(ev)
    return out


def decide(need, passages, fields, live_sources=None) -> dict:
    # D1
    if need["mode"] == "personal":
        return {"action": "handoff", "reasons": ["personal_record"]}
    # D2
    if need["mode"] == "current_state":
        live = [s for s in (live_sources or []) if s.get("entity") == need["entity"] and s.get("valid")]
        if not live:
            return {"action": "refuse", "reasons": ["needs_current_official_source"]}
        return {"action": "answer", "blocks": [{"scope": "live", "ids": [live[0]["id"]]}], "reasons": ["live_source"]}
    evs = evidence_for(need, passages, fields, live_sources)
    # D3、D5
    direct = [e for e in evs if e["support"] and e["source_ok"] and e["system"] != "unknown"]
    unsure = [e for e in evs if e["support"] and (not e["source_ok"] or e["system"] == "unknown")]
    # D4
    if need.get("system"):
        direct = [e for e in direct if e["system"] in (need["system"], "shared")]
        specific = [e for e in direct if e["system"] == need["system"]]
        if specific:
            direct = specific
    # D7
    if not direct:
        return {"action": "refuse", "reasons": ["no_direct_support"] + (["support_unverified"] if unsure else [])}
    # D6
    by_sys = {}
    for e in direct:
        by_sys.setdefault(e["system"], []).append(e)
    values = {e["support"] for e in direct}
    if len(values) > 1:
        if not need.get("system") and set(by_sys) - {"shared"} and len(by_sys) > 1 or \
                (not need.get("system") and set(by_sys) <= {"day", "night"} and len(by_sys) == 2):
            return {"action": "ask", "reasons": ["differs_by_system"]}
        return {"action": "refuse", "reasons": ["conflicting_evidence"]}
    if not need.get("system") and unsure:
        return {"action": "ask", "reasons": ["other_scope_unverified"]}
    if not need.get("system") and set(by_sys) == {"day"} or set(by_sys) == {"night"} and not need.get("system"):
        sys_ = next(iter(by_sys))
        return {"action": "answer", "blocks": [{"scope": sys_, "ids": [e["id"] for e in direct]}],
                "reasons": ["conditional_" + sys_]}
    # D8
    return {"action": "answer", "blocks": [{"scope": s, "ids": [e["id"] for e in es]} for s, es in by_sys.items()],
            "reasons": ["direct_support"]}
