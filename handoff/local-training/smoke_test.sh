#!/usr/bin/env bash
# 流程試跑：不用開源模型、不用 GPU、不讀真的卡片檔、不讀真的學生手冊。
# 全部資料都是 make_synthetic.py 編的（假卡、假手冊頁面），老師是 mock 假模型。
# 假卡的答案句藏一個哨兵、標題藏另一個哨兵：答案哨兵出現在任何產出，或標題哨兵出現在出題（01）以外的產出，
# 就代表有程式把 Claude 寫的卡片文字帶進了訓練資料 → 試跑失敗。
# 產物是假的，分數沒有意義，不能拿去用。
# 用法：bash smoke_test.sh <cy-school-news 的 clone 路徑>
# 2026-12-22.1：改成全虛構（舊版吃真的 cysh.json，會讀卡片答案）。
# 2026-12-22.4：加 07_check_coverage.py（mock）和 --checks；needs_check 的段落沒過核對不能進訓練資料。
# 2026-12-22.2：加原文定位測試（test_locator.py）和定位報表（06）；拿掉 --allow-unverified（雜湊對不上的假章節本來就該被排除）。
set -euo pipefail
REPO="${1:?給 cy-school-news clone 的路徑（只用它的 scraper/school_handbook.py）}"
HERE="$(cd "$(dirname "$0")" && pwd)"
OUT="$HERE/out/smoke"
rm -rf "$OUT"; mkdir -p "$OUT"
SYN_INFO="$(python "$HERE/make_synthetic.py" --repo "$REPO" --out "$OUT/syn")"
SENTINEL="$(echo "$SYN_INFO" | python -c 'import json,sys;print(json.load(sys.stdin)["sentinel"])')"
TITLE_SENTINEL="$(echo "$SYN_INFO" | python -c 'import json,sys;print(json.load(sys.stdin)["title_sentinel"])')"
python "$HERE/00_official_text.py" --repo "$REPO" --pages-json "$OUT/syn/pages.json" \
  --school-info "$OUT/syn/school-info.json" --out "$OUT/official"
python "$HERE/test_locator.py" --syn "$OUT/syn" --official "$OUT/official"
# 2026-12-22.8：改寫忠實度回歸測試（漏條件、期限混成範圍、換人一定要擋下；忠實改寫要能過）
python "$HERE/test_rewrite_check.py"
python "$HERE/test_source_fields.py"
python "$HERE/06_locate_report.py" --db "$OUT/syn/cards.json" --official-dir "$OUT/official" --sample 5 --out "$OUT/locate"
python "$HERE/01_gen_questions.py" --db "$OUT/syn/cards.json" --backend mock --model mock --out "$OUT/questions.jsonl"
python "$HERE/07_check_coverage.py" --db "$OUT/syn/cards.json" --official-dir "$OUT/official" --backend mock --model mock \
  --out "$OUT/checks.jsonl"
python "$HERE/06_locate_report.py" --db "$OUT/syn/cards.json" --official-dir "$OUT/official" --sample 5 \
  --checks "$OUT/checks.jsonl" --out "$OUT/locate"
python "$HERE/02_teacher_rewrites.py" --db "$OUT/syn/cards.json" --backend mock --model mock --samples 2 \
  --source official --official-dir "$OUT/official" --checks "$OUT/checks.jsonl" \
  --out "$OUT/pairs.jsonl" --rejected "$OUT/rejected.jsonl"
# article 模式（不用資訊條，每一整條原文一段）也試跑一次
python "$HERE/02_teacher_rewrites.py" --db "$OUT/syn/cards.json" --backend mock --model mock --samples 1 \
  --source official --official-dir "$OUT/official" --unit article \
  --out "$OUT/pairs_article.jsonl" --rejected "$OUT/rejected_article.jsonl"
# 2026-12-23.14：article 模式每一列都要帶完整出處物件，"source" 欄位不能把它蓋掉
python - "$OUT/pairs_article.jsonl" "$OUT/rejected_article.jsonl" "$OUT/official" "$HERE" <<'PY'
import json, sys, os
sys.path.insert(0, sys.argv[4])
import lt_common as C
official = C.load_official(sys.argv[3])
rows = [json.loads(l) for p in sys.argv[1:3] if os.path.exists(p) for l in open(p, encoding="utf-8") if l.strip()]
bad = [r["card_id"] for r in rows if r.get("source") != "official" or not isinstance(r.get("source_metadata"), dict)
       or not C.source_still_valid(r, official)[0]]
if not rows or bad:
    sys.exit(f"失敗：article 模式的出處欄位不完整或失效：{bad[:5]}（共 {len(rows)} 列）")
print(f"article 模式 {len(rows)} 列都帶完整出處，和目前手冊版本對得上")
PY
# needs_check 的段落（syn-f22）沒過核對，不能出現在訓練資料
if grep -q "syn-f22" "$OUT/pairs.jsonl"; then echo "失敗：沒過核對的段落進了訓練資料" >&2; exit 1; fi
python "$HERE/rewrite_check.py" --db "$OUT/syn/cards.json" --in "$OUT/pairs.jsonl" --show 0
# 假資料只有幾張卡有原文，依 id 分組不一定分得出 val：試跑時把第一張卡當 val、最後一張當 test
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
  --source official --official-dir "$OUT/official" --styles short --max-new 30 --out "$OUT/eval.jsonl"
BAD=0
if grep -rl "$SENTINEL" "$OUT" | grep -v '/syn/'; then
  echo "失敗：上面這些產出出現了假卡片的答案句" >&2; BAD=1
fi
if grep -rl "$TITLE_SENTINEL" "$OUT" | grep -v -e '/syn/' -e '/questions.jsonl$'; then
  echo "失敗：上面這些產出出現了假卡片的標題（出題以外不能用卡片標題）" >&2; BAD=1
fi
[ "$BAD" = 0 ] || exit 1
echo "試跑完成：定位測試通過，訓練資料沒有讀到卡片答案或標題（假資料，分數沒有意義）"
