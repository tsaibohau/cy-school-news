"""問校務本機訓練包的共用工具。

- 讀 repo 的意圖卡檔（docs/data/qa-intents/cysh.json）
- 呼叫開源模型（llama.cpp、Ollama、OpenAI 相容伺服器，或測試用的 mock）
- 讀寫 JSONL

規則（Bohau 2026-12-21）：題目和改寫都由開源模型產生；不使用 Claude 的輸出當訓練資料。
這個檔只連 localhost 的模型伺服器，不連其他網站。
"""
from __future__ import annotations

import datetime as _dt
import hashlib
import json
import os
import random
import re
import sys
import urllib.request
from pathlib import Path

PACK_VERSION = "2026-12-22.1"
TAIPEI = _dt.timezone(_dt.timedelta(hours=8))


def now_iso() -> str:
    return _dt.datetime.now(TAIPEI).isoformat(timespec="seconds")


# ---------------------------------------------------------------- 卡片檔

def load_db(path: str | os.PathLike) -> dict:
    with open(path, encoding="utf-8") as fh:
        db = json.load(fh)
    if "intents" not in db:
        sys.exit(f"{path} 不像意圖卡檔（找不到 intents）")
    return db


def office_map(db: dict) -> dict:
    return {o["id"]: o for o in db.get("offices", [])}


def fact_map(db: dict) -> dict:
    return {f["id"]: f for f in db.get("facts", [])}


def office_short_names(office: dict) -> list[str]:
    """處室全名＋括號裡的簡稱，例如「學務處生活輔導組（生輔組）」→ 兩個名字。"""
    name = office.get("name", "")
    names = []
    m = re.match(r"^(.*?)（(.*?)）$", name)
    if m:
        names += [m.group(1), m.group(2)]
    else:
        names.append(name)
    return [n.strip() for n in names if n.strip()]


def load_official(path) -> dict:
    """讀 00_official_text.py 的輸出（official/<章 id>.json）。"""
    out = {}
    d = Path(path)
    if not d.is_dir():
        sys.exit(f"找不到官方原文資料夾 {d}；先跑 00_official_text.py")
    for f in sorted(d.glob("*.json")):
        if f.name == "manifest.json":
            continue
        rec = json.load(open(f, encoding="utf-8"))
        out[rec["id"]] = rec
    return out


_ENUM = r"(?:[一二三四五六七八九十]+、|[（(][一二三四五六七八九十0-9]+[)）]|\d+[.、]|第[一二三四五六七八九十百0-9]+條)"


def official_sentences(text: str) -> list[str]:
    """把章節原文切成句子。PDF 抽出的字在中文字之間常有斷行：只拿掉斷行和多餘空白，字不改。
    條列（一、（一）1. 第一條）開頭的行一定是新句子，章名那一行也自成一句。"""
    t = re.sub(rf"\n\s*(?={_ENUM})", "\u2029", text)          # 條列開頭：保留成句界
    t = re.sub(r"(?<=[\u4e00-\u9fff，、（）「」0-9])\s*\n\s*(?=[\u4e00-\u9fff，、（）「」0-9])", "", t)
    parts = []
    for chunk in re.split(r"[\u2029\n]", t):
        parts += re.split(r"(?<=[。；！？])", chunk)
    return [re.sub(r"[ \t]+", " ", p).strip() for p in parts if len(p.strip()) >= 6]


def _bigrams(s: str) -> set:
    s = re.sub(r"\s+", "", s)
    return {s[i:i + 2] for i in range(len(s) - 1)}


def locate_passages(locators: list[str], doc_text: str, min_score: float = 0.35,
                    max_chars: int = 700) -> tuple[list[str], int]:
    """用資訊條（摘要）當「定位器」在原文裡找最像的句子；輸出只有原文句子，摘要的字一個都不放。
    回傳（依原文順序的句子, 找不到的定位器數）。"""
    sents = official_sentences(doc_text)
    grams = [_bigrams(x) for x in sents]
    picked, missed = set(), 0
    for loc in locators:
        g = _bigrams(loc)
        if not g:
            continue
        scores = [len(g & h) / len(g) for h in grams]
        if not scores or max(scores) < min_score:
            missed += 1
            continue
        best = max(range(len(sents)), key=lambda i: scores[i])
        picked.add(best)
        # 摘要常把兩三句併成一條：鄰句也夠像就一起拿
        for j in (best - 1, best + 1):
            if 0 <= j < len(sents) and scores[j] >= max(min_score, 0.6 * scores[best]):
                picked.add(j)
    out, total = [], 0
    for i in sorted(picked):
        if total + len(sents[i]) > max_chars:
            break
        out.append(sents[i])
        total += len(sents[i])
    return out, missed


def card_input_official(card: dict, db: dict, official: dict, with_title: bool = False,
                        with_offices: bool = False, allow_unverified: bool = False):
    """--source official：只放官方原文句子。回傳（輸入文字, 說明）；沒有可用原文時輸入是空字串。"""
    facts = fact_map(db)
    by_doc: dict[str, list[str]] = {}
    for ref in card.get("fact_refs") or []:
        f = facts.get(ref)
        if f and f.get("source") in official:
            by_doc.setdefault(f["source"], []).append(f.get("text", ""))
    info = {"docs": [], "missed_locators": 0, "unverified_docs": []}
    lines = []
    for doc_id, locs in by_doc.items():
        rec = official[doc_id]
        if not rec.get("revision_match") and not allow_unverified:
            info["unverified_docs"].append(doc_id)
            continue
        sents, missed = locate_passages(locs, rec["text"])
        info["missed_locators"] += missed
        if sents:
            info["docs"].append(doc_id)
            lines += [f"原文：{x}" for x in sents]
    if not lines:
        return "", info
    head = [f"主題：{card.get('title', '')}"] if with_title else []
    tail = []
    if with_offices:
        offices = office_map(db)
        tail = [f"處室：{offices[o]['name']}" for o in card.get("offices") or [] if o in offices]
    return "\n".join(head + lines + tail), info


def card_input_text(card: dict, db: dict, source: str = "card", office_contacts: bool = False) -> str:
    """給老師模型和學生模型看的輸入。

    source="card"：卡片的答案句、補充條件、處室聯絡（執行時學生模型看到的就是這些）。
    source="facts"：卡片引用的資訊條文字＋處室。注意：資訊條是整理過的摘要，不是官方原文
                   （Dot 2026-12-22 查到）；要只用原文請用 card_input_official（--source official）。
    """
    offices = office_map(db)
    facts = fact_map(db)
    lines = [f"主題：{card.get('title', '')}"]
    if source == "card":
        if card.get("answer"):
            lines.append(f"答案：{card['answer']}")
        for c in card.get("conditions") or []:
            lines.append(f"補充：{c}")
    elif source == "facts":
        for ref in card.get("fact_refs") or []:
            f = facts.get(ref)
            if f and f.get("text"):
                lines.append(f"資料：{f['text']}")
    else:
        raise ValueError(f"source 只能是 card 或 facts，收到 {source}")
    for oid in card.get("offices") or []:
        o = offices.get(oid)
        if o:
            contact = (o.get("contact") or "") if office_contacts else ""
            lines.append(f"處室：{o.get('name', '')}" + (f"，{contact}" if contact else ""))
    return "\n".join(lines)


def rewritable_cards(db: dict, include_kinds=("rule", "none", "calendar", "office_lookup", "link")) -> list[dict]:
    """有固定答案句、可以拿來改寫的卡。公告主題卡和課表卡的答案是程式組出來的，先不放。"""
    out = []
    for c in db["intents"]:
        if c.get("answer_kind", "rule") not in include_kinds:
            continue
        if not c.get("answer"):
            continue
        out.append(c)
    return out


def split_of(card_id: str, val=0.1, test=0.1, seed="cy-2026") -> str:
    """依卡片 id 固定分組：同一張卡的所有改寫都在同一組，測試組的卡學生模型沒看過。"""
    h = int(hashlib.sha256(f"{seed}:{card_id}".encode()).hexdigest()[:8], 16) / 0xFFFFFFFF
    if h < test:
        return "test"
    if h < test + val:
        return "val"
    return "train"


# ---------------------------------------------------------------- JSONL

def read_jsonl(path) -> list[dict]:
    rows = []
    with open(path, encoding="utf-8") as fh:
        for line in fh:
            line = line.strip()
            if line:
                rows.append(json.loads(line))
    return rows


def write_jsonl(path, rows) -> None:
    Path(path).parent.mkdir(parents=True, exist_ok=True)
    with open(path, "w", encoding="utf-8") as fh:
        for r in rows:
            fh.write(json.dumps(r, ensure_ascii=False) + "\n")


def append_jsonl(path, rows) -> None:
    Path(path).parent.mkdir(parents=True, exist_ok=True)
    with open(path, "a", encoding="utf-8") as fh:
        for r in rows:
            fh.write(json.dumps(r, ensure_ascii=False) + "\n")


def sha256_file(path, limit_bytes=None) -> str:
    h = hashlib.sha256()
    n = 0
    with open(path, "rb") as fh:
        while True:
            chunk = fh.read(1 << 20)
            if not chunk:
                break
            h.update(chunk)
            n += len(chunk)
            if limit_bytes and n >= limit_bytes:
                break
    return h.hexdigest()


# ---------------------------------------------------------------- 開源模型

CJK = re.compile(r"[\u4e00-\u9fff]")


class LLM:
    """統一介面：chat(messages, temperature, max_tokens, seed) -> 文字。"""

    def __init__(self, backend: str, model: str, url: str | None = None,
                 n_ctx: int = 4096, n_gpu_layers: int = -1, hash_model: bool = True):
        self.backend = backend
        self.model = model
        self.url = url
        self.meta = {"backend": backend, "model": model}
        if backend == "llama_cpp":
            try:
                from llama_cpp import Llama  # type: ignore
            except ImportError:
                sys.exit("沒有安裝 llama-cpp-python。見 README 的「安裝」一節。")
            if not os.path.exists(model):
                sys.exit(f"找不到模型檔 {model}")
            self.meta["model_file"] = os.path.basename(model)
            self.meta["model_bytes"] = os.path.getsize(model)
            if hash_model:
                print("計算模型檔 sha256（第一個分片）……", file=sys.stderr)
                self.meta["model_sha256"] = sha256_file(model)
            self._llm = Llama(model_path=model, n_ctx=n_ctx, n_gpu_layers=n_gpu_layers,
                              verbose=False)
        elif backend in ("ollama", "openai"):
            if not url:
                self.url = "http://127.0.0.1:11434" if backend == "ollama" else "http://127.0.0.1:8080"
            host = re.sub(r"^https?://", "", self.url).split("/")[0].split(":")[0]
            if host not in ("127.0.0.1", "localhost", "::1"):
                sys.exit("這個工具只連本機的模型伺服器（127.0.0.1／localhost）。")
            self.meta["url"] = self.url
        elif backend == "mock":
            self._rng = random.Random(0)
        else:
            sys.exit(f"不認得的 backend：{backend}")

    # ---- 個別後端
    def _post(self, path: str, body: dict) -> dict:
        req = urllib.request.Request(self.url.rstrip("/") + path,
                                     data=json.dumps(body).encode("utf-8"),
                                     headers={"Content-Type": "application/json"})
        opener = urllib.request.build_opener(urllib.request.ProxyHandler({}))  # 本機伺服器不走代理
        with opener.open(req, timeout=600) as resp:
            return json.loads(resp.read().decode("utf-8"))

    def chat(self, messages, temperature=0.8, max_tokens=512, seed=None) -> str:
        if self.backend == "llama_cpp":
            out = self._llm.create_chat_completion(messages=messages, temperature=temperature,
                                                   max_tokens=max_tokens, seed=seed)
            return out["choices"][0]["message"]["content"]
        if self.backend == "ollama":
            opts = {"temperature": temperature, "num_predict": max_tokens}
            if seed is not None:
                opts["seed"] = seed
            out = self._post("/api/chat", {"model": self.model, "messages": messages,
                                           "stream": False, "options": opts})
            if "model" in out:
                self.meta["served_model"] = out["model"]
            return out["message"]["content"]
        if self.backend == "openai":
            body = {"model": self.model, "messages": messages, "temperature": temperature,
                    "max_tokens": max_tokens}
            if seed is not None:
                body["seed"] = seed
            out = self._post("/v1/chat/completions", body)
            return out["choices"][0]["message"]["content"]
        # mock：只用來試跑流程，產物不能拿去用
        user = messages[-1]["content"]
        if "改寫" in messages[0]["content"]:
            body = [l.split("：", 1)[1] for l in user.splitlines()
                    if l.startswith(("答案：", "補充：", "資料：", "原文："))]
            off = re.findall(r"處室：([^，\n]+)", user)
            tail = f"有問題可以問{off[0]}。" if off else ""
            return "跟你說，" + "".join(body) + tail
        topic = re.search(r"主題：(.*)", user)
        t = topic.group(1) if topic else "學校"
        return "\n".join(f"{i + 1}. 想問一下{t}要怎麼辦{self._rng.randint(0, 999)}"
                         for i in range(5))
