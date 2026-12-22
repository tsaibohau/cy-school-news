#!/usr/bin/env python3
"""第五步：評測學生模型。

用 test 組的卡（訓練時沒看過）讓學生模型改寫，再用 rewrite_check.py 檢查有沒有掉或多出
數字、處室名稱。可以評 PyTorch 版（--model out/student）或壓縮後的 ONNX 版
（--onnx out/student-onnx），兩個都評就知道壓縮掉了多少品質。

另外用 --all-cards 對每一張可改寫的卡都跑一次，看「網站上真的上線」時有幾張會被退回原文。

範例：
  python 05_eval_student.py --db .../cysh.json --pairs out/teacher_pairs.jsonl --onnx out/student-onnx
"""
from __future__ import annotations

import argparse
import json
import sys
import time
from collections import Counter
from pathlib import Path

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE))
import lt_common as C  # noqa: E402
from rewrite_check import check  # noqa: E402

STYLE_NAME = {"short": "簡短", "friendly": "親切", "steps": "步驟"}


def load_generator(args):
    from transformers import AutoTokenizer
    if args.onnx:
        from optimum.onnxruntime import ORTModelForSeq2SeqLM
        tok = AutoTokenizer.from_pretrained(args.onnx)
        model = ORTModelForSeq2SeqLM.from_pretrained(
            args.onnx, subfolder="onnx", encoder_file_name="encoder_model_q4.onnx",
            use_merged=True)  # 解碼器用檔名規則找 decoder_model_merged_q4.onnx；給 decoder_file_name 反而會找不到
        label = f"onnx:{args.onnx}"
    else:
        from transformers import AutoModelForSeq2SeqLM
        tok = AutoTokenizer.from_pretrained(args.model)
        model = AutoModelForSeq2SeqLM.from_pretrained(args.model)
        model.eval()
        label = f"torch:{args.model}"

    def gen(texts):
        enc = tok(texts, return_tensors="pt", padding=True, truncation=True, max_length=384)
        enc.pop("token_type_ids", None)
        ids = model.generate(**enc, max_new_tokens=args.max_new, num_beams=args.beams,
                             no_repeat_ngram_size=4, early_stopping=True)
        outs = tok.batch_decode(ids, skip_special_tokens=True)
        # BertTokenizer 解碼會在中文字之間加空白，拿掉
        return ["".join(o.split()) if C.CJK.search(o) else o for o in outs]
    return gen, label


def main():
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--db", required=True)
    ap.add_argument("--pairs", help="02 的輸出；評 test 組")
    ap.add_argument("--all-cards", action="store_true",
                    help="不限 test 組：fact 模式評全部定位成功的原文段落，card 模式評每張卡")
    ap.add_argument("--unit", default="fact", choices=["fact", "card", "article"],
                    help="official 模式的評測單位（要和 02 用的一樣）")
    ap.add_argument("--model", help="PyTorch 學生資料夾")
    ap.add_argument("--onnx", help="04 的輸出資料夾")
    ap.add_argument("--source", default="official", choices=["card", "facts", "official"],
                    help="card：卡片答案句；official：只用 00_official_text.py 重建的官方原文；facts：資訊條摘要（不是原文）")
    ap.add_argument("--official-dir", default=str(HERE / "official"), help="--source official 用的原文資料夾")
    ap.add_argument("--with-title", action="store_true", help="已移除：卡片標題是 Claude 寫的，不能進訓練輸入")
    ap.add_argument("--with-offices", action="store_true", help="official 模式也放處室名稱")
    ap.add_argument("--allow-unverified", action="store_true",
                    help="official 模式也用雜湊對不上網站記錄的章節（文字仍來自官方 PDF）")
    ap.add_argument("--allow-summaries", action="store_true",
                    help="--source facts 必須加這個：表示你知道資訊條是摘要，不是官方原文")
    ap.add_argument("--office-contacts", action="store_true", help="輸入附上處室電話分機（改寫就必須保留這些號碼）")
    ap.add_argument("--styles", default="short,friendly,steps")
    ap.add_argument("--beams", type=int, default=2)
    ap.add_argument("--max-new", type=int, default=200)
    ap.add_argument("--batch", type=int, default=8)
    ap.add_argument("--out", default=str(HERE / "out" / "eval.jsonl"))
    args = ap.parse_args()
    if args.source == "facts" and not args.allow_summaries:
        sys.exit("--source facts 讀的是資訊條摘要，不是官方原文。要只用原文請用 --source official；"
                 "確定要用摘要再加 --allow-summaries。")
    if not (args.model or args.onnx):
        sys.exit("要給 --model 或 --onnx")

    db = C.load_db(args.db)
    official = C.load_official(args.official_dir) if args.source == "official" else None

    def make_input(card):
        if args.source == "official":
            text, _ = C.card_input_official(card, db, official, args.with_title, args.with_offices,
                                            args.allow_unverified)
            return text
        return C.card_input_text(card, db, args.source, args.office_contacts)
    cards = {c["id"]: c for c in C.rewritable_cards(db)}
    styles = args.styles.split(",")
    units = []   # (id, input, offices)
    if args.source == "official" and args.unit == "article":
        want = None
        if not args.all_cards:
            if not args.pairs:
                sys.exit("要給 --pairs 或 --all-cards")
            want = {r["input"] for r in C.read_jsonl(args.pairs) if r["split"] == "test"}
        for r in C.official_article_passages(official, args.allow_unverified):
            if want is None or r["input"] in want:
                units.append((r["id"], r["input"], None))
    elif args.source == "official" and args.unit == "fact":
        want = None
        if not args.all_cards:
            if not args.pairs:
                sys.exit("要給 --pairs 或 --all-cards")
            want = {r["input"] for r in C.read_jsonl(args.pairs) if r["split"] == "test"}
        for r in C.official_fact_passages(db, official, args.allow_unverified):
            if r["ok"] and (want is None or r["input"] in want):
                units.append((f"fact:{r['fact_id']}", r["input"], None))
    else:
        if args.all_cards:
            ids = list(cards)
        else:
            if not args.pairs:
                sys.exit("要給 --pairs 或 --all-cards")
            ids = sorted({r["card_id"] for r in C.read_jsonl(args.pairs) if r["split"] == "test"})
        for cid in ids:
            if cid in cards:
                src = make_input(cards[cid])
                if src:
                    units.append((cid, src, cards[cid].get("offices")))
    ids = [u[0] for u in units]
    offices_of = {u[0]: u[2] for u in units}
    items = []
    for uid, src, _ in units:
        for s in styles:
            items.append({"card_id": uid, "style": s, "input": src,
                          "prompt": f"改寫（{STYLE_NAME.get(s, s)}）：{src}"})
    if not items:
        sys.exit("沒有可評的單位")
    gen, label = load_generator(args)
    t0, rows, kinds = time.time(), [], Counter()
    for i in range(0, len(items), args.batch):
        chunk = items[i:i + args.batch]
        outs = gen([x["prompt"] for x in chunk])
        for x, o in zip(chunk, outs):
            res = check(x["input"], o, db, offices_of[x["card_id"]])
            for iss in res["issues"]:
                kinds[iss["kind"]] += 1
            rows.append({"card_id": x["card_id"], "style": x["style"], "output": o, "check": res})
    secs = time.time() - t0
    C.write_jsonl(args.out, rows)
    passed = sum(r["check"]["ok"] for r in rows)
    summary = {"model": label, "units": len(ids), "outputs": len(rows), "passed": passed,
               "pass_rate": round(passed / len(rows), 4), "failures_by_kind": dict(kinds),
               "units_all_styles_ok": sum(all(r["check"]["ok"] for r in rows if r["card_id"] == c) for c in {r["card_id"] for r in rows}),
               "ms_per_output_cpu_or_gpu": round(1000 * secs / len(rows), 1), "details": args.out}
    print(json.dumps(summary, ensure_ascii=False, indent=1))


if __name__ == "__main__":
    main()
