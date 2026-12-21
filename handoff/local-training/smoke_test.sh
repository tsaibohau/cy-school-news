#!/usr/bin/env bash
# 流程試跑：不用開源模型、不用 GPU、不讀真的卡片檔、不讀真的學生手冊。
# 全部資料都是 make_synthetic.py 編的（假卡、假手冊頁面），老師是 mock 假模型。
# 假卡的答案句藏了一個哨兵字串；最後檢查所有產出，出現哨兵就代表有程式讀了卡片答案 → 試跑失敗。
# 產物是假的，分數沒有意義，不能拿去用。
# 用法：bash smoke_test.sh <cy-school-news 的 clone 路徑>
# （2026-12-22 改：舊版吃真的 cysh.json，02 預設會讀卡片答案。Dot 發現後改成全虛構。）
set -euo pipefail
REPO="${1:?給 cy-school-news clone 的路徑（只用它的 scraper/school_handbook.py）}"
HERE="$(cd "$(dirname "$0")" && pwd)"
OUT="$HERE/out/smoke"
rm -rf "$OUT"; mkdir -p "$OUT"
SENTINEL="$(python "$HERE/make_synthetic.py" --repo "$REPO" --out "$OUT/syn" | python -c 'import json,sys;print(json.load(sys.stdin)["sentinel"])')"
python "$HERE/00_official_text.py" --repo "$REPO" --pages-json "$OUT/syn/pages.json" \
  --school-info "$OUT/syn/school-info.json" --out "$OUT/official"
python "$HERE/01_gen_questions.py" --db "$OUT/syn/cards.json" --backend mock --model mock --out "$OUT/questions.jsonl"
python "$HERE/02_teacher_rewrites.py" --db "$OUT/syn/cards.json" --backend mock --model mock --samples 2 \
  --source official --official-dir "$OUT/official" --out "$OUT/pairs.jsonl" --rejected "$OUT/rejected.jsonl"
python "$HERE/rewrite_check.py" --db "$OUT/syn/cards.json" --in "$OUT/pairs.jsonl" --show 0
# 假資料只有兩三張卡有原文，依 id 分組不一定分得出 val：試跑時把第一張卡當 val、最後一張當 test
python - "$OUT/pairs.jsonl" <<'PY'
import json, sys
p = sys.argv[1]
rows = [json.loads(l) for l in open(p, encoding="utf-8") if l.strip()]
ids = sorted({r["card_id"] for r in rows})
for r in rows:
    r["split"] = "val" if r["card_id"] == ids[0] else ("test" if len(ids) > 2 and r["card_id"] == ids[-1] else "train")
open(p, "w", encoding="utf-8").write("".join(json.dumps(r, ensure_ascii=False) + "\n" for r in rows))
PY
python "$HERE/03_train_student.py" --pairs "$OUT/pairs.jsonl" --official-dir "$OUT/official" \
  --out "$OUT/student" --epochs 1 --max-steps 5 --batch-size 4
python "$HERE/04_export_onnx.py" --model "$OUT/student" --out "$OUT/student-onnx"
python "$HERE/05_eval_student.py" --db "$OUT/syn/cards.json" --all-cards --onnx "$OUT/student-onnx" \
  --source official --official-dir "$OUT/official" --allow-unverified --styles short --max-new 30 --out "$OUT/eval.jsonl"
if grep -rl "$SENTINEL" "$OUT" | grep -v '/syn/cards.json$'; then
  echo "失敗：上面這些產出出現了假卡片的答案句，代表有程式讀了卡片答案" >&2
  exit 1
fi
echo "試跑完成：沒有任何產出讀到卡片答案（假資料，分數沒有意義）"
