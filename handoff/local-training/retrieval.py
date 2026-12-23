"""原文查找第二版（2026-12-23.17，Bohau 12/23 17:13「推上去並改查找」；照 Claude 查找方案和 Dot 16:21 的條件）。

不用生成模型，只換「怎麼找到對的那一段原文」：
1. 索引：每段原文的內容，加上章名和條列引言當上下文（上下文權重 CTX_WEIGHT，比內容輕）。
2. 候選：字詞查找（IDF 加權的字和兩字組）和語意查找（網站同一個 bge-small-zh，CLS、正規化）先各自排名，
   各取前 K 名，再用排名合併（RRF），不直接加分數。兩邊的名次都記下來，方便分開量。
3. 回答門檻不降：勝出的那段字詞分數要 ≥ min_score（0.18，和舊基準一樣）；和「不同組」的最強對手差距要
   ≥ min_margin（0.03，和舊基準一樣），或者字詞和語意兩邊都獨立把它排第一、而且語意分數也和不同組的對手
   拉開 ≥ min_margin（兩個訊號一致，不是剛好平手）。可以用 --no-agree 關掉這條路。
4. 成組：只有「同一章、同一個條列引言、相連、適用對象一樣」的小項才可以一起回答（原文全部照抄）。
   不跨章、不跨引言、不跨對象拼接。
5. 適用覆核：問題講到特定對象（進修部、住宿生、教職員、家長……）而段落和章名都沒有，就不答；
   問題講到手冊裡某個專屬事項標題（從手冊章名和條列標題自動抽，不從題目抽）而段落沒有，就不答。
6. 出處防線：版本對不上、沒有出處物件 → 不給原文。
7. 會變的內容（日期、學年度、金額、本學期、以公告為準……）：要查到學校網站上「還有效」的官方公告
   （用網站的公告有效性模組算好的狀態）才回答，並列出公告連結；查不到就拒答，只給官網連結。

這個檔案沒有任何手冊原文。
"""
from __future__ import annotations

import math
import re
from collections import Counter

import lt_common as C
import stable_first as S

VERSION = "2026-12-23.17"
CTX_WEIGHT = 0.3
RRF_K = 60
TOP_K = 20
QUERY_INSTRUCTION = "为这个句子生成表示以用于检索相关文章："   # bge 中文版官方建議的查詢前綴

# 會跟著公告變的原因代碼：這種段落要查到還有效的官方公告才能答
VOLATILE_CODES = {"date", "school_year", "money", "this_term", "announced_values", "announce", "phone", "web"}

# 特定適用對象（同義詞一組）。一般的「學生、同學、老師」不算特定對象。
AUDIENCE = {
    "進修部": ["進修部", "夜間部", "進修學校"],
    "住宿": ["住宿", "宿舍", "寢室", "舍監"],
    "教職員": ["教職員", "教職員工", "職員", "員工"],
    "家長": ["家長", "監護人"],
    "社區讀者": ["社區開放讀者", "社區讀者", "館際合作"],
    "身心障礙": ["身心障礙", "特殊教育", "特教", "資源班"],
    "原住民": ["原住民"],
    "僑外生": ["僑生", "外籍生", "陸生", "港澳"],
    "新生": ["新生"],
    "畢業生": ["畢業生"],
}

ANNOUNCE_OK = {"ACTIVE", "ACTIVE_WINDOW"}   # 網站公告有效性模組判為有效的狀態；其他（未確認、部分有效、過期）都不算


def _plain(t: str) -> str:
    return re.sub(r"^原文[：:]", "", t or "", flags=re.M)


def _norm(t: str) -> str:
    import locator as L
    return L.normalize(t)


def _grams(t: str) -> set:
    import locator as L
    n = L.normalize(t)
    return set(L.content_chars(n)) | set(L.bigrams(n))


def title_core(row: dict) -> str:
    md = row.get("source_metadata") or {}
    return (md.get("title") or "").replace("學生手冊 › ", "").strip()


def lead_line(row: dict) -> str | None:
    """段落第一行如果是條列的引言（「…如下：」「有下列情形之一者：」），回傳它；否則 None。"""
    units = S.units_of(row)
    if len(units) < 2:
        return None
    first = units[0].strip()
    if re.search(r"[：:]\s*$", first) or re.search(r"下列|如下|左列", first):
        return first
    return None


def heads_of(row: dict) -> list[str]:
    """條列標題：行首編號後面、冒號前面的短詞（例如「取書」「災防假」）。從手冊抽，不從題目抽。"""
    out = []
    for u in S.units_of(row):
        m = C._LABEL.match(u)
        rest = u[m.end():] if m else u
        h = re.match(r"\s*([^：:，。；、（(]{2,12})[：:]", rest)
        if h:
            out.append(re.sub(r"\s", "", h.group(1)))
    return out


def audiences(text: str) -> set:
    t = re.sub(r"\s", "", text or "")
    return {g for g, words in AUDIENCE.items() if any(w in t for w in words)}


# ------------------------------------------------------------------ 語意模型（網站同一個 bge-small-zh）

class OnnxEmbedder:
    """讀 repo 裡的 docs/models/Xenova/bge-small-zh-v1.5（onnx/model_int8.onnx＋tokenizer.json），CLS、正規化，和網站一樣。"""

    def __init__(self, model_dir: str, query_instruction: str | None = QUERY_INSTRUCTION):
        import os
        import onnxruntime as ort
        from tokenizers import Tokenizer
        onnx = None
        for name in ("model_int8.onnx", "model_quantized.onnx", "model.onnx"):
            p = os.path.join(model_dir, "onnx", name)
            if os.path.exists(p):
                onnx = p
                break
        if not onnx:
            raise SystemExit(f"找不到 {model_dir}/onnx/model_int8.onnx")
        self.tok = Tokenizer.from_file(os.path.join(model_dir, "tokenizer.json"))
        self.tok.enable_truncation(512)
        self.sess = ort.InferenceSession(onnx, providers=["CPUExecutionProvider"])
        self.inputs = {i.name for i in self.sess.get_inputs()}
        self.query_instruction = query_instruction or ""
        self.meta = {"model": "Xenova/bge-small-zh-v1.5", "file": os.path.basename(onnx)}

    def _encode(self, texts: list[str]) -> list[list[float]]:
        import numpy as np
        out = []
        for t in texts:
            e = self.tok.encode(t)
            ids = np.array([e.ids], dtype=np.int64)
            feed = {"input_ids": ids, "attention_mask": np.ones_like(ids)}
            if "token_type_ids" in self.inputs:
                feed["token_type_ids"] = np.zeros_like(ids)
            h = self.sess.run(None, feed)[0][0, 0]
            out.append((h / (np.linalg.norm(h) + 1e-12)).tolist())
        return out

    def passages(self, texts: list[str]) -> list[list[float]]:
        return self._encode(texts)

    def query(self, text: str) -> list[float]:
        return self._encode([self.query_instruction + text])[0]


def _dot(a, b) -> float:
    return sum(x * y for x, y in zip(a, b))


# ------------------------------------------------------------------ 查找

class HybridRetriever:
    def __init__(self, rows: list[dict], official: dict | None, embedder=None, *, min_score: float = 0.18,
                 min_margin: float = 0.03, ctx_weight: float = CTX_WEIGHT, top_k: int = TOP_K, agree: bool = True,
                 announcements: list | None = None, announce_status: dict | None = None, today: str | None = None):
        self.rows = rows
        self.official = official
        self.embedder = embedder
        self.min_score, self.min_margin, self.ctx_weight, self.top_k, self.agree = min_score, min_margin, ctx_weight, top_k, agree
        self.announcements = announcements
        self.announce_status = announce_status or {}
        self.today = today
        self.content = [_grams(" ".join(S.units_of(r))) for r in rows]
        self.context = [_grams(title_core(r) + " " + (lead_line(r) or "")) for r in rows]
        n = max(1, len(rows))
        df = Counter(g for i in range(len(rows)) for g in (self.content[i] | self.context[i]))
        self.idf = {g: math.log((n + 1) / (c + 0.5)) for g, c in df.items()}
        self.unk = math.log(n + 1)
        self.aud = [audiences(" ".join(S.units_of(r)) + title_core(r)) for r in rows]
        self.lead = [lead_line(r) for r in rows]
        self.vecs = embedder.passages([title_core(r) + "\n" + " ".join(S.units_of(r)) for r in rows]) if embedder else None
        # 專屬事項標題：只收出現在少數段落裡的（太常見的詞分不出段落）
        cnt = Counter()
        self.heads = []
        for r in rows:
            hs = set(heads_of(r))
            t = title_core(r)
            core = re.sub(r"(實施|作業|管理|補充)?(辦法|規定|要點|細則|規則|須知|原則|注意事項)$", "", t)
            if 2 <= len(core) <= 12:
                hs.add(core)
            self.heads.append(hs)
            cnt.update(hs)
        limit = max(3, int(0.02 * n))
        self.event_terms = {h for h, c in cnt.items() if c <= limit and len(h) >= 2}

    # ---- 分數
    def lex_score(self, q: set, i: int) -> float:
        qw = sum(self.idf.get(g, self.unk) for g in q)
        if not qw:
            return 0.0
        s = sum(self.idf.get(g, 0) for g in q if g in self.content[i])
        s += self.ctx_weight * sum(self.idf.get(g, 0) for g in q if g in self.context[i] and g not in self.content[i])
        return s / qw

    def rank(self, question: str) -> dict:
        q = _grams(question)
        lex = sorted(((self.lex_score(q, i), i) for i in range(len(self.rows))), reverse=True)
        out = {"lex": lex, "sem": None, "lex_score": {i: s for s, i in lex}}
        fused = Counter()
        for r, (_, i) in enumerate(lex[: self.top_k]):
            fused[i] += 1 / (RRF_K + r + 1)
        if self.vecs is not None:
            qv = self.embedder.query(question)
            sem = sorted(((_dot(qv, v), i) for i, v in enumerate(self.vecs)), reverse=True)
            out["sem"] = sem
            for r, (_, i) in enumerate(sem[: self.top_k]):
                fused[i] += 1 / (RRF_K + r + 1)
        out["fused"] = sorted(fused, key=lambda i: (-fused[i], i))
        return out

    # ---- 成組：同章、同引言、相連、同對象
    def group(self, w: int, candidates: set) -> list[int]:
        if not self.lead[w]:
            return [w]
        doc = self.rows[w].get("doc")
        same = lambda j: (0 <= j < len(self.rows) and self.rows[j].get("doc") == doc and self.lead[j] == self.lead[w]
                          and self.aud[j] == self.aud[w])
        g = [w]
        j = w - 1
        while same(j) and j in candidates:
            g.insert(0, j)
            j -= 1
        j = w + 1
        while same(j) and j in candidates:
            g.append(j)
            j += 1
        return g

    def siblings(self, w: int) -> set:
        """和 w 同一組的所有段落（不管是不是候選），用來算「不同組」的對手。"""
        if not self.lead[w]:
            return {w}
        doc = self.rows[w].get("doc")
        return {j for j in range(len(self.rows)) if self.rows[j].get("doc") == doc and self.lead[j] == self.lead[w]
                and self.aud[j] == self.aud[w]}

    # ---- 回答
    def answer(self, question: str) -> dict:
        rk = self.rank(question)
        top = {"lex": [self.rows[i]["id"] for _, i in rk["lex"][:10]],
               "sem": [self.rows[i]["id"] for _, i in rk["sem"][:10]] if rk["sem"] else None,
               "fused": [self.rows[i]["id"] for i in rk["fused"][:10]]}
        base = {"answerable": False, "id": None, "group_ids": [], "final": S.NO_SOURCE_ANSWER, "top": top,
                "fallback": None, "reasons": []}
        if not rk["fused"]:
            return {**base, "reasons": ["no_candidate"]}
        w = rk["fused"][0]
        ls = rk["lex_score"]
        sib = self.siblings(w)
        best_other = max((s for s, i in rk["lex"] if i not in sib), default=0.0)
        score = ls[w]
        base["score"] = round(score, 3)
        base["candidate_id"] = self.rows[w]["id"]
        if score < self.min_score:
            return {**base, "reasons": ["low_score"]}
        lex_first = next((i for _, i in rk["lex"]), None)
        sem_first = next((i for _, i in rk["sem"]), None) if rk["sem"] else None
        agreed = False
        if self.agree and rk["sem"] and lex_first in sib and sem_first in sib:
            # 兩邊都把這組排第一，而且語意上和「不同組」的最強對手也要拉開同樣的差距（不是剛好平手）
            sem_w = max(s for s, i in rk["sem"] if i in sib)
            sem_other = max((s for s, i in rk["sem"] if i not in sib), default=0.0)
            agreed = sem_w - sem_other >= self.min_margin
        if score - best_other < self.min_margin and not agreed:
            return {**base, "reasons": ["ambiguous"]}
        cands = set(rk["fused"][:10])
        g = self.group(w, cands)
        # 適用覆核
        qa = audiences(question)
        text_g = " ".join(" ".join(S.units_of(self.rows[i])) for i in g) + title_core(self.rows[w])
        if qa - audiences(text_g):
            return {**base, "reasons": ["audience_mismatch"]}
        qn = re.sub(r"\s", "", _norm(question))
        q_events = {e for e in self.event_terms if _norm(e) in qn}
        if q_events:
            tn = re.sub(r"\s", "", _norm(text_g + " " + " ".join(h for i in g for h in self.heads[i])))
            if not any(_norm(e) in tn for e in q_events):
                return {**base, "reasons": ["event_mismatch"]}
        # 出處防線
        for i in g:
            r = self.rows[i]
            valid, why = C.source_still_valid(r, self.official or {}) if isinstance(r.get("source_metadata"), dict) \
                else (False, "no_source_metadata")
            if not valid:
                return {**base, "fallback": "no_trusted_source", "reasons": ["source_" + why]}
        rows = [self.rows[i] for i in g]
        risk = S.classify_risk("\n".join(r["input"] for r in rows))
        # 會變的內容要查到還有效的官方公告
        fresh = None
        if set(risk[1]) & VOLATILE_CODES:
            fresh = self.fresh_announcements(rows)
            if not fresh:
                url = (rows[0].get("source_metadata") or {}).get("source_url") or ""
                return {**base, "fallback": "stale_volatile", "reasons": ["no_valid_announcement"],
                        "final": volatile_refusal(url)}
        final = group_answer(rows, risk, fresh)
        return {**base, "answerable": True, "id": self.rows[w]["id"], "group_ids": [r["id"] for r in rows],
                "risk": list(risk), "final": final, "fresh": fresh or []}

    # ---- 時效
    def topic_terms(self, rows: list[dict]) -> set:
        terms = set()
        for r in rows:
            t = title_core(r)
            core = re.sub(r"(實施|作業|管理|補充)?(辦法|規定|要點|細則|規則|須知|原則|注意事項)$", "", t)
            if len(core) >= 2:
                terms.add(core)
            terms.update(h for h in heads_of(r) if len(h) >= 2)
        return terms

    def fresh_announcements(self, rows: list[dict], limit: int = 3) -> list[dict]:
        if not self.announcements:
            return []
        terms = self.topic_terms(rows)
        if not terms:
            return []
        today = self.today or C.now_iso()[:10]
        y, m = int(today[:4]), int(today[5:7])
        start = f"{y if m >= 8 else y - 1}-08-01"   # 本學年從 8/1 開始
        out = []
        for a in self.announcements:
            if a.get("school") != "cysh" or not (start <= (a.get("date") or "") <= today):
                continue
            if self.announce_status.get(a.get("id")) not in ANNOUNCE_OK:
                continue
            title = re.sub(r"\s", "", a.get("title") or "")
            if any(t in title for t in terms):
                out.append({"id": a.get("id"), "title": a.get("title"), "date": a.get("date"), "url": a.get("url")})
        out.sort(key=lambda x: x["date"], reverse=True)
        return out[:limit]


def volatile_refusal(url: str) -> str:
    return ("這件事會跟著學校公告改變，目前查不到還有效的學校公告，所以先不回答，請看學校官網最新公告"
            + (f"或手冊原文：{url}" if url else "。"))


def group_answer(rows: list[dict], risk: tuple, fresh: list | None) -> str:
    """原文照抄：同一引言只寫一次，各小項依原文順序；出處由程式附上；B 加提醒；有時效的附最新有效公告。"""
    lines, seen = [], set()
    for r in rows:
        for u in S.units_of(r):
            if u not in seen:
                seen.add(u)
                lines.append(u)
    cites = list(dict.fromkeys(r.get("citation") for r in rows if r.get("citation")))
    out = "學生手冊這樣寫：\n" + "\n".join(lines) + ("\n" + "\n".join(cites) if cites else "")
    if risk[0] == "B":
        zh = "、".join(dict.fromkeys(S.REASON_ZH.get(w, w) for w in risk[1][:3]))
        url = (rows[0].get("source_metadata") or {}).get("source_url") or ""
        out += f"\n這條牽涉{zh}，可能會更新，請以學校最新公告或原文為準" + (f"：{url}" if url else "。")
    if fresh:
        out += "\n學校網站上還有效的相關公告：\n" + "\n".join(f"- {a['date']} {a['title']} {a['url']}" for a in fresh)
    return out


def faithful_group(rows: list[dict], final: str) -> bool:
    """每一段的每一行原文都原字出現在答案裡。"""
    return all(u in final for r in rows for u in S.units_of(r))
