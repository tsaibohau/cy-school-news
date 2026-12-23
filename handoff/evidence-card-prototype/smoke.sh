#!/usr/bin/env bash
# 證據卡小原型的假資料試跑：bash smoke.sh <handoff/local-training 路徑> <repo 路徑>
# 1. 虛構資料測試（假模型只測流程）；2. 用訓練包的假手冊跑一遍四個步驟（mock 模型，產物沒有意義）。
set -euo pipefail
HERE="$(cd "$(dirname "$0")" && pwd)"
PACK="$(cd "$1" && pwd)"
REPO="$2"
python "$HERE/test_prototype.py" "$PACK"
bash "$PACK/smoke_test.sh" "$REPO" > "$HERE/pack-smoke.log" 2>&1 || { echo "訓練包試跑失敗，看 pack-smoke.log"; exit 1; }
O="$PACK/out/smoke"
W="$HERE/work-smoke"
rm -rf "$W" && mkdir -p "$W"
DOCS=$(ls "$O/official" | grep -v manifest | head -3 | sed 's/\.json$//' | paste -sd, -)
python "$HERE/prototype.py" cards --pack "$PACK" --official-dir "$O/official" --docs "$DOCS" --n 6 --backend mock --model x --no-hash --out "$W/cards.jsonl" > /dev/null
python "$HERE/prototype.py" score --review "$W/cards.jsonl.review.csv" --out "$W/score.json" > /dev/null
head -5 "$O/stable_first/questions.jsonl" > "$W/q.jsonl"
python "$HERE/prototype.py" needs --pack "$PACK" --official-dir "$O/official" --cards "$W/cards.jsonl" --questions "$W/q.jsonl" --backend mock --model x --no-hash --out "$W/needs.jsonl" > /dev/null
python "$HERE/prototype.py" answer --pack "$PACK" --official-dir "$O/official" --cards "$W/cards.jsonl" --needs "$W/needs.jsonl" --questions "$W/q.jsonl" --scope-fields "$O/stable_first/scope_fields.TESTONLY.json" --out "$W/answers.jsonl" > /dev/null
python "$HERE/prototype.py" template --cards "$W/cards.jsonl" --questions "$W/q.jsonl" --out "$W/human" > /dev/null
python "$HERE/prototype.py" matrix --pack "$PACK" --official-dir "$O/official" --questions "$W/q.jsonl" --scope-fields "$O/stable_first/scope_fields.TESTONLY.json" \
  --cards-model "$W/cards.jsonl" --cards-human "$W/human.cards.jsonl" --needs-model "$W/needs.jsonl" --needs-human "$W/human.needs.jsonl" --out "$W/matrix" > /dev/null
python - "$W/answers.jsonl.metrics.json" <<'PY'
import json, sys
m = json.load(open(sys.argv[1], encoding="utf-8"))
if m["prototype"]["made_up"]:
    sys.exit("失敗：小原型沒答案的題亂答")
print("證據卡小原型假資料流程跑完（mock 模型做不出卡片，所以全部拒答是預期的；只證明四個步驟接得起來）")
PY
rm -rf "$W" "$HERE/pack-smoke.log"
