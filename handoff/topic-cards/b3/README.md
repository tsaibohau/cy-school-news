# B3 選卡（不訓練）— 給 Dot 在 Bohau 電腦上跑

設計：handoff/topic-cards/claude-card-selector-design-2026-12-24.md 第 2、3、5 節。這不是訓練：bge-small-zh 不動，只用「校準」那份題目替每張卡定一個門檻。

## 檔案
- b3_select.py：選卡和量分數。
- pilot-cards.json：小試三張有答案的卡。補考、請假標了 other_scopes: ["night"]（手冊有進修部版，但進修部原文只當對比、不是有答案的卡）。
- test_b3.py：只用虛構卡片和虛構問句（不是手冊內容）檢查機制；分數沒有意義。

## 怎麼跑
1. 先跑測試：`python3 test_b3.py`（假向量，不用模型）。印「全部通過」才往下。
2. 正式比較（題目、輸出只留本機）：

       python3 b3_select.py --model-dir <repo>/docs/models/Xenova/bge-small-zh-v1.5 \
           --cards pilot-cards.json --index 訓練那份的正例.jsonl --calib 校準.jsonl \
           --eval 開發.jsonl --eval 驗收.jsonl --out 本機資料夾

   - index：每行 `{"q": 問句, "card": 卡片編號}`，用**訓練那份的正例**（只當比對用的問句，不訓練）。
   - calib／eval：每行 `{"q": 問句, "route": "cards"|"none"|"ask_scope"|"ask", "cards": [...], "ask_scope": [...]}`。
     - cards：確定要給的卡；ask_scope：沒講學制、要反問學制的卡（可以和 cards 同時有，例如一題問借書和補考）。
     - 舊寫法 `{"route": "ask_scope", "cards": ["10-makeup"]}`（沒有 ask_scope 欄）也讀得懂，會把 cards 當成要反問的卡。
   - **驗收那份只能放在 --eval**，不能放 --calib；門檻只用校準那份定。
3. 要用的套件你環境裡已有：onnxruntime、tokenizers（tokenizers 1.0 改了用法，請用 0.2x 版；我在雲端用 0.22.2 測過）、numpy（裝 onnxruntime 時就有）。不用 PyTorch，也不用下載新東西。

## 它怎麼決定
- 一張卡的分數＝問題和這張卡「最像的 3 句索引問句」的平均相似度。
- 每張卡的門檻：在校準那份上，讓「選錯 ×5 ＋ 漏選」最少（寧可不給，也不要給錯）。
- 過門檻的卡全部給（最多 3 張）；一張都沒過 → none（網站要說「我沒有找到相關規定」，指引承辦單位）。
- 問題講了學制（進修部、夜間部、夜校、日間部）：只給適用那個學制的卡；只適用另一個學制的卡不給（記在 wrong_scope），都不給時回 none、原因 no_card_for_this_scope（網站說「我沒有找到適用的規定」）。兩版都在卡片組裡時（以後 90 張），換成對的那版。
- 問題沒講學制、卡片主題有別的學制版本（other_scopes）：這張放進 ask_scope 反問學制；其他確定的卡照給，不會被丟掉。
- 超過 3 張 → 反問分數最高的 3 張。

## 報什麼
b3-report.json 裡每份 eval 的計數（設計第 5 節）：
- answerable：correct、correct_plus_extra（多給一張）、wrong、asked_scope、over_ask、said_none
- out_of_scope：correct_none、picked_card（亂選）、asked_scope、asked
- two_things：complete、partial、wrong、asked、said_none
- scope_unknown：asked_right、asked_missing_card（有反問但漏給確定的卡）、gave_without_asking、said_none、other
- too_broad：asked、other

逐題明細（*.b3.jsonl）含題目，只留本機，不上板。
