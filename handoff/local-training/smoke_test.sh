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
python "$HERE/test_stable_first.py"
python "$HERE/test_retrieval.py"
python "$HERE/test_retrieval_v3.py"
python "$HERE/test_retrieval_v4.py"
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
# 2026-12-23.15 穩定優先原型：從嚴分類、不用模型的基準、鎖句子的版面（mock）都跑一次
python "$HERE/08_stable_first.py" classify --official-dir "$OUT/official" --out "$OUT/stable_first/classify.json"
python "$HERE/08_stable_first.py" glue --official-dir "$OUT/official" --backend mock --model mock --samples 1 \
  --out "$OUT/stable_first/glue.jsonl" > /dev/null
# 試跑用的問題：從每段原文抽一小段字當問題（只測流程，分數沒有意義；真的問題要 Dot 人工出）
python - "$OUT/official" "$HERE" "$OUT/stable_first/questions.jsonl" <<'PY'
import json, sys
sys.path.insert(0, sys.argv[2])
import lt_common as C
rows = C.official_article_passages(C.load_official(sys.argv[1]))
with open(sys.argv[3], "w", encoding="utf-8") as f:
    for i, r in enumerate(rows[:20]):
        t = r["input"].split("\n")[-1].replace("原文：", "")
        f.write(json.dumps({"id": f"syn-q{i}", "question": t[: max(8, len(t) // 2)], "expected_id": r["id"]},
                           ensure_ascii=False) + "\n")
    f.write(json.dumps({"id": "syn-q-none", "question": "營養午餐的菜單在哪裡看？", "expected_id": None},
                       ensure_ascii=False) + "\n")
PY
python "$HERE/08_stable_first.py" baseline --official-dir "$OUT/official" --questions "$OUT/stable_first/questions.jsonl" \
  --out "$OUT/stable_first/baseline.jsonl" > /dev/null
# 2026-12-23.17 原文查找第二版：只用字詞、加網站的語意模型各跑一次（假資料，只測流程）
node "$HERE/announcement_status.js" "$REPO" "$OUT/stable_first/announce_status.json" > /dev/null
python "$HERE/08_stable_first.py" baseline --hybrid --official-dir "$OUT/official" --questions "$OUT/stable_first/questions.jsonl" \
  --announcements "$REPO/docs/data/announcements.json" --announce-status "$OUT/stable_first/announce_status.json" \
  --out "$OUT/stable_first/hybrid_lex.jsonl" > /dev/null
if [ -f "$REPO/docs/models/Xenova/bge-small-zh-v1.5/onnx/model_int8.onnx" ]; then
  python "$HERE/08_stable_first.py" baseline --hybrid --official-dir "$OUT/official" --questions "$OUT/stable_first/questions.jsonl" \
    --model-dir "$REPO/docs/models/Xenova/bge-small-zh-v1.5" \
    --announcements "$REPO/docs/data/announcements.json" --announce-status "$OUT/stable_first/announce_status.json" \
    --out "$OUT/stable_first/hybrid.jsonl" > /dev/null
fi
# 2026-12-23.18 查找第三版：第一步（適用範圍欄位；這裡把提議全部自動當確認，只測流程，正式要 Dot 人工確認）
python "$HERE/10_scope_fields.py" --official-dir "$OUT/official" --out "$OUT/stable_first/scope_fields.proposed.json" > /dev/null
python - "$OUT/stable_first/scope_fields.proposed.json" "$OUT/stable_first/scope_fields.TESTONLY.json" <<'PY'
import json, sys
f = json.load(open(sys.argv[1], encoding="utf-8"))
for part in ("docs", "passages"):
    for v in f[part].values():
        v["confirmed"] = True
json.dump(f, open(sys.argv[2], "w", encoding="utf-8"), ensure_ascii=False)
PY
python "$HERE/08_stable_first.py" baseline --hybrid --official-dir "$OUT/official" --questions "$OUT/stable_first/questions.jsonl" \
  --announcements "$REPO/docs/data/announcements.json" --announce-status "$OUT/stable_first/announce_status.json" \
  --scope-fields "$OUT/stable_first/scope_fields.TESTONLY.json" --out "$OUT/stable_first/step1.jsonl" > /dev/null
# 2026-12-23.19 第十九版（第一步修正＋結構；第二步維持關閉）：同一份題、同一套計分（v4）
python "$HERE/08_stable_first.py" baseline --hybrid --v19 --official-dir "$OUT/official" --questions "$OUT/stable_first/questions.jsonl" \
  --announcements "$REPO/docs/data/announcements.json" --announce-status "$OUT/stable_first/announce_status.json" \
  --scope-fields "$OUT/stable_first/scope_fields.TESTONLY.json" --out "$OUT/stable_first/v19.jsonl" > /dev/null
python "$HERE/08_stable_first.py" baseline --hybrid --v19 --official-dir "$OUT/official" --questions "$OUT/stable_first/questions.jsonl" \
  --out "$OUT/stable_first/v19_nofields.jsonl" > /dev/null
python - "$OUT/stable_first" <<'PY'
import json, os, sys
d = sys.argv[1]
for name in ("v19", "v19_nofields"):
    m = json.load(open(f"{d}/{name}.jsonl.metrics.json", encoding="utf-8"))["v4"]
    if m["made_up"]:
        sys.exit(f"失敗：第十九版（{name}）沒答案的題亂答：{m}")
    bad = m["by_expected"].get("answer", {}).get("attribution_fail", 0)
    if bad:
        sys.exit(f"失敗：第十九版（{name}）照抄歸屬錯 {bad} 題：{m}")
    print(f"第十九版（{name}）：{json.dumps(m['by_expected'], ensure_ascii=False)}")
PY
# 第二步（卡片帶路）：要先在 <repo>/tools/qa-bench 跑過 npm ci 才有網站的模型程式；沒有就跳過
if [ -d "$REPO/tools/qa-bench/node_modules/@huggingface" ]; then
  node "$HERE/card_route.js" "$REPO" "$OUT/stable_first/questions.jsonl" "$OUT/stable_first/routes.json" --assume-confirmed > /dev/null
  python "$HERE/11_card_scope.py" --repo "$REPO" --official-dir "$OUT/official" --out "$OUT/stable_first/card_scope.json" > /dev/null
  python "$HERE/08_stable_first.py" baseline --hybrid --official-dir "$OUT/official" --questions "$OUT/stable_first/questions.jsonl" \
    --announcements "$REPO/docs/data/announcements.json" --announce-status "$OUT/stable_first/announce_status.json" \
    --scope-fields "$OUT/stable_first/scope_fields.TESTONLY.json" \
    --route-file "$OUT/stable_first/routes.json" --card-scope "$OUT/stable_first/card_scope.json" \
    --out "$OUT/stable_first/step12.jsonl" > /dev/null
else
  echo "（跳過第二步試跑：$REPO/tools/qa-bench 還沒 npm ci）"
fi
python - "$OUT/stable_first" <<'PY'
import json, os, sys
d = sys.argv[1]
for name in ("step1", "step12"):
    p = f"{d}/{name}.jsonl.metrics.json"
    if not os.path.exists(p):
        continue
    m = json.load(open(p, encoding="utf-8"))["v3"]["by_expected"]
    if m.get("refuse", {}).get("wrong_answer"):
        sys.exit(f"失敗：查找第三版（{name}）沒答案的題亂答：{m}")
    print(f"查找第三版（{name}）：{json.dumps(m, ensure_ascii=False)}")
PY
python - "$OUT/stable_first" <<'PY'
import json, os, sys
d = sys.argv[1]
for name in ("hybrid_lex", "hybrid"):
    p = f"{d}/{name}.jsonl.metrics.json"
    if not os.path.exists(p):
        continue
    m = json.load(open(p, encoding="utf-8"))
    if m["no_answer"]["wrong_answer"] or (m["faithful_auto_answered"] not in (None, 1.0)):
        sys.exit(f"失敗：查找第二版（{name}）沒答案的題亂答，或回答不是原文：{m}")
    print(f"查找第二版（{name}）：有答案 {m['with_answer']}、沒答案 {m['no_answer']}；名次 {m.get('rank_hits')}")
PY
python - "$OUT/stable_first" <<'PY'
import json, sys
d = sys.argv[1]
c = json.load(open(f"{d}/classify.json", encoding="utf-8"))
g = json.load(open(f"{d}/glue.jsonl.metrics.json", encoding="utf-8"))
b = json.load(open(f"{d}/baseline.jsonl.metrics.json", encoding="utf-8"))
rows = [json.loads(l) for l in open(f"{d}/baseline.jsonl", encoding="utf-8") if l.strip()]
if any("原文" in json.dumps(x, ensure_ascii=False) for x in c["A_ids"] + c["B_ids"]):
    sys.exit("失敗：分類報表不應該有原文")
if g["n"] and (g["faithful_auto_answered"] or 0) < 1.0:
    sys.exit(f"失敗：鎖句子版面的自動忠實不是 100%：{g}")
if (b["faithful_auto_answered"] or 0) < 1.0 or not rows or rows[-1]["answerable"] or b["no_answer"]["wrong_answer"]:
    sys.exit(f"失敗：基準不忠實，或手冊沒有的問題沒有說找不到：{b}")
print(f"穩定優先原型：A {c['A']}、B {c['B']}；基準 {b['n']} 題，有答案 {b['with_answer']}、沒答案 {b['no_answer']}、"
      f"可回答 {b['answerable_rate']:.0%}；版面 {g['n']} 段，回退 {g['fallback_rate']:.0%}")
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
