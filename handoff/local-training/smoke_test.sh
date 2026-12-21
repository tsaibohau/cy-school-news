#!/usr/bin/env bash
# 不用開源模型、不用 GPU 的流程試跑：用 mock 假模型跑完五個步驟，只確認程式能動。
# 產物是假的，不能拿去用。用法：bash smoke_test.sh <repo 的 cysh.json 路徑>
set -euo pipefail
DB="${1:?給 repo 的 docs/data/qa-intents/cysh.json 路徑}"
HERE="$(cd "$(dirname "$0")" && pwd)"
OUT="$HERE/out/smoke"
rm -rf "$OUT"; mkdir -p "$OUT"
python "$HERE/01_gen_questions.py" --db "$DB" --backend mock --model mock --limit-topics 3 --out "$OUT/questions.jsonl"
python "$HERE/02_teacher_rewrites.py" --db "$DB" --backend mock --model mock --samples 1 --out "$OUT/pairs.jsonl" --rejected "$OUT/rejected.jsonl"
python "$HERE/rewrite_check.py" --db "$DB" --in "$OUT/pairs.jsonl" --show 0
python "$HERE/03_train_student.py" --pairs "$OUT/pairs.jsonl" --db "$DB" --out "$OUT/student" --epochs 1 --max-steps 10 --batch-size 8
python "$HERE/04_export_onnx.py" --model "$OUT/student" --out "$OUT/student-onnx"
python "$HERE/05_eval_student.py" --db "$DB" --pairs "$OUT/pairs.jsonl" --onnx "$OUT/student-onnx" --styles short --max-new 30 --out "$OUT/eval.jsonl"
echo "試跑完成（假資料，分數沒有意義）"
