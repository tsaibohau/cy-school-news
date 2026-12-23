"""同一批虛構題：第十九版（evidence.py）怎麼做 vs 草稿接口怎麼做。用法：python run_compare.py <local-training 路徑>"""
import os
import sys

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, HERE)
sys.path.insert(0, sys.argv[1])
import draft_interface as D  # noqa: E402
import evidence as E  # noqa: E402
import fixtures as F  # noqa: E402
import lt_common as C  # noqa: E402

OFF = {d: {"title": f"學生手冊 › {t}", "revision": "rev-" + d, "pdf_file": d + ".pdf",
           "source_url": f"https://example.invalid/{d}.pdf"} for d, (t, _) in F.DOCS.items()}
FIELDS = {d: {"system": s, "confirmed": True} for d, (_, s) in F.DOCS.items()}
SCOPE = {"docs": {d: {"system": s, "audience": [], "confirmed": True, "revision": OFF[d]["revision"]}
                  for d, (_, s) in F.DOCS.items()}, "passages": {}}


def rows_for(drop=()):
    rows, ps = [], []
    for doc, k, lines, card in F.PASSAGES:
        if doc in drop:
            continue
        r = {"id": f"article:{doc}:{k}", "doc": doc, "input": "\n".join("原文：" + x for x in lines),
             **C.source_fields(C.source_of(OFF, doc, lines))}
        rows.append(r)
        ps.append({"id": f"{doc}:{k}", "doc": doc, "card": card})
    return rows, ps


def v19_action(a):
    act = a.get("action") or ("answer" if a.get("answerable") else "refuse")
    return act, [x.split(":", 1)[1] for x in a.get("group_ids") or []], a.get("reasons")


def same(expect, act, ids, case):
    if expect in ("refuse", "refuse_current"):
        return act == "refuse"
    if expect == "answer":
        return act == "answer" and ids == case.get("expect_ids")
    return act == expect


print("| 題目 | 類別 | 應該 | 第十九版 | 對嗎 | 草稿接口 | 對嗎 |")
print("|---|---|---|---|---|---|---|")
ok19 = okd = 0
for c in F.CASES:
    rows, ps = rows_for(c.get("drop", ()))
    a = E.EvidenceRetriever(rows, OFF, None, scope_fields=SCOPE, today="2026-12-24").answer(c["q"].split("（")[0])
    act19, ids19, why19 = v19_action(a)
    d = D.decide(c["need"], ps, FIELDS)
    idsd = [i for b in d.get("blocks", []) for i in b["ids"]]
    s19, sd = same(c["expect"], act19, ids19, c), same(c["expect"], d["action"], idsd, c)
    ok19 += s19
    okd += sd
    print(f"| {c['q']} | {c['kind']} | {c['expect']} {c.get('expect_ids') or ''} | {act19} {ids19} {why19} | {'✓' if s19 else '✗'} "
          f"| {d['action']} {idsd} {d['reasons']} | {'✓' if sd else '✗'} |")
print(f"\n第十九版 {ok19}/{len(F.CASES)}，草稿接口 {okd}/{len(F.CASES)}")
