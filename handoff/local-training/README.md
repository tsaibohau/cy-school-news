# 問校務本機訓練包（出題＋蒸餾小改寫模型）

給 Bohau 自己的電腦（NVIDIA 16 GB 顯示卡）用。全部在自己電腦上跑，**零費用**，不呼叫任何付費 API。
腳本副本放在 repo 的 `agents/board` 分支 `handoff/local-training/`（2026-12-21 Bohau 同意，讓 Dot 拿得到）；**產出的題目、改寫和模型檔都不要放進公開 repo**。

**誰負責（2026-12-21 Bohau：把跑訓練監督的工作交給 Dot）**：在 Bohau 電腦上執行和監督 01～05（出題、老師改寫、蒸餾、匯出、評測）是 **Dot** 的事；回答程式、卡片檔、評分和要不要接到網站是 **Claude** 的事。電腦上每次安裝、下載都要 Bohau 先說好；`--source facts` 要不要用由 Bohau 決定。

版本：2026-12-21.1（Claude 寫腳本；題目和改寫都由開源模型產生）

## 這套東西做兩件事

1. **出新題目**（`01_gen_questions.py`）：開源模型 Qwen2.5（14B 為主、7B 為備）照每張意圖卡的主題，用五種口氣出題。輸出 JSONL，每一行記下模型名稱、模型檔 sha256、指示版本、亂數種子。題目之後由 Dot 或 Claude 匯入私人題庫。
2. **蒸餾一個小改寫模型**（`02`～`05`）：
   - 老師：開源 Qwen2.5-14B-Instruct，把卡片的事實改寫成口語回答。
   - 檢查：`rewrite_check.py` 擋掉漏掉或多出數字、處室名稱的改寫。
   - 學生：約 46M 參數的中文 T5（`uer/t5-small-chinese-cluecorpussmall`，詞表精簡後），全參數微調。
   - 匯出：ONNX 4-bit，試跑量到 **29.9 MB**（編碼器 12.5 MB＋解碼器 17.4 MB），可以在瀏覽器裡跑。

### 兩條規則（Bohau 2026-12-21）
- 題目由開源模型生成；**不用 Claude 的輸出訓練或蒸餾**。訓練資料只有卡片檔裡的事實（輸入）和開源老師的改寫（目標）。`prompts.json` 的出題和改寫指示是 Claude 寫的，但裡面沒有任何題目或答案範例。
- Claude 以前自己寫的第三、四、五批題目（adv3／adv4／adv5）不放進這裡。
- 卡片的答案句是 Claude 整理、Claude 確認的。預設 02 把它當老師的**輸入**（不是學生的訓練目標）；要連輸入都不用 Claude 寫過的文字，就加 `--source facts`（只讀學生手冊和學校網頁原文）。**用不用由 Bohau 決定**，Dot 開跑前先問。
- holdout 和盲測驗收集的題目不能拿來訓練、不能拿來調參數。

## 要裝的東西（裝之前你自己決定）

| 東西 | 用途 | 大小 | 從哪裡裝 |
| --- | --- | --- | --- |
| NVIDIA 顯示卡驅動 | GPU | 已經有就不用 | NVIDIA 官網 |
| Python 3.11 或 3.12 | 跑腳本 | 約 100 MB | python.org |
| Git | 抓 repo 的卡片檔 | 約 300 MB | git-scm.com |
| **跑開源模型的程式（三選一）** | 出題、老師改寫 | | |
| ├ A. Ollama（Windows 最簡單） | | 約 1 GB | ollama.com |
| ├ B. llama.cpp 官方 `llama-server` | | 約 300 MB | github.com/ggml-org/llama.cpp 的 Releases（Windows 選 CUDA 版 zip） |
| └ C. llama-cpp-python（Linux） | | 編譯要 CUDA Toolkit | `requirements-gen-llamacpp.txt` |
| Qwen2.5-14B-Instruct Q4_K_M | 出題、老師 | 9.0 GB | 見下面「下載模型」 |
| Qwen2.5-7B-Instruct Q4_K_M（備用） | 14B 太慢時用 | 4.7 GB | 同上 |
| PyTorch（CUDA 版） | 訓練學生 | 約 3～5 GB | pytorch.org 官方指令 |
| `requirements-distill.txt` 的套件 | 匯出 ONNX、評測 | 約 1 GB | PyPI |
| 學生模型 uer/t5-small-chinese-cluecorpussmall | 學生起點 | 220 MB | Hugging Face，第一次訓練時自動下載 |

**磁碟合計**：只用 14B 約 16 GB；兩個 Qwen 都下載約 21 GB。產出的資料和模型不到 1 GB。

授權：Qwen2.5-14B／7B-Instruct 是 Apache-2.0。學生模型 uer/t5-small 的模型卡沒寫授權，正式上線前要再確認。

## 下載模型（只從官方來源）

**A. Ollama**（Ollama 官方模型庫裡的 Qwen2.5）：
```
ollama pull qwen2.5:14b-instruct-q4_K_M
ollama pull qwen2.5:7b-instruct-q4_K_M      # 備用，可不裝
```

**B／C. GGUF 檔**（Qwen 官方 Hugging Face 倉庫，14B 分三片、7B 分兩片）：
```
pip install -U "huggingface_hub[cli]"
huggingface-cli download Qwen/Qwen2.5-14B-Instruct-GGUF --include "qwen2.5-14b-instruct-q4_k_m*.gguf" --local-dir models
```
分片檔放在同一個資料夾，用的時候指定第一片 `qwen2.5-14b-instruct-q4_k_m-00001-of-00003.gguf`。
（2026-12-21 查過的官方倉庫版本：Qwen/Qwen2.5-14B-Instruct-GGUF commit `b466e1f8`。）

## 一步一步

以下指令在這個資料夾裡打。Windows 用 PowerShell，把 `python` 換成 `py` 也可以。

### 0. 準備
```
git clone https://github.com/tsaibohau/cy-school-news.git
python -m venv .venv
# Windows： .venv\Scripts\activate     Linux： source .venv/bin/activate
pip install torch --index-url https://download.pytorch.org/whl/cu124
pip install -r requirements-distill.txt
```
`cu124` 要配你的驅動版本；pytorch.org 首頁會給你正確的那一行。

先用假模型確認程式能動（約 5 分鐘，會下載 220 MB 學生模型）：
```
bash smoke_test.sh cy-school-news/docs/data/qa-intents/cysh.json
```
Windows 沒有 bash 的話，照 `smoke_test.sh` 裡的六行一行一行打。

下面的指令都假設 repo 抓在這個資料夾裡（`cy-school-news/`）。

### 1. 出題（約 30～60 分鐘）
開好模型伺服器（A：Ollama 裝好就在背景跑；B：`llama-server -m models\qwen2.5-14b-instruct-q4_k_m-00001-of-00003.gguf -ngl 99 --port 8080`）。

先試 3 個主題：
```
python 01_gen_questions.py --db cy-school-news/docs/data/qa-intents/cysh.json --backend ollama --model qwen2.5:14b-instruct-q4_K_M --limit-topics 3 --out out/questions-try.jsonl
```
看一下 `out/questions-try.jsonl` 的題目像不像學生會問的。可以的話跑全部（129 張卡＋3 類，每類 5 句，約 660 句）：
```
python 01_gen_questions.py --db cy-school-news/docs/data/qa-intents/cysh.json --backend ollama --model qwen2.5:14b-instruct-q4_K_M --out out/questions.jsonl
```
- B 改成 `--backend openai --url http://127.0.0.1:8080 --model qwen2.5-14b`；C 改成 `--backend llama_cpp --model models/…-00001-of-00003.gguf`。
- 中斷了重跑同一行就好，會接續、不會重複。
- 出現簡體字：加 `--to-traditional`（要 `pip install opencc-python-reimplemented`）。
- 想要一份乾淨的驗收集：用不同的 `--seed` 和 `--batch-name` 另外跑一份，**跑完不要看、不要拿去調**，直接交給 Dot 收進私人題庫當盲測。

### 2. 老師改寫（約 1～2 小時）
```
python 02_teacher_rewrites.py --db cy-school-news/docs/data/qa-intents/cysh.json --backend ollama --model qwen2.5:14b-instruct-q4_K_M --samples 3
```
118 張有固定答案的卡 × 3 種風格 × 3 個樣本 ≈ 1,060 次。通過檢查的寫進 `out/teacher_pairs.jsonl`，沒過的在 `out/teacher_rejected.jsonl`。
- 想更嚴格（輸入只用學生手冊和學校網頁原文，不用卡片答案句）：加 `--source facts`。
- 通過率太低（少於一半）：先看 `python rewrite_check.py --db cy-school-news/docs/data/qa-intents/cysh.json --in out/teacher_rejected.jsonl`，多半是 7B 會漏數字，換回 14B。

### 3. 訓練學生（GPU 約 5～15 分鐘）
```
python 03_train_student.py --pairs out/teacher_pairs.jsonl --db cy-school-news/docs/data/qa-intents/cysh.json --out out/student
```
- 預設精簡詞表（21,228 → 約 3,400 個字），模型才會在 30 MB 以內。
- 想更小更快：加 `--keep-layers 4`（試跑量到 21.4 MB，品質可能掉一些）。
- 卡片依 id 固定分成 train 85／val 16／test 17 張；test 的卡訓練時完全沒看過。

### 4. 匯出 ONNX 4-bit（約 1 分鐘）
```
python 04_export_onnx.py --model out/student --out out/student-onnx
```
會印出每個檔的大小和是不是在 10–30 MB 內。

### 5. 評測
```
python 05_eval_student.py --db cy-school-news/docs/data/qa-intents/cysh.json --pairs out/teacher_pairs.jsonl --model out/student
python 05_eval_student.py --db cy-school-news/docs/data/qa-intents/cysh.json --pairs out/teacher_pairs.jsonl --onnx out/student-onnx
python 05_eval_student.py --db cy-school-news/docs/data/qa-intents/cysh.json --all-cards --onnx out/student-onnx
```
前兩行比較壓縮前後在 test 卡上的通過率；第三行看全部卡上線後有幾張會被退回原文。

## 做完之後交回來的東西
- `out/questions.jsonl`：Dot 匯入私人題庫（開發用；盲測驗收集另一批、不給 Claude 看題目）。**不要 commit 進 repo。**
- `out/student-onnx/export_info.json` 和 05 印出的兩份摘要：Dot 把數字寫進 `handoff/`（不含題目原文），Bohau 看過分數後決定要不要讓 Claude 開草稿 PR 試接到網站。
- 模型檔先留在你電腦上，要不要放上網站等看過分數再決定。

## 要老實說的限制
- 這麼小的學生模型改寫時偶爾會漏數字或亂接字。網站上真的要用的話，每次輸出都要先過 `rewrite_check.py` 同一套檢查，沒過就顯示卡片原文。
- 只有約 120 張卡可以練，資料不多；`--samples` 加到 5 會比較穩，老師時間也會多一倍。
- 雲端試跑只用假資料和 CPU，分數沒有意義；真正的品質要等你電腦跑完 05 才知道。
- 時間都是估計值，看顯示卡型號差很多。

## 檔案
| 檔案 | 內容 |
| --- | --- |
| `prompts.json` | 出題和改寫的指示、五種口氣、三種風格（可以改，改了請改 version） |
| `lt_common.py` | 共用：讀卡片檔、呼叫本機模型（只連 127.0.0.1） |
| `01_gen_questions.py` | 出題 |
| `02_teacher_rewrites.py` | 老師改寫＋檢查 |
| `rewrite_check.py` | 數字、處室、長度檢查（也可以單獨跑） |
| `03_train_student.py` | 學生訓練（詞表精簡、可減層、修正 uer T5 的結束符號） |
| `04_export_onnx.py` | ONNX 匯出＋4-bit 量化 |
| `05_eval_student.py` | 評測 |
| `smoke_test.sh` | 假模型流程試跑 |
| `requirements-*.txt` | 套件清單 |
