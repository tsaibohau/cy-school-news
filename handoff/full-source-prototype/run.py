#!/usr/bin/env python3
"""完整原文小原型：在 Dot 的電腦上跑（原文、題目、輸出都留本機，不上傳）。

  # 1. 切原文單位樹，檢查每章都能一字不差還原（不靠模型）
  python run.py units --official-dir official --scope-fields <確認過的欄位檔> --out work/units

  # 2. 回答（需求檔每行一題；模型助手預設關閉）
  python run.py ask --official-dir official --scope-fields <欄位檔> --needs <需求.jsonl> --out work/ask-base
  #    加開源模型排序候選（只排序，不決定答案）：
  python run.py ask … --rank --backend ollama --model <批准的模型> --out work/ask-rank
  #    題目由開源模型轉成需求（--questions 每行 {"id","question"}）：
  python run.py ask … --questions <題.jsonl> --need-model --backend ollama --model <…> --out work/ask-need

  # 3. 比較兩次輸出哪些題不一樣（看模型助手改了什麼）
  python run.py diff work/ask-base.jsonl work/ask-rank.jsonl

需求檔每行：{"id": "...", "entity": [...], "matter": [...], "ask": "value|list|who|how|when",
            "scope": "day|night"(可省), "mode": "rule|current"(可省), "safety": "crisis|private"(可省),
            "version": "<pdf 檔名>"(可省), "both": true(兩個學制都問，可省)}
"""
from __future__ import annotations

import argparse
import csv
import json
import sys
from pathlib import Path

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE))
import fullsource as F  # noqa: E402
import assist as A  # noqa: E402

SCOPE_MAP = {"day": "day", "night": "night", "shared": "shared", "both": "shared", "all": "shared"}


def load_chapters(official_dir: str, scope_fields: str | None) -> tuple[list, list]:
    d = Path(official_dir)
    if not d.is_dir():
        sys.exit(f"找不到官方原文資料夾 {d}（訓練包 00_official_text.py 的輸出）")
    fields = json.load(open(scope_fields, encoding="utf-8")) if scope_fields else {}
    docs = fields.get("docs") or {}
    chs, warn = [], []
    for f in sorted(d.glob("*.json")):
        if f.name == "manifest.json":
            continue
        rec = json.load(open(f, encoding="utf-8"))
        rev = rec.get("revision") or ""
        ent = docs.get(rec["id"]) or {}
        confirmed = bool(ent.get("confirmed") is True and ent.get("revision") == rev and rev)
        scope = SCOPE_MAP.get(ent.get("system") or "", "shared")
        if not confirmed:
            warn.append(rec["id"])
        if rec.get("revision_match") is False:
            confirmed = False  # D4：原文和網站當初切章的版本對不上，不拿來答
        ch = F.Chapter(cid=rec["id"], title=rec.get("title", ""), text=rec.get("text", ""),
                       version=rec.get("pdf_file", ""), revision=rev, scope=scope,
                       scope_confirmed=confirmed, url=rec.get("source_url") or "")
        chs.append(F.parse(ch))
    return chs, warn


def make_llm(a):
    pack = Path(a.pack).resolve() if a.pack else None
    if not pack or not (pack / "lt_common.py").exists():
        sys.exit("要開模型助手，請用 --pack 指到 handoff/local-training（借用它的本機模型連線）")
    sys.path.insert(0, str(pack))
    import lt_common as C  # noqa: E402
    return C.LLM(a.backend, a.model, url=a.url, n_ctx=a.n_ctx, hash_model=False)


def cmd_units(a):
    chs, warn = load_chapters(a.official_dir, a.scope_fields)
    out = Path(a.out)
    out.mkdir(parents=True, exist_ok=True)
    summary = {"version": F.VERSION, "chapters": len(chs), "roundtrip_ok": 0, "units": 0,
               "split_doubt": 0, "scope_unconfirmed": len(warn), "by_level": {}}
    with open(out / "units.jsonl", "w", encoding="utf-8") as fh:
        for c in chs:
            ok = F.roundtrip_ok(c)
            summary["roundtrip_ok"] += ok
            if not ok:
                print(f"還原失敗：{c.cid}", file=sys.stderr)
            for u in c.units:
                if u.level == "root":
                    continue
                summary["units"] += 1
                summary["split_doubt"] += bool(u.doubt)
                summary["by_level"][u.level] = summary["by_level"].get(u.level, 0) + 1
                # 只記位置和層級（原文用位置從本機原文取，不另存一份）
                fh.write(json.dumps({"chapter": c.cid, "uid": u.uid, "level": u.level, "start": u.start,
                                     "end": u.end, "sub_end": u.sub_end, "doubt": u.doubt}, ensure_ascii=False) + "\n")
    json.dump(summary, open(out / "summary.json", "w", encoding="utf-8"), ensure_ascii=False, indent=1)
    print(json.dumps(summary, ensure_ascii=False))
    print("summary.json 只有數字，可以貼上留言板；units.jsonl 留本機。")
    return 0 if summary["roundtrip_ok"] == len(chs) else 1


def load_jsonl(p):
    return [json.loads(l) for l in open(p, encoding="utf-8") if l.strip()]


def cmd_ask(a):
    chs, _ = load_chapters(a.official_dir, a.scope_fields)
    llm = make_llm(a) if (a.rank or a.need_model) else None
    log = []
    ranker = A.make_ranker(llm, top_k=a.top_k, log=log) if a.rank else None
    if a.need_model:
        if not a.questions:
            sys.exit("--need-model 要配 --questions")
        items = [(q.get("id"), A.need_from_model(llm, q["question"], chs, log)) for q in load_jsonl(a.questions)]
    else:
        if not a.needs:
            sys.exit("要給 --needs（或 --questions 加 --need-model）")
        items = [(n.get("id"), n) for n in load_jsonl(a.needs)]
    Path(a.out).parent.mkdir(parents=True, exist_ok=True)
    rows = []
    with open(a.out + ".jsonl", "w", encoding="utf-8") as fh:
        for qid, need in items:
            res = F.decide(chs, need, ranker)
            rec = {"id": qid, "need": need, "action": res["action"], "reason": res.get("reason"),
                   "units": [p["unit"] for p in res.get("parts", [])],
                   "spans": [[p["chapter"].cid, s, e, why] for p in res.get("parts", []) for s, e, why in p["spans"]],
                   "notes": [n for p in res.get("parts", []) for n in p["notes"]],
                   "verbatim_ok": F.verbatim_ok(res), "reply": F.render(res),
                   "assist": {"rank": bool(a.rank), "need_model": bool(a.need_model)}}
            fh.write(json.dumps(rec, ensure_ascii=False) + "\n")
            rows.append(rec)
    if log:
        with open(a.out + ".model-log.jsonl", "w", encoding="utf-8") as fh:
            for r in log:
                fh.write(json.dumps(r, ensure_ascii=False) + "\n")
    with open(a.out + ".review.csv", "w", encoding="utf-8-sig", newline="") as fh:
        w = csv.writer(fh)
        w.writerow(["id", "action", "reason", "units", "notes",
                    "結果(正確/錯答/拒答/澄清)", "忠實", "完整", "易讀", "重大錯漏", "備註"])
        for r in rows:
            w.writerow([r["id"], r["action"], r["reason"], " ".join(r["units"]), "；".join(r["notes"]),
                        "", "", "", "", "", ""])
    count = {}
    for r in rows:
        count[r["action"]] = count.get(r["action"], 0) + 1
    print(json.dumps({"version": F.VERSION, "questions": len(rows), "actions": count,
                      "verbatim_ok": sum(r["verbatim_ok"] for r in rows),
                      "assist": {"rank": bool(a.rank), "need_model": bool(a.need_model)}}, ensure_ascii=False))
    print(f"輸出：{a.out}.jsonl（含原文，留本機）、{a.out}.review.csv（人工核對）")
    return 0


def cmd_diff(a):
    x = {r["id"]: r for r in load_jsonl(a.a)}
    y = {r["id"]: r for r in load_jsonl(a.b)}
    diff = [i for i in x if i in y and (x[i]["action"], x[i]["spans"]) != (y[i]["action"], y[i]["spans"])]
    print(json.dumps({"same": len(x) - len(diff), "different": len(diff), "ids": diff}, ensure_ascii=False))
    return 0


def main():
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    sub = ap.add_subparsers(dest="cmd", required=True)
    u = sub.add_parser("units")
    q = sub.add_parser("ask")
    for p in (u, q):
        p.add_argument("--official-dir", required=True)
        p.add_argument("--scope-fields", help="確認過的學制欄位檔；沒給或沒確認的章一律不拿來答（D4）")
        p.add_argument("--out", required=True)
    q.add_argument("--needs")
    q.add_argument("--questions")
    q.add_argument("--rank", action="store_true", help="開：開源模型排序候選")
    q.add_argument("--need-model", action="store_true", help="開：開源模型把題目轉成需求")
    q.add_argument("--top-k", type=int, default=8)
    q.add_argument("--pack", help="handoff/local-training（開模型助手時借它的模型連線）")
    q.add_argument("--backend", default="ollama", choices=["ollama", "openai", "llama_cpp", "mock"])
    q.add_argument("--model", default="")
    q.add_argument("--url")
    q.add_argument("--n-ctx", type=int, default=8192)
    d = sub.add_parser("diff")
    d.add_argument("a")
    d.add_argument("b")
    a = ap.parse_args()
    return {"units": cmd_units, "ask": cmd_ask, "diff": cmd_diff}[a.cmd](a)


if __name__ == "__main__":
    sys.exit(main())
