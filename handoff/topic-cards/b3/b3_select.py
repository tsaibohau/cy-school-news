#!/usr/bin/env python3
"""B3 選卡（不訓練）：每張卡各自打分、各自門檻；可以給 0～3 張卡；只在學制互相矛盾時反問。
設計：handoff/topic-cards/claude-card-selector-design-2026-12-24.md 第 2、3、5 節。
不訓練任何模型：bge-small-zh 不動，只用「校準」那份題目替每張卡定一個門檻。驗收題只拿來量，不調門檻。

用法（在 Bohau 電腦，題目和輸出只留本機）：
  python3 b3_select.py --model-dir <repo>/docs/models/Xenova/bge-small-zh-v1.5 \
      --cards cards.json --index train.jsonl --calib calib.jsonl \
      --eval dev.jsonl --eval accept.jsonl --out 本機資料夾
檔案格式：
  cards.json  {"cards": [{"id": "10-makeup", "scope": "day", "other_scopes": ["night"]}, ...],
               "conflicts": []}   # 同一主題不同學制、而且兩張都在卡片組裡時才填（小試沒有）
  index（訓練那份的正例，當比對用的問句）  每行 {"q": "...", "card": "10-makeup"}
  calib／eval  每行 {"q": "...", "route": "cards"|"none"|"ask_scope"|"ask", "cards": [...], "ask_scope": [...]}
               cards：確定要給的卡；ask_scope：沒講學制、要反問學制的卡；none：cards 和 ask_scope 都是空的
               ask：太籠統（超過 3 張），cards 列選項
"""
import argparse, hashlib, json, math, re, sys
from pathlib import Path

NIGHT_WORDS = ("進修部", "夜間部", "夜校")   # 不放「夜間」：日間部也有夜間自習
DAY_WORDS = ("日間部",)
TOP_K = 3          # 一張卡的分數 = 和這張卡最像的 3 句索引問句的平均
FP_WEIGHT = 5      # 定門檻時，選錯一次的代價是漏選的 5 倍（寧可不給，不要給錯）
MAX_CARDS = 3


# ------------------------------------------------------------------ 向量
class OnnxEmbedder:
    """repo 裡的 bge-small-zh int8 ONNX：CLS、正規化，和網站同一顆。問句對問句比，預設不加查詢前綴。"""

    def __init__(self, model_dir, prefix=""):
        import os
        import onnxruntime as ort
        from tokenizers import Tokenizer
        onnx = next((os.path.join(model_dir, "onnx", n) for n in ("model_int8.onnx", "model_quantized.onnx", "model.onnx")
                     if os.path.exists(os.path.join(model_dir, "onnx", n))), None)
        if not onnx:
            raise SystemExit(f"找不到 {model_dir}/onnx/model_int8.onnx")
        self.tok = Tokenizer.from_file(os.path.join(model_dir, "tokenizer.json"))
        if hasattr(self.tok, "enable_truncation"):   # 舊版 tokenizers；問句都很短，新版不設也不會超過 512
            self.tok.enable_truncation(512)
        self.sess = ort.InferenceSession(onnx, providers=["CPUExecutionProvider"])
        self.names = {i.name for i in self.sess.get_inputs()}
        self.prefix = prefix

    def __call__(self, texts):
        import numpy as np
        out = []
        for t in texts:
            ids = np.array([self.tok.encode(self.prefix + t).ids], dtype=np.int64)
            feed = {"input_ids": ids, "attention_mask": np.ones_like(ids)}
            if "token_type_ids" in self.names:
                feed["token_type_ids"] = np.zeros_like(ids)
            h = self.sess.run(None, feed)[0][0, 0]
            out.append((h / (np.linalg.norm(h) + 1e-12)).tolist())
        return out


class FakeEmbedder:
    """只給測試用：字和兩字詞雜湊成向量（不是語意模型）。"""

    def __init__(self, dim=256):
        self.dim = dim

    def __call__(self, texts):
        out = []
        for t in texts:
            v = [0.0] * self.dim
            t = re.sub(r"\s", "", t)
            for g in list(t) + [t[i:i + 2] for i in range(len(t) - 1)]:
                v[int(hashlib.md5(g.encode()).hexdigest(), 16) % self.dim] += 1.0
            n = math.sqrt(sum(x * x for x in v)) or 1.0
            out.append([x / n for x in v])
        return out


def dot(a, b):
    return sum(x * y for x, y in zip(a, b))


# ------------------------------------------------------------------ 選卡
class B3:
    """cards：[{"id", "scope": "day"|"night"|"all"|"unclear", "other_scopes": ["night", ...]}]
    other_scopes：手冊裡這個主題還有別的學制版本（不管那一版在不在卡片組裡）。
    conflicts：同一主題、不同學制、而且兩張都在卡片組裡的配對（擴大到 90 張時才會有）。"""

    def __init__(self, cards, conflicts, index_rows, embed, top_k=TOP_K):
        self.cards = [c["id"] for c in cards]
        self.scope = {c["id"]: c.get("scope", "all") for c in cards}
        self.other = {c["id"]: set(c.get("other_scopes", [])) for c in cards}
        self.partner = {}
        for a, b in conflicts:
            self.partner[a] = b
            self.partner[b] = a
            self.other[a].add(self.scope.get(b, ""))
            self.other[b].add(self.scope.get(a, ""))
        self.embed, self.top_k = embed, top_k
        vecs = embed([r["q"] for r in index_rows])
        self.index = {c: [] for c in self.cards}
        for r, v in zip(index_rows, vecs):
            if r["card"] in self.index:
                self.index[r["card"]].append(v)
        empty = [c for c, v in self.index.items() if not v]
        if empty:
            raise SystemExit(f"這些卡沒有索引問句：{empty}")
        self.thr = {c: 1.0 for c in self.cards}

    def scores(self, qvec):
        out = {}
        for c, vs in self.index.items():
            s = sorted((dot(qvec, v) for v in vs), reverse=True)[: self.top_k]
            out[c] = sum(s) / len(s)
        return out

    def calibrate(self, rows):
        """每張卡各自找門檻：讓「選錯×FP_WEIGHT＋漏選」最少；一樣時取較高的門檻。
        正例＝標準答案裡要給的卡，或要反問學制的卡；其他都是反例。"""
        rows = [norm_gold(r) for r in rows]
        vecs = self.embed([r["q"] for r in rows])
        sc = [self.scores(v) for v in vecs]
        for c in self.cards:
            pos = [s[c] for s, r in zip(sc, rows) if c in r["cards"] or c in r["ask_scope"]]
            neg = [s[c] for s, r in zip(sc, rows) if c not in r["cards"] and c not in r["ask_scope"]]
            cand = sorted(set(pos + neg + [1.0]))
            best = None
            for t in cand:
                cost = FP_WEIGHT * sum(1 for x in neg if x >= t) + sum(1 for x in pos if x < t)
                if best is None or cost < best[0] or (cost == best[0] and t > best[1]):
                    best = (cost, t)
            self.thr[c] = best[1]
        return dict(self.thr)

    def decide(self, q, qvec=None):
        qvec = qvec if qvec is not None else self.embed([q])[0]
        s = self.scores(qvec)
        over = sorted((c for c in self.cards if s[c] >= self.thr[c]), key=lambda c: s[c] - self.thr[c], reverse=True)
        said = "night" if any(w in q for w in NIGHT_WORDS) else "day" if any(w in q for w in DAY_WORDS) else None
        sure, ask_scope, wrong_scope = [], [], []
        for c in over:
            sc = self.scope.get(c, "all")
            if said:
                if sc in ("all", said):
                    pick = c
                elif self.partner.get(c) and self.scope.get(self.partner[c]) == said:
                    pick = self.partner[c]          # 講了學制、另一版也在卡片組裡：換成那一版
                else:
                    wrong_scope.append(c)           # 講了學制、這張卡不適用：不給，免得給錯規定
                    continue
                if pick not in sure:
                    sure.append(pick)
            elif sc in ("day", "night") and self.other.get(c):
                if c not in ask_scope and self.partner.get(c) not in ask_scope:
                    ask_scope.append(c)             # 沒講學制、這個主題有不同學制版本：只針對這張反問
            elif c not in sure:
                sure.append(c)                      # 確定的卡照給
        out = {"scores": s, "wrong_scope": wrong_scope}
        if len(sure) + len(ask_scope) > MAX_CARDS:
            top = (sure + ask_scope)[:MAX_CARDS]
            return {**out, "route": "ask", "cards": top, "ask_scope": []}
        if ask_scope:
            return {**out, "route": "ask_scope", "cards": sure, "ask_scope": ask_scope}
        if sure:
            return {**out, "route": "cards", "cards": sure, "ask_scope": []}
        return {**out, "route": "none", "cards": [], "ask_scope": [],
                "why": "no_card_for_this_scope" if wrong_scope else "no_card"}


# ------------------------------------------------------------------ 量分數（設計第 5 節）
def norm_gold(r):
    """標準答案：route = cards | none | ask_scope | ask。
    ask_scope 的題：cards＝確定要給的卡（可以是空的），ask_scope＝要反問學制的卡。
    舊寫法（ask_scope 題只有 cards）會把 cards 當成 ask_scope。"""
    r = dict(r)
    r.setdefault("cards", [])
    if r["route"] == "ask_scope" and "ask_scope" not in r:
        r["ask_scope"], r["cards"] = r["cards"], []
    r.setdefault("ask_scope", [])
    return r


def kind(r):
    if r["route"] == "none":
        return "out_of_scope"
    if r["route"] == "ask_scope":
        return "scope_unknown"
    if r["route"] == "ask":
        return "too_broad"
    return "answerable" if len(r["cards"]) == 1 else "two_things"


def measure(rows, preds):
    m = {k: {"n": 0} for k in ("answerable", "out_of_scope", "two_things", "scope_unknown", "too_broad")}
    for r, p in zip(rows, preds):
        r = norm_gold(r)
        k = kind(r)
        d = m[k]
        d["n"] += 1
        gold, got = set(r["cards"]), set(p["cards"])
        gask, pask = set(r["ask_scope"]), set(p.get("ask_scope", []))
        if k == "answerable":
            key = ("correct" if p["route"] == "cards" and got == gold else
                   "correct_plus_extra" if p["route"] == "cards" and gold <= got else
                   "wrong" if p["route"] == "cards" else
                   "asked_scope" if p["route"] == "ask_scope" else
                   "over_ask" if p["route"] == "ask" else "said_none")
        elif k == "out_of_scope":
            key = ("picked_card" if p["route"] == "cards" else "asked_scope" if p["route"] == "ask_scope"
                   else "asked" if p["route"] == "ask" else "correct_none")
        elif k == "two_things":
            key = ("complete" if p["route"] == "cards" and gold <= got else
                   "partial" if gold & (got | pask) else
                   "wrong" if p["route"] in ("cards", "ask_scope") else
                   "asked" if p["route"] == "ask" else "said_none")
        elif k == "scope_unknown":
            key = ("asked_right" if p["route"] == "ask_scope" and gask <= pask and gold <= got else
                   "asked_missing_card" if p["route"] == "ask_scope" and gask <= pask else
                   "gave_without_asking" if p["route"] == "cards" and gask & got else
                   "said_none" if p["route"] == "none" else "other")
        else:
            key = "asked" if p["route"] == "ask" else "other"
        d[key] = d.get(key, 0) + 1
    return m


def read_jsonl(p):
    return [json.loads(l) for l in Path(p).read_text(encoding="utf-8").splitlines() if l.strip()]


def sha(p):
    return hashlib.sha256(Path(p).read_bytes()).hexdigest()


def main(argv=None):
    ap = argparse.ArgumentParser()
    ap.add_argument("--model-dir")
    ap.add_argument("--fake-embedder", action="store_true", help="只給測試用")
    ap.add_argument("--prefix", default="", help="查詢前綴；問句對問句比，預設不加")
    ap.add_argument("--cards", required=True)
    ap.add_argument("--index", required=True)
    ap.add_argument("--calib", required=True)
    ap.add_argument("--eval", action="append", default=[])
    ap.add_argument("--out", required=True)
    a = ap.parse_args(argv)
    embed = FakeEmbedder() if a.fake_embedder else OnnxEmbedder(a.model_dir, a.prefix)
    conf = json.loads(Path(a.cards).read_text(encoding="utf-8"))
    sel = B3(conf["cards"], conf.get("conflicts", []), read_jsonl(a.index), embed)
    thr = sel.calibrate(read_jsonl(a.calib))
    out = Path(a.out)
    out.mkdir(parents=True, exist_ok=True)
    report = {"method": "B3（不訓練：每卡門檻＋可多卡＋可沒有卡＋沒講學制時只針對有不同學制版本的卡反問）", "top_k": TOP_K, "fp_weight": FP_WEIGHT,
              "embedder": "fake" if a.fake_embedder else "bge-small-zh int8 onnx", "thresholds": thr,
              "inputs_sha256": {k: sha(getattr(a, k)) for k in ("cards", "index", "calib")}, "eval": {}}
    for p in a.eval:
        rows = read_jsonl(p)
        vecs = embed([r["q"] for r in rows])
        preds = [sel.decide(r["q"], v) for r, v in zip(rows, vecs)]
        name = Path(p).stem
        report["eval"][name] = {"sha256": sha(p), "metrics": measure(rows, preds)}
        with open(out / f"{name}.b3.jsonl", "w", encoding="utf-8") as f:   # 逐題明細，只留本機
            for r, pr in zip(rows, preds):
                f.write(json.dumps({**r, "pred": pr["route"], "pred_cards": pr["cards"], "pred_ask_scope": pr["ask_scope"],
                                    "pred_why": pr.get("why", ""), "wrong_scope": pr["wrong_scope"],
                                    "scores": {k: round(v, 4) for k, v in pr["scores"].items()}}, ensure_ascii=False) + "\n")
    (out / "b3-report.json").write_text(json.dumps(report, ensure_ascii=False, indent=1), encoding="utf-8")
    print(json.dumps({k: v["metrics"] for k, v in report["eval"].items()}, ensure_ascii=False, indent=1))
    return report


if __name__ == "__main__":
    main()
