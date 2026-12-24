#!/usr/bin/env bash
# 試跑：虛構測試＋（有給訓練包時）用訓練包的 mock 模型跑一次「模型助手開著」的接線。
# 用法：bash smoke.sh [handoff/local-training 路徑]
set -euo pipefail
HERE="$(cd "$(dirname "$0")" && pwd)"
cd /tmp
python3 "$HERE/test_fullsource.py"
if [ "${1:-}" != "" ]; then
  T="$(mktemp -d)"
  python3 - "$T" "$HERE" <<'PY'
import json, sys
t, here = sys.argv[1], sys.argv[2]
sys.path.insert(0, here)
import test_fullsource as X
import os
os.makedirs(f"{t}/official")
for c in X.CHAPTERS:
    json.dump({"id": c.cid, "title": c.title, "text": c.text, "revision": c.revision, "pdf_file": c.version,
               "revision_match": True}, open(f"{t}/official/{c.cid}.json", "w", encoding="utf-8"), ensure_ascii=False)
json.dump({"docs": {c.cid: {"system": c.scope, "confirmed": True, "revision": c.revision} for c in X.CHAPTERS
                    if c.scope_confirmed}}, open(f"{t}/fields.json", "w", encoding="utf-8"))
with open(f"{t}/needs.jsonl", "w", encoding="utf-8") as fh:
    for i, (_, need, *_) in enumerate(X.CASES):
        fh.write(json.dumps({"id": f"f{i}", **need}, ensure_ascii=False) + "\n")
PY
  python3 "$HERE/run.py" ask --official-dir "$T/official" --scope-fields "$T/fields.json" --needs "$T/needs.jsonl" --out "$T/base"
  python3 "$HERE/run.py" ask --official-dir "$T/official" --scope-fields "$T/fields.json" --needs "$T/needs.jsonl" \
    --rank --pack "$1" --backend mock --model mock --out "$T/rank"
  python3 "$HERE/run.py" diff "$T/base.jsonl" "$T/rank.jsonl"
  rm -rf "$T"
fi
echo "smoke OK"
