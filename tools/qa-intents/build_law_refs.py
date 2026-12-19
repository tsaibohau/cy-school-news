"""把意圖卡上的 law_refs 接到條文：從 docs/data/knowledge/laws.json（全國法規資料庫的法律與命令）
和 tools/qa-intents/rules/*.txt（教育部主管法規查詢系統的行政規則，逐點原文）產生 docs/data/qa-intents/<school>.json 的 laws 紀錄。

只收卡片引用到的條文；條文原文照抄不改。法律、命令、行政規則都是著作權法第 9 條第 1 項第 1 款不受保護的
「法律、命令、公文」。判決、函釋、評注不收。

    python tools/qa-intents/build_law_refs.py            # 重建 laws 紀錄
    python tools/qa-intents/build_law_refs.py --check    # 只檢查，不寫檔

law_refs 的格式：lw-<法規代碼>-<條號>，例如 lw-H0060043-25（高級中等教育法第 25 條）、
lw-GL001687-6（行政規則第六點）、lw-H0060060-17-1（第 17-1 條）。
"""
import argparse
import json
import re
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent.parent
LAWS = ROOT / "docs" / "data" / "knowledge" / "laws.json"
RULES = Path(__file__).resolve().parent / "rules"
DECK = ROOT / "docs" / "data" / "qa-intents" / "cysh.json"

NUM = {c: i for i, c in enumerate("〇一二三四五六七八九")}


def cn_number(text: str) -> int:
    """一～九十九的中文數字（行政規則的點次）。"""
    if text.startswith("十"):
        text = "一" + text
    if "十" in text:
        tens, _, ones = text.partition("十")
        return NUM[tens] * 10 + (NUM[ones] if ones else 0)
    return NUM[text]


def load_rules() -> dict:
    """rules/<代碼>.json 是中繼資料，rules/<代碼>.txt 是逐點原文（一點一段，續行屬於同一點）。"""
    out = {}
    for meta_path in sorted(RULES.glob("*.json")):
        meta = json.loads(meta_path.read_text(encoding="utf-8"))
        code = meta_path.stem
        points, current = {}, None
        for line in (meta_path.with_suffix(".txt")).read_text(encoding="utf-8").splitlines():
            line = line.strip()
            if not line:
                continue
            m = re.match(r"^([一二三四五六七八九十]+)\s*、", line)
            if m:
                current = cn_number(m.group(1))
                points[current] = [line]
            elif current is not None:
                points[current].append(line)
        out[code] = {"meta": meta, "points": {n: "\n".join(lines) for n, lines in points.items()}}
    return out


def load_laws() -> dict:
    data = json.loads(LAWS.read_text(encoding="utf-8"))
    by_code = {code: law for law, code in data["pcodes"].items()}
    articles = {}
    for law, article, text, _n in data["rows"]:
        no = re.sub(r"^第|條$", "", article)
        articles.setdefault((data["pcodes"][law], no), []).append(text)
    return {"data": data["data"], "amended": data["amended"], "by_code": by_code, "articles": articles}


def build(deck: dict) -> list:
    laws, rules = load_laws(), load_rules()
    refs = sorted({r for c in deck["intents"] for r in c.get("law_refs") or []})
    records, missing = [], []
    for ref in refs:
        m = re.match(r"^lw-([A-Z]{1,2}\d{6,7})-(\d+(?:-\d+)?)$", ref)
        if not m:
            missing.append(ref + "（格式不對）")
            continue
        code, no = m.groups()
        if code in rules:
            rule = rules[code]
            text = rule["points"].get(int(no))
            if not text:
                missing.append(ref)
                continue
            meta = rule["meta"]
            records.append({"id": ref, "type": "law", "law": meta["name"], "kind": "行政規則",
                            "article": "第" + _cn(int(no)) + "點", "text": text,
                            "url": "https://edu.law.moe.gov.tw/LawContent.aspx?id=" + code,
                            "amended": meta["amended"], "issuer": meta["issuer"], "fetched": meta["fetched"],
                            "partial": bool(meta.get("partial")), "source": "教育部主管法規查詢系統"})
        else:
            parts = laws["articles"].get((code, no))
            name = laws["by_code"].get(code)
            if not parts or not name:
                missing.append(ref)
                continue
            records.append({"id": ref, "type": "law", "law": name, "kind": "法律或命令", "article": f"第{no}條",
                            "text": "\n".join(parts),
                            "url": f"https://law.moj.gov.tw/LawClass/LawSingle.aspx?pcode={code}&flno={no}",
                            "amended": laws["amended"].get(name, ""), "fetched": laws["data"],
                            "source": "全國法規資料庫"})
    if missing:
        sys.exit("找不到的條文：" + "、".join(missing))
    return records


def _cn(n: int) -> str:
    digits = "〇一二三四五六七八九"
    if n < 10:
        return digits[n]
    tens, ones = divmod(n, 10)
    return ("" if tens == 1 else digits[tens]) + "十" + (digits[ones] if ones else "")


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--deck", type=Path, default=DECK)
    ap.add_argument("--check", action="store_true")
    args = ap.parse_args()
    deck = json.loads(args.deck.read_text(encoding="utf-8"))
    records = build(deck)
    if args.check:
        current = {r["id"]: r for r in deck.get("laws") or []}
        stale = [r["id"] for r in records if current.get(r["id"]) != r]
        extra = sorted(set(current) - {r["id"] for r in records})
        if stale or extra:
            sys.exit(f"laws 紀錄要重建：內容不同 {stale}，多出來的 {extra}")
        print("laws 紀錄與條文一致：", len(records), "條")
        return
    deck["laws"] = records
    meta = deck.setdefault("meta", {})
    if "law" not in meta.get("record_types", []):
        meta.setdefault("record_types", []).append("law")
    meta.setdefault("counts", {})["law"] = len(records)
    args.deck.write_text(json.dumps(deck, ensure_ascii=False, separators=(",", ":")), encoding="utf-8")
    print("laws 紀錄", len(records), "條，引用的法規",
          len({r["law"] for r in records}), "部")


if __name__ == "__main__":
    main()
