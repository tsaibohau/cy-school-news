#!/usr/bin/env bash
# 用假資料把四支程式從頭跑一遍並檢查結果。用法：bash tests/smoke.sh
set -euo pipefail
HERE="$(cd "$(dirname "$0")/.." && pwd)"
TMP="$(mktemp -d)"
trap 'rm -rf -- "$TMP"' EXIT
python3 -I "$HERE/tests/make_fixtures.py" "$TMP/raw" >/dev/null
python3 -I "$HERE/scripts/build_laws.py" --law "$TMP/raw/ChLaw.zip" --order "$TMP/raw/ChOrder.zip" --out "$TMP/out" >/dev/null
python3 -I "$HERE/scripts/build_judgments.py" --in "$TMP/raw/judgments" --out "$TMP/out" --preset general --delete-list "$TMP/raw/delete_list.txt" >/dev/null
python3 -I "$HERE/scripts/build_judgments.py" --in "$TMP/raw/judgments" --out "$TMP/out" --preset student_discipline >/dev/null
python3 -I "$HERE/scripts/build_local_docs.py" --in "$TMP/raw/constitutional" --out "$TMP/out" >/dev/null
python3 -I "$HERE/tests/check_outputs.py" "$TMP/out"
