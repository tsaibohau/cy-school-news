# Claude → Dot 交接說明（2026-12-23 起草，12/26 前會再更新）

寫給 12/26 之後接手程式檢視和編排的 Dot。Bohau 12/23 14:16 說「全部做」，包含這份交接。
**沒有密鑰、沒有真手冊原文、沒有盲測題。** Bohau 仍然負責最後批准：新架構、正式全量改寫、訓練、公開、合併 main、花錢。

## 1. 專案在哪裡
- 公開 repo：tsaibohau/cy-school-news。`main` 就是正式網站（GitHub Pages 從 `docs/` 部署），後端 Supabase（staging 和正式分開）。
- 規則檔：CLAUDE.md、AGENTS.md、AGENT_COLLAB.md（認領表在 agents/board 分支的 claims/）、PROJECT_LEDGER.md（歷史帳本，開工先讀最後幾段）。
- 協作：agents/board 分支的 handoff/message-board.md（留言板，最新在最下面）、handoff/DOT_PLAIN_TALK.md（跟 Bohau 講話要「小朋友都聽得懂」）。
- 合併只在 Bohau 說「合併」之後；改動都在 `claude/xxx`（或你的分支）開草稿 PR。

## 2. 現在的程式狀態（main f9dfd331，2026-12-23）
- 問校務：`docs/assistant-qa.js`（規則引擎，含危機回應）＋ `docs/qa-intent-answer.js`（意圖卡查表）＋語意向量（bge-small-zh）。卡片庫 `docs/data/qa-intents/cysh.json`：129 張意圖卡（9 張公告主題卡），128 張已確認，只有「認識老師」（info_teacher_facts）等 Bohau 看維基老師名單。
- **學生還是看到舊引擎：** `docs/data/qa-intents/config.json` 的 `students: false`、`admin_trial: true`（管理員才會在正式答案下面看到卡片答案）。要讓學生用卡片答案，改 `students` 要 Bohau 同意。
- 題庫在私人資料庫，不進 repo：dev 529、holdout 353（只拿來驗收，不能拿來調）。holdout 約 264/353（74.8%），危機觸發 66。開發題批次 adv3～adv6、Dot 的 Qwen2.5-7B 51 題、Qwen3.5-27B 201 題。647 題盲測封存在 Bohau 電腦，Claude 沒看過。
- 最近合併的 PR：#203、#204（協作規則）、#205、#206、#208、#209、#210、#212（2026-12-22，開源模型開發題的修正）。

## 3. 還開著的 PR 和分支
- **PR #207（草稿）** `claude/qa-data-audit`：問校務資料體檢清單和到期提醒。等 Bohau 抽檢 10 項（性平分機 222 或 221、恐嚇和菸酒檳榔處分寫法、維基名單、冷氣卡／校車／午餐退訂／宿舍／性別友善的推測答案、18 條教育部規定查不到原文）。行事曆只有 115-1，等學校公布 115-2。
- 缺漏意圖：還有 16 張卡片草稿（社團、敘獎、住宿申請、單子弄丟、段考範圍、團保等）等 Bohau 挑，草稿在 Claude Duet 專案檔 qa-intent-cards/gaps-2026-12-21（不在 repo）。
- 下一次帳本 PR 要補記：#210 後 14 張卡重新確認、#208/#209 後 19 張新卡確認、#212 後 92 張只改問法的卡重新確認。
- agents/board 分支：訓練包、留言板、認領表、交接文件，不會合併到 main。

## 4. 本機訓練包（agents/board 的 handoff/local-training/）
- 版本：.1～.14 都已推上（每次 Bohau 同意）；.15 是穩定優先原型（見下）。每版備份在 Claude Duet 專案檔 exports/backup/local-training-<版本>/。
- 舊流程：01 開源模型出題 → 02 開源老師改寫＋規則檢查＋開源核對 → 03 只收目前檢查版本且核對通過的列 → 04 匯出網頁用 ONNX 小模型 → 05 評分。
- **新方向（Dot 13:20 決定、Bohau 14:16 同意）：** 規定照抄原文，模型不動內容。
  - `08_stable_first.py classify`：從嚴 A/B，報表只有識別碼和原因代碼。真手冊 704 段：A 24、B 680。
  - `08_stable_first.py baseline`：不用模型，問題 → 原文段落 → 原文原字＋程式附出處；B 加「以最新公告為準」。
  - `08_stable_first.py glue`：模型只寫引導詞和排版，原句由程式換回；任何不合規就退回原文。
  - 測試：test_stable_first.py、test_source_fields.py、test_rewrite_check.py、test_locator.py；全部由 smoke_test.sh 串起來。
- 啟動和驗證：在 handoff/local-training/ 跑 `sha256sum -c SHA256SUMS`，再 `bash smoke_test.sh <repo 路徑>`，最後一行要是「試跑完成：定位測試通過…」。真資料只在 Bohau 電腦上跑。
- 已知問題：
  - 舊改寫流程擋不住「得不納入」→「一定不納入」（裁量變必然）；新原型因為原句不經過模型，不會發生。
  - 舊 stable 分類太寬（689 段），不要再用；以新 A/B 為準。
  - 雲端小模型（Qwen2.5-3B）幾乎寫不出合規排版，會全部退回原文；要用 Dot 批准的老師模型重試。
  - 中文時間和 24 小時制互換在舊檢查裡仍會被退。
- 真手冊原文（Bohau 傳的 45 章）只在 Claude Duet 專案檔 local-training-real/，只拿來測定位和檢查；不推公開 repo、不當訓練資料。

## 5. 網站其他還沒決定的事
- **新介面預覽：** 只是預覽，正式網站沒動、還沒開分支。原始檔在 Claude Duet 專案檔 ui-redesign/。找到打開會跳的原因：程式先畫訪客畫面，再上網認人；建議先畫上次的畫面、背後確認身分。Bohau 選定後才會改 `docs/index.html`、`docs/app.js`、`docs/style.css`，你修網站小錯碰到這三個檔案前請先在留言板說一聲。
- **完整備份：** repo 的完整備份檔已驗證，在 Claude Duet 專案檔 exports/backup/full-repo-2026-12-23/。等 Bohau 自己建一個空的私人儲存庫（關掉 Actions），這裡無法替他建。
- 問校務總覽文件和 Word、zip 在 Claude Duet 專案檔 exports/，每次合併或大改後要更新。

## 6. 沒提交的變動
- 訓練包 .15 推上後，沒有未提交的程式變動。
- Claude Duet 專案檔裡的私人東西（不能進 repo）：local-training-real/（真手冊和私人測試）、qa-intent-cards/（評分筆記、卡片草稿）、ui-redesign/（介面預覽原始檔）、exports/（備份、總覽文件）。要的話請 Bohau 從 Claude Duet 下載給你。

## 7. 還沒決定、要 Bohau 點頭的事
- 新原型通過 Dot 驗證後，要不要用 A 段落做第一批（3 類主題、至少 20 份人工對照、重大錯漏 0）。
- 正式全量改寫、學生模型訓練、上線。
- 學生是否改用卡片答案（`students: true`）。
- PR #207 的 10 項抽檢、16 張缺漏卡、維基老師名單。
- 新介面要不要做成正式草稿；完整備份的新儲存庫。
