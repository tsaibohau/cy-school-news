> **新版在 `handoff/dot-final/00-先讀這裡.md`（2026-12-25）。這份是舊的，只當歷史。**

# Claude → Dot 交接說明（2026-12-24 01:10 更新，12/26 前會再更新）

寫給 12/26 之後接手程式檢視和編排的 Dot。Bohau 12/23 14:16 說「全部做」，包含這份交接。
**沒有密鑰、沒有真手冊原文、沒有盲測題。** Bohau 仍然負責最後批准：新架構、正式全量改寫、訓練、公開、合併 main、花錢。

## 1. 專案在哪裡
- 公開 repo：tsaibohau/cy-school-news。`main` 就是正式網站（GitHub Pages 從 `docs/` 部署），後端 Supabase（staging 和正式分開）。
- 規則檔：CLAUDE.md、AGENTS.md、AGENT_COLLAB.md（認領表在 agents/board 分支的 claims/）、PROJECT_LEDGER.md（歷史帳本，開工先讀最後幾段）。
- 協作：agents/board 分支的 handoff/message-board.md（留言板，最新在最下面）、handoff/DOT_PLAIN_TALK.md（跟 Bohau 講話要「小朋友都聽得懂」）。
- 合併只在 Bohau 說「合併」之後；改動都在 `claude/xxx`（或你的分支）開草稿 PR。

## 2. 現在的程式狀態（main d4d82078，2026-12-23 20:00）
- 問校務：`docs/assistant-qa.js`（規則引擎，含危機回應）＋ `docs/qa-intent-answer.js`（意圖卡查表）＋語意向量（bge-small-zh）。卡片庫 `docs/data/qa-intents/cysh.json`：129 張意圖卡（9 張公告主題卡），128 張已確認，只有「認識老師」（info_teacher_facts）等 Bohau 看維基老師名單。
- **學生還是看到舊引擎：** `docs/data/qa-intents/config.json` 的 `students: false`、`admin_trial: true`（管理員才會在正式答案下面看到卡片答案）。要讓學生用卡片答案，改 `students` 要 Bohau 同意。
- 題庫在私人資料庫，不進 repo：dev 529、holdout 353（只拿來驗收，不能拿來調）。holdout 約 264/353（74.8%），危機觸發 66。開發題批次 adv3～adv6、Dot 的 Qwen2.5-7B 51 題、Qwen3.5-27B 201 題。647 題盲測封存在 Bohau 電腦，Claude 沒看過。
- 最近合併的 PR：#203、#204（協作規則）、#205、#206、#208、#209、#210、#212（2026-12-22，開源模型開發題的修正）、#214（f08ede8f，12/23 清理第一批：刪掉只給其他學校用的 27 個檔案）、#215（e1b7f985，12/23 19:39 新介面上線，快取 `cy-news-v234`；還沒用登入帳號測，也沒用真的 iPhone 測）。之後只有機器人的公告和向量更新。

## 2a. 網站日常操作（Dot 16:21 要補的第 1 項）
- **環境：** 這次核對用 Node v22.24.0、Python 3.13（CI 用 Node 22、Python 3.12）。
- **本機開網站：** 在 repo 根目錄跑 `python3 -m http.server 8266 -d docs`，開 `http://127.0.0.1:8266/`。這個位址就是 Supabase 登入允許的本機網址（見 `docs/account-config.example.js`）；用別的埠，登入回跳會失敗。
- **學生看到的樣子：** 不登入或用一般帳號，問校務走舊引擎（因為 `students: false`）。
- **管理員測試：** 用列在 `app_admins` 的帳號登入；問校務的正式答案下面會並排顯示卡片答案（`admin_trial: true`），也有卡片審核、題庫、標註的管理頁。
- **測試指令和預期結果（main d4d82078，12/23 20:00 實跑）：**
  - `python3 tests/test_parser.py` → 「所有測試通過」（改爬蟲或解析一定要跑）。
  - `node --test tests/test_qa_*.js tests/test_assistant_qa.js` → 46 個全過。
  - `node --test tests/*.js` → 127 個裡 122 過、5 個失敗；這 5 個在 main 上**本來就失敗**（帳本 12/22 有記）：test_load_performance、test_production_announcement_export、test_reviewed_validity_cases、test_rls_behavioral、test_rls_deployed（後兩個要真的資料庫帳密）。原本的 test_pksh_staging_overlay 隨 #214 刪掉了。
  - `node tools/evaluate-assistant-qa.js --strict` 實跑：train 6/6、validation 6/6。`build_card_vectors.js --check`：1066 個問法，向量和問法一致。
  - `node tools/qa-intents/build_card_vectors.js --check` → 只檢查卡片問法和向量檔一致，不跑模型、不改檔。要重算向量才拿掉 `--check`（先在 tools/qa-bench 跑 `npm ci`）。
- **不改正式資料的核對：** 上面 `--check`、`--strict`、`node --test` 都只讀；題庫和卡片確認在 Supabase 的 private 表，只有 service_role 能寫，本機測試碰不到。`docs/data/announcements.json` 由 Actions 機器人維護，任何人都不手改。
- **上線前檢查：** 開分支、草稿 PR → 跑上面的測試 → Bohau 說「合併」才合併 → GitHub Pages 自動部署 → 開正式站確認（手機加主畫面的版本要等 service worker 換版，cache 名稱 `cy-news-vNNN` 要加一）。
- **回復方式：** 在 GitHub 對那個合併做 revert 開 PR，Bohau 同意後合併；問校務出問題時最快的保險是把 `docs/data/qa-intents/config.json` 的 `students` 維持或改回 `false`。repo 另有 `backup/...` 分支和 12/23 完整備份檔可以比對。

## 2b. Supabase 和合併清單（第 2 項）
- **專案：** 正式站用的 Supabase 網址和公開金鑰寫在 `docs/account-config.js`（公開金鑰本來就給瀏覽器用，不是密鑰）。staging 的 Vercel 站 2026-11-07 已退役；RLS 和 staging 驗證跑在 GitHub Actions（`rls-local.yml`、`rls-deployed.yml`、`staging-validation.yml`）。
- **密鑰只放 GitHub Secrets 和 Supabase 後台，名稱：** SUPABASE_PUBLISHABLE_KEY、ANNOUNCEMENT_CONTENT_SYNC_TOKEN、CYNEWS_SUPABASE_URL、CYNEWS_SUPABASE_PUBLISHABLE_KEY、CYNEWS_RLS_EMAIL_A／B、CYNEWS_RLS_PASSWORD_A／B、REMINDER_TARGET_SYNC_TOKEN、NTFY_TOPIC、NTFY_URL、HF_TOKEN。值要問 Bohau，從後台看，不寫進任何檔案。
- **讀寫界線：** `public.*` 的使用者表（訂閱、已讀、偏好、待辦、提醒）全部開 RLS，只能讀寫自己的；管理表（app_admins、account_access、admin_audit_log）也開 RLS；`private.*`（題庫、卡片確認 qa_intent_reviews、公告會員內容、分類、封存）不給 anon／authenticated，只有 service_role 和 Edge Functions 能寫。共 43 個 migration，任何資料庫改動都要寫新 migration 並保留 RLS。
- **備份和恢復：** repo 裡**沒有**資料庫備份流程。migration 可以重建結構，但資料（題庫、卡片確認、帳號）要在 Supabase 後台備份；請 Bohau 確認後台有沒有開自動備份，再決定要不要定期匯出。
- **PR 合併前後清單（問校務）：** 合併前在最新 main 上加卡片檔版本號（`?v=NN`）、程式版本號（例如 qa-intent-answer.js、app.js）和 service worker 的 cache 名稱；跑 test_qa_*、test_assistant_qa、evaluate-assistant-qa --strict、向量 --check。合併後在 `private.qa_intent_reviews` 確認新卡和改過問法的卡（Bohau 交給 Claude 判斷、他抽檢），再把結果寫進 PROJECT_LEDGER.md。

## 3. 還開著的 PR 和分支
- **PR #213（草稿，Dot）**：日曆下載遇到特殊字元會中斷的修正（docs/google-calendar.js、tests/test_announcement_sort_calendar.js），等 Bohau 看。
- **PR #207（草稿）** `claude/qa-data-audit`：問校務資料體檢清單和到期提醒。等 Bohau 抽檢 10 項（性平分機 222 或 221、恐嚇和菸酒檳榔處分寫法、維基名單、冷氣卡／校車／午餐退訂／宿舍／性別友善的推測答案、18 條教育部規定查不到原文）。行事曆只有 115-1，等學校公布 115-2。
- 缺漏意圖：還有 16 張卡片草稿（社團、敘獎、住宿申請、單子弄丟、段考範圍、團保等）等 Bohau 挑，草稿在 Claude Duet 專案檔 qa-intent-cards/gaps-2026-12-21（不在 repo）。
- 下一次帳本 PR 要補記：#210 後 14 張卡重新確認、#208/#209 後 19 張新卡確認、#212 後 92 張只改問法的卡重新確認。
- **清理第二批（草稿，Claude 的備份工作在做）：** 學校名單縮成只剩嘉中，做法在 agents/board 的 handoff/claude-cysh-cleanup.md；合併等 Bohau 說「合併」。Supabase 裡其他學校的資料沒動。
- agents/board 分支：訓練包、留言板、認領表、交接文件，不會合併到 main。

## 4. 本機訓練包（agents/board 的 handoff/local-training/）
- 版本：.1～.19 都已推上（每次 Bohau 同意）。.15 穩定優先原型（0bf16c1e）；.16 修 Dot 三個錯（fc92ce95）；.17 查找第二版（92d56dbd）；.18 查找第三版，分兩步、各有開關（752a186a）；**.19 查找第十九版：第一步修正＋結構，第二步關閉**（Bohau 12/23 22:52「推上去」）。每版備份在 Claude Duet 專案檔 exports/backup/local-training-<版本>/。
- 舊流程：01 開源模型出題 → 02 開源老師改寫＋規則檢查＋開源核對 → 03 只收目前檢查版本且核對通過的列 → 04 匯出網頁用 ONNX 小模型 → 05 評分。
- **新方向（Dot 13:20 決定、Bohau 14:16 同意）：** 規定照抄原文，模型不動內容。
  - `08_stable_first.py classify`：從嚴 A/B，報表只有識別碼和原因代碼。真手冊 704 段：.15 是 A 24、B 680；.16 是 A 23、B 681。
  - `08_stable_first.py baseline`：不用模型，問題 → 原文段落 → 原文原字＋程式附出處；B 加「以最新公告為準」。
  - `08_stable_first.py glue`：模型只寫引導詞和排版，原句由程式換回；任何不合規就退回原文。
  - 測試：test_stable_first.py、test_source_fields.py、test_rewrite_check.py、test_locator.py、test_retrieval.py、test_retrieval_v3.py；全部由 smoke_test.sh 串起來。
- 啟動和驗證：在 handoff/local-training/ 跑 `sha256sum -c SHA256SUMS`，再 `bash smoke_test.sh <repo 路徑>`，最後一行要是「試跑完成：定位測試通過…」。真資料只在 Bohau 電腦上跑。
- 查找現況：Dot 17:36 用 68 題新題（50 有答案、18 沒答案）比過：舊基準找對 22、找錯 6、沒答案亂答 6；第十七版找對 15、找錯 1、亂答 0，但拒答太多，不能用；重大錯是一般問題給了進修部的規定。68 題不拿來調。
- 查找第三版（.18，設計在 handoff/claude-retrieval-design-v3-2026-12-23.md，用法在 local-training/README.md 最後一節）：
  - 第一步 `--scope-fields`：每章管日間部、進修部或共用，要 Dot 人工確認（提議清單 handoff/scope-fields-proposed-2026-12-23-18.json，45 章＋91 段例外）；沒確認、版本不同一律不答；沒講學制時分開列或反問；問目前的金額日期才查公告，而且公告標題要直接寫到那種值。
  - 第二步 `--route-file`＋`--card-scope`：card_route.js 用網站同一版 decide() 決定路線，可靠的卡只縮小範圍；129 張卡只有 7 張可靠（handoff/card-scope-2026-12-23-18.json），其他走全手冊。
  - 下一步（Dot）：核 45 章和例外段落 → 用開源模型出新題、鎖題 → 同一份題比舊基準、第十七版、第一步、兩步，看 metrics 的 v3。
  - **第十八版驗收（Dot 12/23 21:18，98 題新鎖題：67 有答案、10 須澄清、21 沒答案）：沒過關。** 有答案 67 題全對：舊基準 47、第十七版 26、第一步 30、兩步 21；沒答案 21 題亂答：舊基準 9、第十七版 1、第一步 0、兩步 0；須澄清 10 題第一步全被擋（6 低分、4 歧義）。重大缺口：同引言不同角色的合組，相同職責文字被全域去重。Dot 核的欄位：shared 20、day 11、night 5、unknown 9；101 段例外核了 84 段。
  - 修正設計（已寫成第十九版）：handoff/claude-retrieval-fix-design-2026-12-23.md。只修第一步和結構：合組只去共用引言、新的歸屬檢查、只放問到的那段、各學制各自覆核、同主題沒講學制先反問、問目前值要直接支持、計分分全對／多附／漏。第二步先停。98 題和 68 題都不拿來調。
  - **第十九版（.19）：** `evidence.py`，`08 … --hybrid --v19 --scope-fields <檔>`。先核每段證據再判歧義、合組不刪不同角色的職責（`attribution_ok` 逐行檢查歸屬）、只放問到的段（問整份清單才全給，有一段不可信就不答）、學制交給確認過的欄位、沒講學制先反問、目前值要對到同一件事和階段、計分 `v4`。45 項假條文案例和整套試跑通過；正式成績等 Dot 用新鎖的題驗收。四路查找（Dot 22:25 方案）等第十九版考過才做（Bohau 22:27）。
  - **第十九版驗收（Dot 12/24 00:12，新鎖 116 題）：沒過關。** 有答案 80 題全對：舊 54、第十七版 36、第十八版第一步 45、第十九版 47；須澄清 9 題第十九版真正問學制 6；沒答案 27 題亂答：舊 8、第十七版 2、第十八版 1、第十九版 5。Dot 判斷問題在「證據判斷」不在找資料，四路查找先不做。
  - **規則清點和新接口（12/24，只有設計，要 Bohau 批准才改程式）：** handoff/claude-rule-inventory-2026-12-24.md。第十九版有 42 條能改變答不答的條件，提議收斂成 12 條執行時決策點＋1 條驗證，細節放在證據卡等資料；虛構資料草稿在 handoff/evidence-interface-draft/（第十九版 6/11、草稿接口 11/11，需求和證據卡是人工寫的）。
  - **證據卡小原型（Bohau 12/24 01:01「做小原型」）：** handoff/evidence-card-prototype/，獨立資料夾、不改訓練包。開源模型替約 30 段做證據卡、Dot 人工核對，再用新鎖的題和同段落上的第十九版比。不能給學生用（危機、個資只有接口）。
  - 已知限制：Python 端語意查找沒有繁轉簡（網站和 card_route.js 有）；card_route.js 的 --fetch-confirmed 在雲端連不上，Dot 本機應該可以。
- 已知問題：
  - 舊改寫流程擋不住「得不納入」→「一定不納入」（裁量變必然）；新原型因為原句不經過模型，不會發生。
  - 舊 stable 分類太寬（689 段），不要再用；以新 A/B 為準。
  - 模型排版幫助很小：雲端 Qwen2.5-3B 加例子後合規但只照抄例子；Dot 人工看 52 份，12 變好、38 差不多、2 變差（一份把「此會」叫成學生會）。先以「原文加出處」為主。
  - 中文時間和 24 小時制互換在舊檢查裡仍會被退。
- 真手冊原文（Bohau 傳的 45 章）只在 Claude Duet 專案檔 local-training-real/，只拿來測定位和檢查；不推公開 repo、不當訓練資料。

## 5. 網站其他還沒決定的事
- **新介面：** 12/23 19:39 已上線（#215，快取 `cy-news-v234`），開站先畫上次的畫面、背景再確認身分。還沒用登入帳號測，也沒用真的 iPhone 測，這兩項值得補。萬一要退回：revert e1b7f985 並把快取號往後加一，不可以退回 v233 或更早；步驟在 PROJECT_LEDGER.md 的介面改版段落。原本的預覽檔在 Claude Duet 專案檔 ui-redesign/（校徽只在私人預覽，Bohau 問過學校前不進公開 repo）。
- **完整備份：** Bohau 已建私人儲存庫 cy-school-news-backup-2026-12-23，243 個分支都已放進去，12/19 到 12/23 的工作日誌在它的 work-log 分支。另有備份檔在 Claude Duet 專案檔 exports/backup/full-repo-2026-12-23/（17:37 做的，是 #214、#215 合併前的狀態）。
- 問校務總覽文件和 Word、zip 在 Claude Duet 專案檔 exports/，每次合併或大改後要更新。

## 6. 沒提交的變動和私人檔（第 3 項）
- **沒推的程式：** 沒有。訓練包已推到第十八版（752a186a，Bohau 12/23 19:48 說「好」）。
- **Claude Duet 專案檔裡的私人東西（都不能進公開 repo，要的話請 Bohau 從 Claude Duet 下載後私下給你）：**
  - `local-training-real/`（51 個檔、約 0.9 MB）：Bohau 傳的 45 章手冊原文 `cysh_handbook_45_original.jsonl`（SHA-256 開頭 4265f92f1d511ad3）、`official/<章>.json`、私人測試 test_real.py、穩定優先的私人輸出 `out-stable-first/`。只拿來測定位和檢查，不當訓練資料。
  - `qa-intent-cards/`（90 個檔、約 4.5 MB）：卡片草稿和備份、每一批的評分結果（eval-*）、缺漏卡草稿 `gaps-2026-12-21/`、維基老師名單草稿 `wiki-teachers.draft.json` 和審核表、評分規則。
  - `ui-redesign/`（10 個檔）：新介面預覽 `preview/`（index.html、app.js、data.js）、舊版 `preview-v1/`、截圖和模擬開機工具 `tools/`。
  - `exports/backup/`：每版訓練包備份；完整 repo 備份 `full-repo-2026-12-23/`（bundle＋SHA256SUMS＋refs.txt＋嘉中無關檔案清單）。12/23 實測可以還原：`git clone <bundle> -b main` 得到 main f9dfd331（#214、#215 合併前）。備份不含 issues、PR 討論、Actions 密鑰和設定、Pages 設定、Supabase 資料、Hugging Face 和 Cloudflare 上的東西。
  - `exports/`：問校務專案總覽 Word 和 zip（每次合併或大改後要更新）、`handoff-dot/`（這份交接、查找方案）。
- **PR #207 的完成條件：** Bohau 對 10 項抽檢各回「對」或「改」，Claude 依答案改清單後再請他說「合併」。**16 張缺漏卡：** Bohau 從 gaps-2026-12-21 挑要哪幾張，做成草稿 PR、跑測試、合併後確認。

## 7. 還沒決定、要 Bohau 點頭的事
- 新原型通過 Dot 驗證後，要不要用 A 段落做第一批（3 類主題、至少 20 份人工對照、重大錯漏 0）。
- 正式全量改寫、學生模型訓練、上線。
- 學生是否改用卡片答案（`students: true`）。
- PR #207 的 10 項抽檢、16 張缺漏卡、維基老師名單。
- 清理第二批要不要合併。
