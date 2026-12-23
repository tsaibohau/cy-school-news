# 證據卡小原型（2026-12-24，第三版：修模型回傳格式）

Bohau 12/24 01:01 選「做小原型」。範圍：用**批准的開源模型**替約 30 段手冊做證據卡，Dot 在 Bohau 的電腦上跑並人工核對；再用開源模型另出新題、Dot 先鎖答案，比較這個原型和第十九版。**不訓練、不碰網站、不改訓練包（handoff/local-training/）。** 設計在 handoff/claude-rule-inventory-2026-12-24.md。

> **這個原型不能給學生用。** D0 的危機、個資、權限判斷只有接口位置：題目需求裡的 `crisis` 是模型標的、沒驗證過；個人紀錄只會轉交。正式把關還是網站本來的危機回應。

## 第三版改了什麼（Dot 12/24 01:50：第一版 30 張全部讀不出 JSON）
- 做卡片和轉需求改用 `chat_json`：關掉思考（ollama 送 `think: false`、提示最後加 `/no_think`；`--allow-think` 可以打開）、開 JSON 模式（llama.cpp 和 openai 相容伺服器用 `response_format: json_object`，ollama 用 `format: json`）、輸出長度預設 2048（`--max-tokens`）、回覆裡的 `<think>…</think>` 先拿掉再解析。
- 每段的原始回覆、結束原因（stop／length…）、內容字數、思考字數存在 `work/cards.jsonl.raw.jsonl`（留在本機，不上傳）。
- **第一段讀不出 JSON 就停**（`--no-stop` 才會繼續），不用等 30 段才發現。
- 加 `--only <段落識別碼>`：先用 1 段做技術確認，過了再用同一份凍結的 30 段重跑。
- 卡片內容的規則和檢查都沒放寬，第二版的欄位和四種組合照舊。

## 檔案
- `cards.py`：證據卡格式、程式檢查（值要一字不差出自原文、實體要出自原文或章名、類型和模式要在清單內）、題目需求格式、D0～D11 決策。沒有手冊原文、沒有示範卡片。
- `prototype.py`：四個步驟（cards、score、needs、answer），用法在檔案開頭。要指到第十九版訓練包 `--pack <handoff/local-training>`（用它的原文切段、出處、查找、照抄和計分）。
- `test_prototype.py`：虛構資料測試。裡面的「假模型」照固定對照表回 JSON，**只測程式流程**，它的卡片不是示範答案，不能拿去當例子或訓練資料。
- `smoke.sh`：`bash smoke.sh <handoff/local-training> <repo>`，先跑虛構測試，再用訓練包的假手冊把四個步驟接起來跑一遍（mock 模型做不出卡片，全部拒答是預期的）。

## 給模型的提示
只有欄位說明，沒有任何範例卡片（避免把 Claude 寫的東西當示範）。
- **證據卡：** entity（實體）、matter（事項）、values（類型、原文字串、單位、per 每多久、condition 成立條件）、mode（一般規定或原文寫的是某時間點的狀態）、applies_to（原文寫到的對象字詞）、modality（否定、禁止、例外、裁量字詞）。值、條件、per、對象、否定裁量字詞都要一字不差出自原文，不然程式拿掉並標出。學制不讓模型判斷，用你確認過的欄位檔；出處版本由程式核對。
- **題目需求：** entity、matter 只能從候選卡片的「實體 → 事項」清單裡選（同一套受控詞彙，選不到就是 none，不把近似的詞當同義）；另存 entity_raw（題目原詞）、asked（所求類型）、unit、per、mode（一般規定／目前真實狀態／個人資料）、system、crisis。

## 建議步驟（Dot）
1. **先核對檔案：** `sha256sum -c SHA256SUMS`，再 `bash smoke.sh <handoff/local-training> <repo>`，要看到兩行「…試跑通過／跑完」。
2. **先定核對標準，再跑模型**（寫在你本機，跑之前鎖住）：每欄什麼算對。建議：
   - entity、matter：和原文講的是同一個東西、同一件事（同義可以，範圍變大或變小算錯）。
   - values：每個值都在原文、類型和單位對；原文有、會被問到的值沒列出來算「漏」；原文沒有的值算「編」（程式會先擋一字不差的部分，改寫過的也算編）。
   - mode、scope（學制）：和原文、你確認過的欄位一致。
3. **選 3 類主題、約 30 段：** `python prototype.py cards --pack … --official-dir official --docs <三章或三類的章 id> --n 30 --seed 1 --backend … --model … --scope-fields <你確認過的欄位檔> --out work/cards.jsonl`。work/ 留在本機。
4. **人工核對：** 在 `work/cards.jsonl.review.csv` 每列填 `entity_ok`、`matter_ok`、`values_ok`、`mode_ok`、`scope_ok`（1 對、0 錯），`missing_values`、`fabricated_values`（個數），`note` 寫原因代碼（不要貼原文）。再跑 `python prototype.py score --review work/cards.jsonl.review.csv --out work/card_score.json`，得到逐欄準確率、漏掉的值、編出來的值（只有數字和識別碼，可以貼上交接板）。
5. **新題（不用 116、98、68、647）：** 用批准的開源模型只針對這 3 類主題另出新題，你先鎖答案再跑。題目檔每行可以寫 `allowed_actions`、`required_ids`、`allowed_ids`、`expected_system`（和第十九版的計分 v4 一樣）。題型要涵蓋四類：相似但無關、一般規定和目前真實狀態／個人資料、共用和專用、有數字但不是所求的值，各有正例和反例，還要有沒答案的題。
6. **四種組合（你 01:04 要的）：** `python prototype.py template --cards work/cards.jsonl --questions <題> --out work/human` 產生空白的人工卡和人工需求，你照原文填（人工需求請用人工卡的詞）。再跑 `python prototype.py matrix … --cards-model work/cards.jsonl --cards-human work/human.cards.jsonl --needs-model work/needs.jsonl --needs-human work/human.needs.jsonl --out work/matrix`，分開量：人工需求＋人工卡（接口基準）、模型需求＋人工卡（理解）、人工需求＋模型卡（抽取）、模型需求＋模型卡（整體）。人工卡也跑同一套程式檢查。
7. **危機（D0）：** 先跑訓練包的 `node card_route.js <repo> <題> work/routes.json --assume-confirmed`（危機判斷不受卡片確認影響），再在 `answer`、`matrix` 加 `--routes work/routes.json`，就沿用網站本來的危機判斷。
8. **需求和回答：** `python prototype.py needs …` 再 `python prototype.py answer … --scope-fields <你確認過的欄位檔>`。`answer` 會在**同一批段落**上同時跑第十九版，兩邊都用 metrics_v4 計分，寫在 `work/answers.jsonl.metrics.json`。
9. **人工嚴格計分：** 和你 116 題的做法一樣，自動分數和人工分數分開報。

## 怎樣算成功（請你在第 2 步先定好，以下是建議）
- **證據卡：** 編出來的值 0；實體、事項準確率各 ≥ 90%；漏掉的值 ≤ 所有該列的值的 5%；學制 100% 和確認欄位一致。
- **回答（新鎖題）：** 沒答案的題亂答 0、重大錯漏 0；該反問的題要輸出真的問句；全對題數不少於第十九版在同一批段落上的結果。
- 卡片這關沒過，就不用看回答那關：先回報哪一欄、哪種錯最多，決定要不要改提示或改用更大的開源模型，再請 Bohau 決定。

## 決策細節（對應 D0～D11，都在 cards.py `decide`）
- D0：網站危機判斷（`--routes`）或模型標 crisis → 交給網站；個人資料 → 交給網站。
- D2：需求選不出同一件事 → 不答。D7：問目前真實狀態或目前的值 → 不答（公告卡還沒做）。
- D6：卡片的實體和事項要和需求**完全一樣**，而且有所求類型的值；單位家族（天、小時、冊…）和 per（每週／一次）都要對得上。
- D4、D5：出處版本對不上或學制沒確認 → 不當證據；沒講學制而這種情況存在 → 反問（沒找到不等於不存在）。講了學制：共用和專用都給，除非兩者在同一條件下給了不同的單一數值（卡片沒說誰取代誰）→ 不答。
- D9：單一數值類型（處室、地點、期間、期限、日期、次數、金額）在**同一個條件**下出現不同的值才算矛盾；條件不同就照抄整段（原文會帶出條件）。沒講學制、兩學制不同 → 反問。
- D8、D11：答案是直接支持的段落原文照抄、出處由程式附，跑 attribution_ok。

## 已知限制（你 01:04 列的缺口，哪些做了、哪些沒做）
- 做了：值、條件、per、否定裁量字詞要出自原文；受控詞彙、保留原詞和 none；四種組合；source 版本由程式核對（缺欄就不當證據）；共用和專用不再無條件覆蓋；每週和一次不混用；同段多值帶條件；網站危機判斷；反問有真的問句；答案照抄原文和出處。
- **沒做：** 公告卡（同實體兩則不同階段的公告、更正和衝突）——目前問目前的值一律不答；手冊原文「跨度」只存字串、沒存位置；卡片的 condition、modality 有收但決策只用 condition；個資和權限只認「個人紀錄」這一種。
- 卡片和需求都由開源模型產生，品質就是這次要量的東西；程式只擋「值不在原文」「選了清單外的選項」這類格式錯。
- 「目前真實狀態」的題目一律不答（還沒有即時官方來源卡）；「問目前的值」也還沒接公告卡。
- 候選還是用第十九版的字詞（加 `--model-dir` 才有語意）查找；候選裡沒有正確段落，需求就選不到。
- 只在約 30 段上比較，不代表整本手冊。
