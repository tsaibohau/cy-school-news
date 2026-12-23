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

PACK_VERSION = "2026-12-23.16"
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


_DOC_CACHE: dict = {}


def official_docs(official: dict, allow_unverified: bool = False) -> dict:
    """把 official/ 的章節做成 locator.Doc（算一次就快取）。雜湊沒對上網站的章節預設不用。"""
    import locator as L
    key = (id(official), allow_unverified)
    if key not in _DOC_CACHE:
        _DOC_CACHE[key] = {did: L.Doc(rec["text"]) for did, rec in official.items()
                           if rec.get("revision_match") or allow_unverified}
    return _DOC_CACHE[key]


def card_input_official(card: dict, db: dict, official: dict, with_title: bool = False,
                        with_offices: bool = False, allow_unverified: bool = False,
                        locator_cfg: dict | None = None):
    """--source official：只放官方原文段落。回傳（輸入文字, 報表）；不輸出時輸入是空字串、報表有 reject。

    資訊條（摘要）只當定位器；卡片標題和答案句不讀（DOT_RULES 第 2 條：卡片答案句和標題是 Claude 寫的）。
    涵蓋率用卡片「全部」資訊條算，引用學校網頁或維基的資訊條找不到原文也算沒定位到，預設就不輸出。"""
    import locator as L
    if with_title:
        sys.exit("--with-title 已移除：卡片標題是 Claude 寫的，不能進訓練輸入（DOT_RULES 第 2 條）")
    facts = fact_map(db)
    docs = official_docs(official, allow_unverified)
    refs = [r for r in (card.get("fact_refs") or []) if r in facts]
    locs, unverified = [], []
    for ref in refs:
        src = facts[ref].get("source", "")
        if src in official and src not in docs:
            unverified.append(src)
        locs.append((ref, src, facts[ref].get("text", "")))
    if not refs:
        return "", {"reject": "no_fact_refs", "locators": [], "coverage": 0.0, "located": 0, "total": 0}
    passages, rep = L.locate_card(locs, docs, locator_cfg, total_refs=len(refs))
    rep["unverified_docs"] = sorted(set(unverified))
    if not passages:
        return "", rep
    for e in rep["locators"]:            # 2026-12-22.6：讀不確定的表格整張卡不用
        if e.get("status") == "ok" and e.get("doc") in docs and not table_ok(L, docs[e["doc"]], e.get("units") or []):
            rep["reject"] = "table_excluded"
            return "", rep
    lines = [f"原文：{x}" for x in passages]
    if with_offices:
        offices = office_map(db)
        lines += [f"處室：{offices[o]['name']}" for o in card.get("offices") or [] if o in offices]
    return "\n".join(lines), rep


def table_ok(L, d, ks) -> bool:
    """選到的段落如果有表格（或提到表格），每一張表都要讀得確定（L.table_certain）才算可以用。"""
    ks = sorted(ks)
    text = "\n".join(d.units[k]["text"] for k in ks)
    rows = [k for k in ks if L.rowlike(d, k)]
    if not rows and not L.table_signals(text):
        return True
    if not rows:
        return False                      # 提到表格（附表、同上、欄）卻沒有讀到表格列
    # 每一列所在的「整串表格列」（原文裡連續的那一段，不只選到的列）都要讀得確定
    def full_run(k):
        a = k
        while a - 1 >= 0 and L.rowlike(d, a - 1):
            a -= 1
        b = k
        while b + 1 < len(d.units) and L.rowlike(d, b + 1):
            b += 1
        return tuple(range(a, b + 1))
    if not all(L.table_run_ok(d, list(r)) for r in {full_run(k) for k in rows}):
        return False
    if any(k not in ks for r in {full_run(k) for k in rows} for k in r):
        return False                      # 只拿到表格的一部分
    # 表格以外的文字也不能有「同上」「欄」這種只有對著表才看得懂的字
    other = "\n".join(d.units[k]["text"] for k in ks if k not in rows)
    return not re.search(r"同上|仝上|〃", other)


def official_fact_passages(db: dict, official: dict, allow_unverified: bool = False,
                           locator_cfg: dict | None = None, cards: list | None = None) -> list[dict]:
    """fact 模式（2026-12-22.3 起的預設）：一條資訊條＝一個訓練單位。
    每條資訊條自己在官方原文裡定位、自己做補齊檢查；成功的才輸出，同一段原文只留一份。
    卡片其他資訊條找不到（例如引用學校網頁）不影響這一條。回傳每條資訊條一筆：
    {"fact_id","doc","card_ids","ok","input","report","split"}。"""
    import locator as L
    facts = fact_map(db)
    docs = official_docs(official, allow_unverified)
    owners: dict[str, list] = {}
    for c in cards if cards is not None else rewritable_cards(db):
        for r in c.get("fact_refs") or []:
            owners.setdefault(r, []).append(c["id"])
    rows, seen = [], {}
    for fid, card_ids in owners.items():
        f = facts.get(fid)
        if not f:
            continue
        did = f.get("source", "")
        row = {"fact_id": fid, "doc": did, "card_ids": card_ids, "ok": False, "candidate": False, "input": "",
               "passage_sha": None, "split": None}
        if did not in official:
            row["report"] = {"status": "no_official_source"}
        elif did not in docs:
            row["report"] = {"status": "unverified_doc"}
        else:
            passages, rep = L.locate_fact(docs[did], f.get("text", ""), locator_cfg)
            row["report"] = rep
            if passages and not table_ok(L, docs[did], rep.get("units") or []):
                # 2026-12-22.6（Dot 驗第五版：hb07-02 表格缺表頭和「同上」列）：讀不確定的表格整段不用
                row["report"] = dict(rep, status="table_excluded")
                passages = None
            if passages:
                text = "\n".join(f"原文：{x}" for x in passages)
                if text in seen:
                    row["report"] = dict(rep, status="duplicate_of", of=seen[text])
                else:
                    seen[text] = fid
                    # ok：每個分句都在原文找到字面證據；needs_check：有分句換了說法，要 07 開源模型核對才能用
                    row.update(ok=rep.get("status") == "ok", candidate=True, input=text,
                               passage_sha=hashlib.sha256(text.encode("utf-8")).hexdigest(),
                               split=split_of(hashlib.sha256(text.encode("utf-8")).hexdigest()))
        rows.append(row)
    return rows


def official_article_passages(official: dict, allow_unverified: bool = False, max_chars: int = 700,
                              stats: dict | None = None) -> list[dict]:
    """article 模式：不用資訊條，直接把每一章切成「一整條」一個訓練單位。
    - 有條列的章：每個最上層項目（例如「三、」到「四、」之間，含子項、但書、表格、附註）一段；
      太長（超過 max_chars）就拆成下一層的項目，每段前面帶上那一條的引言（引言 80 字以內）。
    - 沒有條列的段落（散文）：相鄰的併成一段，不超過 max_chars。
    - 2026-12-22.5（Dot 驗第四版）：
      * 表格一律「整張表」一段：表頭（第一列）＋各列＋表下的「註」，前面帶表格的引言；表太長就分幾段，
        每段都重複表頭和附註。表格前面那一句不是「如下表：」這種引言的（例如「（二）外套：…」），
        表格不算那一項的，不會被接到它後面（第 13 章服儀表格：裙裝那幾列被接到外套說明下）。
      * 只有修訂紀錄（「中華民國○年○月○日校務會議通過」「○年○月○日修正」）的行不算規定，拿掉；
        拿掉以後沒剩規定的段落整段不用（第 28 章開頭）。
    還是太長的（單一項目就超過）不用。stats 會記 too_long／history_only 數量。"""
    import locator as L
    docs = official_docs(official, allow_unverified)
    rows = []
    st = stats if stats is not None else {}
    st.setdefault("too_long", 0)
    st.setdefault("history_only", 0)
    st.setdefault("history_lines_dropped", 0)
    for k_ in ("history_mixed", "no_context", "table_uncertain", "loose_fragment", "heading_inside",
               "note_without_table", "figure_zone", "truncated", "context_uncertain", "orphan_after_break"):
        st.setdefault(k_, 0)

    def emit(did, d, ks, lead=None, piece=False):
        """piece=True：這一段是從太長的一條拆出來的（前面帶的是上一層的引言）。"""
        hist = [k for k in ks if L.is_history(d.units[k]["text"])]
        st["history_lines_dropped"] += len(hist)
        ks = [k for k in ks if k not in hist]
        body = [d.units[k]["text"] for k in ks]
        # 只剩章名（短、沒有標點）或什麼都不剩 → 沒有規定
        if sum(len(x) for x in body) < 12 or (len(body) == 1 and len(body[0]) < 20
                                              and not re.search(r"[，。；：]", body[0])):
            if hist:
                st["history_only"] += 1
            return
        joined = "\n".join(body)
        # 2026-12-22.6 保守排除（Dot 驗第五版，真手冊上第五版的修法沒生效）：
        # 1. 還有任何修訂紀錄（日期＋通過／修正…，各種日期寫法）→ 整段不用
        if L.has_history(joined):
            st["history_mixed"] += 1
            return
        # 2. 沒有上下文：第一句是「但」「前項」「同上」這種要接前文的；最後一句是「…如下：」卻沒有下文
        if L.REF_START.match(body[0]) or L.LEAD_IN.search(body[-1]):
            st["no_context"] += 1
            return
        # 3. 表格：讀得不確定（沒表頭、欄數不一、有「同上」、中間夾句子、只提到附表）→ 整段不用；
        if not table_ok(L, d, ks):
            st["table_uncertain"] += 1
            return
        # 2026-12-22.7（Dot 驗第六版：第 35 章表格附註和殘列、:270 截在括號中、第 13 章圖後條款接錯）
        has_table = any(L.rowlike(d, k) for k in ks)
        # 3a. 有「註」但沒有確定的表格一起 → 多半是被擋掉的表格留下的附註，不用
        if any(d.units[k]["note"] for k in ks) and not has_table:
            st["note_without_table"] += 1
            return
        # 3a'. 在圖表區裡（圖樣、示範圖、多欄說明表抽出來的零碎文字）→ 不用
        if set(ks) & L.figure_zone(d):
            st["figure_zone"] += 1
            return
        # 3b. 提到圖或附表（下圖、附表、圖示…），段落裡卻沒有確定的表格 → 不用
        if any(L.FIGURE_WORDS.search(x) for x in body) and not has_table:
            st["figure_zone"] += 1
            return
        # 3c. 截斷：括號沒成對、第一句以標點開頭、最後一句沒有句尾標點（表格列除外）
        opens = joined.count("（") + joined.count("(")
        closes = joined.count("）") + joined.count(")")
        if opens != closes or re.match(r"^[，、。；：）)」』]", body[0]) or \
                (not L.rowlike(d, ks[-1]) and not re.search(r"[。；！？」』）)]$", body[-1])):
            st["truncated"] += 1
            return
        # 3d. 和上層標題之間被小標題、圖表、註隔開 → 不知道真正屬於哪一條，不用
        if not all(L.chain_ok(d, k) for k in ks):
            st["context_uncertain"] += 1
            return
        # 4. 拆出來的段落裡沒有任何有編號的項目（也不是確定的表格）→ 零散的句子，可能掛錯引言
        if piece and not any(d.units[k]["level"] is not None for k in ks) \
                and not any(L.rowlike(d, k) for k in ks):
            st["loose_fragment"] += 1
            return
        # 5. 段落中間有像標題的行（短、沒標點、沒空白）→ 可能把下一個大項併進來了
        if any(len(x) <= 16 and not re.search(r"[，。；：、]", x) and " " not in x
               and d.units[k]["level"] is None for k, x in zip(ks[1:], body[1:])):
            st["heading_inside"] += 1
            return
        lines = ([lead] if lead is not None else []) + body
        if sum(len(x) for x in lines) > max_chars:
            st["too_long"] += 1
            return
        text = "\n".join(f"原文：{x}" for x in lines)
        sha = hashlib.sha256(text.encode("utf-8")).hexdigest()
        stab, why = classify_stability(text)
        rows.append({"id": f"article:{did}:{ks[0]}", "doc": did, "input": text, "passage_sha": sha,
                     "split": split_of(sha), "chars": sum(len(x) for x in lines),
                     "source": source_of(official, did, ([lead] if lead is not None else []) + body),
                     "stability": stab, "stability_why": why})

    def emit_table(did, d, ks, lead=None, piece=False):
        """一張表（表頭＋各列＋註）：放得下就一段；放不下就分段，每段都帶表頭和註。"""
        rows_ = [k for k in ks if not d.units[k]["note"]]
        notes = [k for k in ks if d.units[k]["note"]]
        if not rows_:
            emit(did, d, ks, lead, piece)
            return
        head, body = rows_[0], rows_[1:]
        fixed = len(lead or "") + len(d.units[head]["text"]) + sum(len(d.units[k]["text"]) for k in notes)
        if fixed + sum(len(d.units[k]["text"]) for k in body) <= max_chars or not body:
            emit(did, d, [head] + body + notes, lead, piece)
            return
        chunk, size = [], fixed
        for k in body:
            n = len(d.units[k]["text"])
            if chunk and size + n > max_chars:
                emit(did, d, [head] + chunk + notes, lead, True)
                chunk, size = [], fixed
            chunk.append(k)
            size += n
        if chunk:
            emit(did, d, [head] + chunk + notes, lead, True)

    def runs(d, ks):
        """把一串沒有條列編號的段落分成「表格」和「一般段落」兩種連續的組。表格組含表下的註。"""
        out, cur, kind = [], [], None
        for k in ks:
            u = d.units[k]
            t = "table" if (L.rowlike(d, k) or (u["note"] and kind == "table")) else "plain"
            if t != kind and cur:
                out.append((kind, cur))
                cur = []
            kind = t
            cur.append(k)
        if cur:
            out.append((kind, cur))
        return out

    def table_lead(d, first, default):
        """表格的引言：表格前一段是「…如下表：」就用它，否則用上一層的引言。"""
        if first - 1 >= 0 and L.LEAD_IN.search(d.units[first - 1]["text"]) \
                and "表" in d.units[first - 1]["text"] and len(d.units[first - 1]["text"]) <= 120:
            return d.units[first - 1]["text"]
        return default

    def walk(did, d, root, lead=None):
        blk = L.item_block(d, root)
        extra = len(lead) if lead else 0
        # 這一條裡有「跟在某個子項後面、但不屬於那個子項」的表格 → 就算放得下也拆開，免得改寫時把
        # 表格（裙裝）當成那個子項（外套）的內容
        orphan = any(L.rowlike(d, k) and k - 1 != root and not L.rowlike(d, k - 1)
                     and d.units[k - 1]["level"] is not None
                     and not (L.LEAD_IN.search(d.units[k - 1]["text"]) and "表" in d.units[k - 1]["text"])
                     for k in blk if k - 1 >= 0)
        if sum(len(d.units[k]["text"]) for k in blk) + extra <= max_chars and not orphan:
            emit(did, d, blk, lead, piece=lead is not None)
            return
        if len(blk) == 1:
            st["too_long"] += 1
            return
        head = d.units[root]["text"]
        new_lead = head if len(head) <= 80 else None
        k, loose = root + 1, []
        end = blk[-1]
        while k <= end:
            if d.units[k]["level"] is None:
                loose.append(k)
                k += 1
                continue
            flush(did, d, loose, new_lead)
            loose = []
            sub = L.item_block(d, k)
            walk(did, d, k, new_lead)
            k = sub[-1] + 1
        flush(did, d, loose, new_lead)

    def flush(did, d, ks, lead):
        for kind, grp in runs(d, ks):
            if kind == "table":
                emit_table(did, d, grp, table_lead(d, grp[0], lead), piece=True)
            else:
                emit(did, d, grp, lead, piece=True)

    def top_loose(did, d, ks):
        """章首或沒有條列的段落：表格整張一段；一般段落相鄰的併起來，不超過 max_chars。"""
        for kind, grp in runs(d, ks):
            if kind == "table":
                emit_table(did, d, grp, table_lead(d, grp[0], None))
                continue
            chunk, size = [], 0
            for k in grp:
                n_ = len(d.units[k]["text"])
                if chunk and size + n_ > max_chars:
                    emit(did, d, chunk)
                    chunk, size = [], 0
                chunk.append(k)
                size += n_
            if chunk:
                emit(did, d, chunk)

    for did, d in docs.items():
        i, n = 0, len(d.units)
        loose = []
        while i < n:
            if d.units[i]["level"] is None and not L._ancestors(d, i):
                loose.append(i)
                i += 1
                continue
            if loose:
                top_loose(did, d, loose)
                loose = []
            anc = [a for a in L._ancestors(d, i) if (d.units[a]["level"] or 0) >= 0]
            if anc:
                # 2026-12-22.7：上一條在小標題、圖表處停下來了，後面這些項目不知道屬於哪一條 → 不用
                st["orphan_after_break"] += 1
                i += 1
                continue
            blk = L.item_block(d, i)
            walk(did, d, i)
            i = blk[-1] + 1
        if loose:
            top_loose(did, d, loose)

    seen, out = set(), []
    for r in rows:
        if r["input"] not in seen:
            seen.add(r["input"])
            out.append(r)
    for r in out:
        r["too_long_in_pack"] = st["too_long"]
    return out


# ------------------------------------------------------------------ 2026-12-23.13 出處由程式附上、穩定／會變分類
# Bohau（Dot 2026-12-23 轉述）：不要再追著模型寫錯的條號補規則。條號、出處、手冊版本由程式保存、由程式附給讀者；
# 老師模型和學生模型只寫說明，不寫也不改條號。先做長期穩定的規定，會隨公告、日期、金額變的先擱置，網站去查官方最新原文。
_LABEL = re.compile(r"^\s*(第\s*[0-9０-９一二三四五六七八九十百]+\s*[條章節款](?:之[一二三四五六七八九十])?|"
                    r"[壹貳參肆伍陸柒捌玖拾]+、|[一二三四五六七八九十百]+、|[（(]\s*[一二三四五六七八九十百0-9]+\s*[)）]|"
                    r"\d+[、.．]|[a-zA-Z][.．])")


def source_of(official: dict, did: str, lines: list) -> dict:
    """這一段原文的出處：章名、每一行開頭的編號（照原文，不經過模型）、手冊版本。"""
    rec = official.get(did) or {}
    labels = []
    for x in lines:
        m = _LABEL.match(x)
        if m:
            labels.append(re.sub(r"\s+", "", m.group(1)))
    return {"doc": did, "title": rec.get("title"), "labels": labels,
            "revision": rec.get("revision") or rec.get("detail_revision"),
            "pdf_file": rec.get("pdf_file"), "source_url": rec.get("source_url")}


def citation_text(source: dict) -> str:
    """網站顯示用的出處（程式產生，模型不碰）：「出處：學生手冊〈…〉十五、(十四)（版本 xxxxxxxx）」。"""
    title = (source.get("title") or source.get("doc") or "").replace("學生手冊 › ", "")
    lab = "".join(source.get("labels") or [])
    rev = (source.get("revision") or "")[:8]
    return f"出處：學生手冊〈{title}〉{lab}" + (f"（版本 {rev}）" if rev else "")


def source_ref(source: dict) -> str:
    """一段原文的固定代號：章＋行首編號＋手冊版本（前 12 碼）。版本一變，代號就跟著變。"""
    lab = "".join(source.get("labels") or [])
    rev = (source.get("revision") or "")[:12]
    return f"{source.get('doc')}#{lab}@{rev}"


def source_fields(source: dict) -> dict:
    """訓練資料每一列要存的出處欄位（2026-12-23.14）。
    source_metadata 是完整出處物件（章、編號、版本、PDF、網址），source_ref 是固定代號，citation 是顯示用文字。
    三個都由程式產生，模型不碰；列裡原本的 "source" 欄位仍是 official／card／facts，互不覆蓋。"""
    if not source:
        return {"source_ref": None, "source_metadata": None, "citation": None}
    return {"source_ref": source_ref(source), "source_metadata": dict(source), "citation": citation_text(source)}


def source_still_valid(row: dict, official: dict) -> tuple:
    """這一列的出處和現在的手冊還對得上嗎？手冊版本換了、章不見了、資料缺了，都算失效（要回原文重做）。"""
    md = row.get("source_metadata")
    if not isinstance(md, dict) or not md.get("doc"):
        return False, "no_source_metadata"
    rec = (official or {}).get(md["doc"])
    if not rec:
        return False, "doc_missing"
    now = rec.get("revision") or rec.get("detail_revision")
    if not md.get("revision") or not now:
        return False, "no_revision"
    if now != md["revision"]:
        return False, "revision_changed"
    if row.get("source_ref") != source_ref(md):
        return False, "ref_mismatch"
    return True, "ok"


_VOLATILE = [
    ("date", r"(?:民國)?\s*\d{2,4}\s*年\s*\d{1,2}\s*月(?:\s*\d{1,2}\s*日)?|\d{1,2}\s*月\s*\d{1,2}\s*日|"
             r"[一二三四五六七八九十]{1,3}月[一二三四五六七八九十]{1,3}日|\d{2,4}[./]\d{1,2}[./]\d{1,2}"),
    ("school_year", r"\d{2,3}\s*學年度|[一二三四五六七八九十百]+學年度"),
    ("money", r"\d[\d,]*\s*元|新臺幣|新台幣|[一二三四五六七八九十百千萬]+元"),
    ("phone", r"分機|\d{2,4}-\d{5,8}|(?<!行動)電話\s*[:：(（]?\s*\d"),
    ("web", r"https?://|網址|網站公告"),
    ("this_term", r"本學期|本學年|當學期|當學年|今年|本年度"),
    ("announced_values", r"以(?:當學期|每學期|最新)?.{0,4}公告為準|依.{0,10}最新公告"),
]


def classify_stability(text: str) -> tuple:
    """「stable」（長期不太變的規定：條件、程序、期限天數、處分）或「volatile」（具體日期、學年度、金額、電話、網址、
    「本學期」「以公告為準」這種會跟著公告變的）。拿不準的一律算 volatile（先不教）。回傳（分類, [原因]）。"""
    t = re.sub(r"^原文[：:]", "", text, flags=re.M)
    why = [k for k, r_ in _VOLATILE if re.search(r_, t)]
    return ("volatile" if why else "stable"), why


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
        if "排版助手" in messages[0]["content"]:
            # 試跑用：照順序把每個記號放一行（2026-12-23.15 穩定優先原型）
            toks = re.findall(r"〔規\d+〕", user)
            return "這條規定的重點：\n" + "\n".join(f"- {t}" for t in toks)
        if "核對改寫" in messages[0]["content"]:
            # 試跑用：照原文句數回「全部保留」（真的模型才會真的核對）
            import rewrite_check as _R
            src = user.split("\n\n改寫：", 1)[0].replace("原文：\n", "", 1)
            n = max(1, _R.rule_count(src))
            return json.dumps({"points": [{"rule": f"第{i + 1}條", "kept": True, "same": True} for i in range(n)],
                               "unsure": False}, ensure_ascii=False)
        if "改寫" in messages[0]["content"]:
            body = [_LABEL.sub("", l.split("：", 1)[1]).strip() for l in user.splitlines()
                    if l.startswith(("答案：", "補充：", "資料：", "原文："))]
            off = re.findall(r"處室：([^，\n]+)", user)
            tail = f"有問題可以問{off[0]}。" if off else ""
            return "跟你說，" + "".join(body) + tail
        topic = re.search(r"主題：(.*)", user)
        t = topic.group(1) if topic else "學校"
        return "\n".join(f"{i + 1}. 想問一下{t}要怎麼辦{self._rng.randint(0, 999)}"
                         for i in range(5))
