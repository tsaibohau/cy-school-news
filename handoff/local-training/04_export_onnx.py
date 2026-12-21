#!/usr/bin/env python3
"""第四步：把學生模型轉成 ONNX，再壓成 4-bit，給瀏覽器（transformers.js／onnxruntime-web）用。

1. optimum 匯出 encoder_model.onnx、decoder_model_merged.onnx（含 KV cache）。
2. 矩陣乘法權重壓成 4-bit（onnxruntime MatMulNBits，block 32）。
3. 詞嵌入表（Gather）壓成 8-bit；4-bit 不支援 Gather，詞嵌入又佔模型很大一塊。
4. 印出每個檔的大小，目標合計 10–30 MB。

輸出資料夾的排法和 transformers.js 的慣例一樣：
  <out>/config.json、tokenizer 檔、generation_config.json
  <out>/onnx/encoder_model_q4.onnx、<out>/onnx/decoder_model_merged_q4.onnx

範例：
  python 04_export_onnx.py --model out/student --out out/student-onnx
"""
from __future__ import annotations

import argparse
import json
import shutil
import subprocess
import sys
from pathlib import Path

HERE = Path(__file__).resolve().parent


def mb(p: Path) -> float:
    total = p.stat().st_size
    data = Path(str(p) + "_data")
    if data.exists():
        total += data.stat().st_size
    return round(total / 1e6, 2)


def quantize_file(src: Path, dst: Path, block: int, embed_bits: int) -> None:
    import onnx
    from onnxruntime.quantization import QuantType, quantize_dynamic
    from onnxruntime.quantization.matmul_nbits_quantizer import MatMulNBitsQuantizer

    model = onnx.load(str(src))
    q = MatMulNBitsQuantizer(model, bits=4, block_size=block, is_symmetric=True, accuracy_level=4)
    q.process()
    tmp = dst.with_suffix(".mm4.onnx")
    q.model.save_model_to_file(str(tmp), use_external_data_format=False)
    if embed_bits == 8:
        quantize_dynamic(str(tmp), str(dst), op_types_to_quantize=["Gather"],
                         weight_type=QuantType.QUInt8, per_channel=False,
                         extra_options={"EnableSubgraph": True})
        tmp.unlink()
    else:
        tmp.rename(dst)


def main():
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--model", required=True, help="03_train_student.py 的輸出資料夾")
    ap.add_argument("--out", default=str(HERE / "out" / "student-onnx"))
    ap.add_argument("--block", type=int, default=64, help="4-bit 分組大小：32 準一點但大約多 3 MB，128 小一點")
    ap.add_argument("--embed-bits", type=int, default=8, choices=[8, 32], help="詞嵌入表壓 8-bit 或不壓")
    ap.add_argument("--opset", type=int, default=17)
    ap.add_argument("--keep-fp32", action="store_true", help="保留未壓縮的 ONNX（比對用）")
    args = ap.parse_args()

    out = Path(args.out)
    raw = out / "_fp32"
    if raw.exists():
        shutil.rmtree(raw)
    cmd = [sys.executable, "-m", "optimum.commands.optimum_cli", "export", "onnx",
           "-m", args.model, "--task", "text2text-generation-with-past",
           "--opset", str(args.opset), str(raw)]
    print("匯出：", " ".join(cmd), file=sys.stderr)
    r = subprocess.run(cmd)
    if r.returncode != 0:
        sys.exit("optimum 匯出失敗，看上面的錯誤訊息")

    (out / "onnx").mkdir(parents=True, exist_ok=True)
    sizes = {}
    for name in ["encoder_model", "decoder_model_merged"]:
        src = raw / f"{name}.onnx"
        if not src.exists():
            sys.exit(f"找不到 {src}；optimum 版本可能不同，看 {raw} 裡有哪些檔")
        dst = out / "onnx" / f"{name}_q4.onnx"
        quantize_file(src, dst, args.block, args.embed_bits)
        sizes[f"onnx/{dst.name}"] = mb(dst)
        sizes[f"(fp32) {name}.onnx"] = mb(src)
    for f in raw.iterdir():
        if f.suffix in (".json", ".txt", ".model") and f.is_file():
            shutil.copy(f, out / f.name)
    if args.keep_fp32:
        for name in ["encoder_model", "decoder_model_merged"]:
            shutil.copy(raw / f"{name}.onnx", out / "onnx" / f"{name}.onnx")
    shutil.rmtree(raw)
    q4_total = round(sum(v for k, v in sizes.items() if k.startswith("onnx/")), 2)
    info = {"files_mb": sizes, "q4_total_mb": q4_total,
            "target": "10–30 MB", "within_target": 10 <= q4_total <= 30}
    json.dump(info, open(out / "export_info.json", "w", encoding="utf-8"), ensure_ascii=False, indent=1)
    print(json.dumps(info, ensure_ascii=False, indent=1))


if __name__ == "__main__":
    main()
