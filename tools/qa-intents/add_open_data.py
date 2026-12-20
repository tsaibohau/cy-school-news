"""把開放授權來源（tools/qa-intents/open-data/）併進問校務資料庫 docs/data/qa-intents/<school>.json。

  open-data/sources.json       來源：網址、版本、授權（旭陵維基 CC BY-SA 3.0、維基百科 CC BY-SA 4.0）
  open-data/facts.json         改寫成的資訊條（一條一件事，自己的話，不收評價與傳聞）
  open-data/card-patches.json  哪些卡要加哪些資訊條、法條和條件句

可以重複執行：先拿掉上次併進去的開放資訊條，再重新加；卡片條件句已有就略過。
法條（law_refs）要接著跑 build_law_refs.py 才會產生條文紀錄。

    python tools/qa-intents/add_open_data.py           # 寫回資料庫
    python tools/qa-intents/add_open_data.py --check   # 只檢查，不寫檔
"""
import argparse
import json
import sys
from pathlib import Path

HERE = Path(__file__).resolve().parent
ROOT = HERE.parent.parent
OPEN = HERE / "open-data"
DECK = ROOT / "docs" / "data" / "qa-intents" / "cysh.json"
ADDED = "2026-12-20 開放授權來源"
HOSTS = ("https://cysh.cywiki.win/", "https://zh.wikipedia.org/")


def load(path):
    return json.loads(path.read_text(encoding="utf-8"))


def build_facts(sources, facts):
    by_id = {s["id"]: s for s in sources}
    out, problems, seen = [], [], set()
    for f in facts:
        s = by_id.get(f["source"])
        if not s:
            problems.append(f"{f['id']}：找不到來源 {f['source']}")
            continue
        if f["id"] in seen:
            problems.append(f"{f['id']}：重複")
        seen.add(f["id"])
        if not s["page"].startswith(HOSTS) or not s["license_url"].startswith("https://creativecommons.org/"):
            problems.append(f"{f['id']}：來源網址或授權不在允許範圍")
        if not 10 <= len(f["text"]) <= 220:
            problems.append(f"{f['id']}：長度 {len(f['text'])}")
        out.append({
            "id": f["id"], "type": "fact", "text": f["text"], "source": "open-" + s["id"],
            "source_title": f"{s['label']}：{s['title']}", "url": s["page"], "source_version": s["revision"],
            "added": ADDED,
            "source_unofficial": {"label": s["label"] + "，非官方", "name": s["label"], "page": s["page"],
                                  "license": s["license"], "license_url": s["license_url"], "fetched": s["fetched"]},
        })
    return out, problems


def apply(deck, facts, patches):
    kept = [f for f in deck["facts"] if f.get("added") != ADDED]
    deck["facts"] = kept + facts
    fact_ids = {f["id"] for f in deck["facts"]}
    cards = {c["id"]: c for c in deck["intents"]}
    problems = []
    for p in patches:
        c = cards.get(p["id"])
        if not c:
            problems.append(f"卡 {p['id']} 不存在")
            continue
        for ref in p.get("add_fact_refs", []):
            if ref not in fact_ids:
                problems.append(f"{p['id']}：資訊條 {ref} 不存在")
            elif ref not in c["fact_refs"]:
                c["fact_refs"].append(ref)
        if p.get("add_law_refs"):
            refs = c.get("law_refs") or []
            c["law_refs"] = refs + [r for r in p["add_law_refs"] if r not in refs]
        conds = c.get("conditions") or []
        c["conditions"] = conds + [t for t in p.get("add_conditions", []) if t not in conds]
        for k, v in p.get("set", {}).items():
            c[k] = v
    counts = deck["meta"].setdefault("counts", {})
    counts["fact"] = len(deck["facts"])
    counts["fact_open"] = len(facts)
    deck["meta"]["open_sources"] = "tools/qa-intents/open-data/sources.json（旭陵維基 CC BY-SA 3.0、維基百科 CC BY-SA 4.0；改作的資訊條以相同授權釋出）"
    return problems


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--check", action="store_true")
    args = ap.parse_args()
    sources = load(OPEN / "sources.json")["sources"]
    facts, problems = build_facts(sources, load(OPEN / "facts.json")["facts"])
    deck = load(DECK)
    before = json.dumps(deck, ensure_ascii=False, separators=(",", ":"))
    problems += apply(deck, facts, load(OPEN / "card-patches.json")["cards"])
    if problems:
        print("\n".join(problems))
        sys.exit(1)
    after = json.dumps(deck, ensure_ascii=False, separators=(",", ":"))
    if args.check:
        print("一致" if before == after else "資料庫和 open-data 不一致，請執行 add_open_data.py")
        sys.exit(0 if before == after else 1)
    DECK.write_text(after, encoding="utf-8")
    print(f"開放資訊條 {len(facts)} 條；資料庫共 {len(deck['facts'])} 條")


if __name__ == "__main__":
    main()
