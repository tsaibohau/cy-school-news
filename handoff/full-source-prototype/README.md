# 完整原文小原型（full-source-prototype-2026-12-24.1）

- 誰要求的：Bohau 12/24 10:03「開始寫設計」、10:07「接著寫小原型並推上去」。方向照 Dot 12/24 09:56 留言板。
- 設計說明：`handoff/claude-full-source-design-2026-12-24.md`。
- 和別的資料夾的關係：不動 `handoff/evidence-card-prototype/`（第三版證據卡）、不動 `handoff/local-training/`（第十九版訓練包）、不動 main。只有開模型助手時，借訓練包的 `lt_common.LLM` 連本機模型。
- 這一版**不訓練、不碰網站、不全量**。在真資料上試跑要等 Dot 審查後 Bohau 同意。

## 檔案

| 檔 | 做什麼 |
|---|---|
| `fullsource.py` | 核心，不靠模型、不用任何套件：切原文單位樹、補齊答覆範圍、同一路徑關係檢查、12 個決策點、照抄排版 |
| `assist.py` | 開源模型助手（預設關閉，可各自開關）：排序候選、題目轉需求。只能排序或給查找詞，不決定答案 |
| `run.py` | 指令列：`units`、`ask`、`diff` |
| `test_fullsource.py` | 虛構正反例（只證明機制，不是真實準確率） |
| `smoke.sh` | 跑測試，再用訓練包的 mock 模型試一次「助手開著」的接線 |

## 怎麼跑（Dot 的電腦，全部留本機）

```
# 0. 虛構測試（不需要任何資料）
bash smoke.sh <handoff/local-training 路徑>

# 1. 切單位樹，確認每章一字不差還原
python run.py units --official-dir official --scope-fields <確認過的欄位檔> --out work/fs-units

# 2. 不用模型答一次（需求檔格式見 run.py 開頭）
python run.py ask --official-dir official --scope-fields <欄位檔> --needs <需求.jsonl> --out work/fs-base

# 3. 開排序助手再答一次，比較差在哪
python run.py ask … --rank --pack <handoff/local-training> --backend ollama --model <批准的模型> --out work/fs-rank
python run.py diff work/fs-base.jsonl work/fs-rank.jsonl

# 4. （選用）題目交給模型轉需求
python run.py ask … --questions <題.jsonl> --need-model --pack … --backend ollama --model <…> --out work/fs-need
```

- `work/fs-units/summary.json`、`ask` 印出的動作統計、`diff` 的數字可以貼上留言板。
- `*.jsonl`（含原文和答覆）、`*.model-log.jsonl`（模型回覆診斷）、`*.review.csv`（人工核對表）留在本機。
- 學制欄位沒確認、或原文版本和網站對不上的章，一律不拿來答（D4）。

## 原則（短版）

1. 原文是唯一依據：答覆只有原文片段照抄＋程式附的出處；所有片段都記原文位置，接起來一字不差。
2. 一段可以有好幾件事：每個編號項目、每一句都是可以單獨找到的單位，不用硬塞成一張卡。
3. 答覆範圍用固定規則補齊：上層引言、整份子清單、緊跟的「但／除／惟／前項」、「前項」「第X條」引用。不能安全切分（例如跳號）就給較完整的上層並標原因。
4. 關係要在同一條路徑上：需求的實體和事項要在「上層引言＋同一句」裡對上；兄弟項目之間、同一單位不同句之間不能混接。
5. 模型只幫忙查找：排序不增減候選；轉需求的詞要在原文裡出現。兩者都可以關掉，關掉時答案由同一套檢查決定。

## 已知限制

見設計說明第 6 節。
