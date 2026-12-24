#!/usr/bin/env python3
"""用你自己那份學生手冊原文（jsonl：每行 {"id","text"}）組出主題卡內文，並檢查：
1. 每章原文雜湊和清單一致（是同一份手冊）；
2. 每張卡組出來的內文雜湊和清單一致（切的位置一樣）；
3. 每章每一點至少在一張卡裡。
組出來的卡（含原文）只寫到你指定的本機資料夾，不要推上公開 repo。
用法：python3 compose_cards.py 手冊.jsonl [輸出資料夾] [--only 卡片編號,卡片編號]
（--only 只影響寫出哪些卡；檢查一律整本跑。）"""
import hashlib, json, re, sys
from pathlib import Path
HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE))
import fs_parse as F


def sha(s):
    return hashlib.sha256(s.encode("utf-8")).hexdigest()


def top_units(c):
    res = []
    def walk(u):
        for v in u.children:
            if v.level == "chapter":
                walk(v)
            else:
                res.append(v)
    walk(c.root)
    return res


def label(u, text):
    lab = u.marker.strip().rstrip("、").replace(" ", "")
    m = re.match(r"\s*(之[一二三四五六七八九十]+)", u.body(text))
    return lab + m.group(1) if m else lab


def find(c, text, path):
    pool, u = top_units(c), None
    for p in path.split("/"):
        cand = [v for v in pool if label(v, text) == p]
        if not cand:
            return None
        u, pool = cand[0], cand[0].children
    return u


def ancestors(u):
    out, p = [], u.parent
    while p is not None:
        out.append(p)
        p = p.parent
    return out[::-1]


def compose(text, c, pts):
    tops = top_units(c)
    if pts == "全文" or not tops:
        return [(0, len(text))]
    spans = []
    for p in pts:
        u = find(c, text, p)
        if u is None:
            return None
        if "/" in p:
            spans += [(a.start, a.end) for a in ancestors(u) if a.level != "root" and a.end > a.start]
        spans.append((u.start, u.sub_end))
    merged = []
    for s, e in sorted(set(spans)):
        if merged and s < merged[-1][1]:
            merged[-1] = (merged[-1][0], max(merged[-1][1], e))
        else:
            merged.append((s, e))
    return merged


def main():
    args = sys.argv[1:]
    only = None
    if "--only" in args:
        i = args.index("--only")
        only = set(args[i + 1].split(","))
        args = args[:i] + args[i + 2:]
    src = Path(args[0])
    out = Path(args[1]) if len(args) > 1 else None
    man = json.loads((HERE / "cards-manifest.json").read_text(encoding="utf-8"))
    recs = {}
    for line in src.read_text(encoding="utf-8").splitlines():
        if line.strip():
            x = json.loads(line)
            recs[x["id"]] = x["text"]
    problems, parsed, cover = [], {}, {}
    for cid, info in man["chapters"].items():
        t = recs.get(cid)
        if t is None:
            problems.append(f"{cid}：你的手冊裡沒有這章")
            continue
        if sha(t) != info["text_sha256"]:
            problems.append(f"{cid}：原文雜湊不同（可能是不同版本的手冊）")
        c = F.parse(F.Chapter(cid=cid, title="", text=t, version="", revision="", scope="shared", trusted=True))
        parsed[cid] = (t, c)
        cover[cid] = set()
    cards_out = []
    for card in man["cards"]:
        if card["chapter"] not in parsed:
            continue
        t, c = parsed[card["chapter"]]
        spans = compose(t, c, card["points"])
        if spans is None:
            problems.append(f"{card['id']}：找不到某個條號")
            continue
        body = "".join(t[s:e] for s, e in spans)
        if [list(x) for x in spans] != card.get("spans", [list(x) for x in spans]):
            problems.append(f"{card['id']}：切的位置和清單不同")
        if sha(body) != card["body_sha256"]:
            problems.append(f"{card['id']}：組出來的內文和清單不同")
        for u in top_units(c):
            if any(s <= u.start and u.sub_end <= e for s, e in spans):
                cover[card["chapter"]].add(label(u, t))
            elif any(s <= u.start < e for s, e in spans):
                kids = [label(u, t) + "/" + label(k, t) for k in u.children if any(s <= k.start and k.sub_end <= e for s, e in spans)]
                cover[card["chapter"]].update(kids)
        if not top_units(c):
            cover[card["chapter"]].add("全文")
        cards_out.append({**card, "body": body})
    for cid, (t, c) in parsed.items():
        need = [label(u, t) for u in top_units(c)] or ["全文"]
        miss = []
        for lab in need:
            if lab in cover[cid] or "全文" in cover[cid]:
                continue
            u = next(v for v in top_units(c) if label(v, t) == lab)
            if u.children and all(lab + "/" + label(k, t) in cover[cid] for k in u.children):
                continue
            miss.append(lab)
        if miss:
            problems.append(f"{cid}：這些點沒有進任何卡：{miss}")
    print(f"{len(cards_out)} 張卡組好；問題 {len(problems)}")
    for p in problems:
        print(" -", p)
    if out:
        out.mkdir(parents=True, exist_ok=True)
        with open(out / "cards-with-text.jsonl", "w", encoding="utf-8") as f:
            for c in cards_out:
                if only and c["id"] not in only:
                    continue
                f.write(json.dumps(c, ensure_ascii=False) + "\n")
        print("寫到", out / "cards-with-text.jsonl", "（含原文，只留本機）")
    sys.exit(1 if problems else 0)


main()
