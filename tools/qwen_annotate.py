#!/usr/bin/env python3
"""讓 Qwen 先替每則公告猜分類（預先算好，給標記頁的「Qwen 確認」模式用）。

在 GitHub Actions 跑（.github/workflows/qwen-annotate.yml）：模型在執行機上本地推論，
公告標題不送到任何外部服務。結果是一個 gzip JSON，存進私有儲存 restricted-data
的 qwen/annotations.json.gz（只有管理員讀得到），不進公開的 repo。

只補「還沒猜過」或「標題／處室／提示詞改過」的公告，最新的先做；時間用完就先存檔，
下一次排程接著做。紀錄（log）只印數量，不印標題或學校，因為公開 repo 的 Actions 紀錄是公開的。

用法：
  python tools/qwen_annotate.py --model-file Qwen3-4B-Q4_K_M.gguf \
      --existing old.json.gz --out out/qwen/annotations.json.gz --budget-minutes 300
"""
import argparse
import gzip
import hashlib
import json
import os
import re
import sys
import time
from datetime import datetime, timezone
from pathlib import Path

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from qwen_label_check import IDS, RESPONSE_SCHEMA, SYSTEM_PROMPT, parse_category, user_prompt  # noqa: E402

SCHEMA_VERSION = 1
MODEL_TAG = "qwen3-4b-q4km"
MODEL_SHA256 = "7485fe6f11af29433bc51cab58009521f205840f5b4ae3a32fa7f92e8534fdf5"
# 提示詞或回答格式一改，版本就跟著變，舊的猜測會被重做。
PROMPT_VERSION = hashlib.sha256(
    (SYSTEM_PROMPT + "\n" + json.dumps(RESPONSE_SCHEMA, ensure_ascii=False, sort_keys=True)).encode("utf-8")
).hexdigest()[:12]
DATA_FILES = ("announcements.json", "archive.json")

# Qwen 常把「比賽的結果」猜成競賽（使用者確認 50 則時最大的問題）。猜成競賽、但標題明顯是結果時改成榮譽榜。
# 只看標題、不重新推論：規則一改，舊的猜測直接重算，所以版本號 FIX_VERSION 要跟著改。
# h2（2026-12-09）：使用者決定教師研習歸教職員，Qwen 猜研習活動、但對象明顯是老師時改成教職員。
# h3（2026-12-10）：Claude 讀嘉中 2,460 則內文後比對，Qwen 主分類只對 58%。依最常見的錯法補規則：
#   資安通報、會計、政風、人事、職缺 → 教職員；外部比賽 → 競賽；外校營隊講座 → 研習活動；
#   大學招生 → 升學（不是本校招生）；教學研討會、增能 → 教職員。
FIX_VERSION = "h3"
HONOR_STRONG = re.compile(
    r"榮獲|恭賀|狂賀|恭喜|賀[！!~～\s]|^[【\[(（★\s]*賀|勇奪|奪得|奪下|再創佳績|佳績|大放異彩|"
    r"得獎名單|獲獎名單|得獎公告|獲獎公告|錄取名單|頒獎典禮|放榜")
HONOR_WEAK = re.compile(
    r"名單|榜單|頒獎|金牌|銀牌|銅牌|冠軍|亞軍|季軍|榜首|捷報|第[一二三四五六七八九十\d]+名(?!額)|佳作|特優|優等|甲等|"
    r"入圍|晉級|得獎|獲獎|錄取|優異|亮眼")
HONOR_BLOCK = re.compile(r"報名|辦法|簡章|計畫|徵件|徵稿|徵選|規程|賽程|規則|說明會")
TEACHER = re.compile(r"教師|老師|教職員|教育人員|校長|公\(差\)假|公差假|行政人員|輔導人員|(?<!校外)教學|研討會|增能|教案|共備|專業社群")
STUDENT = re.compile(r"學生|同學|師生|高中生|國中生|青少年|家長|親子|營隊|冬令營|夏令營")
STAFF_OFFICE = re.compile(r"資安|主計|會計|政風|人事|出納")
STAFF_TITLE = re.compile(r"漏洞|資安(?:事件|通報|訊息|預警)|會計月報|決算|預算|政風|出席費|稿費|採購|招標|職缺|約聘|約用|"
                         r"代理教師|代課教師|教師甄選|在職專班|公務人員")
CONTEST = re.compile(r"比賽|大賽|競賽|徵件|徵文|徵稿|選拔|盃")
ACTIVITY = re.compile(r"營隊|(?<!武)營(?![業運養造])|講座|研習|工作坊|博覽會|展覽|特展|體驗|參訪|參觀|講堂|演講")
UNIVERSITY = re.compile(r"大學|科技大學|科大|學系|學士|專班|四技|二專|二技|碩士|留學")
ADMISSION = re.compile(r"招生|入學|甄試|甄選|申請|說明會|博覽會|升學|學習歷程")
OWN_SCHOOL = re.compile(r"本校|國中|新生|免試|續招|編班|轉學")
NOT_STUDENT = re.compile(r"推廣教育|推廣部|學分班|證照班|研究班|進修|校友|系友|寄宿家庭")


def fix_category(category, item):
    """Qwen 的答案加上規則修正（只看標題與處室，不重新推論）。"""
    title = str(item.get("title") or "")
    office = str(item.get("source_category") or "")
    for_staff = (STAFF_OFFICE.search(office) or STAFF_TITLE.search(title)) and not STUDENT.search(title)
    if category in ("行政公告", "一般") and for_staff:
        return "教職員"
    if category == "一般" and not NOT_STUDENT.search(title):
        if UNIVERSITY.search(title) and ADMISSION.search(title) and not OWN_SCHOOL.search(title):
            return "升學"
        if CONTEST.search(title):
            category = "競賽"   # 下面再看是不是比賽結果
        elif ACTIVITY.search(title):
            return "教職員" if TEACHER.search(title) and not STUDENT.search(title) else "研習活動"
    if category == "招生編班" and UNIVERSITY.search(title) and not OWN_SCHOOL.search(title):
        return "升學"
    if category == "競賽":
        if HONOR_STRONG.search(title) or (HONOR_WEAK.search(title) and not HONOR_BLOCK.search(title)):
            return "榮譽榜"
    elif category == "研習活動":
        if (TEACHER.search(title) or TEACHER.search(office)) and not STUDENT.search(title):
            return "教職員"
    return category
CHECKPOINT_EVERY = 200


def row_of(item):
    return {"title": str(item.get("title") or ""), "office": str(item.get("source_category") or "")}


def title_hash(item):
    row = row_of(item)
    return hashlib.sha256((row["office"].strip() + "\n" + row["title"].strip()).encode("utf-8")).hexdigest()[:16]


SCHOOL_PRIORITY = ("cysh", "cygsh")  # 嘉中先做、嘉女其次，其他學校最後


def school_rank(item):
    school = school_of(item)
    return SCHOOL_PRIORITY.index(school) if school in SCHOOL_PRIORITY else len(SCHOOL_PRIORITY)


def load_items(data_dir):
    """公開檔＋（Actions 還原後的）其他學校資料；依編號去重。
    順序：嘉中 → 嘉女 → 其他學校，每組內新的在前。"""
    seen = {}
    for name in DATA_FILES:
        path = Path(data_dir) / name
        if not path.exists():
            continue
        data = json.loads(path.read_text(encoding="utf-8"))
        for item in data.get("items") or []:
            if not isinstance(item, dict):
                continue
            iid = str(item.get("id") or "")
            if not iid or not str(item.get("title") or "").strip() or iid in seen:
                continue
            seen[iid] = item
    items = list(seen.values())
    items.sort(key=lambda it: (str(it.get("date") or it.get("first_seen") or ""), str(it.get("id"))), reverse=True)
    items.sort(key=school_rank)  # 穩定排序：學校優先，組內保留新到舊
    return items


def load_existing(path):
    if not path or not Path(path).exists():
        return {}
    raw = Path(path).read_bytes()
    if raw[:2] == b"\x1f\x8b":
        raw = gzip.decompress(raw)
    data = json.loads(raw.decode("utf-8"))
    if not isinstance(data, dict) or data.get("schema_version") != SCHEMA_VERSION:
        return {}
    out = {}
    for row in data.get("items") or []:
        if isinstance(row, dict) and row.get("id") and row.get("category") in IDS:
            out[str(row["id"])] = row
    return out


def school_of(item_or_row):
    return str(item_or_row.get("school") or str(item_or_row.get("id") or "").split("-")[0])


def plan(items, existing):
    """回傳 (要做的公告, 保留的舊結果)。
    舊結果只在「那所學校這次有資料、但公告已不在」時才丟掉；資料沒還原成功的學校，舊結果原樣保留。"""
    present = {str(it["id"]): it for it in items}
    schools = {school_of(it) for it in items}
    keep, todo = {}, []
    for iid, row in existing.items():
        if iid not in present and school_of(row) in schools:
            continue
        keep[iid] = row
    for item in items:
        iid = str(item["id"])
        old = keep.get(iid)
        fresh = old and old.get("title_hash") == title_hash(item) and old.get("prompt_version") == PROMPT_VERSION \
            and old.get("model") == MODEL_TAG
        if not fresh:
            todo.append(item)
        elif old.get("fix") != FIX_VERSION:  # 修正規則改了：用 Qwen 原本的答案重算，不必重新推論
            raw = old.get("raw") if old.get("raw") in IDS else old["category"]
            keep[iid] = dict(old, raw=raw, category=fix_category(raw, item), fix=FIX_VERSION)
    return todo, keep


def document(rows):
    items = sorted(rows.values(), key=lambda r: r["id"])
    return {
        "schema_version": SCHEMA_VERSION,
        "model": MODEL_TAG,
        "prompt_version": PROMPT_VERSION,
        "rules": FIX_VERSION,
        "generated_at": datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ"),
        "items": items,
    }


def write_gz(path, doc):
    path = Path(path)
    path.parent.mkdir(parents=True, exist_ok=True)
    body = json.dumps(doc, ensure_ascii=False, separators=(",", ":")).encode("utf-8")
    tmp = path.with_suffix(path.suffix + ".tmp")
    tmp.write_bytes(gzip.compress(body, mtime=0))
    os.replace(tmp, path)


def annotate(items, existing, classify, out, budget_seconds, limit=0, clock=time.monotonic):
    todo, rows = plan(items, existing)
    if limit:
        todo = todo[:limit]
    start = clock()
    done = failed = 0
    for item in todo:
        if clock() - start > budget_seconds:
            break
        try:
            category = classify(row_of(item))
        except Exception:  # 單則失敗不中斷；下次再試
            category = None
        if category not in IDS:
            failed += 1
            continue
        rows[str(item["id"])] = {
            "id": str(item["id"]), "school": school_of(item), "category": fix_category(category, item),
            "raw": category, "fix": FIX_VERSION,
            "title_hash": title_hash(item), "prompt_version": PROMPT_VERSION, "model": MODEL_TAG,
        }
        done += 1
        if done % CHECKPOINT_EVERY == 0:
            write_gz(out, document(rows))
            print("qwen-annotate: {} done, {} failed so far".format(done, failed), flush=True)
    write_gz(out, document(rows))
    remaining = len(todo) - done - failed
    stats = {"total": len(items), "todo": len(todo), "done": done, "failed": failed,
             "remaining": max(0, remaining), "stored": len(rows)}
    print("qwen-annotate: {total} items, {todo} to do, {done} done, {failed} failed, "
          "{remaining} left for next run, {stored} stored".format(**stats), flush=True)
    return stats


def sha256_file(path):
    h = hashlib.sha256()
    with open(path, "rb") as fh:
        for chunk in iter(lambda: fh.read(1 << 20), b""):
            h.update(chunk)
    return h.hexdigest()


def llama_classifier(model_file, threads):
    """llama.cpp 本地推論：Qwen3 關掉思考（空的 think 區塊），用 JSON schema 文法限制只能回 13 類之一。"""
    from llama_cpp import Llama, LlamaGrammar

    llm = Llama(model_path=str(model_file), n_ctx=2048, n_threads=threads, verbose=False)
    grammar = LlamaGrammar.from_json_schema(json.dumps(RESPONSE_SCHEMA, ensure_ascii=False), verbose=False)

    def classify(row):
        prompt = (
            "<|im_start|>system\n" + SYSTEM_PROMPT + "<|im_end|>\n"
            "<|im_start|>user\n" + user_prompt(row) + "<|im_end|>\n"
            "<|im_start|>assistant\n<think>\n\n</think>\n\n"
        )
        out = llm.create_completion(prompt, max_tokens=32, temperature=0, grammar=grammar, stop=["<|im_end|>"])
        return parse_category(out["choices"][0]["text"])

    return classify


def main(argv=None):
    p = argparse.ArgumentParser(description=__doc__.split("\n")[0])
    p.add_argument("--data-dir", default="docs/data")
    p.add_argument("--model-file", required=True)
    p.add_argument("--existing", default="")
    p.add_argument("--out", required=True)
    p.add_argument("--budget-minutes", type=float, default=300)
    p.add_argument("--limit", type=int, default=0, help="最多做幾則（0 = 不限，試跑用）")
    p.add_argument("--threads", type=int, default=os.cpu_count() or 4)
    p.add_argument("--skip-sha-check", action="store_true", help="本機換模型試驗用；Actions 不可用")
    args = p.parse_args(argv)

    if not args.skip_sha_check and sha256_file(args.model_file) != MODEL_SHA256:
        print("qwen-annotate: model file sha256 mismatch, refusing to run", file=sys.stderr)
        return 1
    items = load_items(args.data_dir)
    existing = load_existing(args.existing)
    print("qwen-annotate: prompt {} / {} existing".format(PROMPT_VERSION, len(existing)), flush=True)
    classify = llama_classifier(args.model_file, args.threads)
    annotate(items, existing, classify, args.out, args.budget_minutes * 60, args.limit)
    return 0


if __name__ == "__main__":
    sys.exit(main())
