#!/usr/bin/env python3
"""開源模型助手（預設關閉，可以各自獨立開關）。

模型只做兩件事，而且都不能決定答案：
1. rank：把候選原文單位重新排序。模型回的編號只拿來排順序；沒回到的照原本順序接在後面；
   不認得的編號丟掉。候選集合不增不減，之後照樣過 fullsource.decide 的同一套檢查。
2. need：把題目轉成需求（實體詞、事項詞、所求類型、學制、模式）。模型給的詞要在某一章原文裡
   一字不差出現才留下，否則丟掉並記在診斷裡。危機、個資（D0）不交給模型判斷，還是網站既有處理。
"""
from __future__ import annotations

import json
import re

RANK_SYSTEM = ("你是查找助手。給你一個需求和幾段學校手冊原文（每段有編號）。"
               "只回 JSON：{\"order\": [編號, ...]}，把最可能直接回答需求的段落排前面。"
               "不要改寫原文，不要回答問題，不要加說明。")
NEED_SYSTEM = ("你是查找助手。把學生的問題轉成查找需求，只回 JSON："
               "{\"entity\": [詞], \"matter\": [詞], \"ask\": \"value|list|who|how|when\", "
               "\"scope\": \"day|night|\"(沒講就空字串), \"mode\": \"rule|current\"}。"
               "entity 是在問什麼東西（例如請假、獎學金），matter 是那件事的哪一部分（例如期限、核定、幾件）。"
               "詞要用手冊裡可能出現的原字，每格最多 4 個。問「現在／今年／這次」的實際狀態，mode 填 current。"
               "不要回答問題，不要加說明。")
ASKS = {"value", "list", "who", "how", "when"}


def chat_json(llm, messages, max_tokens=1024, seed=1, no_think=True):
    """要模型只回 JSON：關思考、開 JSON 模式；回傳 (文字, 診斷)。和證據卡第三版同一套作法。"""
    meta = {"finish_reason": None, "content_chars": 0, "reasoning_chars": 0}
    backend = getattr(llm, "backend", None)
    if no_think:
        messages = [dict(m) for m in messages]
        messages[-1]["content"] += "\n/no_think"
    if backend == "llama_cpp":
        out = llm._llm.create_chat_completion(messages=messages, temperature=0.0, max_tokens=max_tokens, seed=seed,
                                              response_format={"type": "json_object"})
        ch = out["choices"][0]
        text = ch["message"].get("content") or ""
        meta["finish_reason"] = ch.get("finish_reason")
    elif backend == "ollama":
        body = {"model": llm.model, "messages": messages, "stream": False, "format": "json",
                "options": {"temperature": 0.0, "num_predict": max_tokens, "seed": seed}}
        if no_think:
            body["think"] = False
        try:
            out = llm._post("/api/chat", body)
        except Exception:
            body.pop("think", None)
            out = llm._post("/api/chat", body)
            meta["think_flag_dropped"] = True
        text = (out.get("message") or {}).get("content") or ""
        meta["finish_reason"] = out.get("done_reason")
        meta["reasoning_chars"] = len((out.get("message") or {}).get("thinking") or "")
    elif backend == "openai":
        body = {"model": llm.model, "messages": messages, "temperature": 0.0, "max_tokens": max_tokens, "seed": seed,
                "response_format": {"type": "json_object"}}
        out = llm._post("/v1/chat/completions", body)
        ch = out["choices"][0]
        text = ch["message"].get("content") or ""
        meta["finish_reason"] = ch.get("finish_reason")
        meta["reasoning_chars"] = len(ch["message"].get("reasoning_content") or "")
    else:  # 測試用假模型
        text = llm.chat(messages, temperature=0.0, max_tokens=max_tokens, seed=seed)
    text = re.sub(r"<think>.*?</think>", "", text or "", flags=re.S)
    meta["content_chars"] = len(text)
    return text, meta


def parse_json(text: str):
    try:
        return json.loads(text)
    except Exception:
        m = re.search(r"\{.*\}", text or "", re.S)
        if m:
            try:
                return json.loads(m.group())
            except Exception:
                return None
    return None


def make_ranker(llm, top_k=8, log=None):
    """回傳一個給 fullsource.candidates 用的 ranker。只排前 top_k 個候選，其餘照原順序接在後面。"""
    def ranker(cands, need):
        head, tail = cands[:top_k], cands[top_k:]
        if len(head) < 2:
            return cands
        listing = "\n\n".join(f"[{i}] {u.full(ch.text)[:600]}" for i, (_, ch, u) in enumerate(head))
        req = f"需求：實體 {need.get('entity')}，事項 {need.get('matter')}，所求 {need.get('ask', 'value')}"
        raw, meta = chat_json(llm, [{"role": "system", "content": RANK_SYSTEM},
                                    {"role": "user", "content": f"{req}\n\n{listing}"}])
        data = parse_json(raw)
        order = data.get("order") if isinstance(data, dict) else None
        picked, seen = [], set()
        for x in order if isinstance(order, list) else []:
            if isinstance(x, int) and not isinstance(x, bool) and 0 <= x < len(head) and x not in seen:
                picked.append(head[x])
                seen.add(x)
        picked += [c for i, c in enumerate(head) if i not in seen]
        if log is not None:
            log.append({"step": "rank", "ok": isinstance(order, list), "kept": len(seen), **meta})
        return picked + tail
    return ranker


def need_from_model(llm, question: str, chapters, log=None) -> dict:
    """題目 → 需求。模型給的詞必須在某章原文裡一字不差出現才留下。"""
    raw, meta = chat_json(llm, [{"role": "system", "content": NEED_SYSTEM},
                                {"role": "user", "content": question}])
    data = parse_json(raw)
    data = data if isinstance(data, dict) else {}
    corpus = [c.text for c in chapters]
    dropped = []

    def terms(key):
        out = []
        for t in data.get(key) or []:
            if isinstance(t, str) and t.strip() and len(out) < 4:
                t = t.strip()
                (out if any(t in x for x in corpus) else dropped).append(t)
        return out
    need = {"entity": terms("entity"), "matter": terms("matter")}
    ask = data.get("ask")
    need["ask"] = ask if ask in ASKS else "value"
    if data.get("scope") in ("day", "night"):
        need["scope"] = data["scope"]
    if data.get("mode") == "current":
        need["mode"] = "current"
    if log is not None:
        log.append({"step": "need", "ok": bool(data), "dropped_terms": dropped, **meta})
    return need
