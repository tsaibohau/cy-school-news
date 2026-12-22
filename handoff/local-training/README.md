# 問校務本機訓練包（出題＋蒸餾小改寫模型）

給 Bohau 自己的電腦（NVIDIA 16 GB 顯示卡）用。全部在自己電腦上跑，**零費用**，不呼叫任何付費 API。
腳本副本放在 repo 的 `agents/board` 分支 `handoff/local-training/`（2026-12-21 Bohau 同意，讓 Dot 拿得到）；**產出的題目、改寫和模型檔都不要放進公開 repo**。

**誰負責（2026-12-21 Bohau：把跑訓練監督的工作交給 Dot）**：在 Bohau 電腦上執行和監督 01～05（出題、老師改寫、蒸餾、匯出、評測）是 **Dot** 的事；回答程式、卡片檔、評分和要不要接到網站是 **Claude** 的事。電腦上每次安裝、下載都要 Bohau 先說好。

版本：2026-12-22.3（Claude 寫腳本；題目和改寫都由開源模型產生）

## 2026-12-22.3 改了什麼（Dot 09:56 第二次重驗：11 張有輸出、錯主題 0、3 張漏段落）
Dot 用同一組 45 章重驗 2026-12-22.2：118 張只有 11 張有輸出，錯主題 0 張，但有 3 張漏必要段落（作息表下面的獨立附註、和借書不相鄰的還書條款、服儀表格的長褲欄位和裙裝子項）。這版：

**1. 「只找到一部分」不再算完整（補齊檢查）**
- 每條資訊條定位後，再檢查：資訊條裡說到、而且這一章原文也有的關鍵詞和數字，選到的段落要有 80% 以上。
- 不夠就到同一章裡找「最能補上缺的詞」的段落（可以不相鄰，例如借書和還書分在第一條和第五條），最多補 3 段；補完還不夠就記成 `partial`，**不用**。
- 只靠一個數字對上的段落不算（常常是別的主題），除非它就在已選段落前後 3 段內。

**2. 三種漏法各補一個規則**
- 表格：看起來像表格的行（有時間、或欄位之間有空白）各自一段；選到某一行會帶上**表頭**、表格前面的「依下表…：」，還有表格後面緊接的 **「註：」「備註」「※」**。
- 子項：選到子項只帶上它的引言，不再把引言底下所有兄弟項目一起帶（之前會整串帶進來、變成太長被丟掉）；「…如下：」引言連同底下子項也會當成一段一起比對（裙裝那種子項各自不像、合起來才講完的情況）。
- 分在兩處的同一件事：靠補齊檢查找回來（上面第 1 點）。

**3. 訓練單位改成「一條資訊條一段原文」**（`02`、`05` 的 `--unit fact`，預設）
- 原因：118 張卡裡 32 張根本沒有手冊出處、27 張混了學校網頁出處（網頁原文還沒做），整張卡算的話這 59 張永遠出不來；剩下 51 張只要有一條沒找全就整張丟。
- 改法：每條資訊條自己定位、自己做補齊檢查，成功的那段原文就是一個訓練單位；同一段原文只留一份；train／val／test 依原文內容分組，同一段不會同時出現在兩組。
- 品質不降：每一段都要通過同樣的錯主題擋法和補齊檢查。整張卡的算法還在（`--unit card`），報表兩種都算。

**4. 其他**
- 分數 0.33～0.40 之間只有遠遠贏過第二名（差 0.20 以上）才接受；用公開法規試過，這樣不會多收錯主題。
- 一段原文上限 700 字；學生模型一次讀 768 字，超過的整筆不用、不截斷（之前 384 會把長的截掉一半）。
- 報表 `06_locate_report.py` 改以資訊條為主：多少條 ok、多少條 `partial`、各在哪一組；抽查表一段一段列。
- 新的假資料回歸測試：作息表＋表下附註、借還書分在不相鄰兩條、服儀表格欄位＋裙裝子項、一半講別章的事（要被擋下）。
- 舊版備份：專案檔案 `exports/backup/local-training-2026-12-22.2/`。

**只在假資料和公開法規上驗過**：用 repo 的「高級中等學校學生學習評量辦法」代替手冊第 1 章：16 條資訊條 13 條 ok（抽看都對題、子項和但書有帶上），1 條 `partial`、2 條擋下；拿別章 492 條去配只接受 5 條，都是兩章寫同一件事。真手冊的表格長怎樣我看不到，表格和附註規則要靠 Dot 實測。

### Dot 怎麼重驗、怎麼算過關（2026-12-22.3）
1. `sha256sum -c SHA256SUMS` 全過；`bash smoke_test.sh <repo>` 最後一行是「試跑完成：定位測試通過…」。
2. 同一組 45 章：`python 00b_merge_official.py <6.21.4 的資料夾> <7.4.2 的資料夾> --out official`。
3. `python 06_locate_report.py --db cy-school-news/docs/data/qa-intents/cysh.json --official-dir official --sample 20`
4. 建議的過關標準（由 Bohau 決定）：
   - `summary.json` 的 `facts.ok_with_complete_below_threshold` 是 0；
   - 抽查 `sample.md` 的 20 段：**錯主題 0 段**、**漏必要段落 0 段**（特別看 cal_dismissal 的 hb17-03、lib_hours 的 hb40-02、care_gender 的 hb13-12 這三條，`facts.jsonl` 裡找得到）；
   - 回報 `facts.ok_unique_passages`（能用的原文段落數）和 `facts.by_status` 給 Bohau。
   - 不要為了數量放寬門檻。
5. 過關前不跑 02 的正式老師改寫和蒸餾。

## 2026-12-22.2 改了什麼（Dot 09:27 實測：原文定位品質關卡沒過）
Dot 用真手冊（45/47 章雜湊對上）跑舊版定位：118 張候選卡只有 63 張有結果、漏 102 個定位器，抽查有選錯主題、漏必要段落。這版重寫定位（新檔 `locator.py`）：
- **數字寫法對齊**：摘要寫「1 天、8 點 50 分」，手冊寫「一日、八時五十分」。比對前兩邊都轉成同一種寫法（只用來比對，輸出還是原文原字）。條列編號（「七、」）的數字不算。
- **錯主題擋下**：用整章的稀有字加權，常見字（學生、規定、辦理）不再把錯的段落拉高；分數門檻 0.40；定位器的數字要出現在選到的段落；要有稀有字當「錨」；最高分和第二名太接近（分不出是哪段）就不選。
- **漏段落補齊**：選到子項會補上「…如下：」引言，選到引言會補上底下子項，長條文的續句、緊接的「但」書一起帶；一條摘要併了好幾條規定時拆成分句，每個分句都要定位到。
- **寧缺勿錯**：一張卡的資訊條**全部**都要定位到才輸出（引用學校網頁、維基的資訊條沒有原文，也算沒定位到）；補完超過 900 字也不輸出，不截斷。所以有輸出的卡會比 63 張少，但每張都完整。
- **卡片標題不再能放進輸入**：`--with-title` 移除（DOT_RULES 第 2 條：標題是 Claude 寫的）。
- 新檔：`06_locate_report.py`（定位報表＋抽查表）、`test_locator.py`（假資料定位測試）、`00b_merge_official.py`（兩個 pypdf 版本的重建結果逐章挑雜湊對上的）。
- `smoke_test.sh` 加跑定位測試和報表；拿掉 `--allow-unverified`；假卡的標題另藏一個哨兵，出題以外的產出出現就失敗。
- 舊版備份：專案檔案 `exports/backup/local-training-2026-12-22.1/`。

**只在假資料和公開法規上驗過**：雲端連不到學校網站，沒有真手冊。我用 repo 裡 `docs/data/knowledge/laws.json` 的「高級中等學校學生學習評量辦法」條文（就是手冊第 1 章的內容）代替手冊試：手冊第 1 章 16 條資訊條定位到 13 條，抽看都對題、引言和子項有帶上；拿另外 492 條別章的資訊條去配這份條文，只有 5 條被接受，而且都是同一件事（假別、缺課三分之一、獎懲種類這類兩章都寫到的規定）。真手冊的排版（PDF 斷行、表格）可能讓結果不同，要 Dot 實測。

### （舊版 2026-12-22.2 的重驗方法，留作紀錄）
1. `sha256sum -c SHA256SUMS` 全過；`bash smoke_test.sh <repo>` 最後一行是「試跑完成：定位測試通過…」。
2. 用同一組 45 章（兩個 pypdf 版本各跑 `00_official_text.py`，再 `python 00b_merge_official.py <6.21.4 的資料夾> <7.4.2 的資料夾> --out official`）。
3. `python 06_locate_report.py --db cy-school-news/docs/data/qa-intents/cysh.json --official-dir official --sample 20`，看 `out/locate/summary.json` 和 `out/locate/sample.md`。
4. 建議的過關標準（由 Bohau 決定）：
   - `locators_missed_in_output_cards` 是 0（有輸出的卡沒有漏定位器）；
   - 抽查 20 張有輸出的卡：**錯主題 0 張**、**漏必要段落 0 張**；
   - 有輸出的卡數記下來給 Bohau 看（預期比 63 少；太少的話再談放寬 `--min-coverage`，例如 0.8，但那就會有缺段落的卡）。
5. 過關前不跑 02 的正式老師改寫和蒸餾。


## 2026-12-22 改了什麼（Dot 回報的兩個問題）
1. **舊的 smoke_test 會讀卡片答案**：它吃真的 `cysh.json`，02 預設又是 `--source card`。現在 smoke_test 全部用 `make_synthetic.py` 編的假卡和假手冊頁面，假卡答案裡藏了一個哨兵字串，跑完檢查所有產出，出現就算失敗。用法改成 `bash smoke_test.sh <cy-school-news 路徑>`。
2. **`--source facts` 讀的是資訊條摘要，不是官方原文**：公開 repo 裡沒有官方逐字原文（網站把手冊各章原文存成會員限定的檔，不進公開輸出）。所以：
   - 新增 `00_official_text.py`：用 repo 自己的爬蟲程式從學校網站的學生手冊 PDF 重建各章原文，寫到本機 `official/`，每章記 PDF 網址、sha256、頁碼，並和公開 `docs/data/school-info/cysh.json` 裡網站當初的雜湊比對（`revision_match`）。
   - 新增 `--source official`（02、05 的預設）：輸入只放手冊原文句子。資訊條只拿來在原文裡**定位**要抄哪幾句，摘要的字不進輸入。雜湊對不上的章節預設不用（`--allow-unverified` 才用）。
   - `--source facts` 現在要加 `--allow-summaries` 才會跑。
   - 目前只做學生手冊：118 張可改寫的卡裡 **79 張**有手冊出處；只引用學校網頁的 31 張、沒有官方出處的 8 張會跳過。學校網頁原文還沒做。
   - 舊版備份在專案檔案 `exports/backup/local-training-2026-12-21.1/`。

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
- 卡片的答案句是 Claude 整理、Claude 確認的；資訊條也是整理過的摘要。Bohau 2026-12-22 選「只讀原文」，所以 02、05 預設 `--source official`：老師的輸入只有官方手冊原文句子，`--source card`／`--source facts` 只在明確指定時才用。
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

先用假模型、假資料確認程式能動（約 5 分鐘，會下載 220 MB 學生模型；不讀真的卡片和手冊）：
```
pip install -r requirements-distill.txt   # 已含 pypdf
bash smoke_test.sh cy-school-news
```
最後一行要是「試跑完成：定位測試通過，訓練資料沒有讀到卡片答案或標題」。

### 0.5 重建官方手冊原文（幾分鐘）
```
python 00_official_text.py --repo cy-school-news --fetch
```
（或先自己從學校網站「學生手冊」頁下載完整版 PDF，改用 `--pdf 檔名.pdf`。`--fetch` 只連 www.cysh.cy.edu.tw。）
看印出的 `revision_match`：和章節數一樣代表每章都和網站用的文字一字不差；`mismatch` 列出的章節多半是 pypdf 版本不同、空白抽得不一樣。Dot 12-22 實測：pypdf 6.21.4 對上 43 章、7.4.2 對上 20 章，兩個版本各跑一次再用 `00b_merge_official.py` 逐章挑，可以到 45/47。`--allow-unverified` 要 Bohau 個別同意才用。

重建完先跑定位報表，過關才往下：
```
python 06_locate_report.py --db cy-school-news/docs/data/qa-intents/cysh.json --official-dir official --sample 20
```
`official/` 是手冊原文，網站上是會員限定，**不要 commit 進 repo**。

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
python 02_teacher_rewrites.py --db cy-school-news/docs/data/qa-intents/cysh.json --source official --official-dir official --backend ollama --model qwen2.5:14b-instruct-q4_K_M --samples 3
```
能用的原文段落（看 06 的 `facts.ok_unique_passages`）× 3 種風格 × 3 個樣本。預設 `--unit fact`（一條資訊條一段原文）。通過檢查的寫進 `out/teacher_pairs.jsonl`，沒過的在 `out/teacher_rejected.jsonl`。
- `--db` 只拿來知道每張卡引用了手冊哪幾條、要定位哪幾句；卡片答案句不會被讀。
- 要放處室名稱加 `--with-offices`（預設不放）。`--with-title` 已移除。
- 先抽幾筆 `out/teacher_pairs.jsonl` 的 `input`，確認定位到的原文句子對不對題，再跑全部。
- 通過率太低（少於一半）：先看 `python rewrite_check.py --db cy-school-news/docs/data/qa-intents/cysh.json --in out/teacher_rejected.jsonl`，多半是 7B 會漏數字，換回 14B。

### 3. 訓練學生（GPU 約 5～15 分鐘）
```
python 03_train_student.py --pairs out/teacher_pairs.jsonl --official-dir official --out out/student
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
python 05_eval_student.py --db cy-school-news/docs/data/qa-intents/cysh.json --official-dir official --pairs out/teacher_pairs.jsonl --model out/student
python 05_eval_student.py --db cy-school-news/docs/data/qa-intents/cysh.json --official-dir official --pairs out/teacher_pairs.jsonl --onnx out/student-onnx
python 05_eval_student.py --db cy-school-news/docs/data/qa-intents/cysh.json --official-dir official --all-cards --onnx out/student-onnx
```
前兩行比較壓縮前後在 test 卡上的通過率；第三行看全部卡上線後有幾張會被退回原文。

## 做完之後交回來的東西
- `out/questions.jsonl`：Dot 匯入私人題庫（開發用；盲測驗收集另一批、不給 Claude 看題目）。**不要 commit 進 repo。**
- `out/student-onnx/export_info.json` 和 05 印出的兩份摘要：Dot 把數字寫進 `handoff/`（不含題目原文），Bohau 看過分數後決定要不要讓 Claude 開草稿 PR 試接到網站。
- 模型檔先留在你電腦上，要不要放上網站等看過分數再決定。

## 要老實說的限制
- 這麼小的學生模型改寫時偶爾會漏數字或亂接字。網站上真的要用的話，每次輸出都要先過 `rewrite_check.py` 同一套檢查，沒過就顯示卡片原文。
- 只讀原文、而且每段都要通過補齊檢查才用，能練的原文段落不多（最多約 270 條手冊資訊條）；`--samples` 加到 5 會比較穩，老師時間也會多一倍。
- 雲端試跑只用假資料和 CPU，分數沒有意義；真正的品質要等你電腦跑完 05 才知道。
- 原文定位（用資訊條找手冊裡最像的句子）只在假資料上試過；學校網站雲端連不到，真的手冊還沒試，第一次跑要抽查。
- 用原文訓練的學生模型，上線時輸入也要是原文句子，而手冊原文在網站上是會員限定；要不要給學生看、怎麼放，是之後接到網站時要決定的事。
- 時間都是估計值，看顯示卡型號差很多。

## 檔案
| 檔案 | 內容 |
| --- | --- |
| `00_official_text.py` | 從學校官方 PDF 重建手冊各章原文（`official/`），和網站雜湊比對 |
| `00b_merge_official.py` | 合併不同 pypdf 版本的重建結果，每章挑雜湊對上的 |
| `locator.py` | 原文定位：正規化、計分、補引言子項但書、拒絕條件 |
| `06_locate_report.py` | 定位報表和抽查表（重驗用；以資訊條為單位，也算整張卡） |
| `test_locator.py` | 假資料定位測試 |
| `make_synthetic.py` | 試跑用的假卡、假手冊（含哨兵字串） |
| `prompts.json` | 出題和改寫的指示、五種口氣、三種風格（可以改，改了請改 version） |
| `lt_common.py` | 共用：讀卡片檔、讀官方原文、在原文裡定位句子、呼叫本機模型（只連 127.0.0.1） |
| `01_gen_questions.py` | 出題 |
| `02_teacher_rewrites.py` | 老師改寫＋檢查 |
| `rewrite_check.py` | 數字、處室、長度檢查（也可以單獨跑） |
| `03_train_student.py` | 學生訓練（詞表精簡、可減層、修正 uer T5 的結束符號） |
| `04_export_onnx.py` | ONNX 匯出＋4-bit 量化 |
| `05_eval_student.py` | 評測 |
| `smoke_test.sh` | 假模型、假資料流程試跑，檢查沒有讀卡片答案 |
| `requirements-*.txt` | 套件清單 |
