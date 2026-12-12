"""問校務詞彙卡：用本機 Qwen 讀嘉中的學校文件，寫出學生會用的說法與問法（離線產生，網站只讀結果）。

為什麼：學生問的字常常不在文件裡（文件寫「無故缺席」，學生說「放鳥」）。關鍵字比對與語意檢索都只看得到
文件自己的字，詞彙卡把「學生會怎麼說、怎麼問」先寫好，問校務比對時一起看（doc2query 的做法）。

輸入：`node tools/qa-bench/corpus.js DIR` 產生的 DIR/docs.json（只有嘉中公開內容：標題與切好的段落）。
輸出：docs/data/qa-vocab/cysh.json
  { "version": 1, "model": …, "prompt_version": …, "cards": { 文件編號: { "h": 內容雜湊, "terms": [...], "questions": [...] } } }
  只做「學生手冊」「學校網頁」兩類（公告另外處理）。內容沒變、模型與提示詞沒變的文件沿用舊的卡，不重做。
  時間用完就先存，下次接著做。

模型：Qwen3-4B Q4_K_M（與 qwen_annotate.py 相同檔案，先檢查 sha256），llama.cpp 本機推論，不開思考、
temperature 0、JSON schema 文法。不連任何外部服務；log 只印數量，不印標題、編號或內容。

  python tools/qa_vocab_cards.py --corpus DIR --model-file model.gguf [--out docs/data/qa-vocab/cysh.json]
                                 [--budget-minutes 300] [--limit 0] [--threads 4]
"""

import argparse
import hashlib
import json
import os
import re
import sys
import time
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
DEFAULT_OUT = ROOT / "docs" / "data" / "qa-vocab" / "cysh.json"

MODEL_TAG = "qwen3-4b-q4km"
MODEL_SHA256 = "7485fe6f11af29433bc51cab58009521f205840f5b4ae3a32fa7f92e8534fdf5"

KINDS = ("handbook", "info")
WINDOW = 1200          # 每次給模型讀的字數
MAX_WINDOWS = 3        # 長文件最多讀三段（開頭、中間、結尾）
MAX_TERMS = 12
MAX_QUESTIONS = 8

# 不給具體的詞當例子：小模型會把例子照抄到不相干的文件上（試過「放鳥、睡過頭」，連保險頁都出現）。
SYSTEM_PROMPT = (
    "你在幫台灣一所高中的校務問答系統做「詞彙卡」。學生提問時用的是平常講話的字：口語、簡稱、俗稱，"
    "或直接講自己遇到的情況，和學校文件的正式用語常常不一樣，所以照字面比對會找不到這份文件。\n"
    "讀完文件後輸出 JSON：\n"
    "- terms：學生講到這份文件裡的事情時，可能會用的字。每個 2 到 6 個字，最多 10 個，"
    "盡量是文件裡沒有出現的說法；每個都要和這份文件的內容有關，而且講不同的事。"
    "不要寫校名，也不要寫「學生」「規定」這類空泛的字。\n"
    "- questions：學生真的會問、而且這份文件能回答的問題，用學生的口吻，每題 25 字以內，最多 6 題，"
    "要分別問到文件裡不同的事，不要同一件事換句話問。\n"
    "只能根據文件內容，不要寫文件沒有談到的事。一律用台灣繁體中文。"
)
PROMPT_VERSION = hashlib.sha256((SYSTEM_PROMPT + "|w%d|m%d" % (WINDOW, MAX_WINDOWS)).encode("utf-8")).hexdigest()[:12]

RESPONSE_SCHEMA = {
    "type": "object",
    "properties": {
        "terms": {"type": "array", "items": {"type": "string", "maxLength": 8}, "maxItems": 10},
        "questions": {"type": "array", "items": {"type": "string", "maxLength": 30}, "maxItems": 6},
    },
    "required": ["terms", "questions"],
}

GENERIC_TERMS = {
    "學校", "學生", "規定", "辦法", "要點", "嘉中", "嘉義高中", "本校", "同學", "老師", "文件", "資料", "相關",
    "問題", "事項", "內容", "注意", "注意事項", "說明", "公告", "規則", "資訊",
}
# 個人稱呼（「林小姐」）：聯絡頁上的人名對搜尋沒有幫助，不寫進卡片。
PERSONAL = re.compile(r"[\u4e00-\u9fff](?:小姐|先生|女士)")


def log(*parts):
    print("qa-vocab:", *parts, flush=True)


def clean(text):
    return re.sub(r"\s+", " ", str(text or "")).strip()


def compact(text):
    return re.sub(r"[\s　，。、；：！？,.;:!?「」『』（）()《》〈〉\-—_/|]+", "", str(text or ""))


def doc_text(doc):
    """標題以外的段落接起來（第一段是標題本身）。"""
    passages = [clean(p) for p in (doc.get("passages") or [])]
    title = clean(doc.get("title"))
    return " ".join(p for p in passages if p and p != title)


def windows(text):
    """長文件分段讀：開頭、中間、結尾各一段；短文件只讀一次。"""
    if len(text) <= WINDOW:
        return [text] if text else []
    starts = [0, (len(text) - WINDOW) // 2, len(text) - WINDOW][:MAX_WINDOWS]
    out = []
    for s in starts:
        piece = text[s:s + WINDOW]
        if piece not in out:
            out.append(piece)
    return out


def content_hash(doc):
    body = clean(doc.get("title")) + "\n" + doc_text(doc)
    return hashlib.sha256(body.encode("utf-8")).hexdigest()[:16]


def user_prompt(title, excerpt):
    return "文件標題：" + clean(title) + "\n文件內容（節錄）：\n" + excerpt


def eligible(doc):
    return str(doc.get("id", "")).startswith("cysh-") and doc.get("kind") in KINDS and bool(doc_text(doc))


def tidy(card, title):
    """模型輸出整理：去空白、去重、拿掉標題已有的詞和空泛的詞、限制數量與長度。"""
    title_c = compact(title)
    terms, seen = [], set()
    for t in card.get("terms") or []:
        c = compact(t)
        if not (2 <= len(c) <= 8) or c in GENERIC_TERMS or c.lower() in seen or c in title_c or PERSONAL.search(c):
            continue
        seen.add(c.lower())
        terms.append(c)
    questions, seen_q = [], set()
    for q in card.get("questions") or []:
        # 小模型偶爾在問句尾巴留下引號、逗號（「…嗎？',？」）
        q = re.sub(r"[\s'\"‘’“”,，、。.]+([？?]*)$", r"\1", clean(q))
        q = re.sub(r"([？?])[？?\s'\"‘’“”,，]*$", r"\1", q)
        c = compact(q)
        if len(c) < 4 or len(q) > 40 or c in seen_q or PERSONAL.search(c):
            continue
        seen_q.add(c)
        questions.append(q if re.search(r"[？?]$", q) else q + "？")
    return {"terms": terms[:MAX_TERMS], "questions": questions[:MAX_QUESTIONS]}


def merge_cards(parts):
    """長文件分段產生的卡合併：每段輪流取，讓後段的內容也進得來。"""
    terms, questions = [], []
    for key, out, cap in (("terms", terms, MAX_TERMS), ("questions", questions, MAX_QUESTIONS)):
        seen = set()
        lists = [p.get(key) or [] for p in parts]
        i = 0
        while len(out) < cap and any(i < len(l) for l in lists):
            for l in lists:
                if i < len(l) and compact(l[i]) not in seen and len(out) < cap:
                    seen.add(compact(l[i]))
                    out.append(l[i])
            i += 1
    return {"terms": terms, "questions": questions}


def load_existing(path):
    try:
        data = json.loads(Path(path).read_text(encoding="utf-8"))
    except (OSError, ValueError):
        return {}
    if data.get("model") != MODEL_TAG or data.get("prompt_version") != PROMPT_VERSION:
        return {}
    return data.get("cards") or {}


def plan(docs, existing):
    """要做的文件：沒有卡、或內容改過的。手冊先做，再做學校網頁。"""
    todo = []
    for doc in docs:
        if not eligible(doc):
            continue
        old = existing.get(doc["id"])
        if old and old.get("h") == content_hash(doc):
            continue
        todo.append(doc)
    todo.sort(key=lambda d: (KINDS.index(d["kind"]), d["id"]))
    return todo


def document(cards):
    return {
        "version": 1,
        "model": MODEL_TAG,
        "prompt_version": PROMPT_VERSION,
        "note": "問校務詞彙卡：Qwen 離線讀嘉中學校文件後寫出的學生說法與問法，只給問校務比對用；不是學校的正式內容。",
        "cards": {k: cards[k] for k in sorted(cards)},
    }


def write(path, cards):
    path = Path(path)
    path.parent.mkdir(parents=True, exist_ok=True)
    tmp = path.with_suffix(".tmp")
    tmp.write_text(json.dumps(document(cards), ensure_ascii=False, indent=0, separators=(",", ":")) + "\n", encoding="utf-8")
    os.replace(tmp, path)


def run(docs, existing, generate, out, budget_seconds, limit=0, clock=time.monotonic):
    """generate(title, excerpt) → {"terms": [...], "questions": [...]}。回傳 (做了幾份, 失敗幾份, 剩幾份)。"""
    titles = {d["id"]: d.get("title") for d in docs if eligible(d)}
    # 舊的卡用現在的整理規則再整理一次（規則改了不必重新推論）；文件不見了就拿掉。
    cards = {}
    for k, v in existing.items():
        if k in titles:
            card = tidy(v, titles[k])
            card["h"] = v.get("h", "")
            cards[k] = card
    todo = plan(docs, existing)
    if limit:
        todo = todo[:limit]
    start = clock()
    done = failed = 0
    for i, doc in enumerate(todo):
        if clock() - start > budget_seconds:
            write(out, cards)
            return done, failed, len(todo) - i
        try:
            parts = [tidy(generate(doc["title"], w), doc["title"]) for w in windows(doc_text(doc))]
            card = merge_cards(parts)
            card["h"] = content_hash(doc)
            cards[doc["id"]] = card
            done += 1
        except Exception:  # 單份失敗不中斷；下次再做
            failed += 1
        if (done + failed) % 25 == 0:
            write(out, cards)
    write(out, cards)
    return done, failed, 0


def sha256_file(path):
    h = hashlib.sha256()
    with open(path, "rb") as fh:
        for chunk in iter(lambda: fh.read(1 << 20), b""):
            h.update(chunk)
    return h.hexdigest()


def llama_generator(model_file, threads):
    """llama.cpp 本地推論：Qwen3 關掉思考（空的 think 區塊），JSON schema 文法。"""
    from llama_cpp import Llama, LlamaGrammar

    llm = Llama(model_path=str(model_file), n_ctx=4096, n_threads=threads, verbose=False)
    grammar = LlamaGrammar.from_json_schema(json.dumps(RESPONSE_SCHEMA, ensure_ascii=False), verbose=False)

    def generate(title, excerpt):
        prompt = (
            "<|im_start|>system\n" + SYSTEM_PROMPT + "<|im_end|>\n"
            "<|im_start|>user\n" + user_prompt(title, excerpt) + "<|im_end|>\n"
            "<|im_start|>assistant\n<think>\n\n</think>\n\n"
        )
        out = llm.create_completion(prompt, max_tokens=400, temperature=0, grammar=grammar, stop=["<|im_end|>"])
        return json.loads(out["choices"][0]["text"])

    return generate


def main(argv=None):
    p = argparse.ArgumentParser(description=__doc__.split("\n")[0])
    p.add_argument("--corpus", required=True, help="corpus.js 的輸出資料夾（讀 docs.json）")
    p.add_argument("--model-file", required=True)
    p.add_argument("--out", default=str(DEFAULT_OUT))
    p.add_argument("--budget-minutes", type=float, default=300)
    p.add_argument("--limit", type=int, default=0)
    p.add_argument("--threads", type=int, default=os.cpu_count() or 4)
    p.add_argument("--skip-sha-check", action="store_true", help="只給測試用")
    args = p.parse_args(argv)

    docs = json.loads((Path(args.corpus) / "docs.json").read_text(encoding="utf-8"))
    if not args.skip_sha_check and sha256_file(args.model_file) != MODEL_SHA256:
        print("qa-vocab: model file sha256 mismatch, refusing to run", file=sys.stderr)
        return 2
    existing = load_existing(args.out)
    todo = plan(docs, existing)
    log("eligible", sum(1 for d in docs if eligible(d)), "existing", len(existing), "todo", len(todo))
    # 沒有要做的文件就不載入模型（只把舊的卡重新整理後存檔）。
    loaded = {}

    def generate(title, excerpt):
        if "fn" not in loaded:
            loaded["fn"] = llama_generator(args.model_file, args.threads)
        return loaded["fn"](title, excerpt)

    done, failed, left = run(docs, existing, generate, args.out, args.budget_minutes * 60, args.limit)
    log("done", done, "failed", failed, "left", left)
    return 0


if __name__ == "__main__":
    sys.exit(main())
