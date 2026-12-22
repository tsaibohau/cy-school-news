#!/usr/bin/env python3
"""第三步：訓練學生小模型（20–60M 參數的中文 T5），學老師的改寫。

預設學生：uer/t5-small-chinese-cluecorpussmall（6 層、約 55M 參數、pytorch 檔 220 MB）。
這麼小的模型用全參數微調就好，不需要 QLoRA；QLoRA 是給幾億參數以上的模型省顯存用的。
如果之後換成 0.5B 以上的學生，再加 --lora（需要 peft）。

輸入格式：「改寫（風格）：<卡片輸入>」，目標是老師的改寫。
只用 split=train 的資料訓練，用 val 挑最好的 epoch，test 留給 05_eval_student.py。

範例：
  python 03_train_student.py --pairs out/teacher_pairs.jsonl --out out/student
"""
from __future__ import annotations

import argparse
import json
import math
import random
import sys
import time
from pathlib import Path

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE))
import lt_common as C  # noqa: E402

STYLE_NAME = {"short": "簡短", "friendly": "親切", "steps": "步驟"}


def make_source(row: dict) -> str:
    return f"改寫（{STYLE_NAME.get(row.get('style'), row.get('style', ''))}）：{row['input']}"


def prune_vocab(tok, model, corpus, out_dir: Path):
    """只留語料裡出現過的詞＋所有數字詞＋特殊符號。中文 T5 的詞表 21228 個詞，
    詞嵌入就佔 11M 參數；留下幾千個以後，4-bit ONNX 從 55 MB 左右降到 30 MB 以內。"""
    import re
    import torch
    from transformers import BertTokenizerFast

    vocab = sorted(tok.get_vocab().items(), key=lambda kv: kv[1])
    keep = set(tok.all_special_tokens)
    for text in corpus:
        keep.update(tok.tokenize(text))
    keep.update(t for t, _ in vocab if re.fullmatch(r"(##)?[0-9]+", t))
    new = [(t, i) for t, i in vocab if t in keep]
    out_dir.mkdir(parents=True, exist_ok=True)
    (out_dir / "vocab.txt").write_text("\n".join(t for t, _ in new) + "\n", encoding="utf-8")
    ntok = BertTokenizerFast(vocab_file=str(out_dir / "vocab.txt"), do_lower_case=False,
                             tokenize_chinese_chars=True, strip_accents=None)
    old_ids = torch.tensor([i for _, i in new])
    emb = model.get_input_embeddings().weight.data[old_ids].clone()
    model.set_input_embeddings(torch.nn.Embedding.from_pretrained(emb, freeze=False))
    model.lm_head = torch.nn.Linear(emb.shape[1], emb.shape[0], bias=False)
    model.config.vocab_size = emb.shape[0]
    model.tie_weights()
    print(f"詞表精簡：{len(vocab)} → {len(new)}", file=sys.stderr)
    return ntok, model


def drop_layers(model, k: int):
    import torch
    for stack in (model.encoder, model.decoder):
        n = len(stack.block)
        if k >= n:
            continue
        idx = sorted({round(i * (n - 1) / (k - 1)) for i in range(k)}) if k > 1 else [0]
        blocks = [stack.block[i] for i in idx]
        # 第 0 層有相對位置偏移表，要留著
        if 0 not in idx:
            blocks[0].layer[0].SelfAttention.relative_attention_bias = \
                stack.block[0].layer[0].SelfAttention.relative_attention_bias
            blocks[0].layer[0].SelfAttention.has_relative_attention_bias = True
        stack.block = torch.nn.ModuleList(blocks)
        for j, b in enumerate(stack.block):
            b.layer[0].SelfAttention.layer_idx = j
            if len(b.layer) > 2:
                b.layer[1].EncDecAttention.layer_idx = j
    model.config.num_layers = len(model.encoder.block)
    model.config.num_decoder_layers = len(model.decoder.block)
    print(f"層數：編碼器 {model.config.num_layers}、解碼器 {model.config.num_decoder_layers}", file=sys.stderr)


def set_special_ids(tok, model):
    """uer 的中文 T5 設定檔 eos_token_id=1（是個沒用的符號），生成時會停不下來；改成 [SEP]。"""
    from transformers import GenerationConfig
    model.config.pad_token_id = tok.pad_token_id
    model.config.decoder_start_token_id = tok.cls_token_id
    model.config.eos_token_id = tok.sep_token_id
    model.generation_config = GenerationConfig(
        decoder_start_token_id=tok.cls_token_id, eos_token_id=tok.sep_token_id,
        pad_token_id=tok.pad_token_id, max_new_tokens=200)


def main():
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--allow-unjudged", action="store_true", help="除錯用：也收舊版檢查或沒核對的改寫（產出不能用）")
    ap.add_argument("--pairs", required=True, help="02_teacher_rewrites.py 的輸出（只有通過檢查的）")
    ap.add_argument("--student", default="uer/t5-small-chinese-cluecorpussmall",
                    help="Hugging Face 模型名稱或本機資料夾")
    ap.add_argument("--revision", default=None, help="固定模型版本（commit），可重現")
    ap.add_argument("--out", default=str(HERE / "out" / "student"))
    ap.add_argument("--epochs", type=int, default=20)
    ap.add_argument("--batch-size", type=int, default=16)
    ap.add_argument("--lr", type=float, default=5e-4)
    ap.add_argument("--max-src", type=int, default=768, help="輸入最多幾個字（詞）；超過的整筆不用，不截斷")
    ap.add_argument("--max-tgt", type=int, default=256)
    ap.add_argument("--seed", type=int, default=42)
    ap.add_argument("--patience", type=int, default=4, help="val loss 幾個 epoch 沒進步就停")
    ap.add_argument("--max-steps", type=int, default=0, help="試跑用：最多幾步")
    ap.add_argument("--cpu", action="store_true")
    ap.add_argument("--db", help="repo 的 cysh.json；給了就把整個資料庫的字都留在精簡詞表裡（只取字，不當訓練資料）")
    ap.add_argument("--official-dir", help="00_official_text.py 的輸出；給了就把官方原文的字都留在精簡詞表裡")
    ap.add_argument("--no-prune-vocab", action="store_true",
                    help="不精簡詞表（原本 21228 個詞，匯出會到 55 MB 左右，超過 30 MB 目標）")
    ap.add_argument("--keep-layers", type=int, default=0,
                    help="編碼器和解碼器各只留幾層（例如 4），模型更小更快；0 = 全留")
    args = ap.parse_args()

    import torch
    from transformers import AutoModelForSeq2SeqLM, AutoTokenizer

    random.seed(args.seed)
    torch.manual_seed(args.seed)
    dev = "cuda" if torch.cuda.is_available() and not args.cpu else "cpu"
    print(f"裝置：{dev}" + (f"（{torch.cuda.get_device_name(0)}）" if dev == "cuda" else ""), file=sys.stderr)

    rows = C.read_jsonl(args.pairs)
    rows = [r for r in rows if r.get("check", {}).get("ok", True)]
    # 2026-12-22.8：只收新版檢查＋開源模型逐條核對都過的改寫（舊的 136 筆這類不能拿來訓練）
    from rewrite_check import CHECK_VERSION
    good = [r for r in rows if (r.get("check") or {}).get("check_version") == CHECK_VERSION
            and ((r.get("check") or {}).get("judge") or {}).get("verdict") == "pass"]
    if len(good) < len(rows) and not args.allow_unjudged:
        sys.exit(f"{len(rows) - len(good)} 筆改寫不是 {CHECK_VERSION} 版檢查、或沒通過開源模型逐條核對，不能訓練。"
                 "請用新版 02 重新產生（只想除錯才加 --allow-unjudged，產出不能用）。")
    if not args.allow_unjudged:
        rows = good
    train = [r for r in rows if r["split"] == "train"]
    val = [r for r in rows if r["split"] == "val"]
    if not train or not val:
        sys.exit(f"train {len(train)} 筆、val {len(val)} 筆，資料不夠。先多跑 02_teacher_rewrites.py。")
    print(f"train {len(train)}、val {len(val)}、test {sum(r['split'] == 'test' for r in rows)}", file=sys.stderr)

    tok = AutoTokenizer.from_pretrained(args.student, revision=args.revision)
    model = AutoModelForSeq2SeqLM.from_pretrained(args.student, revision=args.revision)
    if not args.no_prune_vocab:
        corpus = [make_source(r) for r in rows] + [r["output"] for r in rows]
        if args.db:
            corpus.append(Path(args.db).read_text(encoding="utf-8"))
        if args.official_dir:
            corpus += [f.read_text(encoding="utf-8") for f in Path(args.official_dir).glob("*.json")]
        tok, model = prune_vocab(tok, model, corpus, Path(args.out) / "_vocab")
    if args.keep_layers:
        drop_layers(model, args.keep_layers)
    set_special_ids(tok, model)
    model = model.to(dev)
    # 太長的整筆拿掉，不截斷：截掉一半的原文等於教模型漏段落
    def fits(r):
        return len(tok(make_source(r))["input_ids"]) <= args.max_src and \
            len(tok(r["output"], add_special_tokens=False)["input_ids"]) < args.max_tgt
    before = (len(train), len(val))
    train, val = [r for r in train if fits(r)], [r for r in val if fits(r)]
    if (len(train), len(val)) != before:
        print(f"太長拿掉：train {before[0] - len(train)} 筆、val {before[1] - len(val)} 筆", file=sys.stderr)
    if not train or not val:
        sys.exit("拿掉太長的以後資料不夠")
    n_params = sum(p.numel() for p in model.parameters())
    print(f"學生參數量：{n_params / 1e6:.1f}M", file=sys.stderr)

    def batches(data, shuffle):
        idx = list(range(len(data)))
        if shuffle:
            random.shuffle(idx)
        for i in range(0, len(idx), args.batch_size):
            chunk = [data[j] for j in idx[i:i + args.batch_size]]
            enc = tok([make_source(r) for r in chunk], max_length=args.max_src, truncation=True,
                      padding=True, return_tensors="pt")
            enc.pop("token_type_ids", None)  # BertTokenizer 會給，T5 不收
            # 目標不加 [CLS]（解碼器自己從 [CLS] 開始），結尾加 [SEP] 當作結束符號
            tg = [tok(r["output"], add_special_tokens=False, truncation=True,
                      max_length=args.max_tgt - 1)["input_ids"] + [tok.sep_token_id] for r in chunk]
            width = max(len(x) for x in tg)
            lab = torch.full((len(tg), width), -100, dtype=torch.long)
            for i_, x in enumerate(tg):
                lab[i_, :len(x)] = torch.tensor(x)
            yield {k: v.to(dev) for k, v in enc.items()}, lab.to(dev)

    opt = torch.optim.AdamW(model.parameters(), lr=args.lr, weight_decay=0.01)
    steps_per_epoch = math.ceil(len(train) / args.batch_size)
    total = steps_per_epoch * args.epochs
    sched = torch.optim.lr_scheduler.LambdaLR(
        opt, lambda s: min(1.0, (s + 1) / max(1, int(0.05 * total))) * max(0.0, 1 - s / total))
    use_bf16 = dev == "cuda" and torch.cuda.is_bf16_supported()

    def val_loss():
        model.eval()
        tot, n = 0.0, 0
        with torch.no_grad():
            for enc, lab in batches(val, False):
                with torch.autocast(dev, dtype=torch.bfloat16, enabled=use_bf16):
                    loss = model(**enc, labels=lab).loss
                tot += loss.item() * lab.shape[0]
                n += lab.shape[0]
        model.train()
        return tot / max(1, n)

    best, bad, step, t0 = float("inf"), 0, 0, time.time()
    log = []
    model.train()
    for ep in range(args.epochs):
        for enc, lab in batches(train, True):
            with torch.autocast(dev, dtype=torch.bfloat16, enabled=use_bf16):
                loss = model(**enc, labels=lab).loss
            loss.backward()
            torch.nn.utils.clip_grad_norm_(model.parameters(), 1.0)
            opt.step(); sched.step(); opt.zero_grad()
            step += 1
            if args.max_steps and step >= args.max_steps:
                break
        vl = val_loss()
        log.append({"epoch": ep + 1, "step": step, "val_loss": round(vl, 4),
                    "minutes": round((time.time() - t0) / 60, 1)})
        print(json.dumps(log[-1], ensure_ascii=False), file=sys.stderr)
        if vl < best - 1e-4:
            best, bad = vl, 0
            model.save_pretrained(args.out)
            tok.save_pretrained(args.out)
        else:
            bad += 1
            if bad >= args.patience:
                break
        if args.max_steps and step >= args.max_steps:
            break
    meta = {"student": args.student, "revision": args.revision, "params_m": round(n_params / 1e6, 1),
            "train_rows": len(train), "val_rows": len(val), "best_val_loss": round(best, 4),
            "log": log, "trained_at": C.now_iso(), "pack_version": C.PACK_VERSION,
            "teachers": sorted({json.dumps(r.get("teacher", {}), ensure_ascii=False) for r in train}),
            "note": "訓練目標全部來自開源老師模型；沒有 Claude 的輸出"}
    Path(args.out).mkdir(parents=True, exist_ok=True)
    json.dump(meta, open(Path(args.out) / "training_meta.json", "w", encoding="utf-8"),
              ensure_ascii=False, indent=1)
    print(json.dumps({"best_val_loss": meta["best_val_loss"], "out": args.out}, ensure_ascii=False))


if __name__ == "__main__":
    main()
