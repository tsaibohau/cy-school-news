# PROJECT_LEDGER.md — 嘉雲快訊 / cy-school-news 專案總帳

> 本檔是專案的「續接總帳」，不是單純變更日誌。
>
> 任何新的 Codex / Work / AI / 開發者在修改專案前，必須先讀 `AGENTS.md`，再讀本檔，找到：
>
> 1. 最後一個已確認成功 checkpoint
> 2. 上一次精確失敗／中斷點
> 3. 已完成、禁止重做的工作
> 4. 下一個唯一允許動作
>
> 若本檔與 repo、GitHub Actions、Vercel、Supabase 或正式站的直接證據衝突，以直接證據為準，並更新本檔，不得靠猜測補故事。

---

# 0. 永久工作規則

## 0.1 施工與續接

- 永遠從最後一個「已確認成功」checkpoint 繼續。
- 不得因為檢查失敗而重新執行已成功的修改、migration、backfill、commit、push 或 deployment。
- 不得因換 Codex / Work、換對話、換環境而從頭重做。
- GitHub remote 是 canonical engineering source；本機 working tree 只視為暫存快取。
- durable feature work 必須儘快 commit + push，不能只留在單一 Work 環境。
- 每次實際修改後，記錄 branch、HEAD、tree、working tree、測試與部署狀態。
- Production 只有在使用者明確要求時才能 merge / migration / backfill / deploy。
- 禁止整包 revert 舊 commit、checkout 舊版本覆蓋 main、或把舊 deployment 整包回填 production。
- CI 通過、部署成功、正式網站實際驗收三者必須分開記錄，不能互相推導。

## 0.2 失敗處理

發生下列任一事件：

- CI failure
- deployment failure
- migration failure
- timeout
- Work / Codex context 過長
- 工具中斷
- 外部服務等待

都必須在本檔記錄：

1. 最後成功 checkpoint
2. 精確失敗點
3. 已排除原因
4. 尚待驗證原因
5. 下一個允許動作

不得只寫「失敗」。

同一工具／同一方法失敗兩次後，不得無限重試；改用其他驗證方式或停止回報。
外部等待最長 5 分鐘；超過標記【無法確認】或【等待中】。

## 0.3 Codex / Work 回報交接規則

這是固定流程：

```text
Codex / Work 回報
      ↓
先更新 PROJECT_LEDGER.md
      ↓
更新最後 checkpoint / 精確失敗點 / 禁止重做 / 下一步
      ↓
再產生下一輪給 Codex 的指令
```

下一輪給 Codex 的指令應優先縮成：

> 先讀 `AGENTS.md` 與 `PROJECT_LEDGER.md`，從最後已確認 checkpoint 與上次精確失敗點繼續；只做 ledger 所列的下一個允許動作。完成或失敗後更新 `PROJECT_LEDGER.md`。

只補本輪新增限制，不再重新貼整份專案歷史。

## 0.4 公告與合規

- 公開欄位以日期、分類、處室、標題、原始網址為主。
- 不公開大量原始正文或附件全文。
- 摘要採必要範圍；遇可識別個資需跳過或最小化。
- 附件以官方來源連結為主；內部解析可供會員搜尋，但不得大量重刊。
- 爬蟲必須透明 User-Agent、合理限速、退避。
- 禁止 `verify=false`、`curl -k`、HTTP 降級等方式繞過 TLS。

---

# 1. 產品定位與固定架構

## 專案

- Repo：`tsaibohau/cy-school-news`
- 產品名稱歷史：嘉校快訊 → 嘉雲快訊 / CY 校訊
- 主要用途：多校公告整合、搜尋、分類、歷史歸檔、會員、問校務、課表、行事曆、通知。

## 資料流

```text
學校公告來源
  ↓
GitHub Actions
  ↓
scraper/scrape.py
  ↓
announcements.json / archive.json / new_items.json /
fetch_state.json / coverage_gaps.json
  ↓
GitHub Pages PWA（production）
  ↓
搜尋 / 問校務 / 通知 / 會員功能

Vercel = staging / preview
Supabase = Auth / 權限 / 會員資料 / 結構化公告資料
```

## 主要學校來源

- CYSH：嘉義高中
- CYGSH：嘉義女中
- FJSH：輔仁中學，曾進入多校整合與驗收流程
- PKSH：北港高中，iSchool API / TLS runner 問題為獨立技術線

---

# 2. 產品從出生到現在的主時間線

> 只有有明確紀錄者寫成已確認；不確定者保留【待驗證】。

## 2026-08-08｜Lite V2 / Apps Script 出生期

- 公告整合雛形已存在。
- `runLiteV2` 曾多次執行。
- 曾出現 `LITE_V2_IDENTITY_CONFLICT`，來源身分 / Stable ID 是早期核心問題。
- 至少一次 timeout。
- 後續逐步加入：10 分鐘觸發、Stable ID、UI、detail retry cap、URL 正規化、pinned、排序與過期修復。

## 2026-08 中旬｜多校整合

- CYSH + CYGSH 成為主要來源。
- 曾記錄約 30 個來源／類別：CYSH 23、CYGSH 7。
- M5 時期曾記錄公告量 182 → 571 → 572、重複 0、校別衝突 0。
- 前端逐步加入全文搜尋、學校篩選、分類、訂閱、PWA / 離線。

## 2026-08-24｜Cloud-first / staging

- Vercel staging 成為 feature 驗收環境。
- 工程流程逐步轉為 GitHub remote + CI + Vercel Preview。
- 此後本機資料夾不再能被視為 canonical。

## 2026-08-28｜個人化與多校畫面

- 發布個人化介面。
- 加入 FJSH 與依學校呈現的畫面。
- PKSH 未穩定進 production，保留獨立處理。

## 2026-08-29｜正式站搜尋版本

- 改善搜尋相關性、查詢主題、排序、權重與 PWA stale shell。
- 2026-08-29 18:13 左右可確認一版 production 發布成功。
- 重要歷史 commit：`27bde8ab1841b4f3c7e44ababac26a0511c4792a`。
- 後續一段時間 production 主要持續更新公告資料；新版帳號與管理員功能先留在 staging。

## 2026-08-30｜問校務效力、搜尋精準化、合規 gate

### 公告效力

- 新增有效、未來、過期、部分有效、效力未確認等概念。
- 人工審核真實公告，建立：部分取代、延長期限、勘誤指定範圍、跨學年度片段、過期窗口但後續規則仍有效。
- 後續形成片段級 validity model，不再整篇只給單一 status。

### 搜尋 / 問校務

- 搜尋加入精確詞、taxonomy、主題 / 動作、新鮮度、稀有詞權重與有效窗口。
- 建立固定搜尋 train / holdout 評測。
- 問校務建立自己的 QA 評測，不只沿用搜尋第一名。
- 強化來源、時效、個資最小化與證據不足時的警告。

### 合規 / RLS

- 新增 legal / privacy / source-rights 文件與 technical gate。
- Preview 階段刻意維持 `production_ready=false`，避免把工程控制誤稱完整法律審查。
- 帳號資料刪除與 RLS 最小權限開始系統化驗證。

## 2026-08-31｜獨立帳密登入

- 加入 Email + password。
- 後續加入 username + password，Google 保留。
- 增加 username 綁定、驗證信、忘記密碼。

## 2026-09-01｜載入與視覺

- 改善載入畫面與視覺回饋。

## 2026-09-02｜問校務呈現與班級課表

- 統一字體與問校務呈現。
- 加入公開班級課表讀取。
- 課表與行事曆確立為不同功能。

## 2026-09-03｜訪客 / 會員 / 管理員

- 未登入者先進公告總庫。
- 限制訪客使用個人功能。
- 登入支援 Email 或 username。
- 加入帳號審核面板。
- 管理員可核准、拒絕、移除使用權。
- 帳號管理移到獨立管理員介面。

## 2026-09-04｜正式資料與新版功能整合

- 將 production 較新的公告資料接回 staging，同時保留新版登入、管理員、課表、搜尋、問校務。
- 曾發生本機副本、remote branch、production 資料、staging 功能不同步。
- 永久教訓：
  - production 資料較新 != production UI 較新
  - 本機資料夾名稱 != 真實 branch / HEAD

## 2026-09-05｜內容保護與版本整理

- 第 9 號修改：詳細頁不直接大量展示原始正文 / 附件文字，改導回官方來源。
- 限制摘要長度 / 比例。
- 第 9 號進 staging；第 10 號曾是 staging → main 候選。
- 當時發現大量歷史 worktree / branch / deployment 混雜。
- 從此禁止：任意回滾、用舊 deployment 整包覆蓋 main。

## 2026-09-05～09-10｜Production Supabase / 會員摘要

### 環境

- Production：`oppdhtnepjagdwovndra`
- Preview：`ebezqanvmgsgtatsbssn`

### 已完成 production migration 歷史 checkpoint

1. 帳號角色、服務等級、重新申請、email outbox、RLS、註冊 trigger
2. 修正 `queue_account_email`
3. 移除舊 admin RPC、補索引
4. 建立 `private.announcement_member_content` 與會員摘要 RPC
5. `GRANT USAGE ON SCHEMA private TO service_role`

### 帳號基線

- Auth users：曾以 4 為基線
- account_access：曾以 4 為基線
- active admin / owner 不得因 migration 下降

### announcement-content-sync

- Production Edge Function v3 已部署，`verify_jwt=true`。
- 曾遇到 `ANNOUNCEMENT_CONTENT_SYNC_NOT_CONFIGURED`、401、503、`invalid_sync_token`。
- 最後定位到 GitHub Secret 與 Production Edge Function secret 不一致。
- 後續已把 `ANNOUNCEMENT_CONTENT_SYNC_TOKEN` 設定一致。
- 永久規則：不要讀 secret 值，只驗證 provider-side 設定與結果。

## 2026-09-06～09-10｜PKSH 獨立技術線

- 需求：不能只抓 90 筆，目標涵蓋站上約 1600+ 公告；先完整抓取，再由生命週期處理過期。
- iSchool API：
  - `/ischool/widget/site_news/news_query_json.php`
  - `/ischool/widget/site_news/news_query_json_content.php`
- Linux GitHub runner 曾有 TLS chain 問題。
- Windows runner 曾有成功跡象。
- 曾建立 `pksh-windows-production.yml`，後因其他正式站修復而移除。
- 只允許 targeted restore；不得 revert 整個歷史 commit。
- 抓取必須友善限速，不得為完整性變成攻擊。

## 2026-09-07～09-10｜會員權限分層方向

- 既有角色：管理員、聯席管理員、僅課表服務。
- 新方向：逐項授權問校務、訂閱通知、課表、行事曆、會員摘要。
- 使用者希望課表每學期可由會員自行更新。
- 問校務 v2 延後，先完成資料 / 權限基礎。

## 2026-09-11｜UI 全面改版與公告生命週期

### UI

- 改成較清爽 UI。
- 中途曾發生管理員介面消失、不能回主畫面，後續修正。
- 修正後上 production 並 freeze UI 基準。

### 公告生命週期

- 在問校務 v2 前先解決「公告只增加、不淘汰」。
- 建立公告失效檢查 / 清理系統。
- 核心：`expired != invalid`。
- 先 admin candidate review，不直接大量自動刪除。
- 明確期限、活動結束、學期 / 學年度結束可作失效依據；疑似新版取代需低信心人工處理。
- 長期法規 / 辦法 / 程序不能只因舊就失效。

## 2026-09-11～09-12｜Archive / Reference 基礎完成並上 Production

### 三層架構

```text
ACTIVE
  ↓
REFERENCE
  ↓
RAW ARCHIVE
```

### 核心規則

- archive 成功後才能從 ACTIVE 移除。
- tombstone 防 scraper 復活。
- 支援 Archive → ACTIVE restore。
- 歷史資訊必須標示歷史，不得冒充現況。

### 已完成 checkpoint

- PR #20：`Archive expired announcements safely`
- merge commit：`4a0e903e5303eaca4960fbbf06e089ba91aa1ccb`
- Production migrations：`announcement_archive_reference`、`archive_publish_date_guard`
- Production ACTIVE：4,887
- effective ARCHIVE：0（另有 1 RESTORED audit row）
- TOMBSTONE：0
- 真實 roundtrip：`fjsh-2393`
  - ACTIVE 4887 → 4886
  - Archive 0 → 1
  - tombstone 0 → 1
  - scraper resurrection prevention 已確認
  - restore 後 ACTIVE 4887、Archive 0、tombstone 0
- GitHub Pages production deployment 成功。
- Archive 基礎架構 Freeze。

### 既有 baseline failure

- `user_tasks` CI：6 / 25 failures。
- baseline commit 有相同 failures。
- 不屬 Archive regression，不得順手修。

## 2026-09-12｜公告分類系統 v1

### 目的

為附件解析、Reference Knowledge、問校務 v2 建立可搜尋的結構化資料，不只是新增 `category`。

### Schema / semantic direction

- school
- main_category / sub_category
- event_types
- audience
- topics
- actions
- requested_fields / available_fields
- academic_year / semester
- dates
- department / location
- reference_value
- classification_confidence
- classification_sources
- classification_version
- classification_source_hash
- matched_aliases / unresolved_terms
- manual override

### deterministic v1

```text
existing category
→ title
→ department
→ body
→ aliases
→ deterministic rules
```

不對 4,000+ 公告逐篇使用大型模型。

### Preview 資料 checkpoint

- classification rows：4,887 / 4,887
- `classification_version = 1`：4,887
- indexed announcements：4,887 / 4,887
- index rows：35,809

## 2026-09-12｜分類 Work context failure

第一次 Work 在程式碼尚未 commit / push 前中斷。

精確訊息：

```text
推理失敗
此對話太長，無法繼續。請開始新對話並再試一次。
```

### 已排除

- 不是 Preview classification 只完成一半。
- 不是 4,887 backfill 未完成。
- 不是已證明的 Supabase failure。

### 實際資料狀態

- full backfill 至少完成兩次。
- Retry 又啟動冗餘 idempotent upsert，至約 2,640 筆時 context 結束。
- 但 Preview 最終仍完整保存 4,887 classification + 35,809 index rows。

### 實際損失

- 舊 Work 未提交 working tree 無法在新環境找到。
- classifier / taxonomy / migration / admin UI 等未提交程式碼必須重建。

### 永久禁止重做

- 禁止重新 backfill 4,887 筆。
- 禁止重新分類既有 4,887 筆。
- 禁止清空 classification tables。
- 禁止重跑 Preview migration。
- 禁止改 classification / index rows 只為「驗證」。

## 2026-09-12｜公告分類程式碼 Recovery 完成

### Recovery identity

- branch：`codex/announcement-classification-recovery`
- HEAD：`a8afea975be4daaeb4957a0e4b839f088df2efb5`
- tree：`6128f4c390fbcdc93ace74749d9a4a9bb6743c19`
- working tree：clean
- 本地與遠端 HEAD / tree 一致
- Draft PR：#23 `Recover announcement classification v1`
- 已知檔案遺失：NO

### 已重建

- taxonomy v1
- 保留 Preview wire values：`event_learning`、`honor_roll`
- 提供 `activity` / `honor` 相容映射
- 15 個核准 aliases；未知詞不自動加入
- migration：依 Preview metadata 重建，未套用 Preview
- deterministic classifier
- source hash
- existing classification priority
- manual override preservation
- index builder：只輸出 dimension、token、announcement_id、classification_version
- backfill tool：batch / checkpoint / resume / idempotent upsert / version / source hash；只做 fixture dry-run
- Admin Classification View：指定篩選 + read-only

### 本地驗證

- classification tests：9 / 9
- Admin contract：通過
- parser suites：通過
- staging build：通過
- search / QA gates：通過

### Preview read-only 驗證

- classification rows：4,887
- classification v1：4,887
- indexed announcements：4,887
- index rows：35,809
- re-backfill：NO
- Preview Supabase write：NO

### CI baseline 歸因 — 已完成

Recovery 最終回報：GitHub CI 雖為 failure，但現有 failure 都屬 main baseline 既有問題：

1. Staging validation
   - account capability 文案 assertion
   - PKSH registry assertion
   - 結論：main baseline 既有問題，不是 PR #23 新增 regression

2. Local RLS
   - `user_tasks` RLS matrix 6 / 25 failures
   - 已知 main baseline 既有問題

3. migration reset
   - 成功

4. Vercel Preview
   - Ready

### PR #23 regression 結論

```text
【PR #23 無新增 regression】
```

分類 Recovery 本身視為完成。

### Safety

- Production modified：NO
- Archive modified：NO
- tombstone modified：NO
- Migration applied：NO
- Preview classification rows modified：NO
- Merged：NO
- Production deployment：NO

### 現在禁止

- 重新做 classification recovery
- 重新 backfill 4,887
- 重跑 Preview classification migration
- 為了 baseline failure 修改 `user_tasks`
- 為了 baseline failure 修改 PKSH
- 為了 baseline failure修改 account capability
- 在 PR #23 內混入無關修復
- 未經使用者決定直接 merge PR #23
- Production migration / backfill / deploy
- 提前開始附件解析 / Reference Knowledge / 問校務 v2

---

# 3. 當前系統 checkpoint（2026-09-12 19:51 +08:00）

## Production

### Archive / lifecycle

- ACTIVE：4,887
- Archive 核心：已上 Production，Freeze
- tombstone 防復活：已驗證
- restore：已驗證

### Production Supabase

- classification recovery 未修改 Production。
- Production migration / backfill / deploy：NO。

## Preview

### Classification

- classification v1：4,887 / 4,887
- indexed announcements：4,887 / 4,887
- index rows：35,809
- 資料 checkpoint：完成，禁止重跑

## Git

### Archive

- PR #20 已 merged。

### Classification

- PR #23：已 merged
- source branch：`codex/announcement-classification-recovery`
- source HEAD：`a8afea975be4daaeb4957a0e4b839f088df2efb5`
- merge commit / main HEAD：`d074e9498af18c3c25f95c99c0b50a6495dc0b10`
- Vercel Preview：Ready（合併前 checkpoint）
- CI：failure，但 baseline attribution 已完成
- 新增 regression：NO
- classification recovery：已進入 main
- Production Supabase migration / backfill / deployment：本輪未執行

### Ledger / recovery workflow

- branch：`codex/project-ledger-history`
- PR #24：已 merged `Add durable project ledger and recovery workflow`
- source HEAD：`ff767b4926b245ec91c24d4e6f894df8be9fc218`
- merge commit / 合併當下 main HEAD：`8ae8a415570f6884b28987b7c588e9314b1b56e9`
- changed files：`AGENTS.md`、`PROJECT_LEDGER.md`
- product / database changes：NO
- 目的：讓後續 Work 從 checkpoint / failure point 續接，不再重新考古。

---

# 4. 現在的優先順序

1. 最高優先：修復「使用者自行建立的行事曆事件沒有 durable persistence」所造成的資料遺失風險。
2. 在任何 migration 或實作前，先盤點現有 `user_tasks`、calendar event model 與 account sync，避免建立重複資料模型。
3. 完成行事曆事件 durable persistence 後，回到使用者原始主線「改善問校務」，從已完成的 Archive + announcement classification checkpoint 繼續問校務 v2。
4. Archive / lifecycle 維持 Freeze；PR #23 classification recovery 已完成，不重做 recovery、migration 或 backfill。
5. PR #25 已被使用者明確拒絕並關閉，`merged = false`；不得重新開啟、merge、繼續 member-capability-cutover，或套用該 PR 的 Preview / Production migration。
6. 不得自行插入其他產品重構。

---

# 5. 問校務 v2 已確認設計方向（尚未開工）

## Semantic roles

- 主題：段考、社團、獎學金、補考、選課
- 對象：高一、高二、高三、老師、全校
- 行為：報名、申請、繳交、轉社、請假
- 時間：今天、明天、截止、什麼時候
- 地點：哪裡、教室、辦公室
- 人物 / 單位：教務處、學務處、老師
- 問題目的：何時 / 哪裡 / 如何 / 是否 / 誰 / 多少

## Unknown terms

```text
固定校務詞典
→ alias / synonym
→ context inference
→ classification index
→ AI fallback（最後）
```

低 confidence 不得硬猜。

## Heavy at ingestion, light at query

```text
公告進站
→ classify
→ extract tags / dates / audience / location
→ index
→ store

使用者提問
→ normalize
→ alias
→ intent
→ index retrieval
→ 少量 candidates
→ 必要時 AI 生成答案
```

---

# 6. Archive / Reference 未來規則

- ACTIVE：現行主要回答來源。
- REFERENCE：整理後的歷史知識，第二層。
- RAW ARCHIVE：原始歷史證據，不預設進主搜尋。
- 歷史資料不得冒充現況。
- 可能被新版取代的公告必須建立文件關係，不能只靠日期新舊。

---

# 7. PKSH 固定風險與規則

- 不得關閉 TLS 驗證。
- Windows / Linux 差異必須保存實際錯誤證據。
- 單校故障不得清空其他學校資料。
- 完整抓取也必須限速。
- 舊 workflow 恢復只做 targeted restore，不 revert 整個歷史 commit。

---

# 8. 版本混亂事件的永久教訓

曾出現：

- 同名本機 main 實際停在舊 commit。
- 多個 worktree 留有未提交修改。
- staging 功能較新，但 production 資料較新。
- Vercel deployment 很多，但不是每個都是可直接使用的「版本」。
- Work context 過長導致未提交 working tree 留死在舊環境。

因此：

1. remote refs > 本機資料夾名稱。
2. branch / HEAD / tree / working tree 一起記。
3. durable feature work 儘快 commit + push。
4. 資料工作完成先記 checkpoint，再繼續程式工作。
5. 重試前先確認失敗層：執行環境 / 資料 / 程式 / CI / deployment。

---

# 9. 每次工作結束必須追加的格式

```markdown
## YYYY-MM-DD HH:mm｜工作名稱

### 目標

### 開始前 checkpoint
- branch:
- HEAD:
- tree:
- working tree:
- DB / deployment checkpoint:

### 已完成

### 驗證
- local tests:
- CI:
- Preview:
- Production:

### 精確失敗點（若有）

### 已排除原因

### 尚待驗證

### 禁止重做

### 下一個唯一允許動作

### 最終狀態
【已完成 / 失敗 / 未完成 / 無法確認 / 等待中】
```

---

# 10. 目前下一個唯一允許動作

**下一輪先以 read-only 方式盤點現有 `user_tasks`、calendar event model 與 account sync，提出不重複資料模型的帳號級 durable calendar persistence 方案；未經明確授權不得執行 migration 或產品實作。**

- Supabase 應作使用者行事曆事件的 canonical storage。
- localStorage 只能作 cache / offline queue，不得再作唯一 source of truth。
- PR #25 CLOSED、`merged = false`；禁止重新開啟、merge、繼續開發或套用其 Preview / Production migration。
- 行事曆資料遺失風險修復完成後，下一條產品主線才是從 Archive + classification checkpoint 繼續問校務 v2。
- 不得自行插入其他產品重構。

---

## 2026-09-12 17:08｜PR #23 收尾

### 目標

只確認 PR #23 checkpoint 與說明，若仍為 Draft 則標記 Ready for review；不 merge、不修改產品與資料庫。

### 開始前 checkpoint
- branch: `codex/announcement-classification-recovery`
- HEAD: `a8afea975be4daaeb4957a0e4b839f088df2efb5`
- tree: `6128f4c390fbcdc93ace74749d9a4a9bb6743c19`（沿用已確認 checkpoint；本輪未重建 working tree）
- working tree: cloud-first read-only inspection；未建立產品修改
- DB / deployment checkpoint: Preview classification 4,887 / 4,887；indexed announcements 4,887；index 35,809；Vercel Preview Ready

### 已完成

- 確認 PR #23 branch / HEAD 未變。
- 確認 PR 說明已正確反映：
  - Preview classification 4,887 / 4,887
  - index 35,809 rows
  - no re-backfill
  - no Preview Supabase write
  - Vercel Preview Ready
  - CI failures 屬 main baseline
  - PR #23 無新增 regression
- PR #23 已由 Draft 標記為 Ready for review。
- PR #23 保持 open、mergeable，未 merge。

### 驗證
- local tests: 本輪未重跑；沿用 Recovery 已確認測試 checkpoint
- CI: failure 歸因沿用已完成 checkpoint；本輪未處理 baseline failure
- Preview: GitHub commit status `Vercel = success`，PR bot 留言顯示 Ready
- Production: 未修改、未部署

### 精確失敗點（若有）

無。

### 已排除原因

- PR 說明沒有缺漏指定 checkpoint。
- PR branch / HEAD 沒有漂移。
- Vercel Preview 並非等待中或失敗。
- PR 仍未 merge。

### 尚待驗證

無；是否 merge 由使用者決定。

### 禁止重做

- 不重新 backfill 4,887 筆。
- 不修改 Preview Supabase / classification / index rows。
- 不處理 main baseline 的 PKSH、user_tasks、account capability failure。
- 不做 Production migration / deployment。
- 不在未獲明確指示時 merge PR #23。

### 下一個唯一允許動作

等待使用者決定是否 merge PR #23。

### 最終狀態
【已完成】


---

## 2026-09-12 17:18｜合併 PR #23

### 目標

只將 PR #23 `Recover announcement classification v1` 合併到 main，確認 main 已包含 recovery，並記錄 merge identity；不新增修正、不碰 Supabase 或 Production deployment。

### 開始前 checkpoint
- PR: #23 open、Ready for review、mergeable
- source branch: `codex/announcement-classification-recovery`
- source HEAD: `a8afea975be4daaeb4957a0e4b839f088df2efb5`
- DB / deployment checkpoint: Preview classification 4,887 / 4,887；indexed announcements 4,887；index rows 35,809；Vercel Preview Ready

### 已完成

- 以 expected source HEAD 鎖定後，使用 merge commit 方式合併 PR #23。
- GitHub 回報 `merged=true`。
- merge commit / 合併當下 main HEAD：`d074e9498af18c3c25f95c99c0b50a6495dc0b10`
- PR #23 狀態：closed、merged。
- main 已可直接讀取：
  - `scraper/classification_taxonomy.py`
  - `scraper/announcement_classifier.py`
  - `supabase/migrations/20260912061752_announcement_classification_v1_recovery.sql`
- 未修改 PR #23 內容，未新增任何產品修正。

### 驗證
- Git / main: merge commit 可讀，標題為 `Merge pull request #23 ... Recover announcement classification v1`
- classification recovery: taxonomy、classifier、recovery migration 已存在 main
- Preview Supabase: 本輪未呼叫、未寫入、未 backfill
- Production Supabase: 本輪未呼叫、未 migration、未 backfill
- Production deployment: 本輪未手動執行或呼叫部署
- baseline failures: 未調查、未處理

### 精確失敗點（若有）

- 合併本身無失敗。
- 第一次讀取 merge commit metadata 時誤用參數名 `repository_full_name`，唯讀呼叫被拒；改用正確參數 `repo_full_name` 後成功。此錯誤未改變 repo、PR、資料庫或部署狀態。

### 已排除原因

- source HEAD 未漂移。
- PR 確實已 merged，不只是 closed。
- main 確實包含 recovery 核心檔案。
- 本輪沒有任何 Supabase 或 deployment 寫入工具呼叫。

### 尚待驗證

無屬於本輪授權範圍的待驗證項目。

### 禁止重做

- 不重複 merge PR #23。
- 不重新 classification recovery。
- 不重新 backfill 4,887 筆。
- 不重跑 Preview / Production classification migration。
- 不修改 Preview / Production classification 或 index rows。
- 不處理 PKSH、user_tasks、account capability 或其他 baseline failure。
- 不執行 Production deployment。
- 不開始附件解析、Reference Knowledge 或問校務 v2。

### 下一個唯一允許動作

等待使用者指定下一項工作。

### 最終狀態
【已完成】


---

## 2026-09-12 17:31｜PR #24 收尾

### 目標

只確認 PR #24 變更範圍、同步最新 main、排除 merge conflict 並標記 Ready for review；不 merge、不修改產品或資料庫。

### 開始前 checkpoint
- PR: #24 open、Draft、mergeable
- branch: `codex/project-ledger-history`
- HEAD: `0960ed6738bd57976b47a7cac9c68b4d51067084`
- PR base SHA: `a32f769ad0ee8d3a1d3ae154ad2ee33126b0ca01`
- 最新 main（同步時）: `399f072e081c3e1e52f4be425098fbd868d9222c`
- PR #23 merge commit: `d074e9498af18c3c25f95c99c0b50a6495dc0b10`

### 已完成

- 確認 PR #24 只有 `AGENTS.md` 與 `PROJECT_LEDGER.md`。
- 確認內容只屬續接規則、失敗紀錄規則與專案總帳，沒有產品功能修改。
- 確認總帳包含：
  - PR #23 已 merged
  - merge commit / main HEAD checkpoint `d074e9498af18c3c25f95c99c0b50a6495dc0b10`
  - classification 4,887 / 4,887
  - index rows 35,809
  - 禁止重新 backfill
  - 禁止重新 classification recovery
- 以非破壞性 merge commit 將最新 main 同步到 PR 分支：
  - synced main: `399f072e081c3e1e52f4be425098fbd868d9222c`
  - sync commit: `fe59b6dbc8f4d571fc484d2a84a3a0c940f639ce`
- 同步後 PR base SHA 與最新 main 一致。
- 同步後 changed files 仍只有兩份規則文件。
- GitHub 回報 `mergeable=true`，無 merge conflict。
- PR #24 已由 Draft 標記為 Ready for review。
- PR #24 未 merge。

### 驗證
- PR #24 HEAD（寫入本次總帳紀錄前）: `fe59b6dbc8f4d571fc484d2a84a3a0c940f639ce`
- aligned main: YES，base SHA `399f072e081c3e1e52f4be425098fbd868d9222c`
- changed files: `AGENTS.md`、`PROJECT_LEDGER.md`
- merge conflict: NO
- Ready for review: YES
- 產品修改: NO
- Supabase / DB 修改: NO
- backfill / migration / deployment: NO

### 精確失敗點（若有）

- 同步後第一次 compare API 唯讀檢查誤用參數名 `repository_full_name`，呼叫被拒；PR metadata 已直接確認 base SHA、head SHA、`mergeable=true` 與 changed files，因此未重試此非必要方法。
- 此錯誤沒有改變 branch、main、PR、產品、資料庫或部署。

### 已排除原因

- PR #24 未混入產品檔案。
- PR 分支已納入同步當下最新 main。
- PR 無 merge conflict。
- PR 尚未 merged。

### 尚待驗證

無屬於本輪授權範圍的待驗證項目。

### 禁止重做

- 不重複同步已納入的 main commit `399f072e081c3e1e52f4be425098fbd868d9222c`。
- 不修改 PR #24 產品範圍。
- 不重新 backfill 或 classification recovery。
- 不修改 Supabase、classification、Archive、PKSH、user_tasks、account capability。
- 不做 migration 或 Production deployment。
- 不開始附件解析、Reference Knowledge 或問校務 v2。

### 下一個唯一允許動作

等待使用者決定是否 merge PR #24。

### 最終狀態
【已完成】


---

## 2026-09-12 19:51｜合併 PR #24

### 目標

只將 PR #24 `Add durable project ledger and recovery workflow` 合併到 main，確認續接制度正式存在於 main；不修改產品或資料庫。

### 開始前 checkpoint
- PR: #24 open、Ready for review、mergeable
- source branch: `codex/project-ledger-history`
- source HEAD: `ff767b4926b245ec91c24d4e6f894df8be9fc218`
- changed files: `AGENTS.md`、`PROJECT_LEDGER.md`

### 已完成

- 以 expected source HEAD 鎖定後，使用 merge commit 方式合併 PR #24。
- GitHub 回報 `merged=true`。
- PR #24 merge commit：`8ae8a415570f6884b28987b7c588e9314b1b56e9`
- 合併當下 main HEAD：`8ae8a415570f6884b28987b7c588e9314b1b56e9`
- PR #24 狀態：closed、merged。
- main 根目錄已正式包含 `AGENTS.md` 與 `PROJECT_LEDGER.md`。
- `AGENTS.md` 已確認包含：
  - 開工前讀 `PROJECT_LEDGER.md`
  - 從最後成功 checkpoint 與精確失敗點續接
  - 完成、失敗、中斷或等待後先更新 `PROJECT_LEDGER.md`
- PR #24 changed scope 仍只有兩份規則文件。

### 驗證
- merge result: SUCCESS
- PR changed files: `AGENTS.md`、`PROJECT_LEDGER.md`
- main files present: YES
- AGENTS continuation rules present: YES
- product changes: NO
- Supabase / database changes: NO
- backfill / migration / Production deployment: NO

### 精確失敗點（若有）

無。

### 已排除原因

- PR 不是只有 closed，而是 GitHub 明確回報 merged。
- main 可直接讀取兩份根目錄文件。
- 本輪沒有呼叫任何 Supabase、backfill、migration 或 deployment 工具。
- 未修改 classification、Archive、PKSH、user_tasks 或 account capability。

### 尚待驗證

無屬於本輪授權範圍的待驗證項目。

### 禁止重做

- 不重複 merge PR #24。
- 不重建 AGENTS / ledger 制度。
- 不因本輪合併重跑 classification recovery 或 backfill。
- 不修改 Supabase、classification、Archive、PKSH、user_tasks、account capability。
- 不做 migration 或 Production deployment。
- 不開始附件解析、Reference Knowledge 或問校務 v2。

### 下一個唯一允許動作

等待使用者指定下一項工作；後續必須從 main 的最新 ledger checkpoint 繼續。

### 最終狀態
【已完成】

---

## 2026-09-12 21:28｜會員功能權限分層：現況盤點與最小設計

### 目標

只盤點現有會員角色、功能權限、前端 gate、RPC 與 RLS，提出逐項授權的最小修改方案；不修改產品、不套用 migration、不修改任何 Supabase 資料。

### 開始前 checkpoint
- branch: main（cloud-first 唯讀盤點；沒有建立產品分支）
- HEAD: `79429a9ef07930035b2ef121609a1176ded7b7f3`
- tree / working tree: 未建立本機產品 working tree；GitHub main 逐檔唯讀檢查
- DB / deployment checkpoint:
  - Production auth users / account_access：4 / 4
  - Production access status：approved 4
  - Production service_level：full 4
  - Production active admin roles：owner 1、co_admin 1
  - Production capability rows：五項各 4 筆，missing rows 0
  - 本輪僅執行 schema / policy / function / aggregate count 的 SELECT；Preview 與 Production 都沒有寫入

### 已完成

#### 現有權限架構

- `public.account_access` 保管申請生命週期：`status`、`requested_at`、`reviewed_at`、`reviewed_by`，並保留舊 `service_level in ('full','timetable_only')`。
- `public.app_admins.admin_role` 保管管理權限：`owner` / `co_admin`；「僅課表」不是 admin role，而是舊 service level。
- main 已有 `public.account_capabilities`，主鍵為 `(user_id, capability)`，五個 key 已正好對應：
  - `member_content`＝會員摘要
  - `assistant`＝問校務
  - `timetable`＝課表
  - `calendar`＝行事曆
  - `notifications`＝訂閱通知
- 已有 `has_account_capability(text)`、`current_account_capabilities()`、`admin_account_capabilities(uuid[])`、`admin_set_account_capabilities(uuid,jsonb)`。
- `current_account_access()` 仍回傳 status / is_admin / admin_role / service_level / can_reapply。
- `admin_list_account_access(...)` 仍依 status / role / service_level 查詢；`admin_update_account(...)` 只更新 status / service_level；`owner_set_admin_role(...)` 管 owner / co_admin 並在升任時把 service_level 設為 full。
- Production 現況為五項 capability 每項都有 4 列；enabled aggregate：assistant 4，其餘 member_content / timetable / calendar / notifications 各 3。不得用 `service_level='full'` 重新展開並覆蓋這些既有逐項設定。
- Production capability RLS 已控制：
  - `user_reads` → member_content
  - `user_subscriptions` → notifications
  - `user_tasks` → calendar
  - `user_preferences` → assistant / timetable / calendar / notifications 任一
  - member announcement index/detail RPC → member_content
- Production 的 `user_reminder_rules`、`user_push_subscriptions` 仍使用舊 approved / full-service policy，尚未由 notifications capability 完整接管。
- Preview 已有 capability table / RPC，但沒有 applied `capability_policy_cutover_v1`；舊 approved policies 與 capability policies 同時存在。Postgres permissive policies 以 OR 合併，因此 Preview 的 fine-grained RLS 目前不是權威 gate。
- 前端 `docs/app.js` 仍以 `service_level` 的 `hasFullService()`、`applyServiceAccess()`、`isTimetableOnly()`、`switchTab()` 控制功能；管理介面仍顯示 full / timetable_only 下拉。
- `docs/capability-layer.js` 已有五項 checkbox、可見性 gate、`current_account_capabilities()` 與 admin capability RPC 串接，但 `docs/index.html` 沒有載入它，因此目前是 dead code。
- `docs/supabase-sync.js` 已能依 capability 控制 subscriptions / reads / tasks / preferences，但仍保留 serviceLevel fallback。
- 問校務 corpus 本身來自公開 current/archive JSON；受保護的會員 detail/summary 另由 member_content RPC 控制。因此 assistant 與 member_content 是兩項獨立權限；問校務可運作於公開資料，只有會員摘要補強需 member_content。

#### 建議的新權限資料模型

- 不新增第二張 feature-permission 表；沿用 `account_capabilities` 作唯一逐項功能權限來源。
- `account_access.status` 保留並作最外層核准 gate；非 approved 帳號所有 capability 的有效值皆為 false。
- `app_admins.admin_role` 保留，只代表管理介面與帳號管理 authority，不再代表會員功能集合。
- `service_level` 暫時保留一個相容期，只作舊 client / preset / 顯示用途，不再作前端或 RLS 的授權來源；後續另案移除。
- 第一版安全相容規則：
  - owner / co_admin：管理 authority 保持不變，會員功能有效值暫時視為全開，且維持不可由一般 capability editor 修改，避免兩個現有管理帳號因既有 disabled row 被鎖掉。
  - 舊 full：只在「缺列」時補成五項 true；已有列一律保留，不覆寫。
  - 舊 timetable_only：只在「缺列」時補 timetable=true、其餘 false；已有列一律保留。
  - pending / rejected：有效權限全 false，但保留 row 供重新核准時使用。
  - admin 升任期間可視為全開；移除 co_admin 後恢復該帳號原本保存的逐項 capability，不重算、不覆寫。
- 新帳號核准需在同一 transaction 寫 status 與完整五項 capability，避免 `admin_update_account` 成功但 capability 寫入失敗的半完成狀態。建議新增相容 RPC（例如 `admin_update_account_capabilities_v2(uuid,text,jsonb)`），保留舊 RPC 一個相容期。
- `current_account_access()`、`admin_list_account_access(...)` 可維持回傳 shape；前端另用既有 `current_account_capabilities()` 與 `admin_account_capabilities(uuid[])`，降低破壞舊 client 的風險。

#### 管理介面與前端最小修改

- 一般會員卡片顯示五個 checkbox；核准時以 atomic v2 RPC 一次提交 status + 五項權限，已核准會員後續可用既有 setter 更新。
- owner / co_admin 顯示角色與「管理員功能全開」唯讀摘要；co_admin 不得改 owner/co_admin，owner 的角色管理規則維持。
- 移除產品流程對 `service_level` 的硬 gate，統一以 capability map 控制 tab、home action、同步 adapter 與操作 guard。
- 不直接只把現有 compatibility layer 插入頁面後就算完成；需把 `app.js` 的舊 redirect/gate 改為 capability-aware，否則 timetable_only 與 capability 結果會互相覆蓋。
- 前端隱藏只作 UX；資料保護仍由 RLS / RPC 執行。

#### 需要修改的檔案 / migration

- `docs/index.html`：載入 capability client（順序在 `account-auth.js` 前）並更新 cache version。
- `docs/app.js`：改用 capability map、移除 service_level 功能 gate、改管理員五項 checkbox / atomic approval 流程。
- `docs/account-auth.js`：正式封裝 current/admin capability RPC 與 atomic v2 approval RPC。
- `docs/capability-layer.js`：由 monkey-patch / MutationObserver compatibility layer 收斂成正式模組，或將其邏輯整合進 app/auth；不可維持未載入 dead code。
- `docs/supabase-sync.js`：移除 serviceLevel 作授權依據，只保留 capability。
- 新增一個 forward-only migration（不得改寫已套用舊 migration）：
  - 補 atomic account approval + capability RPC
  - 補新帳號五項 row 的 idempotent 初始化
  - 讓 admin role 的有效功能相容規則明確
  - 將 reminder_rules / push_subscriptions 切到 notifications capability
  - 移除所有會與 capability policy OR 放行的舊 permissive policies
  - 明確 revoke PUBLIC / anon EXECUTE，僅 grant 必要角色
- 測試：新增 capability matrix / admin protection / atomic approval / missing-row / RLS policy coexistence contract；更新 `test_account_roles_contract.js`、`test_timetable_only_sync.js`，並補 reminder / push 的資料庫 RLS 測試。

### 驗證
- local tests: 本輪未修改程式，因此未跑產品測試；已盤點現有 contract tests，現況仍主要斷言舊 service_level。
- CI: 未觸發、未處理任何 baseline failure。
- Preview: 只做 metadata / aggregate SELECT；2 auth users、2 approved account_access、每項 capability 2 rows、missing 0；發現舊與新 permissive policies 並存。
- Production: 只做 metadata / aggregate SELECT；4 auth users、4 approved account_access、每項 capability 4 rows、missing 0；未修改 Auth / account_access / account_capabilities。
- migration / backfill / deployment: 全部 NO。

### 精確失敗點（若有）

無執行失敗。設計上的精確未完成點是：
1. capability 前端檔存在但未由 index 載入；
2. app.js 仍以 service_level 作硬 gate；
3. Preview 未套用 policy cutover，舊 policy 會 OR 放行；
4. Production reminder_rules / push_subscriptions 仍依賴舊 full-service gate；
5. 新帳號核准與 capability 設定尚非單一 transaction。

### 已排除原因

- 不需要再新增一張 feature permission 表；現有 `account_capabilities` 已涵蓋五項需求。
- 不可把 Production 4 個 full 帳號重新映射成全 true；現有 capability aggregate 已存在差異，重算會破壞既有設定。
- 不可只靠 UI 隱藏；必須完成 RLS / RPC enforcement。
- 不可把 admin role 與會員功能 permission 混成同一欄位。

### 尚待驗證

- 實作階段需以匿名化 per-user matrix 建立 before/after assertion，確認 4 個 Production 帳號的 status、admin role、既有 capability row 全部原樣保存。
- 需在隔離 Preview / local reset 驗證新 migration 的 policy matrix；本輪禁止套用，因此未做。
- 需確認 Security Definer function 的實際 EXECUTE grants 與固定 search_path 完整符合 hardening 要求。

### 禁止重做

- 不重算或覆蓋現有 4 個帳號的 capability。
- 不以 service_level 對既有帳號重新 backfill。
- 未獲下一輪明確授權前，不建立產品 branch、不修改前端、不新增 migration、不套用 Preview / Production。
- 不修改 Auth users、account_access 或 account_capabilities 現有資料。
- 不做 Production migration / backfill / deployment。
- 不處理 classification、Archive、PKSH、user_tasks baseline failure。
- 不開始附件解析、Reference Knowledge 或問校務 v2。

### 下一個唯一允許動作

等待使用者明確授權後，從最新 main 建立獨立功能分支，只做「repo-only 的 capability cutover 實作與測試」；可新增 forward-only migration 檔，但不得套用到 Preview 或 Production。

### 最終狀態
【已完成】

---

## 2026-09-15 20:15｜拒絕 PR #25、修正產品主線與行事曆 durable persistence checkpoint

### 目標

只更新 `PROJECT_LEDGER.md`，記錄使用者對 PR #25 的最終決策、更正產品主線、新增行事曆資料遺失風險與重排工作優先順序；不修改任何產品程式、migration、資料庫或部署。

### 開始前 checkpoint
- branch: `main`
- HEAD: `1c3bc1d8e15d590e9c497c91baeacfebc22e7062`
- tree: `20e4fffc6fad38ce4ff549b4669775e67c9469e0`
- working tree: clean；本地 `main` 已 fast-forward 至當時最新 `origin/main`
- DB / deployment checkpoint: 本輪未讀寫 Preview / Production Supabase，未執行 migration、backfill 或 deployment

### 已完成

#### PR #25 最終決策

- 使用者明確拒絕 PR #25。
- PR #25：CLOSED。
- `merged = false`。
- 禁止重新開啟。
- 禁止 merge。
- 禁止繼續 `member-capability-cutover`。
- 禁止套用該 PR 的 Preview / Production migration。
- 該 branch 僅保留歷史證據，不視為後續開發基礎。

#### 產品主線更正

- 使用者原始主要目標是「改善問校務」。
- Archive / 公告生命週期與 announcement classification 都是問校務 v2 的前置工程。
- Member capability cutover 是錯誤偏離主線，不得再自動選為下一項工作。

#### 高優先級已知缺陷

- 「使用者自行建立的行事曆事件沒有 durable persistence。」
- 已確認目前 main 的 calendar user events 使用 `localStorage`。
- key：`cyNews.calendarEvents.v1`。
- `loadUserEvents()` 從 `localStorage` 讀取。
- `saveUserEvents()` 只寫入 `localStorage`。
- 目前沒有帳號級 Supabase durable storage。
- 因此裝置或瀏覽器儲存遺失時，使用者建立的事件可能永久消失。

#### 正確技術方向

- `localStorage` 不得再作為行事曆事件唯一 source of truth。
- 未來需建立帳號級 durable calendar persistence。
- Supabase 作 canonical storage。
- 本機儲存只作 cache / offline queue。
- 在任何 migration 或實作前，先盤點現有 `user_tasks`、calendar event model 與 account sync，避免建立重複資料模型。

#### 鎖定工作優先順序

1. 修復「行事曆使用者事件無法長期保存」的資料遺失風險。
2. 回到問校務 v2 主線，從已完成的 Archive + classification checkpoint 繼續。
3. 不得自行插入其他產品重構。

### 驗證
- changed files: 僅 `PROJECT_LEDGER.md`
- product code: 未修改
- migration: 未新增、未修改、未套用
- local tests: 文件紀錄變更，不需執行產品測試
- CI: 本輪不以 CI 作完成條件
- Preview: 未修改、未部署
- Production: 未修改、未部署

### 精確失敗點（若有）

無。

### 已排除原因

- PR #25 不再是待審或後續開發候選，而是已被使用者最終拒絕的歷史分支。
- Member capability cutover 不屬問校務 v2 必要前置，不得再凌駕原始產品主線。
- `localStorage` 不能提供跨裝置、跨瀏覽器或瀏覽器資料清除後的 durable persistence。

### 尚待驗證

- 下一輪需 read-only 盤點 `user_tasks`、現有 calendar event model 與 account sync 的 schema、欄位、同步方向、衝突處理與離線行為。
- 尚未決定沿用 `user_tasks` 或建立其他模型；必須先以實際 schema 與程式資料流排除重複模型。

### 禁止重做

- 禁止重新開啟或 merge PR #25。
- 禁止繼續 `member-capability-cutover`。
- 禁止套用 PR #25 的 Preview / Production migration。
- 禁止把 PR #25 branch 當成後續開發基礎；只保留歷史證據。
- 禁止在盤點前直接建立新的 calendar persistence migration 或資料模型。
- 禁止重新執行 Archive / classification recovery、migration 或 4,887 筆 backfill。
- 禁止自行插入其他產品重構。

### 下一個唯一允許動作

以 read-only 方式盤點 main 現有 `user_tasks`、calendar event model 與 account sync，提出以 Supabase 為 canonical storage、localStorage 為 cache / offline queue，且不重複資料模型的最小修復方案；等待使用者明確授權後才可修改產品或新增／套用 migration。

### 最終狀態
【已完成】

---

## 2026-09-15 20:38｜隱藏管理員帳號卡片的舊服務 selector

### 目標

依使用者明確要求，只做極小 UI cleanup：所有帳號卡片不再顯示舊「服務／完整服務／僅課表」下拉選單；保留 legacy element 與 `data-admin-service` value 供既有 `app.js` 內部相容。不修改資料庫、capability 系統或其他產品流程。

### 開始前 checkpoint
- branch: `main`
- HEAD: `0bbfb97bfacebfe708ed0f2c5f7087e0ade61f72`
- tree: `7d5cd8a3dc522fbde68ff8a8bbc4b9215bf4ff02`
- working tree: clean；本地 `main` 與當時最新 `origin/main` 一致
- DB / deployment checkpoint: 本輪未呼叫或修改 Preview / Production Supabase；未執行 migration、backfill 或 Production deployment

### 已完成

- `docs/style.css` 將 `.admin-service-label` 設為全域 `display: none !important`。
- `docs/sw.js` 只將 shell cache `cy-news-v85` 提升為 `cy-news-v86`，確保已安裝 PWA 不會持續使用舊 CSS。
- 隱藏規則不位於 media query 內，因此桌面與手機版均套用。
- 保留 `app.js` 建立的 `.admin-service-label`、`select[data-admin-service]` 與既有 service value；舊核准／存取權流程仍可在背景讀取 selector value。
- 未刪除 `account_access.service_level`。
- 未修改 capability 系統、五項功能權限 UI 或儲存權限程式。
- 未重新開啟或套用 PR #25 的任何程式／migration。

### 驗證
- `node tests/test_admin_account_contract.js`: PASS
- `node tests/test_ui_visual_contract.js`: PASS
- `node tests/test_account_auth.js`: PASS（cache v86 更新後重跑）
- `node tests/test_pwa_notification.js`: PASS（cache v86）
- `node tests/test_account_sync.js`: PASS（V1.1 core、V1.2 durable lifecycle）
- `node tests/test_account_switch_v3.js`: PASS
- `node tests/test_announcement_classification_admin.js`: PASS
- UI cleanup 靜態 contract: PASS；確認全域桌面／手機 cascade 隱藏、legacy selector 保留、核准／移除存取權、設為／移除聯席管理員與五項 capability hook 均仍存在。
- `git diff --check`: PASS
- changed files: `docs/style.css`、`docs/sw.js`、`tests/test_account_auth.js`、`tests/test_pwa_notification.js`、`PROJECT_LEDGER.md`
- 真實瀏覽器視覺驗證: 【無法確認】；本機 server 正常啟動，但受控瀏覽器拒絕 localhost，回報 `ERR_BLOCKED_BY_CLIENT`。未部署 Production，因此沒有用 Production 網址取代本機驗證。
- CI: commit 前未觸發
- Preview: 未修改、未部署
- Production: 未修改、未部署

### 精確失敗點（若有）

- `node tests/test_account_roles_contract.js` FAIL：測試仍期待舊字串 `feature unavailable for timetable-only account`，但未被本輪修改的 `docs/supabase-sync.js` 現為 `feature unavailable for this account capability set`。
- 此 failure 位於未修改檔案的既有 contract 期待值，與本輪 `.admin-service-label` CSS 變更無關；本輪禁止順手修測試或 capability 系統。

### 已排除原因

- 不是 selector 被刪除：DOM、`data-admin-service` 與 value 仍保留。
- 不是只隱藏一般會員：CSS 規則不依 role，主要管理員、聯席管理員與一般會員卡片全部適用。
- 手機 media rule 沒有重新設定 `display`，且全域規則使用 `!important`，不會被手機寬度樣式覆蓋。
- 管理操作與 capability 程式均未修改；相關 contract 與靜態 hook 檢查通過。

### 尚待驗證

- 未在真實登入後的管理員頁面做桌面／手機視覺截圖；原因是本輪禁止 Production deployment，且受控瀏覽器無法開啟 localhost。
- remote CI 狀態須在 push 後另行觀察；不以 CI 修復為本輪擴張範圍。

### 禁止重做

- 不刪除 `account_access.service_level` 或 legacy selector/value。
- 不修改 schema、RPC、RLS、Supabase 或 capability 系統。
- 不重新開啟 PR #25，不套用 PR #25 的任何程式或 migration。
- 不部署 Production。
- 不順手修正既有 `test_account_roles_contract.js` baseline mismatch。
- 不自行開始其他產品重構。

### 下一個唯一允許動作

回到 ledger 已鎖定的最高優先事項：先以 read-only 方式盤點 `user_tasks`、calendar event model 與 account sync，規劃「行事曆使用者事件 durable persistence」；未經明確授權不得直接 migration 或實作。

### 最終狀態
【已完成】

---

## 2026-09-15 20:55｜行事曆使用者事件 durable persistence read-only 架構盤點

### 目標

只從最新 `main` 盤點行事曆使用者事件、`user_tasks`、account sync / Supabase sync 的實際資料模型與生命週期，回答是否可重用 `user_tasks`，並提出以 Supabase 為 canonical storage、localStorage 只作 cache / offline queue 的最小修復方案。本輪除本 ledger 外不修改任何產品程式、migration、Supabase、Preview 或 Production；不建立 PR、不開始實作、不碰 PR #25 或 capability cutover。

### 開始前 checkpoint

- branch: `main`
- HEAD: `797186a22d6e40e025efbbae1e3dcae3a1c01bda`
- tree: `37f6d4525237077813120b2727f780597d74f9d4`
- working tree: clean；本地 `main` 與當時最新 `origin/main` 一致
- DB / deployment checkpoint: 未連線、未讀寫 Preview / Production Supabase；未執行 migration、backfill 或 deployment

### 現況資料流

#### Calendar event model

- `docs/app.js` 的 `LS_EVENTS` 固定為全瀏覽器共用、未分帳號的 `cyNews.calendarEvents.v1`；頁面初始化時 `state.userEvents = loadUserEvents()`。
- `loadUserEvents()` 只從該 localStorage key 讀 JSON，再交給 `docs/calendar-state.js` normalize；解析失敗直接回空陣列。
- 現有事件只有 `id / title / date / notes`：
  - 新增：`user:` + `Date.now().toString(36)` 產生 id，`CalendarState.upsert()` 後 `saveUserEvents()`。
  - 編輯：保留原 id，覆寫 title/date/notes，再寫回同一 localStorage key。
  - 刪除：`CalendarState.remove()` / `filter()` 實體移除 row，再寫回 localStorage；沒有 tombstone。
- `docs/calendar-state.js` 只驗證非空 title 與 `YYYY-MM-DD` 字串；legacy 無 id row 以 index/date/title 合成 id。沒有 `user_id`、`created_at`、`updated_at`、revision、mutation id 或 `deleted_at`。
- `calendarEvents()` 將公告事件、官方校曆事件與 `state.userEvents` 合併顯示；使用者事件不進 account lifecycle、outbox 或 Supabase adapter。
- `clearAccountOwnedView()`、`publishState()`、`restoreAnonymous()`、logout、Google account switch 與 delete-cloud 流程都沒有重載、清空或重新分區 `state.userEvents`。因此同一瀏覽器的 A 帳號事件可在 B 帳號或匿名狀態繼續顯示，除了資料遺失風險，也有帳號隔離缺口。
- PWA shell 更新只處理 Cache Storage，正常情況不會主動刪 localStorage；但瀏覽器清站台資料、換瀏覽器、換裝置或 localStorage 損壞後，現況沒有任何雲端副本可恢復。

#### 現有 `user_tasks`

- 建表 migration：`supabase/migrations/0021_user_tasks.sql`。
- schema：`id uuid PK`、`user_id uuid FK auth.users ON DELETE CASCADE`、`title`、`status(open/completed)`、`due_date`、`priority(0..5)`、`notes`、`source_announcement_id`、`source_event_id`、`created_at`、`updated_at`、`completed_at`、`deleted_at`；另有 `(user_id, updated_at desc)` index。
- `20260902164000_session_owned_user_data.sql` 後 `user_id` default 為 `auth.uid()`；後續 migrations 曾依 approved account / service level / calendar capability 依序替換 RLS。repo 最新 migration 順序下，`user_tasks` 的目標 policy 是 authenticated owner 且具有既有 calendar access gate。這是現況盤點，不代表重啟或採用 PR #25。
- 初始 migration 已 `ENABLE RLS`、revoke anon、grant authenticated CRUD；ownership 條件使用 `(select auth.uid()) = user_id`。UPDATE 具 `USING` 與 `WITH CHECK`；現有 SQL / behavioral tests 覆蓋匿名拒絕、A/B owner isolation、own-row CRUD 與 upsert。
- `docs/task-state.js` 將 task normalize 為完整 task lifecycle；create/update/complete/reopen/delete 都走 `applyMutation()`。delete 寫 `deleted_at` tombstone，不立即移除；`visible()` 才隱藏 tombstone。
- task merge 以相同 id 合併：較新的 `updated_at` 勝；同 timestamp 時 tombstone 勝；再以 stable JSON 排序作 deterministic tie-break。這是 client timestamp LWW，能 deterministic，但仍有裝置時鐘偏差風險。
- `docs/app.js` 的 task CRUD 先透過 `queueAccountMutation()` 更新 account-scoped local state，再加入 `cyNews.accountSync.v1:<UID>` outbox；畫面只顯示未 tombstone row。
- `docs/supabase-sync.js` 對 `user_tasks` 以 `id` upsert，會傳完整 tombstone；登入同步為 remote fetch → local/remote merge → push merged state → 依序 drain outbox。
- 已具跨裝置「登入／重新觸發同步後」的 eventual sync，但不是即時同步：目前 account-ready 後的新 mutation 只 enqueue，沒有在同一次操作中立刻 drain；通常要後續重新登入／重載並重新跑 sync 才上雲。故 outbox 架構可重用，但不能原封不動宣稱已提供立即 durable write。
- `deleteOwnData()` 會依 table order hard-delete該 UID 的既有同步資料；若新增 calendar table，必須納入此帳號刪除流程與確認文字。

#### Account sync / isolation

- `docs/account-sync.js` 的 durable state key 為 `cyNews.accountState.v1:anonymous`、`cyNews.accountState.v1:<UID>` 與 meta；outbox 也以 `cyNews.accountSync.v1:<UID>` 分區。
- 初次登入先抓 verified session UID 的 remote namespace，才呼叫 `lifecycle.login(uid, remote)`；避免切換期間發布前一帳號資料。
- 該裝置 anonymous baseline 只自動 adopt 給第一個帳號一次，並以 `anonymous_adopted / adopted_account_id` 防止第二帳號重複採用。
- remote → local：subscriptions / reads / preferences / tasks 依各 domain merge；publish 前清除帳號畫面資料。
- local → remote：先 push merged state，再 drain 該 UID outbox；adapter 每一步重新核對 session UID、requested UID 與 sync generation。
- conflict：subscriptions/preferences/tasks 為 timestamp LWW 加 deterministic tie-break；reads 是 monotonic union。Supabase `upsert` 本身沒有 expected-version compare-and-set。
- offline queue：local mutation 會保存，但目前只在登入 sync path drain；成功項目 ack，第一個失敗後保留未完成項目；A outbox 無法由 B session drain。
- 以上隔離與 merge 邏輯目前不含 calendar user events。

### 核心設計結論

#### `user_tasks` 是否可直接重用：NO

- 欄位層面只能「勉強表示」：event title/date/notes 可塞入 task title/due_date/notes；但 task 強制帶 `open/completed`，且 priority、completed lifecycle、待辦清單、待辦計數、排序與 task reminder 都會把事件當成工作項目。
- `source_event_id` 是 task 對來源事件的引用欄位，不是 calendar event subtype，也不能承載事件本身。
- 若硬併，至少必須新增 `entity_type` / `task` vs `calendar_event`、將 status/due/completed constraints 改為 subtype-aware，並在所有 task query、today、reminder、UI 與統計處排除 event；修改面比新表更大，舊 task 也需 backfill。這會污染待辦語意並增加回歸風險。
- 正確重用邊界是：重用 account-scoped cache/outbox、verified UID guard、首次匿名資料單一歸屬與測試模式；不重用 `user_tasks` table 或 task domain model。

#### 推薦模型：新增 `public.user_calendar_events`

最小 canonical schema：

- `id uuid primary key default gen_random_uuid()`
- `user_id uuid not null default auth.uid() references auth.users(id) on delete cascade`
- `title text not null`，check trim length `1..80`
- `event_date date not null`
- `notes text not null default ''`，check length `<= 240`
- `created_at timestamptz not null default now()`
- `updated_at timestamptz not null default now()`（由 server mutation path 寫入）
- `deleted_at timestamptz null`（soft-delete tombstone）
- `version bigint not null default 1`，check `version > 0`
- `last_mutation_id uuid not null`，用來識別「server 已成功、client 未收到回覆」後的重試
- `legacy_import_key text null`；建立 `(user_id, legacy_import_key)` partial unique index，作同一帳號內的 v1 local event 匯入冪等鍵。此 constraint 不能阻止 A、B 兩個帳號先後匯入同一批 global legacy payload，跨帳號 ownership 必須由下述本機 durable claim 另外保護。
- active calendar query index：`(user_id, event_date) where deleted_at is null`；sync / recovery index：`(user_id, updated_at)`。這些 index 同時覆蓋 owner filter / FK cascade 的主要查詢路徑。

### RPC / RLS 最小方案

- 只新增 forward-only migration；不改寫既有 `user_tasks` migration，不從 PR #25 搬程式或 migration。
- table `ENABLE RLS`；revoke anon / PUBLIC；authenticated 只可 SELECT 自己資料。SELECT policy 至少包含 `(select auth.uid()) = user_id`，並沿用實作當下 `main` 已存在的 calendar access gate；只引用既有 gate，不修改 capability 系統。
- create/update/delete 不用無條件 client upsert。新增單一 atomic mutation RPC，例如 `apply_user_calendar_event_mutation(id, expected_version, mutation_id, operation, payload, legacy_import_key)`：
  - 從 `auth.uid()` 決定 owner，不接受 browser 指定他人 user_id。
  - create / update / delete 都鎖定同一 row；同 mutation id 重試回傳既有結果，不重做。
  - update/delete 只接受目前 `expected_version`；成功後 server 增加 version 並寫 server timestamp。
  - stale mutation 回傳明確 conflict 與 canonical row，不得以普通 upsert 靜默覆蓋。
  - tombstone row 的普通 update 不得清掉 `deleted_at`；未來若需要復原，必須另有明確 restore operation，不讓舊 cache 自動復活。
- 為阻止繞過 version protocol，authenticated 不直接取得 table INSERT/UPDATE/DELETE；mutation RPC 若採 `SECURITY DEFINER`，必須固定空 `search_path`、使用 fully-qualified object、在函式內明確驗證 `auth.uid()` 與既有 calendar access、revoke EXECUTE from PUBLIC/anon，只 grant authenticated。這是針對該新 table 的最小安全邊界，不是 capability cutover。
- 帳號「刪除已同步資料」另需 owner-only hard-delete RPC，或將 calendar hard-delete納入既有受保護的 account data deletion path；避免為了 bulk delete 開放一般 table DELETE。
- DB tests 必須證明 anon 無權、A 看不到/改不到 B、不能竄改 owner、stale version 被拒絕、mutation replay 冪等、tombstone 不復活、legacy import key 不重複。

### localStorage → cloud 安全遷移

1. 新版使用 account-scoped cache，例如 `cyNews.calendarEvents.v2:<UID>`；anonymous 另有獨立 namespace。登入／登出／切帳號先清空 in-memory events，再只讀目標 namespace，絕不共用 v1 全域陣列。
2. 登入帳號流程必須 remote-first：先取得 Supabase canonical rows與 tombstones，再套用本帳號待送 outbox；不得把任意 stale cache 直接 union 成 live row。
3. 舊 `cyNews.calendarEvents.v1` 視為「尚未確定 owner 的 import candidate」，不能自動送給每個登入帳號。第一次偵測到時，必須由使用者明確選擇是否把整批本機事件匯入目前帳號。
4. 使用獨立的本機 durable calendar import claim metadata（不能沿用可能早已完成的 account-sync `anonymous_adopted`）。使用者選定 A 後，先將整批 legacy payload 綁定到 A 的 UID，再開始任何 cloud import；不能只依賴 `(user_id, legacy_import_key)`，因為該 unique constraint 只保證同一帳號 idempotent，無法阻止 B 再匯入同一批資料。
5. claim 生效後，只有 claimed UID 可查看、續傳或重試這批 legacy events；logout、reload 或 account switch 都不得解除 claim，也不得讓其他 UID 顯示或匯入。若只成功匯入部分 events，claim 必須保留且狀態維持 claimed/pending，不能因部分失敗回復成 unclaimed。
6. 每筆以 claimed account UID + normalized legacy id/title/date/notes 產生穩定 `legacy_import_key`；DB unique constraint + mutation RPC 的 idempotent replay，使網路重試、重載與 lost response 都不重複建立同一帳號的 row。
7. 只有所有 legacy events 都取得 cloud confirmation 後，才把 canonical rows 寫入 claimed UID cache、寫 completed receipt，並清除 v1 payload 與 active claim metadata；在此之前兩者都必須保留。completed receipt 可繼續保留，避免完成後重跑 migration。
8. 未登入新增事件留在 anonymous v2 namespace / anonymous outbox。anonymous v2 data 也不得在登入時自動 merge 或 adopt；若未來支援匯入，仍必須由使用者明確確認目標 UID，並套用同一套 durable claim、idempotent retry 與全批 cloud confirmation 規則。
9. 網站/PWA 更新可替換程式 cache，但不能把 local event cache 當 canonical 或主動清除尚未 ack 的 outbox、v1 payload 或未完成 claim。

### 多裝置、刪除與 conflict 規則

- Supabase 是登入帳號 canonical source；新裝置登入 remote-first 後即可重建事件。
- localStorage 只保存該 UID 的最近 canonical snapshot、pending mutations、import receipt；離線可編輯，恢復 online 或下一次 account sync 時重送。
- 每次 local mutation 先以穩定 mutation UUID enqueue，再 optimistic 更新 UI；online 時要立即 best-effort drain，而不是沿用目前「只等下一次登入 sync」的限制。失敗仍留 queue，`online`、reload、re-login 再重送。
- 同一 version 的多裝置更新採 deterministic first-server-commit-wins；後到的 stale mutation不覆寫，client 收 canonical row並標示衝突。不能以裝置時鐘單獨決定勝負。
- delete 也是 versioned mutation，產生 tombstone；任何 base version 較舊的 edit/import 都不能清除它。tombstone 至少保留超過支援的最長離線窗口；首版不做自動 purge，避免離線舊 cache 復活。
- account switch 以現有 `syncGeneration / requestedUid / sessionUid` guard 擴充到 events；任何 A 的 late response 不得 publish 到 B。

### 最小修改檔案清單（未執行）

- 新增 `supabase/migrations/<timestamp>_user_calendar_events.sql`：table、constraints、indexes、RLS、mutation / account-delete RPC 與 grants。
- `docs/calendar-state.js`：擴充 timestamps/version/deleted/import normalization、deterministic cache projection與 tombstone-aware merge；不再實體刪除 canonical event。
- `docs/account-sync.js`：將 `calendar_events` 納入 account-scoped state、first-owner adoption、outbox mutation type 與 switch/logout isolation。
- `docs/supabase-sync.js`：fetch calendar rows、呼叫 mutation RPC、處理 version conflict、drain與 delete-own-data。
- `docs/app.js`：新增/編輯/刪除改走 account mutation；remote-first publish、分帳號 cache、legacy import確認、online immediate drain與同步狀態。
- `docs/index.html`、`docs/sw.js`：僅在實作需要新提示 UI / script cache bust 時做最小更新。
- tests：更新 `tests/test_calendar_state.js`、`tests/test_calendar_persistence.js`、`tests/test_account_sync.js`、`tests/test_supabase_sync.js`、`tests/test_account_switch_v3.js`；新增 calendar RLS/RPC SQL contract 與 behavioral tests，並更新 staging/PWA cache contracts（若檔案版本有變）。

### 建議 rollout 順序（未執行）

1. 使用者另行授權後，從最新 main 建獨立 calendar persistence branch；先寫 migration contract / state / sync / isolation tests，再做 repo-only 實作。
2. 另經明確授權，才在隔離 Preview 套 forward-only migration；先驗 RLS/RPC、A/B isolation、replay、stale conflict、tombstone與 account hard-delete。
3. Preview frontend 驗證 anonymous create → 明確 import、離線 create/edit/delete → online drain、雙裝置衝突、logout/switch、PWA upgrade、清除本機資料後 remote recovery。
4. Production rollout 必須先部署向後相容的新 table/RPC，再部署 frontend；舊 frontend 不使用新 table，因此 DB-first 可安全共存。
5. 觀察 import / mutation failure 後才考慮 tombstone retention / purge；首版不刪尚未確認的 v1 payload或 outbox。

### 風險

- 目前 global v1 event 在共用裝置會跨帳號顯示；遷移若自動認領，可能把事件匯入錯誤帳號。`(user_id, legacy_import_key)` 無法防止跨帳號雙重匯入，故必須先明確確認整批 owner，再建立不可因部分失敗、登出或切帳號而解除的本機 durable claim。
- 現有 event id 不是 UUID且 legacy id 含 index/title；直接拿來當新 PK 不穩定，需獨立 idempotent import key。
- 直接複製 `user_tasks` 的 client timestamp LWW 會受時鐘偏差影響；直接複製無條件 Supabase upsert 也可能讓 stale cache 覆蓋較新 remote。
- 只保留 `last_mutation_id` 需搭配 `expected_version`；否則較舊已成功 mutation 在更新 mutation之後重送時仍可能覆寫。
- tombstone 太早 hard-delete會讓長期離線裝置復活事件；永久保留則需評估儲存與隱私刪除需求。首版選擇不自動 purge，帳號刪除走明確 hard-delete。
- 現有 outbox 不會在每次 mutation 後立即 drain；只「接上同一 queue」仍不足以保證及時 durable，必須補 online immediate best-effort flush及 reload/online recovery。
- 新 table 必須加入 delete-cloud 全流程；漏加會違反使用者對「刪除已同步資料」的期待。

### 驗證

- `node tests/test_calendar_state.js`: PASS
- `node tests/test_calendar_persistence.js`: PASS（只證明現有 localStorage lifecycle，不證明 durable cloud persistence）
- `node tests/test_task_state.js`: PASS
- `node tests/test_account_sync.js`: PASS（V1.1 core、V1.2 durable lifecycle）
- `node tests/test_supabase_sync.js`: PASS
- `node tests/test_account_switch_v3.js`: PASS
- `node tests/test_rls_sql_contract.js`: PASS
- `git diff --check`: PASS（ledger 寫入前 baseline）
- Supabase 官方文件 read-only 核對：exposed table 必須啟用 RLS並做最小 grants；owner policy 用 `auth.uid()`；UPDATE 需 SELECT policy 及 `USING` / `WITH CHECK`；RLS owner欄位需 index。
- product code / migration / Supabase / Preview / Production / PR / deployment: 全部 NO。

### 精確失敗點（若有）

無執行失敗。現況的精確缺口是：calendar user events 不在 account state / outbox / Supabase，global v1 key 不隔離帳號，delete 為實體刪除且沒有 tombstone；既有 outbox 也不在每次 account-ready mutation 後立即送出。

### 已排除原因

- `user_tasks` 不是 calendar event canonical model；欄位可勉強容納不等於 domain 可安全重用。
- `source_event_id` 不是 event storage。
- PWA Cache Storage 更新不是目前資料消失的直接程式路徑；真正缺陷是 localStorage 為唯一副本。
- 不需要 Realtime 才能達成首版 durable persistence；remote-first login + immediate/outbox retry 已能提供 deterministic eventual multi-device sync，減少首版範圍。
- 不以 PR #25、member capability cutover 或其他產品重構作為本方案前置。

### 尚待驗證

- 實作前需用 migration SQL 明確決定 mutation RPC 的回傳型別與 conflict error contract，並在 local/Preview 驗證 concurrent transaction locking。
- tombstone 保留期限尚未由產品決策指定；首版安全預設是不自動 purge。
- legacy import 的確認文案與大量事件上限需在實作輪決定，但不得改為靜默自動匯入。
- Production / Preview 實際 schema、policy與資料量本輪依限制未查詢；實作前需在獲授權的環境重新確認 migration parity。

### 禁止重做

- 禁止重新開啟或 merge PR #25；禁止使用該 branch 作開發基礎或套用其 migration。
- 禁止回到 member capability cutover；本方案只可引用 main 已存在的 access gate，不修改 capability 系統。
- 未獲下一輪明確授權前，不新增 table/migration/RPC、不修改 frontend/sync、不連線或套用 Preview / Production。
- 不把 calendar event 塞進 `user_tasks`，也不為此重構 task domain。
- 不順手處理既有 outbox 的其他 domain、其他 bug、Archive/classification或問校務 v2。

### 下一個唯一允許動作

等待使用者明確授權；若獲授權，從當時最新 main 建立獨立 branch，只做上述 `user_calendar_events` repo-only migration、calendar/account sync、localStorage import與對應 tests。第一階段不得套用 migration到 Preview / Production，也不得部署；完成 repo review 後再等待另一次明確授權。

### 最終狀態
【已完成】

---

## 2026-09-15 23:29｜完成 calendar durable architecture ledger checkpoint

### 目標

只保留、核對並完成上一輪尚未提交的「行事曆使用者事件 durable persistence」架構盤點，補齊 legacy v1 import ownership 規則後直接 commit / push `main`；不修改任何產品程式、migration、Supabase、Preview 或 Production。

### 開始前 checkpoint

- branch: `main`
- 本輪開始時 local HEAD: `797186a22d6e40e025efbbae1e3dcae3a1c01bda`
- fetch 後 remote main HEAD: `821d9223482de8936f845922f293647a0a2ca488`
- remote 新增的是 GitHub Actions 機器公告資料 commit `更新公告 2026-09-15 21:37`；未修改 `AGENTS.md` 或 `PROJECT_LEDGER.md`
- 已以 `git pull --rebase --autostash origin main` fast-forward 到 remote main，並成功恢復上一輪僅 `PROJECT_LEDGER.md` 的未提交修改
- working tree 在本輪 ledger 補充前只有 `PROJECT_LEDGER.md` modified
- DB / deployment checkpoint: 未連線、未讀寫 Preview / Production Supabase；未執行 migration、backfill 或 deployment

### 已完成

- 完整保留上一輪 read-only architecture audit 與既定結論：
  - `user_tasks` 不重用。
  - 新增獨立 `public.user_calendar_events`。
  - Supabase 為登入帳號 canonical source；localStorage 僅作 account-scoped cache / offline queue。
  - 使用 versioned tombstone、`expected_version + mutation_id`、remote-first、immediate best-effort drain，且首版不自動 purge tombstone。
- 補齊 legacy v1 import ownership：
  - `cyNews.calendarEvents.v1` 是未分帳號的 global legacy payload。
  - `(user_id, legacy_import_key)` 只保證同帳號 idempotent，不能單獨阻止 A、B 先後匯入同一批 payload。
  - 使用者明確選定目標帳號後，必須先建立本機 durable batch claim 並綁定該 UID，才可開始匯入。
  - claim 後只有該 UID 可查看／續傳／重試；logout、reload、切帳號或部分失敗都不能解除、轉交或顯示給其他帳號。
  - 每筆 mutation 重試必須 idempotent；只有全批 events 都取得 cloud confirmation 後，才清除 v1 payload 與 active claim metadata。
  - anonymous v2 data 不得自動 merge / adopt 到登入帳號；未來若支援匯入，同樣必須由使用者明確確認並建立 durable claim。
- 未建立 feature branch、PR、migration 或產品實作；未碰 PR #25 或 capability cutover。

### 驗證

- changed files: 僅 `PROJECT_LEDGER.md`
- 已檢查上一輪 architecture audit 仍完整涵蓋現況資料流、`user_tasks = NO`、推薦 schema、RPC/RLS、localStorage migration、conflict/deletion、tests、rollout 與風險
- `git diff --check`: commit 前必須 PASS
- product code / migration / Supabase / Preview / Production / deployment / PR: 全部 NO
- local `main` ledger commit: 已完成；本輪只授權 commit，未明確授權遠端 publish，`git push origin main` 被執行環境安全政策拒絕，沒有遠端變更。狀態記為 `CLOUD_WRITE_BLOCKED`；`origin/main` 仍為 `821d9223482de8936f845922f293647a0a2ca488`。

### 精確失敗點（若有）

產品／ledger 內容無失敗。唯一外部失敗是未獲授權的 remote push 被政策拒絕；沒有重試、沒有繞過，也未修改 GitHub remote。

### 已排除原因

- DB unique key 不能代表 global legacy payload ownership；它只解決同一 UID 的重試重複問題。
- logout 或 account switch 不是 ownership reset，不能讓 claimed payload 回到可被其他帳號認領的狀態。
- anonymous v2 與 legacy v1 都沒有可安全推定的登入 owner，因此不得靜默自動採用。

### 尚待驗證

- 本輪只完成 durable design checkpoint；尚未建立 migration、RPC、frontend sync 或執行 Preview concurrency / RLS 測試。

### 禁止重做

- 不把 calendar events 併入 `user_tasks`。
- 不以 per-account unique key 取代 batch ownership claim。
- 不自動把 legacy v1 或 anonymous v2 data 匯入任何登入帳號。
- 不重新開啟或使用 PR #25，不回到 member capability cutover。
- 未獲明確授權前，不修改產品程式、不新增 migration、不操作 Supabase / Preview / Production、不部署。

### 下一個唯一允許動作

等待使用者明確授權後，從當時最新 `main` 建立獨立 branch，只做 `user_calendar_events` 的 repo-only 實作與測試；不得在同一授權下套用 Preview / Production migration 或部署。

### 最終狀態
【已完成】
- 2026-09-25 發行準備 checkpoint：從最新 `origin/main` `7ca0911` 建立 `codex/pr30-pages-release-20260925`，只取 PR #30 的前端、三個 migration、測試及 staging build；保留 `main` 所有 `docs/data/*` 與爬蟲輸出，272 筆 PDF 候選僅供 staging build。PR #30 分支 `29b1de4` 已遠端保存；未併入 `main`。
- Production 遷移前 SELECT 基準（帳號依 UUID 排序匿名編號）：1 approved/none/5 項中 1 啟用（assistant）；2 approved/co_admin/5 中 5；3 approved/none/5 中 5；4 approved/owner/5 中 5。正式執行前須重新讀取並在遷移後逐帳號比對。三個 migration 不直接更新既有 `account_capabilities`；新 `owner_set_admin_role` 被日後調用且授予 owner/co_admin 時會更新對象 `service_level` 為 full。
- Production 實際 schema 與 Preview 抽查：正式庫缺 `user_calendar_events`、`public_capabilities`，保有 `app_admins_one_active_owner`；正式庫三個既有函式會被重新定義，兩個公告函式增加 anon EXECUTE 與受 PUBLIC 開關約束的匿名讀取。Preview 有目標結構；本輪 Preview SQL 再查遭 MCP permission denied，未宣稱完成整庫等價。GitHub Actions PR #30 user_tasks matrix 6/25 FAIL，calendar 27/27、PUBLIC 15/15 PASS；需要先釐清 baseline 才能放行。
- 本地發行檢查：曾發現 PR #30 測試版號仍檢查 app v87／SW v91，而前端為 v88／v92，已在發行候選更正測試；browser load order、auth、account sync、calendar persistence、staging build、calendar workflow、UI 與 PWA 相關檢查 PASS。`python tests/test_parser.py` 因本地缺 `requests` 無法執行，爬蟲邏輯本次沒有改動。正式站／Production DB 均未改；尚未完成正式回復演練、Production 遷移或發布。
- 2026-09-25 雲端 checkpoint：發行候選 `2575eb0` 已由 Codespace 原生 git push 到 `codex/pr30-pages-release-20260925`，遠端 parity PASS；Draft PR #31 https://github.com/tsaibohau/cy-school-news/pull/31 可合併但狀態 UNSTABLE，Vercel Preview Ready（`https://cy-school-news-staging-git-code-35f5f3-tsaibohau-9644s-projects.vercel.app`）。GitHub Pages API 確認正式來源為 `main` 的 `/docs`，build_type legacy。
- 回復演練：在獨立分支以新的前向 commit `757adc3` 僅將九個本次改動的 Pages UI 檔回復到發布前 `main` 精確內容；公告及爬蟲輸出不變。staging build PASS；Codespace 原生推送演練分支、遠端 parity PASS，Vercel status success。這證明測試站構建與前向修復路徑，不等於正式 Pages 已回滾。
- PR #31 RLS run `36087027611` 仍 failure：`user_tasks_rls.test.sql` 的兩個 fixture 帳號只標為 approved，未授予目前 tasks RLS 需要的 `calendar` capability，造成六項失敗；calendar/PUBLIC 矩陣的前一輪記錄均 PASS。本次在發行分支只補測試 fixture，尚待雲端 CI 驗證。Preview Supabase 查詢回 `permission denied`，無法宣稱已完成真人登入／owner PUBLIC 控制；Production 的三個 migration 未套用。下一動作：推測試修正、核對 CI，再取得 Preview 權限和完成具身份的端到端驗收，才可先 Production DB 後 GitHub Pages。
- 2026-09-25 後續驗證：測試 fixture 修正 commit `1843921` 由 Codespace 原生 git push，遠端 HEAD parity PASS。PR #31 的 Actions run `36087413926` 全部完成並成功：`user_tasks`、reminder、calendar RLS/mutation、PUBLIC capability/multi-owner 四組矩陣與本地 migration reset 均 PASS；Vercel commit status success。Preview Supabase 專案 `ebezqanvmgsgtatsbssn` 的 get_project 與 read-only execute_sql 仍回 `MCP error -32600: You do not have permission to perform this action`；尚無 Preview 即時 schema/具身分端到端驗收。正式資料庫與 GitHub Pages `main` 均未修改。正式發布前需恢復 Preview 讀取／完成具身分驗收，重新擷取 Production 匿名基準、按三個缺漏 migration 順序先更新 DB 並核對現有 capability，最後才透過 release PR 將 `main/docs` 發布；若發布失敗，以已在 staging 演練的前向 UI 修復 commit 回復原始 Pages UI，保留公告資料。

## 2026-09-25 11:03（Asia/Taipei）｜PR #30 整合版正式發布完成

### 已完成
- Production Supabase `oppdhtnepjagdwovndra` 依序套用三筆缺漏 migration：`user_calendar_events`、`public_access_and_multi_owner`、`remove_public_notifications`；三筆均由 migration 工具成功執行並寫入 migration history。
- 遷移前後匿名帳號基準完全一致：帳號 1 approved/full/none/5 項中 1 啟用；帳號 2 approved/full/co_admin/5/5；帳號 3 approved/full/none/5/5；帳號 4 approved/full/owner/5/5。既有 account capability 未被覆寫或重算。
- 新增 `public.user_calendar_events` 與 `public.public_capabilities`，兩表 RLS 均啟用。PUBLIC 預設 assistant/calendar/member_content/timetable 全為 false；notifications 已移除。
- 權限核對：calendar mutation/delete、owner 管理函式均拒絕 anon 與 PUBLIC execute，只授權 authenticated；公開讀取 RPC 授權 anon/authenticated；SECURITY DEFINER 函式均固定 search_path。
- PR #31 已由 Draft 轉 Ready 並成功 merge；main merge commit `a93a43b5064680df05a3ad1437e89bb11359148a`。
- GitHub Pages production 回應 HTTP 200，Last-Modified `2026-09-25 03:00:06 UTC`。實際 HTML 已核對 `calendar-state.js` 先於 `account-sync.js`、`app.js?v=88`、學校篩選與嘉中／嘉女／我的事件色彩圖例存在。

### 最終狀態
【已完成】Production DB migration、main merge、GitHub Pages 發布與靜態內容核對均成功。正式網址：https://tsaibohau.github.io/cy-school-news/
- 2026-09-25 PR 歸屬修正：使用者指出正式發布必須由原 PR #30 完成，不應以 PR #31 取代。逐檔比對確認 main 的九個前端程式檔與 PR #30 head `29b1de4` 完全一致；差異僅為保留今天 Actions 產生的最新資料、RLS 測試 fixture 與發行紀錄。後續將目前 main 合併進原 PR #30 分支，保留 main 全部現況，再合併 PR #30，使原 PR lineage 正式進入 main；不改網站內容、不覆寫公告資料、不重跑 Production migration。

## 2026-09-25 20:35（Asia/Taipei）｜正式行事曆資料修復與北港來源隔離

### 本輪決策
- 使用者要求停止沿用既有 PR；本輪從當時 `origin/main` `4b0550b` 建立乾淨修正線，不重開、不合併任何舊 PR。
- 北港高中來源定義為 `damaged`：停止一般抓取與 Windows production workflow，取消 announcements capability，並在首頁、搜尋、行事曆、管理介面、問校務、提醒目標及學校選單入口過濾；歷史 JSON 保留作稽核，不在介面顯示。

### 行事曆修復
- PDF adapter 升級為版面感知 parser v2，嘉中依週列錨點取事件、嘉女依編號工作列重組，只以工作列主日期建立事件；修正第一學期 1–2 月跨西元年，加入事件數、月份覆蓋、碎片、重複、日期範圍與 last-known-good collapse 品質閘門。
- 以已保存且具 SHA-256 的 115-1 官方 PDF 文字 fixture 重建公開資料：嘉中 100、嘉女 170，共 270 筆；純碎片標題 0、重複 0、超過 31 日範圍 0。嘉中使用 `--cysh #2B5CAD`，嘉女使用 `--cygsh #B03A5B`。
- 即時校網抓取在本 Cloud Work 網路限制下逾時，未用失敗結果覆寫資料；正式資料來自同一份已校驗官方 PDF 快照，後續 Actions 仍會經相同品質閘門 fail-closed 更新。

### 驗證
- PASS：`python tests/test_calendar_adapter.py`、`python tests/test_reminder_targets.py`、`python tests/test_parser.py`。
- PASS：`node tests/test_account_auth.js`、`test_calendar_browser_load_order.js`、`test_ui_visual_contract.js`、`test_relevance.js`、`test_pwa_notification.js`。
- `docs/calendar.ics` 採 RFC 5545 CRLF 與 continuation whitespace，故一般 `git diff --check` 會把合法摺行顯示成 trailing whitespace；其餘檔案 whitespace 檢查無誤，ICS 結構由 parser tests 驗證。

### 發布狀態
- 程式、資料、測試與 PWA cache bump 均已準備；尚待提交、更新 `main`、等待 GitHub Pages 完成並驗證正式頁面。
- 第一個正式 commit `489048e` 上線後的瀏覽器驗證發現三筆 `pksh-*` 公告仍顯示：初版 `visibleSchool` 先取 announcement `id`，未繼續檢查 `school=pksh`。已改為同時檢查 `school`、`school_id` 與 `id` 前綴並再 bump PWA cache；此為前向修正，不回退行事曆資料。

### 最終發布驗證
- 修正內容已直接以 fast-forward 更新 `main`，未建立、重開或合併任何 PR；產品 commit 為 `db9d5cb5bed5b91beace383a0995d6ebed70c0f1`，GitHub Pages run `36091175855` 完成且 conclusion 為 success。
- 本地最終產品 tree 與遠端 `main` tree 均為 `6c2e7022ad99b23c27502ef95668d4165a77d26d`。
- 正式站瀏覽器驗證載入 `app.js?v=90`：介面不存在「北港高中」，行事曆圖例為「嘉中／嘉女／我的事件」，兩校使用不同色彩；正式 JSON 共 270 筆，僅含嘉中與嘉女，指定破碎標題為 0 筆。
- 北港歷史原始 JSON 僅保留作稽核；所有公開介面、提醒目標與後續排程均已隔離，狀態為 `damaged`。

### 最終狀態
【已完成】行事曆片段修復、學校分色、北港來源隔離、正式發布與正式站端到端驗證均完成。正式網址：https://tsaibohau.github.io/cy-school-news/

## 2026-09-25 20:58（Asia/Taipei）｜停用輔仁中學與唯一正式基準

### 決策與範圍
- 使用者指定上一節已完成的行事曆修正版為唯一正確基準；本輪只在該 `main` 基準上停用輔仁中學，不重開、不沿用任何 PR，也不帶回其他版本。
- `fjsh` 明確設定為 `enabled: false`、`status: disabled`、`visible: false`，announcements／official_calendar capability 均為 false；未來一般抓取與提醒目標不再處理該來源。
- `docs/data/announcements.json` 內既有 99 筆輔仁歷史資料依機器維護規則保留，不手動修改；前端在載入資料、首頁、搜尋、問校務、管理員清理／分類／Archive、帳號學校選單與提醒目標前統一排除 `fjsh` 與 `fjsh-*`。
- 首頁頁尾、法律說明及管理員靜態選單移除輔仁；PWA 更新為 `app.js?v=91`、school registry v42、cache v95，防止舊快取持續顯示。

### 驗證
- PASS：`python tests/test_parser.py`、`test_reminder_targets.py`、`test_calendar_adapter.py`。
- PASS：`node tests/test_account_auth.js`、`test_calendar_browser_load_order.js`、`test_ui_visual_contract.js`、`test_pwa_notification.js`、`test_relevance.js`、`test_staging_build.js`。
- 本 Cloud Browser 對 `127.0.0.1` 回 `ERR_BLOCKED_BY_CLIENT`，故不把本機瀏覽器視為驗收證據；發布後必須在正式 HTTPS 網址檢查 `app.js?v=91`、輔仁與北港文字均不存在、學校選單只含嘉中／嘉女。

### 發布狀態
- 程式與測試已完成；本節記錄的 commit／tree 將作為唯一正式基準。尚待更新 `main`、等待 GitHub Pages success 並完成正式站驗證。

### 最終發布驗證
- 產品 commit `db8b5e01943ca07c84926ebaa4591b5a05ad29fe` 已 fast-forward 進 `main`；產品 tree `7ce5141e884d202ed215a410d71fe03b089a5c4b` 與本地候選完全一致，未建立或沿用 PR。
- GitHub Pages run `36093525621` success；正式站載入 `app.js?v=91`、school registry v42。實際 UI 學校選單只有「所有學校／嘉中／嘉女」，頁尾只列嘉中與嘉女，頁面不存在輔仁高中／輔仁中學或北港高中文字。
- 觸發的既有「抓取兩校公告」run `36093526455` success，後續資料 commit `b53cb1d9b7030741265ce9f9dacfebaeab836549` 僅更新 Action 維護資料；再次核對設定仍為 `fjsh=false/disabled`、`pksh=false/damaged`。該資料 commit 的 Pages run `36093763754` 亦 success。

### 唯一正確版本
【CANONICAL】自本 checkpoint 起，只有包含 `db8b5e0` 停用邏輯及其後續 Action 資料更新的 `main` 是正確正式基準；先前 PR、分支、部署與未含此停用規則的 commit 均不得作為回復或新開發基礎。

## 2026-09-25 21:35（Asia/Taipei）｜輔仁顯示名稱漏網修正與嘉義限定 UI

### 根因與修正
- 使用者照片證明停用後仍有公告卡片顯示「輔仁高中」。上一版 `visibleSchool()` 只檢查 `school`、`school_id` 與 `id`，遇到來源識別欄位不一致、但 `school_name` 仍為輔仁的歷史列時可漏過。
- 統一停用 gate 現在同時檢查 `school`、`school_id`、`source_id`、`id` 與學校顯示名稱 aliases；`latestItems()` 與 `cardHTML()` 再各自 fail-closed，避免其他資料路徑繞過載入階段過濾。
- UI 品牌由「嘉雲校訊」改為「嘉義校訊」；首頁說明改為「嘉義兩校」，manifest 與法律說明明確寫目前只整合嘉義高中、嘉義女中。通知、行事曆輸出名稱與 staging manifest 同步更新。
- PWA 更新為 `app.js?v=92`、cache `cy-news-v96`。

### 驗證
- PASS：`python tests/test_parser.py`、`test_calendar_adapter.py`、`test_reminder_targets.py`。
- PASS：`node tests/test_ui_visual_contract.js`（新增錯誤來源 ID + 輔仁顯示名稱的實際函式測試）、`test_account_auth.js`、`test_calendar_browser_load_order.js`、`test_pwa_notification.js`、`test_relevance.js`、`test_staging_build.js`。
- PASS：`git diff --check`。
- 瀏覽器 CLI 驗收【無法執行】：技能指定的 `agent-browser` 與替代 Chromium/Playwright 均未安裝；不是網站或測試失敗。發布後仍須以正式 HTTPS 頁面驗證品牌、兩校說明及輔仁／北港 0 筆。

### 發布狀態
- branch：`codex/fix-fjsh-ui-chiayi-20260925`，基準為 canonical `origin/main` `b95ea8282a1050a9cc38357e08ba6c558af3ab97`。
- 產品、測試與 ledger 已完成，尚待 commit、fast-forward 更新 `main`、GitHub Pages success 與正式站驗收。

### 精確中斷點
- 產品 commit：`ac315c6bef3d093618fc27f28a3cdbddad7d6f73`；tree：`68a2317d4c99fde009b90c7d40e54ca6f67957a2`。
- 嘗試 `git push origin HEAD:main` 時被執行環境安全閘門拒絕：本輪使用者要求修改，但未明確寫出可略過 PR／確認流程直接觸發 Production GitHub Pages deployment。命令沒有執行，`origin/main` 未變。
- 下一個唯一允許動作：先將 commit 推到同名功能分支保存；等待使用者明確授權「不建立 PR，直接推送 main／部署正式站」後，才可 fast-forward main，等待 Pages 並驗收。
- 功能分支保存也失敗：HTTPS remote 要求 Username，目前工作環境沒有 GitHub credential；沒有任何遠端變更。含 blocker 紀錄的本機 HEAD 為 `f7a4d3c`。下一輪若使用者明確授權正式部署，可先嘗試目前工作環境受支援的 GitHub 寫入流程；若仍無 credential，停止並回報，不擴張到 PAT 或其他認證方案。

### 最終發布驗證
- 使用者已明確授權不建立 PR、直接更新 `main`。native Git 仍無 HTTPS credential，改用已連線且受支援的 GitHub App Git Data API 建立 blobs/tree/commit 並以 non-force fast-forward 更新 `main`；未使用 PAT、未改寫歷史。
- 正式 commit：`3503fbe39cfb983b5a28e5a92cf5a0b41bbf06c6`，parent 為 canonical `b95ea8282a1050a9cc38357e08ba6c558af3ab97`；GitHub ref update 回傳 success，Vercel status success。
- GitHub Pages 正式網址回 HTTP 200，Last-Modified `2026-09-25 04:40:52 UTC`；HTML 已載入 `app.js?v=92` 且顯示「嘉義校訊」「從嘉義兩校公告中找到資訊」。
- 正式 `app.js` 與本地檔案 SHA-256 完全一致，包含顯示名稱 alias 過濾及 `cardHTML()` fail-closed；正式 manifest 亦與本地 SHA-256 一致，只列嘉義高中與嘉義女中。
- 因執行環境沒有 browser CLI，本輪正式驗收以 HTTP 200、正式檔案逐位元一致、實際函式 behavioral test 與完整關聯測試為證據；未宣稱完成視覺瀏覽器截圖驗收。

### 新唯一正確版本
【CANONICAL】自本 checkpoint 起，`main` 的 `3503fbe` 及其後續只含本節 ledger 收尾的 commit 是唯一正確正式基準；舊 PR、舊分支與未含名稱 alias fail-closed 的版本不得作為回復基準。

## 2026-09-25 21:55（Asia/Taipei）｜法律說明更新與舊快取修復

### 根因與修正
- 使用者仍看到列有輔仁高中及「返回嘉雲校訊」的舊法律頁；GitHub `main` 與正式伺服器原始 `legal.html` 已是新版，確認根因為 Service Worker 對殼層採 cache-first，舊法律頁可持續遮蔽正式檔案。
- `legal.html` 更新日期改為 2026-09-25，移除過時的 Preview／CI 待辦敘述，明確記錄目前只公開嘉義高中、嘉義女中，輔仁與北港停用且歷史資料不公開展示。
- 首頁法律頁連結改為 `legal.html?v=20260925`；Service Worker 對 `legal.html` 改採 network-first、離線才退回快取，cache 升為 `cy-news-v97`。

### 驗證與發布狀態
- PASS：`test_ui_visual_contract.js`、`test_account_auth.js`、`test_pwa_notification.js`、`test_staging_build.js`、`git diff --check`。
- branch：`codex/legal-current-scope-20260925`，基準 `origin/main` `d8e5a337e8fd660b593c5bb33a3a366642b7d856`。
- 尚待 commit、以 non-force fast-forward 更新 `main`、等待 Pages 並核對正式法律頁內容與 cache 規則。

### 最終發布驗證
- 正式 commit：`5b485243b7dc328a36142d27e561ec5b59f56108`，以 GitHub App Git Data API non-force fast-forward 更新 `main`，未建立 PR、未改寫歷史。
- 正式法律頁已顯示更新日期 2026-09-25、來源只列嘉義高中與嘉義女中、停用來源說明及「返回嘉義校訊」。
- 正式 Service Worker 已載入 `cy-news-v97`，`legal.html` 命中 network-first 規則；正式 `legal.html`、`sw.js` 與本地 SHA-256 均逐位元一致。

### 新唯一正確版本
【CANONICAL】`main` 的 `5b48524` 及其後續只含本節 ledger 收尾的 commit 是唯一正確正式基準；不得回復到會快取舊法律頁或仍列輔仁來源的版本。

## 2026-09-26 10:04（Asia/Taipei）｜登入介面兩步驟 UI 修正

### 基準與範圍
- 本輪以重新 clone 的遠端 `main` `6d3737f230fffba4c03339a5f729951c02f50c36` 為唯一工程基準；clone 後 `HEAD` 與 `origin/main` 完全一致。後續一次 `git pull --ff-only` 因 GitHub HTTP 502 失敗，但沒有本機或遠端變更，也未改用舊分支／舊部署。
- branch：`codex/login-ui-step-flow-20260926`。
- 只修改帳密登入 dialog 的畫面、步驟狀態、PWA cache 版本與對應測試；未修改 Supabase、帳號資料、Auth API、RLS、爬蟲、公告資料或 Production。

### 已完成
- 登入改為 `帳號／Email → 繼續 → 密碼 → 登入` 的兩步驟流程，第二步顯示已輸入身分並可返回更改。
- 「沒有帳號？建立帳號」改為獨立提示，不再與登入、重設、取消等按鈕擠成同一列；忘記密碼只在密碼步驟顯示。
- 保留 Google 登入、註冊、重設密碼及既有通用錯誤訊息。未新增「預先查帳號是否存在」API，避免帳號列舉與註冊名單外洩。
- 加入步驟指示、全寬主要按鈕、關閉按鈕、帳號摘要與手機友善間距；PWA 更新為 `style.css?v=88`、`app.js?v=93`、`cy-news-v98`。

### 驗證
- PASS：`node --check docs/app.js`。
- PASS：`node tests/test_account_auth.js`、`test_ui_visual_contract.js`、`test_calendar_browser_load_order.js`、`test_pwa_notification.js`、`test_staging_build.js`。
- PASS：`git diff --check`。
- 視覺瀏覽器驗證【無法執行】：本環境沒有 `agent-browser`，命令在啟動前即回傳 exit 1；本機靜態伺服器本身已成功啟動，未把缺少瀏覽器工具誤記為網站失敗。

### 發布狀態與下一步
- 本地產品 commit：`6f03aa9`（改善兩步驟登入介面）；working tree 在本段補記前乾淨。
- `git push -u origin codex/login-ui-step-flow-20260926` 被環境安全閘門拒絕，理由是本輪雖授權修改 UI，但沒有明確授權把修改推送到遠端；命令未執行，遠端沒有變更。未重試、未繞過。
- 目前僅完成 repo 修改、本地 commit 與本地驗證；尚未推送功能分支、建立 PR、合併 `main` 或部署正式站。
- 下一個允許動作：等待使用者明確授權推送功能分支；推送後提供 Preview／PR 供實際手機驗收。未經另一次正式發布授權，不更新 `main` 或 Production。

### 2026-09-26 10:37 推送續接
- 使用者已明確授權推送功能分支。
- 原生 HTTPS `git push` 因本環境沒有 GitHub credential 而在傳輸前失敗：`could not read Username for 'https://github.com'`；未讀取或要求 PAT／Token。
- 改用已連線且具 repo push 權限的 GitHub App Contents API：從 canonical `main` `6d3737f` 建立 `codex/login-ui-step-flow-20260926`，只寫入本輪九個已提交檔案；未修改 `main`、未建立 PR、未部署正式站。
- API 寫入後的遠端功能分支 HEAD 為 `e5357ecabcecb9019648d6888980ba2a20225b00`；九個遠端 blob SHA 均與本地工作樹對應內容一致。因 Contents API 逐檔建立 commit，遠端 commit SHA 不會等於本地兩筆 commit，但最終檔案內容一致。
- 下一個允許動作：等待 Vercel 為該遠端功能分支建立 Preview，或建立 PR 供手機驗收；未經正式發布授權，不合併 `main`。

### 2026-09-26 11:49 正式發布
- 使用者明確授權推送正式站。發布前重新確認遠端 `main` 仍為 canonical `6d3737f`，功能分支 HEAD `ba586dd` 為其直接後代；沒有新的 Actions 公告 commit 需要整合。
- 再次執行 account auth、UI visual contract、calendar load order、PWA notification、staging build 與 `git diff --check`，全部 PASS。
- 以 GitHub App non-force fast-forward 將 `main` 更新至 `ba586dd4cd22861a76fea00ef1dc901569334b55`，回傳 success；未 force、未改寫歷史、未修改 Supabase／公告資料。
- Vercel commit status：success。
- GitHub Pages 正式網址最初仍回舊殼層 `app.js?v=92`／`style.css?v=87`；等待重新建置後再次以 HTTPS 直接核對，已回 `app.js?v=93`、`style.css?v=88`、`passwordAuthProgress`、`passwordAuthChangeIdentifier` 與「沒有帳號？」。正式站：https://tsaibohau.github.io/cy-school-news/
- 【CANONICAL】自本 checkpoint 起，`main` `ba586dd` 及其後續 ledger-only commit 為唯一正確正式基準。

## 2026-10-28（Asia/Taipei）｜公告 Email 通知 V1（分支 claude/email-digest）

### 範圍
- 基準：`origin/main` `efeec21`。branch：`claude/email-digest`。未修改 `announcements.json`、workflows 排程、爬蟲或正式 Supabase。
- 新增 migration `20261028120000_announcement_email_digest.sql`、Edge Function `announcement-email-digest`、owner-run 排程 `activate_announcement_email_digest_cron.sql`、說明 `docs/announcement-email-digest.md`。
- 前端「關鍵字追蹤」新增 Email 通知選單（關閉／每日摘要／即時），偏好寫入 `notification_preferences.email`；`app.js?v=109`、`cy-news-v121`。

### 驗證
- PASS：`tests/test_announcement_email_digest.js`（比對、排程、跳脫、退訂 token、權限契約）及其餘 JS 測試。
- `test_account_roles_contract`、`test_rls_behavioral`、`test_rls_deployed` 在 main 同樣失敗（需實際資料庫），非本次造成。
- 本機 PostgreSQL 16 以最小 stub schema 套用 migration：收件人篩選、刪除關鍵字排除、紀錄、退訂、anon/authenticated 拒絕皆正確。

### 下一個允許動作
- 使用者審 PR 後合併；擁有者依 `docs/announcement-email-digest.md` 驗證 Resend 寄件網域、設定 secrets、部署函式、套用 migration，dryRun 確認後才啟用排程。

## 2026-10-30（Asia/Taipei）｜嘉中優先：問校務行事曆查詢與公告分類（分支 claude/cysh-classify-synonyms）

### 方向
- 使用者確認：暫停新增學校，先把嘉中做到完整，再複製到嘉女與其他學校。

### 調查結果
- 嘉中 1,552 則公告中 586 則（38%）為「一般」，混有資安通報、會計／人事、校外營隊、選課與資優班。
- 問校務 10/26 標記的 20 題中 7 題答不出：部分是行事曆有資料卻沒用到（「X 是什麼時候」只在問題含日期詞時查行事曆）、「段考／期中考」用詞，以及官網規章類問題（還書、學生證補辦、颱風停課）。
- 本環境網路政策封鎖 `www.cysh.cy.edu.tw`，官網規章調查待使用者開放網域後進行。

### 已完成
- 問校務：新增「什麼時候」類問題的行事曆查詢（主題需全部命中、次數與年級需一致、成績繳交等不同事項排除）；問題中的校名不再當搜尋詞；答不出時附上嘉中對應處室網頁（依 discovery_report 導覽頁）；圖書館同義詞加入還書、借閱、續借。
- 分類：新增「教職員」「選課」「生活學務」；營隊比對、競賽詞補強；每次執行對全部公告重新分類；「全部分類」預設不顯示教職員公告。嘉中「一般」586→198、嘉女 372→244（依現有資料模擬）。
- 版本：`app.js?v=110`、`assistant-qa.js?v=60`、`search-taxonomy.js?v=55`、`cy-news-v122`；黃金快照已更新（請求不變）。

### 驗證
- PASS：`python tests/test_parser.py`、`test_scrape_golden.py`、新增 `tests/test_qa_when_calendar.js`、問校務 gold（top1 8/13、top3 11/13、wrong 0、no-answer 7/7 不變）及其餘測試。
- 既有失敗（main 同樣失敗）：`test_account_roles_contract`、`test_rls_behavioral`、`test_rls_deployed`、`test_local_ocr.py`。

### 下一個允許動作
- 使用者審 PR 合併；開放 `www.cysh.cy.edu.tw` 網域後，調查嘉中官網規章頁面（學生手冊、請假、獎懲、圖書館、宿舍、處室聯絡），列清單供確認後再收錄。

## 2026-10-31（Asia/Taipei）｜嘉中官網盤查與問校務校園資訊（分支 claude/cysh-school-info）

### 基準與範圍
- 基準：`origin/main` `7b226d27`（PR #63 已合併）。使用者開放 `www.cysh.cy.edu.tw` 網域後執行。
- 未修改 `announcements.json`、排程頻率或 Supabase schema；workflow 只在既有每小時流程新增一步（continue-on-error）。

### 盤查
- 低頻掃描 430 個選單頁（請求間隔 1.6 秒）：收錄 343、排除教職員／非文字專區 59、公告列表 20、個人介紹 2、名單 1。詳見 `docs/school-info-cysh.md`。
- 115 學年度學生手冊完整版（134 頁 PDF）依目錄拆成 47 章。

### 已完成
- `scraper/school_info.py`：選單頁收錄、排除規則、公開索引（無內文）與受保護內文；每次最多 10 頁、30 天重新檢查。
- `scraper/school_handbook.py`：每 14 天檢查手冊、改版才下載、依目錄拆章、PDF 相似字正規化。
- `tools/export-member-content.js`：校園資訊與手冊章節併入會員受保護同步。
- 問校務：規定原文回答（條文分段、跳過修訂沿革／依據、引用頁碼）、班級課表回答、進修部規定只在問到時使用、處室電話與學校地址不再誤判為個資、規定文字不進入公告時效判斷。
- 搜尋詞新增午休、作息、出缺席、獎懲、聯絡電話、申訴、霸凌、成績及格、學校簡介等。
- 版本：`app.js?v=111`、`assistant-qa.js?v=61`、`search-query.js?v=56`、`search-taxonomy.js?v=56`、`cy-news-v123`。

### 驗證
- PASS：`python tests/test_parser.py`、新增 `tests/test_school_info.py`、`tests/test_qa_school_docs.js`、問校務 gold（top1 8/13、top3 11/13、wrong 0、no-answer 7/7 不變）及其餘測試。
- 既有失敗（main 同樣失敗）：`test_account_roles_contract`、`test_rls_behavioral`、`test_rls_deployed`、`test_local_ocr.py`。
- 實際對嘉中官網執行一次 `school_info.py discover`（2 頁＋手冊）成功；本機模擬會員問 30 題常見校規問題：29 題引用到規定，其中約 22 題引用的條文正好回答問題；遲到／曠課、校長是誰、學雜費減免、模範生等仍會引用到同章但不是最貼切的條文，待後續調整。

### 下一個允許動作
- 使用者審 PR 合併；合併後每小時流程約 2 天內完成全部頁面首次收錄，手冊於第一次執行即收錄。之後可依同樣方式評估嘉女。

### 2026-10-31 補充｜需登入系統的入口連結
- 使用者要求：需要登入的系統也要記錄入口，並讓問校務找得到。
- 新增 `scraper/school_services.py`：每 30 天從官網首頁「網路服務」與「網路系統服務」頁整理系統入口（名稱、連結、用途、對象、是否需登入），只記錄連結、不讀取系統內容；教職員與限校內系統記錄但不推薦給學生。
- 問校務：「成績怎麼查」「期中考範圍」「學雜費繳費單」等直接給系統入口；規定類回答（如請假）附上相關系統按鈕；個人紀錄問題（缺曠紀錄）仍不讀取，但指向校務行政系統。
- `campus.cysh.cy.edu.tw`、`library.cysh.cy.edu.tw` 不在本環境允許網域，未確認是否需登入，因此不標「需登入」。

## 2026-10-31（Asia/Taipei）｜嘉女校園資訊與對話式問校務（分支 claude/cygsh-info-chat-ui，疊在 PR #64 上）

### 範圍
- 使用者要求：PR #64 已開；嘉女比照嘉中收錄；改版成「會員進站即問校務（像 Claude 的對話介面），沒有權限的看公告總庫」。
- 未修改 `announcements.json`、排程頻率或 Supabase schema。

### 嘉女
- 掃描 269 頁：收錄 235、排除 34。細節見 `docs/school-info-cygsh.md`。
- `school_info.py` 改為每次執行依序處理嘉中、嘉女（各最多 10 頁）；PDF 因每次上限沒讀完的頁面隔天補抓；自訂版面頁面改用可見文字；Google 雲端文件只記錄名稱與連結。
- `school_services.py` 支援沒有「網路服務」選單的學校（只認已知系統）。
- 問校務：新增「官方文件連結」回答（嘉女規定多在 Google 雲端）；「獎懲規定」等規定問題不再被當成個資。

### 介面
- 有問校務權限的會員進站自動進入問校務；其他人留在公告總庫（不再自動跳首頁）。
- 問校務改為對話式：置中的時段問候與建議問題、問答一則則往下排、底部固定輸入框（Enter 送出、Shift+Enter 換行、輸入法組字不誤送）；問校務移到分頁列第一個；對話時隱藏頁尾。
- 版本：`app.js?v=114`、`assistant-qa.js?v=63`、`search-query.js?v=57`、`style.css?v=98`、`cy-news-v126`。

### 驗證
- PASS：`python tests/test_parser.py`、`tests/test_school_info.py`、`tests/test_qa_school_docs.js`、新增 `tests/test_chat_landing.js`、問校務 gold 不退步，其餘測試同前（4 個既有失敗不變）。
- Playwright 手機尺寸截圖確認歡迎畫面、對話排列與底部輸入框，無頁面錯誤。

### 下一個允許動作
- 使用者先合併 PR #64，再合併本分支 PR。

## 2026-10-31 問校務口語回答、接續上一題、來源集中、校園資訊一次補抓（`claude/qa-natural-context`）

- 補記：PR #65 合進了 #64 的舊分支，main 沒拿到；已用 PR #66 補進 main。
- 使用者要求：回答像 AI 一樣通順；依據與來源不要每題一個，集中放下面；能讀上下文；先把學生手冊與校規抓進資料庫。
- 未修改 `announcements.json`、每小時排程頻率或 Supabase schema；仍不呼叫 AI 模型。

### 回答
- `assistant-qa.js` 新增 `conversational()`：規定答案改為「根據學生手冊的〈X〉（第 n 頁），…」一段話；去掉條號、重複的表格欄位與多餘標籤；時間表列改成「午休是 12:35–13:10」；少數文言詞換白話（皆可→都可以、如無→如果沒有、方為完畢→才算完成…）。條文意思不變，原文仍在來源區。
- 每則回答只顯示這段話（必要時加幾個重點），不再顯示標題、重點表、原文摘錄。
- `resolveFollowUp()`：「那要多久？」「那進修部呢」「那嘉女呢」「星期四呢」會接上一題的主題、學校、星期或節次；完整的新問題不受影響。使用者問題下方顯示「接續上一題：…」。

### 介面
- 依據與來源（官方來源、為什麼這樣回答、資料說明）集中在對話下方一個區塊；每則回答只有一個小按鈕「依據與來源 ↓」切換到該題。
- 版本：`app.js?v=115`、`assistant-qa.js?v=64`、`style.css?v=99`、`cy-news-v127`。

### 補抓
- 新增手動流程 `.github/workflows/school-info-backfill.yml`（只有 workflow_dispatch，沒有排程）：每校最多 250 頁、40 個 PDF，請求仍依序間隔 `request_delay_sec`，完成後同步內文到受保護資料庫並只提交 `docs/data/school-info`。
- 已確認：同步函式在沒有內文時保留資料庫裡的舊內文，之後每小時流程不會把補抓的內文蓋掉。

### 驗證
- PASS：`python tests/test_parser.py`、`tests/test_school_info.py`、`tests/test_qa_school_docs.js`（新增口語化與接續題）、`tests/test_chat_landing.js`（新增來源區塊）、版本釘選測試；其餘同前（4 個既有失敗不變）。
- Playwright 手機截圖（注入假內文）確認回答與來源區塊，無頁面錯誤。

### 下一個允許動作
- 使用者合併 PR 後，到 Actions 手動執行「校園資訊一次補抓（手動）」一次（或請 Claude 觸發）。

## 2026-10-31 問校務閒聊與接續修正（`claude/qa-chat-fixes`）

- 使用者回報：「你能做什麼」被當查詢；「書」被接成「你做什麼書」、再接成「你做什麼書沒用」；輸入框後方文字透出、與狀態列重疊。
- 修正：
  - 閒聊直接回應不搜尋：功能說明（列出能問的類型）、打招呼、謝謝、「沒用／不對」道歉並建議換問法、單字問題請使用者多說一點。
  - 接續上一題只在明確接話（「那…」「…呢」）且上一題有回答、有主題時才接；閒聊和沒回答的題目不會被接；主題只取規定主題詞，不再把問句殘字當主題。
  - 輸入框加不透明底色並遮住下方到分頁列的區域；回答完成後清空狀態列文字。
- 回答完成時的「請對照下方依據」狀態文字移除。
- 版本：`app.js?v=116`、`assistant-qa.js?v=65`、`style.css?v=100`、`cy-news-v128`。
- 驗證：`tests/test_qa_school_docs.js`（新增閒聊與不亂接續）、`tests/test_chat_landing.js`、`python tests/test_parser.py` 通過；其餘同前（既有失敗不變）；深色模式手機截圖重現使用者對話確認。
- 同時手動啟動「校園資訊一次補抓（手動）」。
- 補抓第一次執行（run 41189336685）：嘉中本次 124 頁（收錄 131、仍待抓 244，因為新頁面又帶出子頁），嘉女 71 頁（收錄 71、待抓 99）；161 筆內文同步到受保護資料庫全數 200。最後提交索引失敗（runner 上有其他產生檔未暫存，`git pull --rebase` 拒絕），改用 `--autostash`。合併後需再執行一次補抓。

## 2026-10-31 問校務個性、條列回答、更多閒聊（`claude/qa-persona`）

- 使用者要求：多一些閒聊回覆；回答用條列整理；講話有點欠揍、委婉吐槽使用者，讓人味重一點。
- 仍不呼叫 AI 模型：個性來自固定台詞，依問題文字雜湊挑選（同一句話得到同一個回覆）。
- 閒聊新增：稱讚、罵機器人、誰做的、你是 AI 嗎、好累／不想上學、考爛了、告白、講笑話、幫我寫作業、掰掰、哈哈；原有的功能說明、打招呼、謝謝、沒用、單字問題改成有個性的版本。閒聊只在整句都是閒聊時觸發，「好累 請假怎麼請」「考爛了要補考嗎」照常查詢。
- 回答格式：開頭一句帶個性的話＋出處，下面條列重點（規定條文依句子與「，並…」拆點；公告用截止、方式、對象等重點；課表一節一點），規定答案偶爾加一句收尾吐槽。條列內容仍是官方原文整理，個性只在開頭與收尾。
- 涉及個資的問題不吐槽，維持平實語氣。
- 版本：`app.js?v=117`、`assistant-qa.js?v=66`、`style.css?v=101`、`cy-news-v129`。
- 驗證：`tests/test_qa_school_docs.js`（改為條列格式、新增閒聊類型與「真問題不被當閒聊」）、其他 JS 測試與 `python tests/test_parser.py` 通過；既有失敗不變；手機截圖確認。

## 2026-10-31 吉祥物小訊、側欄選單、App 圖示、更欠揍、加入輔仁與竹崎（`claude/mascot-sidebar`）

- 使用者要求：可愛的吉祥物在問校務附近跳來跳去；更多溫度與欠揍；介面以問校務為主、其他功能收到側欄並用一個按鍵開關；主畫面縮圖改成吉祥物（「訊」字長腳、眼睛和手）；開始找其他學校。
- 吉祥物 `docs/mascot.js`：「訊」字印章（字形取自 Noto Serif TC，轉成向量路徑，不依賴字型）加上眼睛、腮紅、手、腳。
  - 在輸入框上方隨機走動；查資料時思考（搖晃、抓頭），找到答案跳起來，找不到垂頭；點它會吐槽。
  - 歡迎畫面有大隻的揮手版；系統設定「減少動態效果」時完全不動。
- 側欄：底部分頁列改成左側抽屜，左上角按鈕開關，點背景或按 Esc 關閉；有新訂閱時按鈕上有紅點。點標題回到問校務（沒有問校務權限則回首頁）。
- App 圖示：`icons/icon-192/512`、maskable、`apple-touch-icon` 改成吉祥物；manifest 主題色改為宣紙色。已加入主畫面的使用者可能要移除後重新加入才會換圖示。
- 個性：開頭、收尾、找不到等台詞各加 3–4 句；新增閒聊「我好帥」「你幾歲」「好餓」「陪我聊天」；深夜／清晨打招呼有專屬台詞；同一題連問兩次會被吐槽。
- 其他學校：`school_info.py` 加入輔仁高中（fjsh）、竹崎高中（ccjh），同樣是 Rpage 系統；起點頁第一次執行時自動從首頁選單抓（最多 40 個），沿用相同的排除規則。本環境連不到這兩校官網，所以沒有人工盤查；收錄數字要看第一次執行結果。
- 版本：`app.js?v=118`、`assistant-qa.js?v=67`、`style.css?v=102`、`mascot.js?v=1`、`cy-news-v130`。
- 驗證：新增吉祥物、側欄、圖示、閒聊與連問測試；更新 `test_ui_visual_contract` 中「導覽列常駐」與「標題回首頁」兩條舊規則為新規則；其他測試與 `python tests/test_parser.py`、`tests/test_school_info.py` 通過；既有失敗不變；手機截圖確認。

## 2026-10-31 小訊改成像素風、逐格動畫（`claude/pixel-mascot`）

- 使用者回饋：小訊要有像素感、多幾個動畫；原本平滑滑動看起來很突兀。
- `docs/mascot.js` 重寫：26×28 像素畫格，「訊」字用 12×10 像素重新畫；以 `shape-rendering="crispEdges"` 輸出 SVG 方塊。
- 動畫全部是逐格（每格 125ms）：待機呼吸、眨眼、東張西望、揮手、跳舞、坐下打哈欠、45 秒沒互動會睡著（冒 Z）、思考（抓頭＋打字＋點點點）、開心跳躍（星星）、難過（冒冷汗）、被戳嚇一跳（驚嘆號）或冒愛心。
- 走路改成一步一步踏（左右腳交替、每格移動 2 像素），眼睛看前進方向；圖不左右翻轉，所以「訊」字永遠是正的。
- 對話泡泡改成像素風方框；歡迎畫面的大隻小訊原地揮手、跳舞、東張西望。
- App 圖示改成像素版揮手小訊（圖示版本 `?v=3`）。
- 減少動態效果：完全不播動畫。
- 版本：`mascot.js?v=2`、`app.js?v=119`、`style.css?v=103`、`cy-news-v131`。
- 驗證：`tests/test_chat_landing.js` 改為像素圖、各動畫格數、走路左右腳交替、圖不翻轉、沒有平滑滑動；其他測試通過，既有失敗不變；手機頁面錄製確認動作。

## 2026-10-31 小訊正方形、全畫面客串（`claude/mascot-cameo`）

- 使用者要求：小訊改成正方形；會出現在畫面任何地方（從旁邊衝出來、從左上角冒出來），有新動畫：搬書出來叫使用者讀書、提醒即將到期的事。
- 身體改為 18×18 正方形（臉、字、手腳位置跟著調整），頭上多 6 列空間放道具。
- 新道具與動畫：搬一疊書（走路、展示）、舉警示牌（走路、展示）、跑步、打招呼指方向。
- 客串（`CyNewsMascot.cameo`）：固定在整個畫面上，從左邊或右邊衝進來（落在畫面 25%–60% 高度），或從左上角斜斜冒出來；一步一步踏、停下來展示並說話，約 6.5 秒後原路離開。點它會執行對應動作並離開。
- 內容（`planMascotCameo`）：
  - 3 天內到期的公告期限或 2 天內的待辦 → 舉牌「『標題』明天截止，你弄了沒？」，點了打開那則公告或「今天」頁。
  - 21 天內有段考／模擬考／學測 → 搬書「離『第二次段考』剩 N 天，書我都搬來了，去讀📚」。
  - 都沒有 → 搬書碎念或路過打招呼。
- 頻率：進站約 25 秒後第一次，之後每 4–7 分鐘一次，每次造訪最多 4 次；正在打字、開著選單或對話框、分頁在背景時不出現；客串時輸入框上的小訊先躲起來。減少動態效果時直接出現、不移動。
- 版本：`mascot.js?v=3`、`app.js?v=120`、`style.css?v=104`、`cy-news-v132`。
- 驗證：`tests/test_chat_landing.js` 新增正方形身體、道具、客串動畫與排程規則；其他測試通過，既有失敗不變；在公告頁錄製三種出場確認。

## 2026-10-31 校園資訊補抓提交衝突修正（`claude/backfill-commit-fix`）

- 第三次手動補抓（run 41212479651）抓取與資料庫同步都成功，但最後提交失敗：補抓排在每小時抓取後面（同一個 `scrape` 鎖），卻 checkout 觸發當下的舊 main；每小時抓取期間已提交新的 school-info，rebase 時四個檔案全部衝突，補抓結果沒有進 main。
- 修正：checkout 改用 `ref: main`，拿到鎖後才讀最新 main；萬一仍衝突，保留補抓的整份 school-info 檔案，重新疊在最新 main 上再推送（`git push origin HEAD:main`）。
- 驗證：用本機假遠端模擬「每小時抓取先推、補抓後推」，結果補抓版本成功推上、歷史接在最新 main 後面。
- 合併後需再手動跑一次補抓。目前 main（每小時抓取寫入）：嘉中 196 頁 ok／160 待抓，嘉女 82／102，輔仁 10／26（17 個起點），竹崎 10／44（25 個起點）。

## 2026-11-01 全部學校收錄問校務、學校比較、一般使用者功能統一設定（`claude/all-schools-qa`）

- 使用者要求：所有已加入學校都開始做問校務資料整合；能回答學校之間的比較；取消會員差異，改為主要管理員一次決定所有一般使用者能用的功能，學校不支援的功能自動隱藏；管理員仍是管理員。
- 全部 28 校收錄（`scraper/school_info.py`）：
  - 嘉中、嘉女、輔仁、竹崎照舊用 Rpage 選單模式。
  - 其他 24 校（iSchool、WordPress、XOOPS、雲林 CCMS、ASP）用新的「一般網站模式」：從首頁選單找起點，只追同網站頁面、最多往下兩層、每校最多 300 頁。
  - 一般網站模式不追公告、RSS、登入、搜尋、相簿、下載、WordPress 文章與分類；排除規則與原本相同（人事、名單、榜單等）。
  - 內文只取主要區塊，去掉選單與頁尾；首頁出現過的行視為版型文字，各頁都會去掉；沒有文字的頁面（JS 產生或純選單）標為 empty。
  - 頁面編號為網址雜湊（48 位元，JS 數字可精確表示）。
- 時間預算：
  - 每小時工作 `SCHOOL_INFO_TIME_BUDGET_SEC=240`，28 校平分，最久沒更新的學校先跑；連續 3 次失敗就換下一校。
  - 手動補抓 50 分鐘預算，可指定學校（`schools` 輸入），timeout 75 分鐘。
  - 排程頻率未改。
- 前端：問校務讀取所有學校的 school-info，尚未收錄的學校是 404，視為空。
- 學校比較：
  - `CyNewsSchoolRegistry.mentionedSchools` 找出問題中提到的所有學校。
  - `comparePlan` 判斷是不是比較題：兩校以上一定是；一校需要比較詞，並和上一題的學校比。上一題是比較題時，「那服裝儀容呢」會用同一組學校再比一次。
  - App 用各校自己的資料各回答一次，`compareResults` 把結果並排成「嘉中：…／嘉女：…」，查不到的學校標「還在收錄中」，來源與原文都標學校名。
  - 沒說要比什麼時，會回一句請使用者說主題。
- 一般使用者功能（migration `20261101090000_member_capability_policy.sql`）：
  - 新表 `member_capabilities`：所有一般使用者共用一組功能。
  - `has_account_capability`：有效管理員（owner、co_admin）永遠全開，其他人看這張表。所有 RLS 與受保護 RPC 都經過這個函式，自動跟著改。
  - 初始值：各功能在現有一般會員中過半開啟就開。
  - `owner_set_member_capabilities` 只有主要管理員能改；`current_member_capabilities` 管理員可讀。
  - `admin_set_account_capabilities` 改為拒絕（per_account_capabilities_retired）；`service_level` 一律 full，由 trigger 固定。舊的逐帳號資料保留但不再生效。
- 管理介面：
  - 移除逐帳號的服務選單、「儲存服務」按鈕和服務範圍篩選。
  - 新增「一般使用者功能」設定：主要管理員可改，聯席管理員唯讀。
  - 帳號卡片顯示「一般使用者功能」或「全部功能」。
- 學校不支援的功能自動隱藏：登錄表新增 `class_timetable`（目前只有嘉中），`CyNewsCapabilities.setSchoolSupport` 依使用者設定的學校隱藏課表。
- 驗證：
  - `test_school_info.py` 新增一般網站模式測試；`test_qa_school_docs.js` 新增比較測試；`test_parser.py` 通過。
  - 本機 PostgreSQL 16 以 stub schema 套用 migration：初始值、管理員全開、RLS 跟著政策、主要管理員才能改、待審帳號無權限、舊函式拒絕、service_level 固定 full、降級管理員改依政策，全部正確。
  - 新增 pgTAP `supabase/tests/database/member_capability_policy.test.sql`（已加入 rls-local）。
  - 瀏覽器確認主要管理員可儲存、聯席管理員唯讀、無課表學校隱藏課表分頁。
  - 其他測試只剩原本就失敗的 3 個與 OCR。
- 版本：`app.js?v=121`、`assistant-qa.js?v=68`、`capability-layer.js?v=11`、`account-config.js?v=44`、`school-registry.js?v=47`、`cy-news-v133`。
- 需要擁有者套用 migration；前端在 migration 套用前仍可運作（讀不到政策時不顯示設定區，原本的逐帳號權限繼續有效）。

## 2026-11-01 問校務兩個回答問題、小訊自己找事做、側欄帳號列（`claude/qa-fresh-mascot-sidebar`）

- 使用者回報（截圖）：「學校有什麼新鮮事？」回答找不到；「閱讀心得報告什麼時候要交？」只丟 114 學年度的舊公告，追問「你確定115年沒有嗎？」被當成新問題搜尋「你確定115年沒有」。
- 修正：
  - 「新鮮事、新聞、大事、動態、八卦、近況、發生什麼事、好玩」視為「最近有什麼」的問題，直接列最新公告。
  - 最相關的公告是舊學年度（或不是問的那一年）時，直接說「115 學年度的「閱讀心得報告」我還沒看到公告。最近一次是 114 學年度的「…」，那次是 10/15 公告的」。
  - 「你確定／真的沒有嗎／再找找」視為對上一題的懷疑，即使上一題沒找到也重查一次，並帶入新加的條件（例如 115年）；回覆開頭換成「不信我？好，再查一次給你看：」，不疊兩句開場。
  - 問題帶年份卻找不到時，去掉年份再找一次，只找到舊年份就照上面的方式說明。主題詞去掉結尾的「交／繳交」。
- 小訊自己找事做（`mascot.js`）：
  - 新增四種活動：看書（含翻頁）、寫字（字一行行出現）、畫畫（畫出愛心）、打手遊（最後贏或輸）。新增道具像素、手放胸前與拿筆的動作。
  - 閒著時約三成機率坐下做其中一件事，偶爾說一句（「看書中，別吵📖」「再一場就好🎮」）。點它會說「欸，我在忙耶」。
  - 新增 perch 模式：坐在刊頭（標題和重新整理按鈕之間），問校務以外的每一頁都在，不佔內容區。
  - 問校務頁有自己那隻，所以刊頭的不出現；客串時也先躲起來。寬度不到 400px 時縮小一點，不到 340px 時不顯示。
- 側欄：
  - 最下方新增帳號列（頭像字、名稱、身分），旁邊是登入或登出按鈕和齒輪設定鈕。
  - 齒輪沿用原本「我的」分頁按鈕（`#tabSub`，通知徽章與權限規則不變），「我的」頁標題改為「設定」。
  - 帳號列以 MutationObserver 跟著原本的帳號區同步。
- 驗證：
  - `test_qa_school_docs.js` 新增新鮮事、懷疑追問、舊學年度說明；`test_chat_landing.js` 新增活動動畫、刊頭位置、側欄帳號列。
  - 用實際嘉中公告重跑截圖中的兩題，結果正確。
  - 瀏覽器 375／414px 確認刊頭放得下、側欄帳號列在最下方、登入登出切換正確、刊頭小訊會做活動且客串時躲起來。
  - 其他測試只剩原本就失敗的 3 個。
- 版本：`app.js?v=122`、`assistant-qa.js?v=69`、`mascot.js?v=4`、`style.css?v=105`、`cy-news-v134`。

## 2026-11-01 公告排序與加入 Google 日曆（`claude/sort-and-google-calendar`，以 #76 為基底）

- 使用者要求：
  - 公告總庫可依最早、最晚、處室、急迫性排序，方便整理資料。
  - 用 Google 登入的使用者能把要事寫進自己的行事曆。
- 排序（`docs/announcement-sort.js`，公告頁新增「排序」選單，選擇會記在瀏覽器）：
  - 最新在前（預設）、最早在前。
  - 依處室：每個處室列最新 10 則並標總數，「看全部 N 則」只看那個處室，可返回。
    - 處室判斷順序：學校網站的分類（輔導室、註冊組→教務處、生輔組→學務處…）→ 標題開頭【處室】→ 公告主題 → 標題關鍵字。
    - 都判斷不出來的（多為校外活動轉知）歸「其他（未標示處室）」。目前約 83% 有處室。
  - 依急迫性：
    - 截止日來自已驗證的 calendar_events，沒有就用標題寫的截止日。
    - 依「今天截止 → 剩 N 天 → 沒有期限（新的在前）→ 已截止」排序，卡片加「今天截止／剩 2 天／11/21 截止／已截止」標籤。
  - 搜尋時預設照相關程度排，選了其他排序才改。
- Google 日曆（`docs/google-calendar.js`）：
  - 直接寫入使用者日曆需要 Google 日曆權限（calendar.events 屬敏感範圍，要通過 Google 應用程式審查），所以先用 Google 官方的「新增活動」連結：開啟時內容已填好，使用者按儲存就寫進自己的 Google 日曆。不需新權限，本站也讀不到使用者日曆。
  - 會員看到的公告卡片，有還沒到的截止日時多一個「加入 Google 日曆」。
  - 待辦的「•••」裡有「加入 Google 日曆」。
  - 待辦區新增「把有日期的待辦存成日曆檔（.ics）」，可一次匯入 Google、Apple、Outlook。
  - 只接受 https 連結；.ics 依 RFC 5545 折行與跳脫。
- 刊頭小訊改為只有被點時才說話（泡泡會蓋到下方內容）。
- 驗證：
  - 新增 `tests/test_announcement_sort_calendar.js`。
  - 用實際 6,359 則公告確認四種排序、處室分組與「看全部」、急迫性標籤。
  - 其他測試只剩原本就失敗的 3 個。
- 版本：`app.js?v=123`、`style.css?v=106`、`mascot.js?v=5`、`announcement-sort.js?v=1`、`google-calendar.js?v=1`、`cy-news-v135`。

## 2026-10-31 問校務的小訊不再蓋住回答（`claude/chat-mascot-no-cover`）
- 問題：對話中的小訊放在高度 0 的區塊，身體和泡泡會往上疊到最後一則回答的文字上。
- 修正（只改 CSS）：
  - 有對話時，小訊有自己的一排（58px），位在回答和輸入框之間。
  - 泡泡改在身體旁邊；小訊走到右半邊時泡泡換到左邊。
- 驗證：手機寬度截圖確認兩行的泡泡也不蓋到回答；其他測試只剩原本就失敗的 3 個。
- 版本：`style.css?v=107`、`cy-news-v136`。

## 2026-10-31 訪客可選問校務範圍、進站即問校務、側欄提示（`claude/guest-scope-landing`）
- 問校務「範圍」選單：
  - 列出所有學校（依縣市分組）和「所有學校」；有設定學校時才多一個「我的學校（X）」。
  - 訪客以前只有「我的學校」，但訪客沒有設定學校，實際上會用公告頁選的學校，看不出來在問哪間。
  - 選擇記在本機（`cy-news-ask-scope`）；沒選過時：我的學校 → 公告頁選的學校 → 所有學校。
- 進站頁面：只要問校務有開放（會員或對訪客開放），使用者還沒自己點分頁時就進問校務。
  - 權限載入完（`capability-layer.js` 發出 `cy-capabilities-applied`）都會再檢查一次，訪客也適用。
- 第一次進問校務時顯示提示：公告總庫在左上角 ☰ 側欄，可直接「打開側欄看看」；按「知道了」或打開側欄後不再出現。
- 修正：訪客問「最近有什麼新消息」時，回答說「下面列出 8 則」卻看不到。能力層會對沒有會員內容權限的人隱藏所有 `data-detail-id` 按鈕，連問校務列出的公告也被藏了；問校務裡的不再隱藏（訪客點開只看到標題和校網原文連結）。
- 驗證：用假的 Supabase 回應模擬訪客，確認進站即問校務、提示出現、範圍可選嘉中、8 則都看得到、側欄可打開。其他測試只剩原本就失敗的 3 個。
- 版本：`app.js?v=124`、`style.css?v=108`、`capability-layer.js?v=12`、`account-config.js?v=45`、`cy-news-v137`。

## 2026-10-31 問校務回答連結、重點整理三個錯字（`claude/qa-link-answers`）
- 「給我…的連結」「報名網址」：
  - 會員：回答附上連結卡片，先放公告內文寫的活動網址（內文區塊的連結與文字中的網址），最後是學校公告原文。
  - 訪客（看不到內文）：不再回「找不到」，改給相關公告的原文連結，說明報名網址在公告內。
  - 只有問到連結時才附；連結卡片顯示名稱和完整網址。
- 重點整理修正（用重建的公告文字重現）：
  - 「115年11月15日（日」少了右括號：結尾括號只在不成對時才刪。
  - 「000元」：長句依逗號切開時，不切數字裡的千分位逗號。
  - 「時間：2026年10月29日」其實是公告日期：句子寫「…日公告／發布」或日期等於公告日期（且不是舉行、上課、考試等活動）時不當作時間。
  - 獎金不再標成「費用」，改標「獎金」。
- 公告卡片日期有時顯示 `2026-10-27T12:13:53+08:00`，改為只顯示日期。
- 驗證：`tests/test_qa_school_docs.js` 新增連結與重點整理測試；`test_parser.py` 通過；其他測試只剩原本就失敗的 3 個。
- 版本：`assistant-qa.js?v=70`、`app.js?v=125`、`style.css?v=109`、`cy-news-v138`。

## 2026-11-01 跨校比對（新功能）與 OCR 提升（`claude/cross-school-ocr`）
- 跨校比對（`docs/cross-school.js`，新頁面「跨校比對」）：
  - 把不同學校轉知的同一項活動歸成一組，只用公開的標題、日期、分類與已驗證截止日；不呼叫任何外部服務。
  - 比對：去掉「轉知／檢送／歡迎踴躍參加」與校名、西元轉民國年，用「」內的活動名稱或標題雙字詞相似度配對；強的先合併。
  - 不會合併：不同主辦單位、不同屆／場次／梯次、不同年度、整組超過 60 天、校內事務（段考、課表、午餐、退休等）。
  - 每組整理：活動名稱、主辦單位、類別、截止日（多數決，早於第一則公告的舊日期不採用）、各校公告日與比第一間晚幾天。
  - 頁面：搜尋、學校篩選、「只看這間學校還沒公告的」、排序（最近／最多學校／快截止）、各校公告速度（中位數晚幾天、最早公告次數）。
  - 問校務：「哪些學校有公告 X」「X 各校什麼時候公告」直接用跨校比對回答，列出各校公告。
  - 實際資料：6,359 則公告中 847 項活動被 2 校以上公告；抽查 20 組只有 1 組是校內事務（已排除）。手機上只在打開頁面或問到時計算一次。
- OCR（`scraper/local_ocr.py`，`local-ocr-v2`，仍是本機 Tesseract、免費）：
  - 第一次辨識信心不足時，再用 2 倍放大＋中值濾波辨識一次，取信心較高的。
  - 直書海報：辨識結果是一堆 1–5 字的短行時，改用直書模型（chi_tra_vert, psm 5）。
  - 後處理：中文字間空格移除、中文旁的半形標點轉全形、數字裡的 O/l 改 0/1（其他相似字不猜）、中文行裡低信心的英文雜訊移除。
  - Actions 的 OCR 工作流程下載免費的 tessdata_best 模型（下載失敗就用系統模型）；最佳模型逾時會自動改用系統模型。
  - 合成測試（清楚、模糊掃描、小字、斜拍、直書）：平均字元正確率 74.8% → 88.9%；模糊掃描 35% → 65%，直書 4.5% → 100%，清楚圖片不變。
  - 評估過 RapidOCR（PP-OCR）：掃描較好但繁體字常錯，未採用。
- 驗證：新增 `tests/test_cross_school.js`；`tests/test_local_ocr.py` 新增掃描、直書、後處理測試；`test_parser.py` 通過；其他測試只剩原本就失敗的 3 個。
- 版本：`app.js?v=126`、`style.css?v=110`、`cross-school.js?v=1`、`cy-news-v139`。

## 2026-11-01 活動總覽（新功能）與問校務打字機效果（`claude/activity-overview-typewriter`）
- 活動總覽（`docs/activity-overview.js`，側欄新頁面）：
  - 所有學校還能報名的比賽、營隊、講座、招生、獎助學金，不分學校整理；同一活動被多校轉知時只列一次（用跨校比對的分組，同名的也合併）。
  - 排序：依類別（競賽・徵件 → 營隊・研習・講座 → 升學・招生 → 獎助學金 → 其他），類別內依報名截止日（最快的在前）；也可只依截止日。
  - 截止日：已驗證截止日或標題寫的日期，跨校分組用多數決；已截止的不列。標題沒寫截止日的，只列近 30 天公告，標「截止日請看公告」排在該類最後。
  - 類別由標題先決定（「挑戰」是競賽、「營」是營隊），標題看不出來才用學校的分類。
  - 不列：得獎／成績／名單、提醒／繳交、只給教師的研習或學校行政、單一學校的校內活動（校慶、本校、班際…）。
  - 頁面：搜尋、類別篩選（含數量）、「全部」時每類先列 6 項並可「看全部」、點學校看公告、截止日加入 Google 日曆。
  - 實際資料約 344 項可報名、59 項有截止日。
- 問校務打字機效果：回答文字逐字出現（句讀稍停，最長約 3 秒），來源與連結打完才出現；點一下顯示全部；螢幕閱讀器一次讀完整回答；「減少動態效果」時不打字。
- 驗證：新增 `tests/test_activity_overview.js`；`tests/test_chat_landing.js` 新增打字機與新頁面檢查；Playwright 確認頁面、類別、看全部、打字中與打完狀態。其他測試只剩原本就失敗的 3 個。
- 版本：`app.js?v=127`、`style.css?v=111`、`activity-overview.js?v=1`、`cy-news-v140`。

## 2026-11-01 問校務：跨校行程比較（`claude/schedule-compare`，以 #82 為基底）
- 問題：「哪間學校段考最早」被當成一般問題，回了東石高中的補考名單和不相關的段考檢討研習。
- 新增 `docs/schedule-compare.js`：「哪間學校段考最早／最晚」「各校什麼時候放寒假」「嘉中跟嘉女誰先期末考」這類問題，直接比較各校日期。
  - 可比：段考、期中考、期末考、寒假、暑假、開學、休業式、校慶、畢業典禮、模擬考。
  - 日期來源：學校公開行事曆，與公告標題明寫的日期；不猜日期。
  - 預設比「接下來的那一次」；問「第一次」就比第一次。期末考預設比高一高二，另列高三日期；登入者是高三就比高三。
  - 沒有「寒假」項目時，用結業式隔天當作寒假開始。
  - 看不出日期的學校照實說，並列出它們的考程表、考試範圍等公告讓使用者點開看附件（排除補考名單、成績、研習）。
  - 問題點名兩間學校時只比那兩間。
- 目前公開資料只有嘉中、嘉女有行事曆，其他學校的段考日期多在考程表附件裡。
- 驗證：新增 `tests/test_schedule_compare.js`；Playwright 確認截圖中的問題。其他測試只剩原本就失敗的 3 個。
- 版本：`app.js?v=128`、`schedule-compare.js?v=1`、`cy-news-v141`。

## 2026-11-01 問校務範圍增廣：整個縣市（`claude/qa-scope-regions`）
- 範圍選單新增「整個縣市」：嘉義市、嘉義縣、雲林縣（之後上架台南、高雄就自動出現），一次問同縣市的所有學校。
- 問題裡寫「台南的學校」「雲林縣各校」「嘉義市的高中」時，範圍自動換成那個縣市（「高雄醫學大學」這類校名不算）；搜尋時把這段拿掉，避免被當成主題字。
- 縣市範圍讀全部學校的公告檔與校園資訊，只保留那個縣市的學校；行事曆也只用那些學校的。
- 驗證：Playwright 選「雲林縣」問最新消息只列雲林學校；「嘉義市的學校最近有什麼比賽」列出嘉中、嘉女、興華的比賽。其他測試只剩原本就失敗的 3 個。
- 版本：`app.js?v=129`、`cy-news-v142`。
## 2026-11-01 自動抓取：提交被拒時接上最新分支重試（`claude/scrape-push-retry`）
- 事件：10:22 的排程抓取跑到最後一步「提交更新後的資料」時，使用者剛好合併了 PR #85（10:34），main 前進，`git push` 被拒，workflow 失敗並自動開了 issue #86。抓到的資料本身沒問題，只是沒存進去；下一次排程會補上。
- 修正 `scrape-hourly.yml` 的提交步驟：push 被拒時 fetch 最新分支、`git rebase -X theirs` 接上（衝突只可能在機器人專屬資料檔，以本次抓到的新資料為準）再推，最多三次。推送目標改為目前執行的分支（`GITHUB_REF_NAME`）。
- 不改排程頻率。
- 附註：PR #85 是一次性普查分支（原本不打算合併）；合併進 main 的只是普查工具、報告與只在該分支觸發的 workflow，不影響正式網站與抓取。

## 2026-11-01 上架台南、高雄 30 校（`claude/add-tainan-kaohsiung`，以 #84 為基底）
- 普查：教育部 115 學年高級中等學校名錄，臺南市 44 校、高雄市 53 校（不含已上架）；GitHub Actions 兩輪實測（`reports/census/south*`，工具 `tools/census/south_pipeline.py`）。
  - 第一輪：首頁辨識系統，依系統產生候選來源，用正式爬蟲 adapter 實跑；≥3 則、一半以上有日期、最新在 120 天內才算通過。
  - 第二輪：名錄多為 http，改 https 優先；銳鼎改測公告列表頁。
- 上架 30 校（全部 https、notify_since 2026-11-02、fetch_content_max 5）：
  - 臺南市 16：新營高工、新營高中、崑山高中、南科實中、北門農工、成大附工、臺南高商、臺南女中、臺南二中、臺南海事、曾文農工、曾文家商、新化高工、後壁高中、黎明高中、新豐高中。
  - 高雄市 14：旗美商工、大榮高中、小港高中、高雄女中、高餐大附中、高師大附中、新光高中、鳳新高中、鳳山高中、鳳山商工、岡山高中、岡山農工（ksaivs，避開高雄高工 ksvs）、中正高中、旗美高中（chimei，避開協同高中 cmsh）。
  - iSchool 15、WordPress 8、銳鼎 4、XOOPS 3、ASP Parser 1（臺南高商）。
- 其餘 67 校列入 `scraper/school_backlog.json`：需新 adapter（ASP.NET、NUWeb 等自建系統）、同系統但來源需調整（臺南一中、長榮高中、中正高工…）、連不上。
- `scrape-hourly.yml` 逾時上限 15 → 35 分鐘（58 校一次約 25 分鐘；不改排程頻率）。
- 問校務「整個縣市」自動多出臺南市、高雄市；跨校比對、活動總覽、校園資訊收錄都自動涵蓋新學校。
- 版本：`school-registry.js?v=48`、`cy-news-v143`。

## 2026-11-02 問校務：「不交會怎樣」類問題找不到公告
- 現象：嘉中範圍問「閱讀心得報告要交？不交會怎樣？」回「找不到」，但嘉中 10/19 有〈閱讀心得繳交流程、時程與電子檔〉公告。
- 原因：搜尋去除口語贅字時沒有處理「要交／不交／會怎樣」，整句黏成一個長關鍵字「閱讀心得報告要交不交會怎樣」，與標題重疊不到六成，被判定無關。
- 修正：`search-query.js` 把「會怎樣、怎麼樣、要不要交、不交、沒交、要交、後果」列為問句贅字（v58），快取 cy-news-v144；`tests/test_qa_precision.js` 加入此題。

## 2026-11-02 問校務：「段考什麼時候」改看行事曆
- 現象：嘉中範圍問「段考什麼時候」回了臺中二中的教師工作坊（標題含「段考精準檢討術」），但嘉中行事曆有 11/26–27 第二次期中考。
- 原因：行事曆查詢只認得「期中考／第二次段考」，單講「段考」會用「考試」大類比對，對不到「期中考」；「下次」被當成主題字；退回公告時沒排除外校的教師研習。
- 修正（`assistant-qa.js` v71，快取 cy-news-v145）：「段考／定期考」對應期中考、期末考；「下次、下一次、接下來」視為贅字並只回最近一次；「教學工作坊、賦能教學」視為教師對象，「○○高級中等學校辦理」視為外校公告。

## 2026-11-02 問校務：同義詞資料庫、三層翻找、只開放嘉中嘉女
- **只開放嘉中、嘉女**（`app.js` 的 `ASSISTANT_OPEN_SCHOOLS`）：範圍選單只有嘉中、嘉女、「嘉中、嘉女都問」；其他學校列在「尚未開放」且不能選。問題裡點名未開放的學校時，直接回「還沒開放」。跨校行程比較也只比這兩校。縣市範圍選項移除。要開放新學校時，把學校代碼加進這個清單。
- **同義詞資料庫**（新檔 `docs/qa-synonyms.js`）：
  - `same`：同義詞群，例如 段考＝定期評量、手機＝行動載具＝行動電話、家長日＝親師座談。
  - `includes`：大詞包含小詞，例如 段考⊃期中考／期末考、獎懲⊃記過、作息⊃放學。
  - 搜尋分類、公告比對、規定條文、行事曆、文件連結都從這個檔讀同義詞；新增詞條只改這個檔。
- **三層翻找**（`assistant-qa.js` 的 `answerCore`）：
  - 依序翻 規定（學生手冊、學校網頁）→ 行事曆（含課表）→ 公告，三層都翻。
  - 第一個找到的當主答案，其他層找到的列在後面（`result.also`，畫面上顯示「行事曆也有寫到：…」）。
  - 例外一：問「什麼時候」時，規定條文若沒有日期，行事曆排前面。
  - 例外二：問的是範圍、規定、後果等「事件的細節」時，行事曆的日期只當補充，不當主答案。
  - 沒有登入、讀不到手冊內文時，直接指出是學生手冊的哪一章、第幾頁。
- 其他修正：
  - 寒假、暑假用結業式推算。
  - 行事曆裡只占單一節課的項目（例如「英文閱讀期中考(第5節)」）不再當成段考。
  - 文件連結排除給教職員的規定。
  - 主題字太廣時不再抓到無關文件（例如「颱風停課」抓到「職業衛生安全辦法」）。
  - 今年度的同系列公告排在去年的前面。
- **成效**：40 題常見問題（訪客、沒有手冊內文）可回答的題數，嘉中 18→29、嘉女 24→26。
- **已知缺口**：嘉女的學生手冊還沒收錄，所以嘉女的「規定」層只有學校網頁和文件連結。
- **版本**：`qa-synonyms.js?v=1`、`search-query.js?v=59`、`assistant-qa.js?v=72`、`app.js?v=130`、`style.css?v=112`、`cy-news-v146`。

## 2026-11-02 嘉女學生規定收錄
- 嘉女沒有一本完整的學生手冊；規定是一份份放在學務處、教務處網頁上的檔案（請假規定、服裝儀容規定、學生獎懲規定、在校作息時間相關規定…），大多是 Google Drive 檔。
- 新增 `scraper/school_rules.py`：
  - 從 school_info 已經收錄的網頁裡，挑出名稱像規定的檔案。排除表單、名單、教職員規定、資料夾。
  - 下載後用共用的附件解析器擷取文字；掃描檔用本機 OCR。
  - 每份檔案變成一個「學生規定 › 請假規定」章節，格式和嘉中學生手冊章節相同：公開索引只有名稱和連結，內文是受保護的會員內容。
  - 每份檔案 30 天重抓一次；下載失敗的檔案下次執行就重試。
  - 每小時排程每次最多讀 6 份（`SCHOOL_RULES_CAP`）；手動補抓時可以調高。
- `school_info.py` 每次執行後呼叫一次；公開索引多一個 `rules` 欄位。
- 問校務把這些章節當成「規定」層，回答時稱作「學校規定的〈…〉」。
- 版本：`assistant-qa.js?v=73`、`cy-news-v147`。

## 2026-11-02 問校務：一題拆成關鍵字分頭找
- **現象**：問「閱讀心得報告怎麼寫？沒寫會發生什麼事情？」，回答變成「最近一個月沒有相關新公告」。
- **原因**：
  - 「發生什麼事情」被當成「最近發生什麼新鮮事」，整題被當成瀏覽最新公告。
  - 「沒寫」黏在關鍵字裡，所以找不到東西。
- **修正**（`assistant-qa.js` 的 `splitQuestion` 和 `answerParts`）：
  - 依標點把問題切成子句，每個子句拆成「主題」和「問的面向」。
  - 面向有：怎麼做、沒做會怎樣、什麼時候、一定要嗎。
  - 沒有主題的子句沿用前一句的主題，例如「沒寫會怎樣」沿用「閱讀心得報告」。
  - 主題先單獨在三層（規定、行事曆、公告）全部翻一遍，每個面向再各自找。
  - 找不到直接寫到的句子時，指出最可能寫在哪份規定或公告；真的沒有就照實說。
  - 只有一個子句、而且問的是一般事情時（例如「段考什麼時候」「成績怎麼查」），照原本的方式回答。
- **規定層**：也會指向以主題命名的學校網頁，例如〈圖書館 › 小論文及閱讀心得 › 閱讀心得〉。
- **相關公告**：必須含 3 個字以上的主題詞或它的同義詞（避免「手機互動遊戲」這類公告混進來）。
- **依據與來源**：新回答出現時，先清掉上一題的面板。
- **成效**：40 題常見問題可回答的題數，嘉中 29→31、嘉女 26→28。
- **版本**：`app.js?v=131`。

## 2026-11-02 問校務：組句模板、參考資料面板、罰則與吐槽、天氣
- **回答組句**（新檔 `docs/answer-composer.js`）：
  - 先把找到的句子拆成事實：時間詞（日期、星期、上下午、節次）、截止、報名必備（應檢附／攜帶／備妥）、對象（高一、新生、全校…）、可不可以（不得 vs 得／可）、必須（應／須）、罰則。
  - 句首連接詞（惟、另、並、如、請…）和「依據…函辦理」不當內容；公文的發文日期不當活動日期。
  - 依問題分四種句型，各至少 3 個模板：有無、判斷（可以／不行／可以但有條件／要／沒寫死）、表態（建議）、敘事。
  - 時間、截止、必備、對象各有 3 種補充句。
  - 開頭句只說結論、出處與補充資訊；事實整理成下面的重點。原文移到參考資料。
- **參考資料**：
  - 移到問校務上方的「參考資料」按鈕，像 Claude 上方的用量按鈕。點開後每題一段，依提問順序接在下面，可以關閉。
  - 回答下方不再列來源卡片和「依據與來源」。
  - 按鈕固定在網站標頭下方（`--mast-h`）。
- **不做會怎樣**：
  - 先在主題的規定、公告內文裡找罰則句（懲處、記過、扣分、零分、曠課…），找到就照實說。
  - 找不到就用吐槽模板，套用問題裡的動作（請假、交、寫），並說可以去哪份規定看細節。遲到有專用模板。
- **天氣**（新檔 `docs/weather.js`）：
  - 「明天要不要帶傘」「會冷嗎」用 Open-Meteo 公開預報（免費、不需金鑰），依學校所在縣市查詢，30 分鐘快取。
  - 依降雨機率、氣溫套模板。讀不到時指向中央氣象署。
- **版本**：`answer-composer.js?v=1`、`weather.js?v=1`、`assistant-qa.js?v=74`、`app.js?v=132`、`style.css?v=113`、`cy-news-v148`。

## 2026-11-03 問校務：重點標題、糾正重找、按鈕與小訊不擋字
- **重點標題**：行事曆回答第一行用粗體大字寫出答案，例如「下一次：11/26（週四）～11/27（週五）「第二次期中考」」（`result.headline`）。
- **規定章節要切題**：規定章節的標題必須跟主題有關（同義詞、同主題詞也算）。〈圖書館閱覽規定〉只順帶提到「段考不開放」，不再當成「什麼時候段考」的答案。
- **糾正重找**：使用者說「你查的是得獎名單」「不是這個」「找錯了」時（`QA.correction`），會用上一題重新找，排除上次給過的來源。上一題沒有問名單或結果時，也排除得獎名單和結果。回答開頭先道歉。
- **不給得獎名單**：「可能有關的公告」除非問題問的是結果，否則不列得獎名單或結果。「怎麼寫／怎麼交」這類單句問題也拆成主題分頭找。
- **參考資料按鈕**：移到輸入框那一排（範圍旁）。面板是可關閉的浮動面板，不再擋回答文字。
- **輸入框旁的小訊**：小訊改坐在送出鍵旁邊，只在被點時說話；思考、開心等表情只換動作，不跳泡泡。
- **小訊客串改成探頭**：先在畫面邊緣只露半顆頭偷看，不說話也不擋字；被點了才跑出來搬書或舉牌；25 秒沒人點就縮回去。
- **版本**：`mascot.js?v=6`、`qa-synonyms.js?v=2`、`assistant-qa.js?v=75`、`app.js?v=133`、`style.css?v=114`、`cy-news-v149`。

## 2026-11-03 授權狀態更正
- 維運者確認：**本站沒有取得任何學校的授權**。會員摘要、內文、附件文字一律不公開。
- `docs/source-rights-audit.md`：原本的欄位名稱「目前允許的處理」容易誤讀成學校同意過，改成「本站自訂的處理上限（未取得任何授權）」，並在文件開頭寫明授權狀態；嘉中一列的「短摘要」改為「摘要僅限會員」。
- `docs/legal.html`：註明摘要只提供給核准會員、本站沒有取得各校授權。
## 2026-11-03 公告 token 化
- **為什麼**：一則公告常同時寫日期、對象、要交什麼、罰則；以前整則拿去比，容易「標題對了、句子錯了」。
- **做法**：新增 `docs/announcement-tokens.js`，網站與產出公開資料的程式共用。
  - **切段**：每則公告（含附件文字、學生規定章節）切成段，切法和問校務引用原文時相同，段號對得回原文。
  - **每段的標籤**：
    - 主題：同義詞資料庫的代表詞，加上搜尋分類 `#id`。
    - 類型：截止、時間、地點、對象、必備、費用、方式、罰則、聯絡、禁止、允許。
    - 日期：轉成 YYYY-MM-DD，民國年換成西元；沒寫年份的日期從公告日期推算。
    - 年級。
    - 「依據…函辦理」這類公文的日期不算活動時間。
  - **問題也用同一套規則切**：拆成主題、問的類型、年級。比對時看「同一段」有沒有問的主題和問的類型（`match`）。
- **公開資料只放標籤、不放原文**：`tools/public-metadata-projection.js` 趁受保護的內文還在執行環境時產生 `tokens`；沒重讀的公告沿用上次的標籤。學校網頁、學生手冊、學生規定的標籤同時寫回索引紀錄，下次重建時不會不見。
- **問校務怎麼用**：
  - 排名：同一段有問的主題和類型的公告排前面；標題沒寫、但某段有寫的公告也找得到。
  - 登入後：引用標籤指到的那一句。
  - 訪客：讀不到內文，用標籤直接回答日期（例如「截止日：11/20（週五）」）；罰則或做法則指出寫在第幾段。
  - 「沒交會怎樣」：標籤顯示某段是罰則時，直接說「有罰則喔，寫在〈…〉第 N 段」。
- **補建**：新增手動 workflow「公告 token 補建」（`token-backfill.yml`，沒有排程）。
  - 依新到舊重讀還沒有標籤的嘉中、嘉女公告，每次最多 400 則，請求間隔照舊 1.5 秒。
  - 讀到的內文同步到受保護資料庫，公開檔只留標籤。
  - 每小時排程讀到的公告也會自動產生標籤。
- **版本**：`announcement-tokens.js?v=1`、`assistant-qa.js?v=76`、`cy-news-v150`。

## 2026-11-03 公告 token 補建：已 404 的頁面不再每輪重抓
- 前 5 輪補建把 token 從 23 則補到 598 則（嘉中、嘉女共 3,986 則）。已回 404 的頁面因為還沒有 token，每輪都會被重新挑中排在最前面，第 5 輪 300 則裡有 266 則是失敗。
- `select_token_targets` 跳過已回過一次 404（`link_missing_checks` ≥ 1）或連續失敗五次（`permanent_error`）的頁面，這些頁面交給 link_health 判斷是否下架，補建只讀還沒讀過的公告。

## 2026-11-03 載入畫面小訊跳舞＋首次載入加快
- 載入畫面改成小訊跳舞（像素逐格；`mascot.js` 移到載入畫面後面先載入，`loadingDance()` 換格，app.js 收起載入畫面時停止；減少動態設定時只顯示靜止畫面）。
- 首次載入：刪除清單（帳號服務）和公告資料檔改成同時下載，不再等帳號服務回來才開始下載公告。
- 首次載入改用瀏覽器重新驗證（`cache: "no-cache"`），資料沒變時伺服器回 304，不必重下 5 MB；重新整理按鈕仍強制抓最新。
- `notification-state.js` 直接放進頁面，少一次等候；預先連線 jsdelivr 和 Supabase。
- 問校務：拆題後的「怎麼做」只用主題（學生證）比對 token，不再因為補上的「如何繳交」而對到無關的北港公告；單獨的「怎麼辦」不再當成「沒做會怎樣」。
- 字型（Noto Serif TC 四種粗細，約 2 MB 以上）沒動：測試要求完整字重。

## 2026-11-03 公告 token 補建：讀過但沒有標籤的公告不再重讀
- 約 155 則（賀詞、純圖片公告）讀得到內文，但沒有日期、對象、做法可標，每輪都被重新挑中。
- token 補建讀成功後記 `tokens_tried`（公開狀態欄位，不含內容）；`select_token_targets` 跳過同版本已讀過的公告。

## 2026-11-03 公告清理（嘉中、嘉女）：移除下架公告、過期公告改存整理版
- 使用者決定：只刪學校官網已確認 404 的公告（兩次 404 間隔 20 小時以上才算下架）；過期公告的內文換成整理版，原文不保留；「過期」＝公告標到的日期全部過了，沒有日期的公告日超過一年。
- `scraper/announcement_prune.py`（手動工作流程「公告清理（手動）」）：
  1. 回過一次 404、已隔 20 小時的頁面再確認一次；
  2. 確認下架的從公開資料移除，ID 記到 `docs/data/removed-announcements.json`（之後列表再出現也不收），並送出「清空」紀錄把會員資料庫的內文清掉（同步端點只能 upsert，所以用空白內容覆蓋）；
  3. 過期公告重讀原文，`tools/condense-expired.js` 改寫成只有標題、活動事項、注意事項、相關辦法的整理版，所有日期、星期、幾點、「即日起…至…止」都拿掉，附件文字併入整理版，公開的 calendar_events 也清空。
- 整理過的公告標 `body_condensed`，一般爬蟲與補建不會再重抓原文。
- 試算（今天的資料）：已確認下架 7 則，其他約 1,130 則明天起才到第二次確認時間；過期待整理 1,696 則（每次最多 300 則）。
## 2026-11-03 嘉女班級課表
- 來源：嘉女官網「115學年度第一學期正式課表公告」寫的學校課表查詢系統 `https://classtable.cygsh.cy.edu.tw/classtable/`。不需登入；這個網站沒有 robots.txt，嘉女官網的 robots.txt 是全部允許。
- `scraper/timetable_cygsh.py`：讀學期與班級清單，每班一個請求（間隔至少 1.5 秒），只存星期、節次、時間、科目，不存教師與教室。每週最多更新一次；任何一班讀不到就保留前一份資料。實測 115-1 共 51 班。
- 排程：在每小時的工作流程加一個步驟（不改頻率；一週內已更新就直接略過）。
- 前端：嘉女加上 `class_timetable` 能力，「今日」課表與問校務都讀得到；兩校都有 101 班，所以課表依查詢的學校或使用者自己的學校選擇。
- 已知：`tests/test_school_registry_sync.py` 的歷史容量檢查在 main 上就失敗（資料量成長），與這次無關。

## 2026-11-03 設定儲存後跳回原值、問校務打錯字／閒聊／深度判斷
- 設定跳回原值（提醒頻率、Email 通知、關注關鍵字、個人設定）：改動只存在手機的待送清單，要等下次開網站才送到伺服器，所以換裝置或清快取就看到舊的。現在改完約 0.4 秒就送出（多筆設定只送最新一筆）。
- PUBLIC 權限：已登入的主要管理員從不重讀伺服器上的值，編輯器也只畫一次，所以重新整理後顯示舊值。現在登入時重讀，值變了才重畫（DOM 監看每次都會呼叫，避免無限重畫）。
- 打錯字（`docs/qa-typo.js`）：只改一個同音、近音字，而且改完要是學校用詞（段烤→段考、學身證→學生證、請價→請假、行事力→行事曆）；正確詞旁邊的字不動（期中考是、缺曠紀錄）。回答開頭說「我把…當成…」。
- 閒聊：多了問候近況、在幹嘛、名字、緊張、難過、加油、推薦、喜歡什麼；跟學校無關又找不到時，回一句輕鬆的話，不說「查不到」。「你知道明天段考嗎」照樣查段考。
- 深度判斷（問校務輸入框的開關）：讀更多公告內文（每類 15 則）、優先選每個關鍵字都提到的公告，答案下方列出判斷過程（比對幾則、讀了幾則、選這則和沒選那幾則的原因）。
- 「段考什麼時候」：有分段標籤時，標題寫「段考」的優先於「複習考」，日期還沒過的優先。

## 2026-11-03 問校務：問到兩件事（段考＋記過）時，要找同時講到兩件事的那一句
- 實機回報：「段考怎樣會被記過」回答了獎懲規定開頭的原則（尊重學生人格尊嚴…），「不做會怎樣」引了無關的「記大過以上…通知家長」，「公告也有寫到」引了獎懲程序。
- 原因：每個條文只要碰到任何一個相關詞就拿同樣分數；條列項目（(一)考試時夾帶…）和它的標題（…記小過：）分開評分，所以「考試」和「記過」永遠不在同一句。
- 規定條文：每個問到的詞（含同義詞，例如 段考→考試、試場；記過→記小過、記大過）各算一次，兩個都講到的分數最高；缺一個（標題也沒有）就扣分。條列項目帶著標題一起評分、一起引用（「記小過：考試時夾帶…」）。
- 「不做會怎樣」：罰則要提到問的主題才用；主答案已經引過的罰則不再重複。
- 段落標籤：條列項目繼承標題的「罰則」「期限」等類型；比對時「段考」也算對到寫「考試」的段落，具體詞比分類標籤多一點分。標籤版本不變（不需重建），新讀的公告和即時比對都用新規則。
- 同義詞：作弊＝舞弊、代考；「記過」包含記小過、記大過、警告、申誡。

## 2026-11-03 問校務：罰則一律先翻學生手冊的獎懲規定
- 實機回報：罰則類問題「少找」。原因：回答前只下載標題最像問題的 6 個手冊章節全文；〈學生獎懲規定〉標題沒有「遲到」「打架」「段考」，所以常常沒被讀到，罰則就找不到。「打架會怎樣」「抽菸會記幾支過」連一個章節都沒挑到。
- 問題問到後果（會怎樣、記過、處罰、扣分、警告…）時，一定讀嘉中、嘉女的獎懲章節（獎懲規定、改過銷過、愛校服務；進修部只在問到時）。挑選邏輯集中在 `CyNewsAssistantQA.readList`，一般提問、「找錯了」重問、跨校比較都用它。
- 「不做會怎樣」的罰則：先找手冊獎懲章節，再找主題自己的章節，公告最後（罰則只寫在手冊）。
- 「記幾支過」讀成「記過」；不認得的整句會依「會、被、怎樣、嗎…」拆成詞。同義詞補上打架＝鬥毆、抽菸＝吸菸／菸品、偷竊＝竊取、喝酒、賭博、說謊＝偽造、頂撞師長、破壞公物、服裝不整＝服儀不整。
- 手冊章節目前沒有段落標籤（手冊沒更新就不會重讀）。〈校園資訊一次補抓（手動）〉加了選項「重讀手冊與規定檔」（reread_docs=1），跑一次就補上標籤；之後照常只在手冊更新時重讀。
- 測試 `tests/test_qa_penalty_handbook.js`：用完整的嘉中公開資料（章節＋公告一起競爭），驗證遲到、打架、抽菸、段考、服裝不整都引到獎懲規定的對應條文。

## 2026-11-04 問校務：用測試帳號讀真實手冊，修正罰則答案
- 正式資料庫補套 migration `20261101090000_member_capability_policy.sql`（擁有者在 SQL Editor 執行）。之前沒套用，所以管理員沒有自動擁有全部功能，「一般使用者功能統一設定」的開關在正式站也沒作用。
- 測試帳號（聯席管理員，帳密存在雲端環境設定，不進 repo）登入後讀嘉中、嘉女的手冊與規定原文，只在工作環境比對，不寫進 repo 或公開紀錄。
- 從真實內文發現、已修正：
  - 罰則常寫成「違反本校『學生考試要點』／『校園行動載具使用規定』…記警告」。括號裡的規定名稱也算提到主題（手機 → 行動載具、作弊 → 試場規則）。
  - 標題可能以「。」結尾（「…之一者，記大過一次，且該科成績零分計算。」）。嘉女是「第十條 有下列事蹟之一者記警告：」接「六、…」，也有「廿八、」。標題可以兩三層（「…給予生活輔導：」›「(一)生活常規：」›「10.…」）。
  - 「(不含服儀違規…遲到)」表示這條不適用，不算提到。改過銷過不是罰則。住宿生規定只在問到住宿時才用。考試時的規定只在問到考試時才用。
  - 只問「X會怎樣」時，先找手冊裡同時寫到 X 和具體罰則（記警告／小過／大過、零分、扣分、週輔、愛校服務）的條文當主答案。手冊沒寫就照實說沒寫，例如嘉中日間部的服裝不整。
  - 罰則問題用該行為的同義詞（偷東西 → 竊取、打架 → 毆打／肢體衝突），不用整個分類（遲到不等於早退、曠課）。「考試」的規定算進「段考」。
  - 讀取清單加上考試要點、週末生活輔導、學習評量辦法（曠課 → 零分）。罰則類問題不再附上無關公告（防火牆「竊取」、獎學金）。
- 實測 11 題罰則問題（遲到、打架、抽菸、段考、作弊、服裝不整、翹課、手機、偷竊、霸凌、頂撞老師），嘉中、嘉女都引到正確條文。17 題一般問題與 main 比對，答案沒有變差。

## 2026-11-04 問校務：用嘉中最新公告抽測（18 題短問題）
- 實機回報：「奧林匹克比賽還來的及報嗎」回答了書法比賽。原因：公告寫「奧林匹亞」，沒對到；校內甄選又被當成職缺公告扣分。
- 用測試帳號讀最新公告內文抽測。7 題合理，11 題有問題，已修：
  - 用字：奧林匹克→奧林匹亞、地科→地球科學、來的及→來得及（先改寫再搜尋）。「甄選」「面試」不再單獨算職缺字（學生有校內甄選、大學面試），改成「教師甄選」「人員甄選」等。
  - 公文 PDF 每行斷開，句子被切成「…線上課程《與。」：引用時把同一份附件的斷行接回整句，並略過函頭（地址、承辦人、電話、第 1 頁共 2 頁）和頁面上的「作者：… 發佈日期：…」。分段本身不變，所以段落標籤不用重建。
  - 活動類問題（營、比賽、講座、研習、學生日…）先找公告、再找規定。規定沒提到該活動就不附（「防災營」不再附校園安全檢查規定）。
  - 活動類問題偏好較新、還在報名期限內的公告（「半導體營」→11/2 清大寒假營，不是 8 月北科；「諾貝爾演講」→11/9 物理獎得主演講）。只問活動名稱時，以最新那則為主答案。內文沒寫時用標題回答（「中研講堂」）。
  - 「還來得及嗎」算問期限：引用有日期的句子，不引「如至截止日期…」。
  - 同一點不重複列（截圖裡的「地點」出現兩次）。規定的開頭「本補充規定依…辦理」不當答案。
- 新增 `tests/test_qa_latest_notices.js`（公開標題＋自寫內文）。一般問題 17 題與修改前比對沒有變差。

## 2026-11-04 公告清理第一輪失敗與修正
- 第一輪（run 41782757502）：確認下架 411 則，整理過期 300 則。一般同步 83 批都 200；「清空」批被拒（invalid_manifest），因為同步端點一次最多 400 筆，這批有 411 筆。工作流程在提交前停止，所以公開資料沒變。會員資料庫已收到這 300 則的整理版，下一輪會重新讀原文、再整理一次覆蓋。
- 清空紀錄改成每批 120 筆送出。
- 整理版品質：300 則有 211 則只剩標題，因為公文 PDF 每 30 幾字斷行，整理工具一行一行判斷，認不出活動事項或注意事項。改用問校務的整句接回（`quoteUnits`），函頭（地址、承辦人、電話）不留。
  - 「只有主題、沒有其他標籤」的句子現在會保留（例如「班聯會執秘招生」）。之前空的標籤清單被當成「全是時間」而丟掉。
  - 恭喜、得獎、錄取名單類的句子不留（有學生姓名）。
  - 年份（114年度、2024年、113學年）也拿掉。
  - 用已讀到的 141 則嘉中公告實測：只剩標題 52 → 41 則（剩下的是名單、恭喜、連結頁）；整理後 846 段都不含日期、時間或年份。

## 2026-11-05 公告清理第二輪：成功；整理版第 2 版
- 第二輪（run 41963251058）成功：累計移除 421 則（官方頁兩次 404），整理 300 則，清空紀錄分批同步都 2xx，已提交。嘉中、嘉女剩 3606 則；待確認 404 720 則；過期待整理 1417 則。
- 用測試帳號抽查這 300 則的會員內文：
  - 142 則只剩標題，幾乎都是得獎、錄取、榮譽榜公告。
  - 仍有 6 則留著日期，格式是「1 11 年 4 月份」「8月11」「一百零一年三月十七日」「2020 WMI」。
  - 有 4 行成績表帶班級和學生姓名。
- 整理版第 2 版（`tools/condense-expired.js` VERSION 2、`announcement_prune.py` CONDENSE_VERSION 2）：
  - 多擋幾種日期：月份、上中下旬、國字日期與時間、單獨的西元年。
  - 不留入選、通過複賽、佳作、名次、獎牌、榮譽榜等結果句，也不留「班級＋姓名」的成績表列和只有連結的行。
  - 第 1 版的 300 則下一輪會重新讀原文、再整理。
  - 用 137 則實測：0 行成績表；832 段只剩 1 段疑似時間（實為報名費）。
- main 上原本就失敗的 3 個測試（新資料造成）：
  - 跨校比對：台南一中一則公告同時寫「第23屆流音」和「第20屆流舞」，把只寫其中一屆的學校連成一組。現在合併時只保留雙方共有的屆數。
  - 問校務黃金題：新公告「第二次期中考暨高三期末考測驗範圍」同時講兩種考試，改成只擋「只有期末考」的標題。
  - 人工審核案例：嘉女 cygsh-186385 已被學校下架並移除，測試改成跳過已下架的公告。

## 2026-11-05 問校務：「校運會什麼時候」改看行事曆
- 實機回報：「校運會什麼時候」回答 113 學年的「校運會海報比賽徵選」，「校運會.pdf」按鈕出現三次。嘉中行事曆其實有 11/5–11/6「校運會」。
- 修正：
  - 同義詞：校運會、校運＝運動會、校慶運動會。
  - 行事曆上有「進行中或還沒到」的對應項目時，行事曆排在規定頁（各項運動競賽成績）和舊公告前面。
  - 活動字（運動會、校運、校慶、園遊會、晚會）算活動類問題。
  - 同名的官方文件只列一次。
  - 日期包含今天時，加上「（就是今天）」。
  - 問的整個詞（「校運會預演」）只在已經過去的行事曆項目裡找到時，回答「已經過了：…在 11/4」，不拿別的項目頂替。
  - 「校慶什麼時候」不再用外校校慶（轉知大學 Open Day）回答，標籤比對那條路也套用外校排除。
- 測試 `tests/test_qa_sports_day.js`。
- 追加（同日實機回報「給我115年校運會比賽成績」回答書法比賽、並列出班際比賽、游泳比賽檔案）：
  - 問成績、結果、名單時，答案是官方成績檔案（「本站不整理或轉述名單」）。
  - 行事曆上那項活動還沒辦、正在進行或 3 天內剛結束時，先說「成績可能還沒公布」。挑的是活動本身，不是預演。
  - 官方文件只列以「最具體的詞」命名的檔案（校運會，不是所有寫「比賽」的檔案）。
  - 文件類回答不再用「這種個人的東西在系統裡」那句開頭。

## 2026-11-05 公告清理完成；讀不到內文的再試一次
- 8 輪完成：移除 1141 則（官方頁兩次 404），整理 1702 則（嘉中 1519、嘉女 183）。用測試帳號讀完全部整理版會員內文：7321 行裡只有 2 行留年份（全形數字，#109 已修），沒有學生姓名；只剩標題 642 則（38%，多是得獎與錄取公告）。
- 15 則過期公告因學校網站逾時讀不到內文。使用者決定再試一次：〈公告清理（手動）〉加選項 `retry_failed=1`。再讀成功就整理，仍失敗就移除（removed-announcements.json 原因記 `body_unreachable`，會員內文一併清空）。

## 2026-11-06 問校務：300 則公告抽測（900 題）後的機制修正
- 背景：用 300 則公告各出 3 題做離線回歸，約一半答錯的原因是「比賽、研習、報名、特殊選才」這類泛用詞單獨決定了答案。
- 修正（`docs/assistant-qa.js`、`docs/qa-synonyms.js`）：
  - 主題門檻（topicGate）：題目帶有具體名稱（校名、主題、拉丁字詞）時，公告、學生手冊規定、行事曆、手冊附的檔案連結都必須含其中一個（含同義詞與簡稱），否則不能當答案；標題涵蓋度高者加分，詞序不同（淡江一日營＝一日淡江…營）也算。
  - 標題完全命中、內文空或在附件時，回答該公告並說明細節在附件或原文；題目只剩一般詞、有多則幾乎相同的公告、去年的公告、問「什麼時候」但標題沒有未來日期時，不硬猜。
  - 同義詞：亞大、中研院、聯大、北教大、中教大、交大、成大、中山、台大、師大、海大、開放日、AI代理人、SEL、有獎問答、電競、展覽、科普等。
  - 「什麼時候／幾號」以活動日為準，壓低報名截止、索票、公告日的句子，截止日接在後面；公告寫延期、改期、延至時以新日期為準。
  - 錯字修正：標題裡真的有的詞（校對）不改；用原句問得到公告答案時優先用原句。
  - 隱私：問時程、地點、怎麼查成績與名單不再拒答；問名單內容、誰得獎、我的成績仍拒答，並指出相關公告的標題與日期。
  - 有內文時不再說「登入後我可以直接引用」；讀不到內文才這樣說。已下架（parse_status removed）的公告不當答案。
- 測試：新增 `tests/test_qa_sweep_fixes.js`（全部自編假公告）。版本：`assistant-qa.js?v=85`、`qa-synonyms.js?v=8`、`cy-news-v160`。
- 離線回歸（900 題，期望公告排第一且為回答）：修正前 hit 424／near 46／miss 430；修正後 hit 639／near 58／miss 203。回歸用的公告內文不入庫。

## 2026-11-06 問校務：抽測第二輪（簡稱誤配、目錄式公告、成績與路由）
- 簡稱只算獨立的名字：師大不再配到彰師大，一中不再配到台南一中，英文縮寫（NTU、NCHU…）要有字界；新增中一中、南一中、雄中、北一女等與英文縮寫同義詞，諾貝爾＝Nobel、比賽＝競賽。
- 學位／科系問題（碩士、在職專班、學系）以公告標題為準；題目的具體詞在任何標題都沒有時，不拿別的科系頂替（竹崎、中文系 → 找不到）。過泛的科目詞（英語、教學、高中…）不當依據。
- 引用的句子本身要含題目的具體詞（成績校對的「校對」）；回答的公告排在來源第一個；問成績的題目，引用處要有「成績」。
- 標題把題目講完整的公告，優先於只沾到一半的規定頁或行事曆（聯大特選、模擬考餘卷）。
- 隱私：只問某次成績（沒有我的、誰、幾分、排名）當作找公告，不再拒答。
- 測試：`tests/test_qa_sweep_fixes.js` 增加第二輪案例（自編假公告）。版本：`assistant-qa.js?v=86`、`qa-synonyms.js?v=9`、`cy-news-v161`。
- 離線回歸（900 題）：第一輪後 hit 639／near 58／miss 203；本輪後 hit 643／near 67／miss 190（嘉女 357/25/65，嘉中 286/42/125）。

## 2026-11-06 問校務：第三輪（修回兩個退步）
- 「奧林匹克比賽還來的及報嗎」：分類主題（競賽）不再讓「班際比賽.pdf」之類泛稱檔案通過門檻；來得及的錯字變體產生的雜訊不再要求引用句含該字。恢復用奧林匹亞公告回答。
- 「段考什麼時候」：研習、工作坊、教師類公告不能取代行事曆；行事曆維持第一。
- 測試：`tests/test_qa_sweep_fixes.js` 加上兩案（自編假資料）。版本：`assistant-qa.js?v=87`、`cy-news-v162`。回歸 hit 641／near 67／miss 192。

## 2026-11-06 問校務效能：每題 437 ms → 約 115 ms（回答完全不變）
- 瓶頸（CPU profile）：同義詞查找（`qa-synonyms.js` 的 variants／find／expand）是純函式，卻對「每則公告 × 每個詞」重算，每次掃過整張同義詞表，占 40% 時間；`search-query.js` 的 hasRule 每次重建整份規則清單；`announcementScore` 在 readList 與 answer 各對約 2,300 則公告重算一次。
- 修正：
  - `qa-synonyms.js`：compact、expand、find、variants、broader、concepts 加快取（上限 2 萬筆，回傳複本）。
  - `search-query.js`：規則清單與 id 索引只建一次；bigrams、exactTermsFor 快取；不帶 options 的 announcementScore 依「公告 × 題目」快取。
  - `assistant-qa.js`：overview、detailText 依物件快取。
  - 記憶體：兩個 compact 快取改成同時限制字數（300 萬字）；原本只限筆數，公告內文（最長 12 萬字）也當成 key，可能吃掉數百 MB。
  - 正確性：登入後 `applyMemberContent` 會直接改公告物件的摘要；`itemFields`（原有）與新的快取都會比對摘要，變了就重算（原本登入後搜尋會用到舊欄位）。
  - `app.js`：訪客搜尋用的「去掉摘要」複本每則只做一次，搜尋快取可以跨按鍵沿用。
- 驗證：嘉中、嘉女各 450 題，修改前後的狀態、來源與摘要逐字相同；測試失敗集合與 main 相同。
- 版本：`assistant-qa.js?v=88`、`qa-synonyms.js?v=10`、`search-query.js?v=61`、`app.js?v=138`、`cy-news-v163`。

## 2026-11-07 問校務五項精進（免費）：OCR 去噪、分類計分、歷屆活動系列、回答講內容
依研究報告「問校務 免費精進方案」，四條線同時進行後整合。全部零成本，會員內文不送外部服務。
- OCR／PDF 去噪（`scraper/text_cleanup.py`，接入 `local_ocr.py`、`attachment_parser.py`）：零寬字元、選擇性全半形（不對全文 NFKC，中文標點維持全形）、表格框線、引導點、CJK 字間空白、重複標點、斷行合併（條列標號不併）、跨頁頁首頁尾。文字與數值之間的空白保留（「張三 95」不黏），只有數字＋單位（113年、35人）或固定前綴（第3屆、民國115年）才併。附件解析版本 `attachment-text-v3`；已存的附件要重設為 pending 才會重新解析。
- 分類計分（`scraper/category_scorer.py`，scrape.py 的 classify 改用它）：每條規則投票、標題權重 3 倍、處室先驗、否定與情境規則（競賽成績不是成績、教師研習歸教職員、社團法人不是社團）。594 筆公開標題人工標註：準確率 66.5% → 91.8%（未調參的新樣本約 83–86%）。信心值不寫進公開資料。合併後下一次抓取會重分類全部公告（約 24% 換類；約 189 則教師研習改歸教職員，預設檢視隱藏）。
- 歷屆活動系列（`scraper/event_series.py` → `docs/data/series.json`，每小時抓取時產生，排程不變；`docs/series-view.js`）：去年度、屆次、階段詞後比對，學科／年級／地區不同不合併。公告總庫選了分類時顯示「歷屆活動」清單，點開是依學年度的時間軸。全站 383 個系列；256 則人工標註：成對 precision 1.000、B-cubed F 0.958（開發集）。人工修正檔 `scraper/series_overrides.json`。
- 回答講內容（`docs/answer-composer.js`、`docs/assistant-qa.js`、`docs/qa-synonyms.js`）：問題類型對應欄位（時間、截止、地點、對象、報名、費用、攜帶、聯絡、內容），解析「一、時間：…」條列，問題先扣掉標題用詞、重複標題的句子扣分，一般題給 1–2 句內容摘要，沒寫就說沒寫並指向附件。900 題：回答只重述標題的比例 28.5% → 13.9%，hit 不變（641）。聯絡欄位只回電話、信箱、單位，不回人名。
- 測試：`tests/test_text_cleanup.py`、`test_category_scoring.py`、`test_event_series.py`、`test_series_view.js`、`test_qa_content.js`（全部虛構或公開標題）。順手修 `test_ui_visual_contract.js` 版本斷言。
- 版本：`assistant-qa.js?v=89`、`qa-synonyms.js?v=11`、`answer-composer.js?v=2`、`app.js?v=139`、`series-view.js?v=1`、`cy-news-v164`。

## 2026-11-07 問校務：用 10 題實測後的修正（兩校分段、規定極性、內容完整）
起因：使用者用 10 題（地科奧林匹亞地點、校長、午休滑手機、忘記帶學生證、週末輔導、多元選修、嘉女收男生、校運會、制服）實測，發現沒點名學校時兩校混在一起，規定題把「不得」答成「可以」，答案只挑一句。
- 兩校分段：沒選學校且問題沒點名學校時，每校各答一次，格式「嘉中：…」「嘉女：…」；某校沒有資料就明說，不附無關公告。點名單校只答該校。`answer()` 分流到 `answerForScope()`，各校各自取資料頁（`readList` 不再兩校共用名額）。
- 行事曆：「大概落在什麼時候」視為問日期，行事曆優先於紀錄表頁；已過的活動標「已經過了」。
- 規定層：不再抓修訂沿革與依據當答案；條文含不得／禁止／應關機時答「不可以」並列違規處置與罰則原文（記警告、記小過），並說明沒被抓到不代表允許；題目的具體主題詞（手機）必須出現在章節，情境詞（午休）不能單獨決定章節；「忘記／沒帶」題列出替代方案與補辦程序，規定沒寫就說沒寫並請洽處室；週末輔導不再把請假期限塞進日期句，並說明條文沒有寫明集合地點。
- 內容完整：回答單一欄位時帶出同則公告的時間、報名期限、名額、對象、報名方式；校長與各處室主任姓名（取自官方頁）；多元選修課程清單依科目整理；買制服整理購買方式、店家（只留市話）、價格與建議數量；地點欄位必須像地點；「課程」等常用詞不被錯字修正改成「成大」；來源只列本次回答用到的公告，舊屆改在文字說明。
- 測試（全部虛構資料）：`tests/test_assistant_both_schools.js`、`test_qa_rule_polarity.js`、`test_qa_detail.js`。
- 已知限制：已過期公告的日期在清理時刻意拿掉，所以制服答案會出現「新生訓練(8/)前」這類空缺；嘉女多元選修課程表需登入學校信箱，讀不到。
- 版本：`assistant-qa.js?v=90`、`qa-synonyms.js?v=12`、`answer-composer.js?v=3`、`qa-typo.js?v=2`、`app.js?v=140`、`cy-news-v165`。

## 2026-11-07 問校務：回答更像人並分段、「往常什麼時候」、移除 Vercel 測試站
- 回覆改寫（`docs/assistant-qa.js`、`docs/answer-composer.js`、`docs/app.js`、`docs/style.css`）：第一段直接回答（「不可以。」「地點在…」），細節逐條列出（去掉一、（一）編號、重複詞、〇遮蔽姓名的句子），最後一行「資料來源：…」。兩校回答用 `reply.paragraphs` 分成【嘉中】【嘉女】兩段。拿掉嗆人與生硬的句子（整理好了自己看、別賭了、重點如下、公告也有寫到、找不到欸不是我不努力）。法源／函文字號類補充不再輸出；罰則補充改為「違規的後果：…」；過期公告被挖空的日期殘字（8/）、空的營業時間欄位會清掉，不捏造日期。
- 往常／通常／每年 X 什麼時候：走行事曆（今年、往年）＋歷年同名公告，只有一年資料時照實說；紀錄表、成績、名單頁與含遮蔽姓名的頁面不得回答時間題；「全民e化資訊運動會」「全中運」等他辦運動會不算校運會。
- 移除 Vercel 測試站：刪 `vercel.json`、`api/`、`tools/build-staging.js`、大部分 `tools/staging/`、`supabase/functions/request-staging-refresh/`、`staging-user-refresh.yml` 與相關測試；`docs/app.js` 的測試站更新按鈕程式；`username-auth` 不再允許 vercel.app 來源。擁有者需在 Supabase 後台重新部署 `username-auth`、刪除 `request-staging-refresh` 與 `GITHUB_REFRESH_TOKEN`。
- 測試：`tests/test_qa_natural_reply.js`、`tests/test_qa_usual_when.js`（虛構資料）；措辭改變而更新的斷言：test_answer_composer、test_assistant_qa、test_qa_school_docs、test_qa_layers、test_qa_usual_when。
- 版本：`assistant-qa.js?v=91`、`qa-synonyms.js?v=13`、`answer-composer.js?v=4`、`app.js?v=141`、`style.css?v=117`、`cy-news-v166`。

## 2026-11-07 問校務：校長兩校分段、追問比較、「開啟新問校務」按鈕；Supabase 檢查
- 校長／主任題在兩校範圍內分成【嘉中】【嘉女】兩段；重問同一題回完全相同的答案（移除「沒問題，再回答一次」，原本會改答另一校）。
- 比較與追問：職稱答案帶 `entities`（學校、職稱、姓名、學歷、經歷、任期、分機、來源頁）。「這兩個人差在哪裡」這類指稱追問由 `docs/app.js` 傳入 `options.previousTurn = QA.turnSummary(...)`，並排比較各校官網頁面寫的事實，最後列差異摘要，頁面沒寫的欄位明說無法比較，不評價人；指不到時請使用者說完整，不再答無關公告。「嘉中和嘉女的校長差在哪裡」「兩校校長有什麼不同」走同一個並排比較。
- 「＋ 開啟新問校務」按鈕（輸入框上方，有對話才出現）：清空對話、參考資料、`cynews-assistant-history` 與輸入框，重新顯示歡迎語；範圍與深度判斷不變。
- Supabase（正式專案）：`username-auth` 重新部署為 v5（移除 vercel.app 來源，verify_jwt 維持 false），以測試帳號的帳號名稱實測登入成功；`request-staging-refresh` 在正式專案不存在；安全檢查：管理／擁有者函式皆有權限檢查，健康檢查無問題。`public_capabilities.member_content` 為開啟（未登入可讀會員內文），擁有者確認維持開啟。
- 測試：`tests/test_qa_compare.js`、`tests/test_assistant_new_chat.js`（虛構資料）；`test_qa_school_docs.js` 重複提問改為斷言答案相同。
- 版本：`assistant-qa.js?v=92`、`app.js?v=142`、`style.css?v=118`、`cy-news-v167`。

## 2026-11-07 載入加速、小訊探頭動畫、問校務 5 題實測修正
- 載入：公告資料於 head 提早下載；宋體網路字型與 Service Worker 註冊延到公告畫完後；問校務引擎（qa-typo、answer-composer、assistant-qa）改為首屏後延遲載入，提問時會自動等待。節流手機實測：首屏 2.96s→0.72s，公告列表 15.0s→8.1s。
- 小訊：角落 cameo 改為躲到邊緣後→探頭張望（可能縮回再探）→走出站在地面線（聊天框上緣或視窗底）→呼吸待機；捲動會躲、點擊顯示訊息；支援減少動態。「＋ 開啟新問校務」加實底，不再蓋住回答文字。
- 問校務：兩校「…的差異」逐校回答再附差異段；「那嘉中呢」沿用主題不再重複比較；一句多問（遲到＋病假）分題回答；學校運動教練、縣市運動會不再當成校運會；問題的關鍵詞資料裡沒有時直接說「資料裡沒有提到」，不附無關公告。回歸 637/900 持平。
- 版本：assistant-qa v93、qa-synonyms v14、app v143、style v119、mascot v8、cy-news-v168。
- 已知：test_school_registry_sync 在 main 上即失敗（公告量成長超過容量檢查），非本次造成。

## 2026-11-08 載入加速第二輪（手機 4G 開站約 20 秒）
問題：手機開站要等 8.4MB 的 announcements.json（壓縮後約 950KB）下載、解析並對 8 千則公告逐則運算，之後才畫第一頁；已登入的會員還要先等「已刪除公告」RPC（需先載入 Supabase 程式庫）才畫得出來，問校務首頁（登入後的落地頁）又要等權限檢查三趟網路往返；會員摘要（每則公告的 summary／snippet）逐頁循序下載（最多 20 頁）；Service Worker 安裝時另外預載 1.1MB 資料。
- 首屏精簡快照：`scraper/latest_slim.py`（接在 `scrape-hourly.yml` 既有 job、公開資料去識別化之後；排程不變）產生 `docs/data/announcements-latest.json` 與各校 `docs/data/schools/<id>/latest.json`（最新 320 則，約完整檔 1/27、gzip 約 48KB；機器人產物，不可手改）。前端先用它畫第一頁，問校務引擎載入後的閒置時間才背景載入完整檔，換進來時分段重畫。快照不存在（部署後第一次排程前）或抓失敗時自動退回完整檔案。搜尋、篩分類、改排序、發問、清單看到底、切到其他分頁會立刻要求完整資料。
- 公告列表不再等「已刪除公告」RPC：背景取回後校正，已刪除編號記在 localStorage（`cyNews.deletedIds.v1`）。
- 會員摘要延後到完整資料之後才下載，並一次同時要 4 頁；發問時若還沒下載完會先等。權限清單與帳號狀態同時詢問；head 提早 `import()` Supabase 程式庫（版本須與 `account-auth.js` 的 CLIENT_VERSION 一致，`test_load_performance.js` 檢查）。
- 主執行緒：capability-layer 的 MutationObserver 每影格最多處理一次且略過小訊；台北日期／時間改用算術（`toLocaleDateString` 帶時區每次都很慢）；學校登錄與相關度查表快取；「我的今日」只在首頁／今天分頁時重畫；推薦問題先剔除不相關公告。
- Service Worker 安裝不再預載 `calendar-events.json`、`class-timetables.json`（第一次用到時由 /data/ 規則快取）。
- 測試：`tests/test_latest_slim.py`；`test_pwa_notification.js` 加快照流程（快照→完整、404 退回、搜尋觸發完整載入）；`test_load_performance.js` 更新接線檢查。
- 版本號（app.js、index.html 內各腳本、sw.js 快取名稱）合併時再一起加。
- 需等下一次排程才生效的部分：兩種 `latest.json` 快照檔。

## 2026-11-08 問校務：「怎麼辦」問流程、五種長度實測
- 「怎麼辦／去哪裡補／補發」問的是辦理流程：先找補發、申請、處室等句子；處罰只在問「會怎樣」時回答，否則列為「另外」補充；資料沒寫就直說並建議問導師或處室（只在資料寫明時才指名處室）。學生證對應處室改為教務處。手冊修訂日期不再當成「時間」重點。
- 五題實測（圖書館時間／期中考成績何時能查／繁星推薦要怎麼選填志願／微課程後八週選課結果與上課地點／運動賽事志工報名與志工時數能否放備審）：開放時間只用寫到時間的句子；名單、修訂紀錄不當答案；前八週與後八週不互相取代；多梯次全列；長篇敘述拆成兩件事分開答。
- 測試：tests/test_qa_howto.js、tests/test_qa_lengths.js（虛構資料）。
- 版本：assistant-qa v94、answer-composer v5、app v144、account-auth v80、account-config v46、capability-layer v13、school-registry v50、relevance v44、today v43、daily-brief v3、announcement-validity v53、cy-news-v169。

## 2026-11-08 問校務截圖三題、前幾輪抽檢、UI 人體工學
- 截圖三題：「閱讀心得怎麼寫」改由該主題的公告說明怎麼做（對象、步驟、影片、期限），行事曆日期附後，不再以得獎名單開頭或重複引用；「嘉中有幾位老師」的「有幾／多少」不再當成主題詞，改讀學校簡介（無單獨老師人數則直說，附教職員工總數）；「沒寫會怎樣」不再只回一個標題（noBareTitle）。表情符號、圖示一律去除。
- 抽檢：繁星等本學年度文件不再誤標過期；電子郵件與連結不再被截斷；分題標題用公告主題；嘉女午休手機、遲到規定改引正確條文；學生證補發流程不再指到申訴流程圖；住宿題不再引用食物中毒條文。
- UI：送出鍵 44×44、晶片點擊區 44px、淺色次要文字對比 4.41→5.28、控制項框線 3:1 以上、360px 寬不再重疊；「開啟新問校務」可在 6 秒內復原。
- 測試：tests/test_qa_shots3.js、tests/test_qa_recheck.js（虛構資料）。
- 版本：assistant-qa v95、answer-composer v6、qa-synonyms v15、app v145、style v120、cy-news-v170。

## 2026-11-08 只有嘉中公開，其他學校（含嘉女）限聯席管理員以上
- 畫面：school-registry 預設只顯示嘉中；登入確認為聯席管理員或主要管理員後才顯示全部學校（身分改變時重新載入頁面）。一般使用者的學校選單、公告、行事曆、課表、問校務範圍都只有嘉中；跨校比對只剩一間學校時隱藏；問到看不到的學校時回答「目前沒有開放」。
- 資料庫（migration 20261108190000）：member_announcement_detail／index、member_historical_reference_index 只回傳嘉中，管理員例外。
- 電子報預設只寄嘉中。
- 說明文字改為「嘉義高中公告彙整」，頁面描述與 manifest 移除嘉義女中。
- 限制：docs/data 的公開 JSON（公告標題、行事曆、課表、校園資訊）仍可被直接下載；要完全不公開需改爬蟲輸出（另案）。
- 版本：app v146、school-registry v51、cy-news-v171。測試：tests/test_restricted_schools.js。

## 2026-11-08 其他學校資料不進公開倉庫（切分與還原）
- 問題：倉庫與 GitHub Pages 都是公開的，docs/data 與 scraper/*.json 仍含全部 58 校的公告、行事曆、校園資訊與爬蟲狀態。只有嘉中可以公開；其他學校（含嘉女）的資料改存在公開倉庫之外的 Supabase 私有 bucket `restricted-data`（物件＝原檔路徑＋`.gz`）。
- 規則表：docs/restricted-files.json（`public_schools`＝["cysh"]，各檔的形狀與學校欄位、衍生欄位 series.count／announcements-latest.total_items、逐校檔案與目錄、calendar.ics）。學校代號、名稱、網址一律從 docs/school-registry.js 解析，不在規則表重複。未知的學校欄位值、未知的網址主機一律視為 restricted（寧可多藏）。
- scraper/restricted_split.py：`split`（階段 blobs＝只寫出備份檔；階段 apply＝重新規劃、確認備份檔與樹完全對得上後才用暫存檔改名改寫公開檔並刪除其他學校的逐校檔案與目錄）、`restore`（把備份檔併回，爬蟲看到的跟切分前一樣；可重複執行不會重複）、`verify`（洩漏掃描：docs/data、scraper/*.json、docs/calendar.ics；不掃 docs/school-registry.js 與 scraper/config.json，它們是學校名錄的程式／設定，不是蒐集到的資料）。備份檔是同形狀、只留 restricted 項目的壓縮 JSON（位元組決定性）；公開檔保留原本的縮排與換行格式，沒有其他學校項目時不改動。日誌只印數量與公開檔案路徑，不印學校代號、名稱或網址。
- calendar.ics：依 SUMMARY 的 `[學校簡稱]` 前綴逐個 VEVENT 過濾（位元組不變），其他學校的 VEVENT 進備份檔；不認得前綴的一律視為 restricted。schoolcal.py build 仍會用還原後的完整事件重建。
- 逐校衍生目錄 docs/data/schools/<id>/ 與 docs/data/details/<id>/：切分時直接刪除、不備份；scrape.py、announcement_prune.py、detail_backfill.py 每輪都會由合併後的公告檔重建（測試以重建結果與原檔逐項比對）。
- scraper/restricted_sync.py：與 Edge Function `restricted-data-sync` 溝通（urllib）。`download`＝列出後逐一下載並比對 sha256（空 bucket 正常；未設定印 RESTRICTED_SYNC_NOT_CONFIGURED 並結束碼 0）；`upload`＝只上傳 sha256 有變的物件、再列出並讀回比對，`--prune` 才刪遠端多餘物件；失敗重試 3 次，未設定結束碼 1（fail closed）。日誌把物件名稱遮成 obj#雜湊。
- 組合動作 .github/actions/restricted-data（mode＝restore｜split）：split 的順序固定為 寫備份檔 → 上傳並讀回 → 才移除公開檔中的其他學校資料 → 洩漏掃描；任何一步失敗就整個工作失敗、不提交。呼叫端要在 `uses:` 步驟設 env：ANNOUNCEMENT_CONTENT_SYNC_TOKEN（secrets）、ANNOUNCEMENT_CONTENT_SYNC_URL（vars）、SUPABASE_PUBLISHABLE_KEY（vars 或 secrets）。
- 工作流程：scrape-hourly、announcement-prune、school-info-backfill、token-backfill、calendar-daily、pksh-windows-production 開頭還原、提交前切分；全部放進 concurrency group `scrape`（calendar-daily 原為 calendar-daily、pksh-windows-production 原為 pksh-production），避免同時覆寫同一批私有備份檔。排程頻率不變。ntfy 推播、會員內容同步、提醒目標同步都在切分前的完整資料上執行。census-south-once 只寫 reports/census，不碰這些檔案，未接入。
- 第一次執行：bucket 還沒有物件時還原視為正常，工作目錄維持原樣；切分時把全部其他學校資料上傳（等於播種），之後 main 上只剩嘉中。歷史提交仍含舊資料，需另行處理（改寫歷史或視為已公開）。
- 測試：tests/test_restricted_split.py（虛構三校樹的切分／還原／重複切分／中途失敗不動工作樹；同步客戶端對模擬伺服器；真實樹複本的完整往返與洩漏掃描；工作流程步驟順序）。tests/test_calendar_workflow.js 的 group 斷言改為 scrape。
- 管理員讀回（docs/restricted-data.js）：聯席管理員以上登入後，從私有 bucket 下載其他學校的 blob，與公開檔合併後重畫（公開資料先畫，不擋第一屏）；訪客與一般會員完全不碰 storage。以真實資料切分後交叉驗證：合併後各檔筆數與原檔完全相同。
- 正式環境（2026-11-09）：私有 bucket `restricted-data` 與唯讀規則（僅現役 owner／co_admin，經 can_read_restricted_data()）由使用者在 SQL Editor 執行；Edge Function `restricted-data-sync` v1 已部署（verify_jwt true）。實測：無金鑰、缺同步金鑰、不合法檔名全部被擋；非管理員與匿名者無法讀。
- 停用 staging-detail-backfill（會把全部學校提交到公開 staging 分支）。calendar-daily、pksh-windows-production 併入 concurrency group `scrape`。
- 已知：git 歷史仍含舊資料（需另案重寫歷史才能清除）；docs/school-registry.js、scraper/config.json 仍列出全部學校名稱與網址（設定，非收錄資料）；第一次排程跑完才會真正把其他學校搬進私有 bucket 並從倉庫移除。
- 版本：app v147、cy-news-v172（restricted-data.js v1）。

## 2026-11-09 切分第一次上線失敗的修正
- 第一次執行（合併 #123 後）：上傳私有儲存與讀回比對都成功，但最後的洩漏掃描抓到 `scraper/new_items.json`。這個檔案在 .gitignore 裡、從不提交，是誤報；工作流程依設計失敗、沒有提交任何資料（issue #124）。
- 修正：洩漏掃描略過 git 忽略的檔案（git check-ignore）；還原時私有儲存為準，先丟掉工作目錄裡其他學校的舊副本再合併，避免過渡期同一則公告出現兩份。
- 測試：tests/test_restricted_split.py 新增過渡期還原與忽略檔案；真實資料模擬（完整樹＋私有備份還原）無重複、各檔筆數一致。

## 2026-11-09 切分：提交一定帶上全部切分檔
- 第二次執行成功（公告、封存、校園資訊、行事曆只剩嘉中），但 `scraper/site_map.json`（嘉女網站地圖）、`scraper/events.json`、`scraper/school_backlog.json` 仍是完整版：切分有改到它們，但 scrape-hourly 的 `git add` 清單沒有列這幾個檔，所以沒提交。
- 修正：組合動作在套用切分後執行 `restricted_split.py stage`（把規則表裡每個檔案與目錄 `git add -A`），洩漏掃描改為 `verify --staged`（即將提交的內容與工作目錄不一致就失敗）。以 main 實際資料模擬：恰好清掉這三個檔。

## 2026-11-09 公開教學頁「教學：程式寫法」

- 新增 `docs/learn.html`：10 章（全貌、工具、網頁骨架、爬蟲、JSON、Actions 排程、PWA、規則式問校務、Supabase 與 RLS、守則與練習），附假資料搜尋練習與只存在本機的閱讀進度（localStorage `cyNews.learnDone.v1`）。
- 入口：「設定」頁卡片 `#learnEntry`、頁尾連結；Service Worker 收進離線清單，快取 `cy-news-v173`。
- 公開內容不含任何金鑰、專案代號、同步端點或限制學校的資料；`tests/test_learn_page.js` 擋這些字串。

## 2026-12-08 登入後問校務分頁當掉（記憶體暴增）的修正
- 症狀：主要管理員登入後在「問校務」發問，分頁卡住約 50 秒到 2 分鐘，記憶體一路漲到約 4 GB 後當掉；訪客問同一題約 1.8 秒就答好。
- 根因（在瀏覽器暫停 JS 取得呼叫堆疊與閉包狀態確認）：訪客階段的完整公告檔下載完成後，`fullPromise` 一直留著；登入後切到帳號的學校，`fetchData()` 換上新學校的精簡快照（partial），卻沒有清掉舊的 `fullPromise`。`loadFullData()` 因此一直回傳那個早已完成的舊下載，`state.partial` 永遠是 true，`askAssistant()` 的「等完整資料再重問」變成不停的 Promise 迴圈（微任務佇列清不完，主執行緒卡死、Promise 鏈一直變長）。同一原因也讓換學校後的搜尋、清單「載入更多」只看得到快照的 ~300 則。
- 修正（docs/app.js）：`fetchData()` 換上新資料時一律清掉 `fullPromise`；`loadFullData()` 的失敗處理只在這次下載仍是目前那份時才標記失敗；`askAssistant()` 只等一次完整資料，等完仍不完整就用手上的資料回答，不再無限重試。
- 測試：tests/test_pwa_notification.js 新增 testSchoolSwitchReloadsFullData（舊程式在「新學校的完整檔要重新下載」這一步失敗，新程式通過）；tests/test_load_performance.js 的接線斷言改成「只等一次」。本機 Playwright（iPhone 13、主要管理員登入）：同一題約 8 秒答出（含下載嘉中完整檔與會員摘要），記憶體最高約 71 MB，沒有再當掉。
- 版本：app v148、cy-news-v175（v174 保留給 PR #129）。

## 2026-12-08 全程式盤點清理與介面「有精神」
- 分支 `claude/cleanup-lively-ui`，兩個提交：清理（615dfcab）與介面。
- 清理（逐項確認沒有任何程式、測試、工作流程或頁面引用才刪，細節見提交說明）：三個過期工作流程（staging-detail-backfill、census-south-once、assistant-ocr-staging-sync，都不是排程觸發，抓取頻率不變）與 staging-validation 的 pksh-windows-live 工作；一次性比對輸出 artifacts/calendar-parser-1151；main 上沒人讀的 staging-data/pksh-metadata.json；前端 7 個沒人呼叫的函式、13 組沒有元素使用的 CSS class；爬蟲 3 個沒人呼叫的函式。
- 順手修：管理員問校務時，向私有 bucket 要嘉中（公開學校）的校園資訊，每次都換來一個 400；改成公開學校直接用公開檔。test_account_roles_contract 的過期錯誤訊息斷言（main 上原本就失敗）。
- 刻意保留：scrape.py 的 classify／extract_article_date（test_parser.py 直接呼叫）；capability-layer.js（account-config.js 用 document.write 載入）；tools/pksh-staging-overlay.js（手動的 pksh-windows-production 工作流程在用）；各模組重複的小工具函式（網站沒有打包工具，合併會增加載入順序風險，省不到幾百位元組）；可手動觸發的工作流程與 tools/ 手動工具。
- 介面：朱（印章）、金（點綴）、青（按鈕）三色；新色票 --seal-fill、--on-seal、--accent-2、--sun、--sun-soft、--sun-ink、--lift。刊頭漸層細線、印章蓋章動畫（只播一次）、主要按鈕漸層、分類膠囊選取變朱印、公告卡指到浮起、未讀卡片暖光、卡片連結改膠囊、問校務範例三色與輸入框聚焦光暈、側欄每個功能一個顏色。指到的效果只在有滑鼠的裝置出現；減少動態時全部關閉。
- 深色模式對比修正：舊 --seal #D0685A 在卡片上只有 4.49:1、朱底米白字只有 3.31:1；現在所有新舊文字配色在淺色、深色都 ≥4.5:1（逐對計算）。
- 驗證：本機全部測試 121 過、6 個失敗與 main 相同，都是環境缺東西（其他學校私有資料 3 個、Supabase 憑證 2 個、Tesseract 1 個）。Playwright（iPhone 13，淺色＋深色）截圖檢查；learn／legal／schools 頁與 main 像素比對沒有版面變化；PR #129 的標記頁在新樣式下正常；印章指到會轉、減少動態時不動。
- 版本：app v149、style v121、cy-news-v176（v174 給 #129、v175 給 #130，後合併的要解版本號衝突）。

## 2026-12-08 問校務語言模型訓練計劃（草案）

- 新增 `docs/qa-language-model-training-plan.md`：公告分類從規則走向「預訓練中文小模型＋本站標記微調」，規則保留，合併判斷；每一步有上線門檻，影子運行兩週後才切換。
- 實測（只用公開的 594 則嘉中標記）：規則 91.8%；字元片段小模型 5 折交叉驗證 77.1%，60 則測試 80.0%；加 1,032 則規則自動標記反而降到 76.7%。結論：瓶頸是人工標記量，且原「盲測」60 則已被調規則時看過（規則現為 95%），要先建新的凍結盲測集。
- 未實作任何程式；第 11 節三個決定（付費預標記、標記人力、分類層級）待使用者回覆。

## 2026-12-08 公告分類標記頁與階段 1 訓練工具（PR #129，未合併）

- 決定：不用付費語言模型；由主要管理員在正式站標記；分類先用網站的 13 類（使用者尚未明確選，計劃第 11 節註明）。
- 標記頁：`docs/announcement-labeling.js`（純邏輯，`CyNewsLabeling`）＋ `docs/admin-labeling-ui.js`（管理員介面的「公告分類標記」卡，只有 `admin_role = owner` 看得到）。
  - 盲測集：`fnv1a("blind:"+id) % 33 === 0` 且日期 ≤ 2026-12-08，約 300 則；全部合併資料（含私有 blob）載入後才看得到其他學校。
  - 訓練資料：規則判「一般」先出，再出規則判成少數類別的；畫面不顯示規則的猜測。
  - 可改答案、刪除、跳過、看內文（會員內文 API）、看原文；顯示雙人一致率；可下載全部標記 JSON（`cy-news-classification-labels` v1）。
- 資料表：`supabase/migrations/20261208100000_announcement_training_labels.sql`
  - `private.announcement_training_label`，主鍵（公告編號, 標記者），只存標題、處室、日期、學校、規則分類，不存內文。
  - 只能經 `owner_save_announcement_label`／`owner_delete_announcement_label`（只刪自己的）／`owner_list_announcement_labels`（分頁）存取，皆 security definer、先檢查 `is_app_owner()`。
  - pgTAP：`supabase/tests/database/announcement_training_label.test.sql`（14 項），接進 rls-local 工作流程。本機 Postgres 16 驗證過：匿名、副管理員、直接查表全擋；重標只留一列；第二位 owner 各一列；可重複執行。
  - 已於 2026-12-08 合併 #129 前套用到正式資料庫（權限查核：anon 無權限、authenticated 只能呼叫函式、函式內檢查 owner；表為空）。
- 前處理與訓練：`scraper/training_text.py`（NFKC、遮 Email／身分證／電話／長數字／名單／「同學、老師」前的人名）；`tools/classification_train.py`（`report`、`train`：TF-IDF 字元 1–3 ＋ 邏輯迴歸，與規則、合併判斷一起對盲測集比門檻；只印總數不印標題；盲測集的公告與同標題不進訓練；兩人意見不同的先排除）。依賴 `tools/requirements-train.txt`（scikit-learn，只有訓練時要）。
- 手冊：`docs/classification-labeling-guide.md`（13 類定義、邊界、假標題例子）。計劃文件改為定稿並標出已完成項目。
- 版本：cy-news-v174（announcement-labeling.js v1、admin-labeling-ui.js v1）。合併時 main 已到 v176（#130、#131），快取改為 cy-news-v177。
- 測試：`tests/test_announcement_labeling.js`、`tests/test_classification_training.py`。
- CI：rls-local 從 2026-11-06 起每個 PR 都失敗，原因是 `supabase/setup-cli` 裝最新版 CLI（3.x），不再接受 `config.toml` 的 `[inbucket]`；改名為 `[local_smtp]`（CLI 3.5.0 本機確認可載入設定）。
- 已知：`tests/fixtures/category_scoring_eval.json`（2026-11-22 起在公開倉庫）有部分標題來自嘉中以外的學校，有的標題直接寫出校名；上一筆說「594 則嘉中標記」不正確。這不是本 PR 造成的，是否移出公開倉庫待使用者決定。

## 2026-12-09 標記目標從 2,000 則降為 600 則
- 使用者覺得 2,000 則太多。規則已答對約 92%，標記頁先出規則沒把握與少見類別的公告，加上原有 594 則人工標記，共約 1,200 則，夠做第一輪實驗；模型仍追不上規則時再決定是否多標。盲測集維持約 300 則。
- `TRAIN_TARGET` 600（announcement-labeling.js v2、cy-news-v178）；計劃文件與標記手冊同步。
- 同時更正 #129 那筆：migration 已在合併前套用到正式資料庫。

## 2026-12-09 標記頁加上動態回饋
- 使用者希望標記時更順手。`admin-labeling-ui.js` v2：進度條改成會滑動的漸層條（原生 progress 留給讀螢幕軟體）、換題時卡片從右邊滑入、點到的分類按鈕閃一下、計數旁飄出「+1」、今天每 10 則／50 則與全部標完時有慶祝訊息（並有一圈表情符號散開）、Android 存檔時輕震一下。減少動態時只留文字。
- 修正：「今天標了幾則」原本拿伺服器的 UTC 日期比本地日期，台灣早上 8 點前會算成 0；改成本地日期（tests/test_announcement_labeling.js 在 Asia/Taipei 時區下驗證，舊程式失敗、新程式通過）。
- 驗證：本機 Playwright（iPhone 13、假資料、模擬 owner）連標 10 則：第 10 則出現慶祝訊息與散開效果、1.3 秒後動畫元素全部清掉、沒有錯誤；減少動態時沒有任何動畫元素。全部測試 123 過、6 個環境失敗與 main 相同。

## 2026-12-09 問校務關閉時顯示說明
- 使用者希望主要管理員關掉問校務時能寫一句話，讓訪客知道問校務為什麼不見了。
- 資料庫：migration `20261209120000_feature_closed_notices.sql` 新增 `public.feature_notices`（每個功能一句、最多 200 字、換行收成一行、空白代表刪除）。表本身不開放直接讀寫；`current_feature_notices()` 給 anon／authenticated 讀，`owner_set_feature_notice()` 只有主要管理員能寫。pgTAP：`supabase/tests/database/feature_notice.test.sql`（已加進 rls-local.yml）。
- 網站：管理員介面「PUBLIC／未登入權限」下方多一格「問校務關閉時顯示的說明」，跟權限一起儲存。訪客或已核准的一般使用者用不到問校務（PUBLIC 或「一般使用者功能」被關）時，網站最上方顯示「問校務暫時關閉：＋說明」；審核中的帳號、管理員、問校務開著時不顯示。說明只在用得到時才讀，說明文字一律用 textContent／value 放進畫面。資料庫還沒套用 migration 時不顯示、也不出錯，管理員儲存時會提示說明沒存到。
- 驗證：tests/test_feature_notice.js（訪客、一般使用者、審核中、登出、RPC 不存在；舊程式失敗）；本機 PostgreSQL 16 實跑 migration（anon／共同管理員被擋、owner 可寫、超過 200 字與未知功能被拒、空白清除）；Playwright 模擬訪客與 owner：淺色／深色橫幅、編輯欄位讀到現有說明、儲存與清除送出正確參數、沒有錯誤。
- 2026-12-09 PR #133 合併後，經使用者同意套用到正式 Supabase；確認 anon／authenticated 不能直接讀寫表、anon 只能讀說明、寫入只開給 authenticated（函式內再檢查主要管理員）、表是空的。

## 2026-12-09 本機 Qwen 分類比對工具
- 使用者覺得人工標記效率低，想試現成模型。決定用免費、可在本機跑的 Qwen3（Ollama），不用付費服務；使用者的電腦目前沒開放給雲端連線，所以由使用者自己執行。
- `tools/qwen_label_check.py`（只用 Python 內建模組）：讀標記頁下載的 JSON，逐則請本機 Qwen 猜 13 類之一（結構化輸出、temperature 0、不開思考），印出 Qwen 與規則各自和人工答案的一致率、各類平均 F1、每類找回率、最常認錯的組合，逐則結果存成 CSV 放在 JSON 旁邊。連 Ollama 不走系統代理。
- 測試：tests/test_qwen_label_check.py 用假的 Ollama 伺服器（分類清單和標記頁一致、回答解析、去重、只比盲測集、沒下載模型與 Ollama 沒開的提示）。還沒用真的模型跑過：雲端主機連不到 Hugging Face／Ollama 模型庫。
- 計劃書第 8.1 節記下試驗與判斷門檻；盲測集仍只能人工標、不能看模型猜測。
- 2026-12-09 後續：雲端主機改用 Hugging Face 下載 Qwen3-4B（GGUF Q4_K_M，sha256 7485fe6f…）在本機推論，比對使用者的 135 則標記：Qwen 一致 45%（各類平均 F1 0.40）、規則 30%（0.34）。不一致的不少是標記和手冊寫法不同（外部轉知、教師相關的歸類），兩個邊界待使用者決定。

## 2026-12-09 Qwen 先猜、人工只按對／不對
- 使用者決定：讓 Qwen 先標，自己只說對或不對（選「預先算好」：Qwen 在 GitHub Actions 免費跑，不架即時伺服器；選「不對再點正確分類」）。之後問校務也要用 Qwen 預先算好的結果（第二階段，尚未開始）。
- `tools/qwen_annotate.py`：用 llama.cpp 在執行機本地推論（沿用 `qwen_label_check.py` 的提示詞與 13 類 JSON 文法、不開思考），先檢查模型檔 sha256。只做「沒猜過」或「標題／處室／提示詞改過」的公告，新的先做，時間用完就先存，下次接著做；學校資料沒還原到時保留舊結果。輸出 `qwen/annotations.json.gz`（只有編號、學校代碼、分類、標題雜湊、版本，不存標題）。紀錄只印數量。本機實測：載入後每則約 2 秒（共用系統提示詞的快取），全部約 9,800 則預估一到兩次排程補完。
- `.github/workflows/qwen-annotate.yml`：每天台灣時間 03:17 一次＋手動觸發；自己的 concurrency group（不佔爬蟲的 `scrape`），不連學校伺服器、不提交檔案；llama-cpp-python 0.3.16 原始碼以 sha256 鎖定並編成通用 CPU 版本快取，模型快取並驗 sha256；還原私有資料後推論，只有 main 會上傳（`restricted_sync.py upload`，不 prune，讀回比對）；分支上手動執行＝試跑。
- 資料庫：migration `20261209150000_training_label_model_guess.sql` 在標記表加 `model_label`、`model_version`；盲測集的列不能有模型猜測（檢查條件）；save 函式改成十個參數（刪掉舊的八參數版本避免同名函式，舊的呼叫方式照樣可用），list 多回傳兩欄；權限不變（只有主要管理員）。pgTAP：`announcement_training_label_model.test.sql`（已加進 rls-local.yml）。本機 PostgreSQL 16 實跑：可重複套用、舊呼叫可用、猜測記下、一般改答案保留原猜測、盲測集帶猜測被拒、改成盲測集清掉猜測、未知分類被拒。
- 標記頁 v3：新增「Qwen 確認」模式（有猜測時預設進入）。畫面顯示「Qwen 猜：○○」和大的「對／不對」；不對才出現 13 個分類按鈕。只出盲測集以外的公告，Qwen 和規則意見不同的先出。存檔時記下 Qwen 的猜測與版本；計數顯示「Qwen 猜對 n 則（%）」。盲測集與訓練資料模式照舊不顯示任何猜測。猜測從私有儲存讀（只有管理員讀得到），還沒產生時 Qwen 模式按鈕停用。匯出 JSON 多 `model_label`／`model_version`。Service Worker `cy-news-v180`。
- 驗證：tests/test_qwen_annotate.py（假分類器：去重、新的先做、只補缺的、標題或提示詞改了重做、時間用完先存、單則出錯不中斷、紀錄沒有標題／編號／學校、模型雜湊不符拒跑、工作流程不上傳非 main）；tests/test_announcement_labeling.js 新增 Qwen 模式（盲測集不出題也不帶猜測、意見不同先出、舊模式維持八參數呼叫、統計與匯出）；Playwright 模擬 owner 與假猜測檔：對→存 Qwen 的答案、不對→點分類→存人工答案並記下 Qwen 猜測、回上一則可改、沒有錯誤。
- 待辦：使用者審核合併 PR；在正式 Supabase 套用 migration 20261209150000（需使用者同意）；合併後手動觸發一次 qwen-annotate 確認在 Actions 跑得動。
- 2026-12-09 PR #135 合併後，經使用者同意：正式 Supabase 套用 migration 20261209150000（135 則標記不變；anon 不能執行、authenticated 不能直接讀表、三個檢查條件都在）；PR #134 關閉（內容已在 #135）。手動觸發 qwen-annotate（limit 50）：llama.cpp 編譯約 1.5 分鐘，讀到 15,924 則，50 則全部成功、上傳讀回比對通過，公開紀錄只有數量。接著觸發不限數量的完整執行（每輪約 4,000 則，約 4 天補完）。

## 2026-12-09 Qwen 把比賽結果猜成競賽：加上標題修正
- 使用者確認完 Qwen 的前 50 則：44 則對（88%）；錯的 6 則中，3 則是把比賽結果（得獎名單、勇奪銀牌、出賽名單）猜成競賽，使用者認為這是最大的問題。
- `tools/qwen_annotate.py` 加上修正規則（`FIX_VERSION = "h1"`）：Qwen 猜競賽、標題有明顯的結果字眼（狂賀、榮獲、勇奪、得獎名單、頒獎典禮…）就改成榮譽榜；名單、第一名、佳作、優異這類較弱的字眼，只在標題沒有報名、辦法、計畫、規程、賽程時才改。保留 Qwen 原本的答案（`raw`），規則改版時舊的猜測直接重算，不必重新推論；提示詞不改，已經猜好的幾千則不用重做。
- 用使用者 185 則標記比對：Qwen 猜競賽、答案是榮譽榜的 7 則改對 6 則，沒有把對的改錯；嘉中公開資料中會被改的標題逐一看過，都是結果或名單。
- 標記頁讀到的版本變成「模型:提示詞.h1」，存檔時一起記下。`announcement-labeling.js` v4、Service Worker `cy-news-v181`。
- PR #136 經使用者同意合併。

## 2026-12-09 教師研習歸教職員（使用者決定）
- 使用者決定：給老師的研習歸「教職員」（與分類手冊一致）；「校友羽球賽賽程公告」標成榮譽榜是點錯。
- 正式資料庫的人工標記依此更正 8 則（1 則改回競賽、7 則標題明確是教師研習／教師增能／種子教師／教師觀議課的改成教職員；其中盲測集 5 則、訓練資料 3 則）。看不出對象是老師的研習沒有改。
- `tools/qwen_annotate.py` 修正規則改為 `h2`：Qwen 猜研習活動、標題或處室明顯是老師（教師、老師、教職員、校長、公（差）假…），而且標題沒有學生、師生、營隊等字眼時，改成教職員。同樣不重新推論，下一輪直接套用到已猜好的公告。前 50 則確認中 Qwen 猜研習活動的 3 則教師研習都會改對。

## 2026-12-10 Qwen 嘉中優先、token 補建 log 只印數字、兩件事的執行數字
- PR #138：`tools/qwen_annotate.py` 的 `load_items` 改成嘉中 → 嘉女 → 其他學校，每校內新到舊；`tests/test_qwen_annotate.py` 加順序測試。提示詞、修正規則版本、模型、時間預算、排程都沒改。
- PR #139：`scraper/detail_backfill.py` 讀失敗時原本會印公告編號，改成只印錯誤種類的數量；`tests/test_token_backfill.py` 加測試（log 沒有編號、標題、網址）。#139 之前那一輪 log 有 7 行印出編號（嘉中 4、嘉女 3），經使用者同意已刪除該輪 log。
- token 補建（`count=400 pdfs=30`，請求間隔 1.5 秒不變）：
  - 第 1 輪（12-10 00:00 觸發）：讀 220 則、失敗 7 則；token 化 3,193 / 3,373 則（嘉中、嘉女）。
  - 第 2 輪（12-10 01:31）：可讀的 0 則；token 化 3,195 / 3,375 則（多的 2 則是每小時爬蟲的新公告）。
  - 嘉中 2,319 / 2,460 則；沒有 token 的 141 則：讀過但沒東西可標 137、回過 404 的 4（其中 3 則也連續失敗 5 次）。補建程式不會再挑它們，嘉中、嘉女補建視為完成，第 3、4 輪沒有跑。
- Qwen 先猜分類（`limit=0`，每輪約 4.5 小時）：
  - 12-09 21:25 觸發的一輪：15,924 則、做 5,698、失敗 0、剩 10,176、存 5,748；上傳讀回比對通過。
  - 12-10 02:02 觸發的一輪（第一輪嘉中優先）：15,984 則、做 5,437、失敗 0、剩 4,799、存 11,185；上傳讀回比對通過。
  - 12-10 06:39 觸發下一輪（預計約 11:15 結束）。12-10 03:17 的排程沒有出現執行紀錄。
- 其他學校 token 化：只寫了提案給使用者決定，沒有實作。
- 另外發現：每小時爬蟲讀失敗時 log 會印公告網址（`scrape.py`），`schoolcal.py` 會印行事曆標題；尚未處理，等使用者決定。

## 2026-12-12 帳本補登：PR #141–#171（2026-12-10～12-12 已合併、未入帳）
> 補登依據：GitHub 上各 PR 的說明與合併時間、Actions 執行紀錄（2026-12-12 查核）。#140 之後的 PR 合併時都沒有同步寫進本檔，這裡一次補齊；細節以 PR 說明為準。#156 關閉未合併（內容已併入 #157）。

### 爬蟲、token 補建、內文同步
- #141 token 補建可選 `schools=all`（58 所，每校每輪上限 40），log 只印數字；#146 手動 token 補建間隔 1.5 → 0.5 秒（下限 0.5），學校回 429／5xx 或連線失敗另停 30 秒；每小時爬蟲維持 1.5 秒、排程不變。#163 計數另印成 `::notice::`。
- #142 爬蟲 log 只印數量（`scraper/log_counts.py`）：失敗不再印網址、標題、編號、學校代碼或例外訊息；`tests/test_log_counts_only.py` 動態＋AST 靜態檢查。上一筆「每小時爬蟲印網址、schoolcal 印標題」已由此處理。
- #145 內文同步匯出前先符合伺服器限制（附件 40 個、附件文字 12 萬字、摘要 1,200、片段 2,000），單筆不再讓整批 400。
- #152 內文同步不再把資料庫摘要清空（已被清空的嘉中 3,301 則摘要）；#153 手動 workflow「補回嘉中公告摘要」用 `extractive_summary.py` 重產摘要。
- #151 使用者 2026-12-10 決定：嘉中公告摘要與內文開放給未登入訪客（推翻 2026-11-03「內文一律不公開」），其他學校仍由資料庫 `can_view_school_content` 封鎖。
- #148 公告清理加 sweep 抽查舊公告連結（手動、間隔 1.5 秒、兩次 404 才下架），下架紀錄留標題不留內文；#149 公開資料保留 `link_checked_at`。2026-12-10 14:34 已跑一輪公告清理（main 提交 f358333）。
- #161 附件 PDF 表格頁保留欄位（`attachment-text-v4`）；#162 沒有文字層的頁面逐頁 OCR（每份最多 8 頁、超過 80 頁讀前 80 頁，`attachment-text-v5`）。**#162 只用假 OCR 測過，尚未用真的 Tesseract 驗證**（CI 沒有工作流程在 PR 上跑 `test_local_ocr.py`）。

### Qwen 先猜分類
- #143 Qwen 猜測匯出（只限嘉中，手動，附件保留 1 天，給人工複查）。
- #147 修正規則 h3（使用者 2026-12-10 同意）：依 Claude 讀嘉中 2,460 則內文的標準答案補常見錯法，主分類正確率 58.1% → 74.6%（改對 412、改壞 2）；不重新推論。
- #150 嘉中公告改用 Claude 讀內文後的主分類＋次分類（`docs/data/cysh-labels.json`、`docs/category-labels.js`），載入失敗退回規則分類。原標「預覽、先不要合併」，使用者 2026-12-11 合併。
- 「Qwen 先猜分類」排程 12-11、12-12 皆成功。

### 問校務
- #144 推薦問題不送截斷標題、「注意事項」不亂配文件、還書找對段落；#155 「書怎麼還」不再讀成「書還」（`search-query.js` `rephrase()`）。
- #157 嘉中語意搜尋：`Xenova/bge-small-zh-v1.5` int8（繁轉簡），向量檔 `docs/data/qa-vectors/` 由 `qa-vectors.yml` 增量建置；只在打開問校務時載入，失敗退回關鍵字引擎；加權 RRF（語意 0.5）＋指標答案門檻 0.6。200 題 test 引用正確來源 0.495 → 0.646。**未在真的 iPhone Safari 驗證**。#158 排程抓取完成後也會更新向量。
- #159 可／不可只看跟問題同一件事的句子；#160 只說主題時不貼得獎名單、「我不是要名單」算更正；#164 答案下方「看公告原文」、整理版不列空時間行；#165 「去哪裡看」直接給學校系統連結；#167 認得「週輔」等口語與簡稱；#168 問原因列出各類、「週輔可以請假嗎」不回不可以；#169 寒／暑假、上／下學期、第幾次段考、高一～高三互斥。
- #166 設定頁「外觀風格」五種（`themes.css`、`theme-picker.js`）。
- #170 問校務整體測試（研究報告第一階段）：`tools/qa-bench/suite.js` 2,839 題（含變形題、dev／test 分割）、`qa-suite.yml` 在改到問校務程式的 PR 比較 base 與 PR，整體答對率掉 ≥1 個百分點、換說法改變多 ≥1 個百分點或無答案題硬答變多即失敗。main 基準 70.3%（426/606）。
- #171 依錯誤原因的結構性修正：整體答對率 70.3% → 76.6%（dev 68.5 → 76.4、test 72.1 → 76.7），換說法答案改變 13.6% → 0%。版本 assistant-qa v104、app v157、cy-news-v198。剩下 142 題錯誤裡約 42 題是**詞彙落差**（K書↔自修室、消過↔銷過、不服↔申訴、班長↔幹部、嘉獎↔獎勵標準表），研究報告建議第五階段「Qwen 離線產生詞彙卡」，PR 註明需另外確認。

### 最終狀態（2026-12-12 查核）
- main HEAD `0fa41cf`（#171）；沒有開著的 PR 或 issue；近期 Actions（抓取、向量、Qwen、行事曆提醒、Pages）全部成功。
- 研究報告全文不在 repo 與 Google Drive（Drive 只有 2026-10-14 的舊版對標報告），各階段內容以 #170／#171 說明為準。

### 下一個允許動作
1. 第五階段：Qwen 離線詞彙卡（使用者 2026-12-12 指示「繼續實行尚未完成的工作」），只用 dev 調整、test 驗證，以 PR 交付。
2. 補驗證 #162：用真的 Tesseract 跑 `tests/test_local_ocr.py` 與逐頁 OCR 路徑。

## 2026-12-12 #162 逐頁 OCR 實機驗證（雲端主機，Tesseract 5.3.4＋chi_tra）
- `tests/test_local_ocr.py`（真的 Tesseract、Noto CJK 字型、`scraper/requirements-ocr.txt` 的 PyMuPDF／Pillow）：全部通過。
- 混合 PDF 實測（第 1 頁有文字層、第 2 頁是掃描圖，內容虛構）：`extract_embedded_text(enable_ocr=True)` 只 OCR 第 2 頁（`ocr_pages [2]`、信心 96.06、`attachment-text-v5+local-ocr-v2`），辨識結果與原文逐字相同，第 1 頁文字層保留；關掉 OCR 時沒有第 2 頁的字。上一筆「#162 尚未用真的 Tesseract 驗證」已關閉。
- 沒有改程式；驗證腳本只在雲端主機暫存，不提交。

## 2026-12-12 第五階段：Qwen 離線詞彙卡（分支 `claude/focused-dirac-gdi4wz`，尚未開 PR）
> 依據：研究報告第五階段（#171 說明列為下一步）；使用者 2026-12-12 指示「繼續實行尚未完成的工作」。只用 dev 選設計，test 只做最後確認；提示詞不放具體例詞，測試檢查不含整體測試題的說法。

### 做了什麼
- `tools/qa_vocab_cards.py`：本機 Qwen3-4B Q4_K_M（先驗 sha256）讀嘉中學生手冊與學校網頁，寫出學生會用的說法（terms）與問句（questions）；不開思考、temperature 0、JSON 文法；長文件分三段讀；增量（內容雜湊）、時間預算、單份失敗不中斷；log 只印數量。整理規則：去重、拿掉標題已有與空泛的字、清掉問句尾巴的引號逗號、不收「X小姐／X先生／X女士」。
- 網站：`docs/qa-vocab.js` 把說法放進 `item.vocab`，`search-query.js`（v65）與 `assistant-qa.js`（v105）一起比對；`qa-semantic.js`（v3）`mergeIndexes` 把卡片向量併進主索引，讀不到就照舊；只在問校務、範圍含嘉中時載入；卡片向量不進 SW 快取（cy-news-v199、app v158）。
- `tools/qa-bench/build-vocab-vectors.js`：每份文件兩段：「章名：全部問句」與「章名：說法…」（chunking `vocab-v2`）。
- 整體測試：`suite.js embed` 同時算有卡／沒卡兩份排名，依受測網站有沒有卡選用；`qa-suite.yml` 卡片改動也觸發。
- `.github/workflows/qa-vocab.yml`：只能手動觸發，分支上只試跑，main 才提交 `docs/data/qa-vocab/`。
- 資料：`docs/data/qa-vocab/cysh.json` 265 份（手冊 47＋學校網頁 218，0 失敗；平均 8.6 個說法、6.4 個問句；119 KB），向量 530 段（284 KB）。雲端主機 4 核心約 3.5 小時。

### 段落設計（dev，只有手冊 47 章的卡，基準 232/305）
- 每個問句一段 +7 −5；每題前面加章名 +5 −2；**章名＋全部問句接成一段 +4 −1（採用）**。短問句單獨成段時向量幾乎只剩「…會被罰嗎／可以…嗎」的句型，會把同句型的問題拉到錯的章節。

### 整體測試（2026-12-12 資料，對照 main `0fa41cf`）
| | main | 詞彙卡 |
|---|---|---|
| 整體 | 75.9%（460/606） | 76.6%（464/606） |
| dev | 76.1%（232/305） | 77.4%（236/305），+5 −1 |
| test | 75.7%（228/301） | 75.7%（228/301），+3 −3 |
| 200 題標準題 | 133 | 137 |
| 口語問法 | 63/77 | 62/77 |
| 依手冊章節寫的題目 | 254/299 | 255/299 |
| 沒答案的題目沒硬答 | 10/30 | 10/30 |
| 有回答但出處錯 | 102 | 101 |
| 該答卻說找不到 | 24 | 21 |
| 換說法答案改變 | 0/2084 | 0/2084 |
| 對照詞互換仍引用原本那則 | 11/58 | 11/58 |
- **test 沒有淨進步**：dev 的 +4 大多是選設計時的效果，不能當成可推廣的改善。
- 只用說法做關鍵字比對（不用卡片向量）：606 題 **0 題改變**。原因：44 題的問句含有正確文件卡片上的說法，其中 29 題本來就答對，其餘 15 題錯在別的文件也有同一個詞（例：班聯會），說法沒有帶來新資訊。Qwen 3-4B 寫的說法多半是文件裡已有的字；K書、翹課、耳環這類學生口語一個都沒寫出來。
- 沒有卡片資料時，這個分支 2,839 題與 main 逐題相同。
- 測試：JS 113 個，失敗 4 個（pksh_staging_overlay、reviewed_validity_cases、rls_behavioral、rls_deployed）；Python 37 個，失敗 2 個（local_ocr 缺 PyMuPDF、school_registry_sync 缺私有學校資料）；6 個在乾淨的 main 上同樣失敗。`test_parser.py` 通過；沒有改 `scraper/`。

### 下一個允許動作
1. 使用者看過數字後決定：要不要開 PR、要不要合併（test 持平、dev +4、「該答卻說找不到」少 3）。
2. 若要真的補上學生口語，需要使用者確認方向：較大的模型（CI 的 CPU 跑不動，需另找地方）或由人審核的口語對照表；公告（2,920 則）做卡片在 CI 的時間預算內不可行，需要分批設計。

### 使用者決定（2026-12-13）
- 第五階段**先不要合併**（評分沒有上升，test 持平）；分支保留，不開 PR，等使用者確認一件事後再決定。

### 研究：換模型與「在地顧問」分工（2026-12-13，只在 dev 上比，實驗檔案不進 repo）
- 公平重比：8 個手冊章節、同一個 prompt，所有模型都加 repeat_penalty 1.15（Gemma 另測 1.0）。指標「新說法比例」是卡片上不在原文裡的說法所占比例，換句話說和杜撰都會算進去。
  | 模型（GGUF Q4_K_M） | 新說法比例 | 秒/章 | 觀察 |
  |---|---|---|---|
  | Qwen3-4B（現役） | 56% | – | 基準 |
  | Qwen3-8B | 69% | 43 | 換句話說多，偶有簡體字與杜撰 |
  | Llama-3-Taiwan-8B | 27% | 54 | 多半照抄原文 |
  | Breeze2-8B | 32% | 56 | 多半照抄，偶有怪詞 |
  | Gemma-3-12B | 70% | 74 | 最像學生口語（曠到、出包、佔位子），雜訊也最多 |
- 手冊 47 章整份換成 Qwen3-8B 卡片：dev 236/305，4B 是 235，main 是 232；兩者修好的題目不同，都改壞 g-g256。差 1 題，在雜訊範圍內。
- 分工方案：以 Qwen3-4B 卡片當底稿，請顧問模型只補台灣高中生口語，合併到 terms（上限 12）。兩種排法：A 原詞優先、B 口語優先最多 6 個。
  | 顧問 | A | B |
  |---|---|---|
  | Gemma-3-12B（335 個口語詞） | 235 | 234 |
  | Qwen3-8B（279 個口語詞） | 235 | 235 |
- 原因：dev 中正確答案在手冊的 193 題，只有 13 題（Gemma）、4 題（Qwen3-8B）的問句含有顧問寫的詞，而且多半是「午休」「畢聯會」這類原本就有的字。模型想像的口語（爽假、早七早八、摸蝦）和題目裡真實的問法幾乎沒有交集。
- 結論：瓶頸不在模型大小或產地，而在「同一個詞出現在多份文件時怎麼選對那份」（前面的 15 題錯題也是這個原因）。單靠 LLM 產生說法已經到頂；要再進步，應改做文件間的區辨（例：章名／段落權重、重排序），或由人審核真實學生問法的對照表。
- 第五階段狀態不變：分支保留，不合併、不開 PR。

### 診斷：字級聯想有多少空間（2026-12-13，只讀 dev 結果檔，不改程式）
- 對象：手冊卡（hb4b）版本在 dev 上答錯、且有標準答案的 59 題，比對問句與正確文件的字面重疊（扣掉「怎麼、嗎、可以」這類虛字）。
  | 類型 | 題數 | 意義 |
  |---|---|---|
  | 問句和正確文件已共用兩字詞 | 50 | 字面早就對上，錯在選文件 |
  | 只共用單一個少見字 | 5 | 字級聯想可能幫得上 |
  | 完全沒有共用字 | 4 | 翹課、動物醫生（獸醫）、營養午餐、打卡；需要詞義知識 |
- 5 題「只共用單字」中，真正有機會的是 2 題（翻牆↔越牆、學校代表的樹）；另外 3 題的字（逾、早）也出現在被選錯的那份文件。字級聯想的上限約 2/305。
- 50 題中，13 題被選錯的文件也含有全部共用詞，11 題含有一部分；26 題被選錯的文件不含共用詞，卻仍然排在前面，代表排序或規則本身選錯。
- 結論：字級聯想作為主力的空間很小；最大的一塊是「已對上字卻選錯文件」（50/59），下一步應先研究這 50 題的排序原因。

### 診斷：字級分數能不能分辨文件（2026-12-13，離線成對比較，只用 dev，不改程式）
- 方法：答錯的題，比較「正確文件 vs 系統選的錯誤文件」；答對的題，比較「正確文件 vs 語意排名最高的非正確文件」（找得到對手的 92 題）。字級分數用單字 BM25，查詢和文件都先繁轉簡，扣掉虛字。
  | 分數 | 答錯題偏向正確文件 | 答對題仍偏向正確文件 |
  |---|---|---|
  | 單字 BM25 | 29/46 | 73/92 |
  | 單字 BM25 + 從學校語料自學的字聯想 | 29/46 | 73/92 |
  | 單字 BM25 + bge 輸入層字向量聯想（相似度 ≥0.3） | 30/46 | 73/92 |
- 從學校語料自學字聯想：語料太小（3,310 份），鄰居是雜訊（曠≈屑、獸≈賭）。
- bge-small-zh 的輸入層字向量只對簡體字有意義（繁體字彼此相似度 0.8–0.9，等於沒訓練到）。轉成簡體後：没≈无/不/未、缺≈匮/乏、逾≈违/超；但「假」學到的是「伪、谎」，不是請假。翻≉越。聯想層只多救回 1 題（g-g256 圖書館可以吃東西嗎），沒有改壞。
- 結論：單字訊號本身有分辨力（答錯題中 63% 偏向正確文件），但單獨使用會讓約 21% 答對題翻盤；聯想層目前貢獻很小。下一步若要驗證，需把單字 BM25 當成第三路排名放進 RRF，在 dev 上跑完整評分。

### 實驗：單字排名作為 RRF 第三票（2026-12-13，只在 dev 上跑）
- 做法：離線為每個問題算單字 BM25 排名前 50（繁轉簡、扣虛字），在 `fuseSemantic` 為已在候選中的文件加 `w/(k+名次+1)`。只有 qa-bench 傳入 `--char-rankings` 時生效，網站行為不變（commit a3f71a9）。
  | 單字權重 | dev 答對 | 修好 | 改壞 |
  |---|---|---|---|
  | 不加（基準，分支現況） | 236 | – | – |
  | 0.5 | 236 | 3 | 3 |
  | 1 | 236 | 3 | 3 |
  | 2 | 233 | 4 | 7 |
- 修好的包括「書逾期會怎樣」（逾＝逾期，正是單字訊號）、「夜校白天可以上班嗎」、「進修部補交作業的期限」；改壞的有「校慶擺攤的位置」「圖書館可以用插座充電嗎」「社團要準備哪些文件」。
- 結論：單字當全域投票是零和交換，權重加大就淨退步；成對比較看到的訊號，放進完整系統後被規則與其他排名抵銷。不再加權重；若要繼續，只能做「兩份文件幾乎平手時才用單字決勝」，但那需要再調門檻，容易對 dev 過度擬合，先不做。未看 test。

### 研究：訓練中文聯想（2026-12-14，只用無著作權疑慮的材料，實驗檔案不進 repo）
- 使用者指示：不做有著作權疑慮的事。他校手冊、教育部辭典（CC BY-ND，禁止改作）、中文詞彙網路 CWN（僅限學術、禁止重製）都不用。使用的材料：
  - 教育部主管法規 1,278 部：全國法規資料庫，經 kong0107/mojLawSplitJSON 取得；法律與命令依著作權法第 9 條不受保護。
  - 嘉中公開資料：本專案原本就在用。
  - Chinese Open Wordnet 1.1：WordNet 式寬鬆授權，保留版權聲明即可。
  - bge-small-zh-v1.5：MIT 授權。
- ① 詞向量：法規加嘉中資料共 424 萬字，用 jieba 分詞後訓練 word2vec。聯想品質不錯：旷课≈缺课/早退/迟到，请假≈事假/病假/假单，缺席≈缺勤/旷课。
- ② COW：校園詞彙幾乎是空白（旷课、请假、迟到、逾期、社团都查不到），強項是一般名詞（手机≈移动电话）。
- ①② 的評分方式：用詞級 BM25 排名，把聯想到的詞以 0.5×相似度的權重加入查詢，當成 RRF 第三票（權重 1）。dev 成績：不擴充 232、w2v 234、COW 233、兩者 234；不加第三票是 236。聯想讓第三票多答對 1～2 題，但第三票這個機制本身先扣 4 題，淨值是負的。
- ③ 對比式微調 bge-small：
  - 訓練資料：字彙卡練習題 1,542 題，每題配一個「最容易混淆」的反例（用原模型挑出）。留 10% 的卡片當驗證，這些卡片對應的文件完全不參與訓練。
  - 轉檔：ONNX 加動態 int8 量化。用同一套流程重轉原模型當對照組，dev 237（原本 236），表示這套流程本身有 ±1 的雜訊。
  - 微調後，相似度的整體刻度往下移（第一名平均 0.72 → 0.66），系統的回答門檻是 0.65，造成大量「該答卻不答」。改用分位數對齊校準：只用所有問題的分數分布，不用任何標準答案。
  | 版本 | 驗證卡片第一名命中 | dev | test |
  |---|---|---|---|
  | 原模型（對照組） | 33.1% | 237 | 229 |
  | 只練手冊（已校準） | 45.8% | 233 | – |
  | 手冊題 + 1,500 組公告「標題→內文」複習（已校準） | 44.0% | 238 | 228 |
  - 只練手冊會偏科：手冊章節題 128 → 130，標準題 73 → 69。加入公告複習後回到 238，也修好「翻牆」（越牆），但對照組只有 +9 −8。test 是 +6 −7，持平。
- 結論：三條路在驗證卡片上都看得到真實的學習效果（33% → 44～46%），但放進完整系統後都沒有可推廣的淨進步。系統的上限目前卡在規則和融合邏輯，不在模型的聯想能力。網站和模型都沒有改動。

### 實驗：排序學習取代人調的融合公式（2026-12-14，只在 dev 上評估，未看 test）
- 先統計 dev 的 69 題錯題是錯在哪一個環節：
  | 環節 | 錯題 |
  |---|---|
  | 排名後摘要回答（answered） | 21 |
  | 判定資料不足（insufficient） | 12 |
  | 語意指向（semantic_pointer） | 7 |
  | 規則直接回答（rule，共 133 題） | 13 |
  | 其他 | 16 |
- 程式（預設不啟用，網站行為不變）：
  - `fuseSemantic` 為每個候選算 8 個特徵：關鍵字名次、語意名次、語意相似度、關鍵字分數比例、有無關鍵字票、有無語意票、學校規定頁、學生手冊。
  - qa-bench 傳入 `--ltr FILE` 時，改用「權重·特徵」排序；`makeRunner` 的 `capture` 參數可以取出候選特徵。
  - 健全性檢查：用等同原公式的權重 `[1, 0.5, 0…]` 跑，dev 是 236，和原本一致。
- 訓練資料：字彙卡練習題 1,708 題，按卡片分成兩折。某一折的題目在作答時，系統裡只放另一折的卡片（詞彙卡向量和關鍵字都是），這樣練習題不會被自己的卡片「看到答案」。正確文件出現在候選中的有 1,221 題，平均每題 27 個候選。訓練方法是成對邏輯迴歸：正確文件對最難分的 40 個候選。
- 交叉折驗證（第一名選對題數，滿分 1,221）：
  | 融合方式 | 第一名選對 |
  |---|---|
  | 人調公式 | 413 |
  | 6 個特徵 | 474 |
  | 8 個特徵 | 631 |
  - 8 個特徵版學到「學校規定頁 +8.7」，這是練習題的偏差：練習題的正確答案全部是學校規定頁。
- 6 個特徵版的權重：語意相似度 +9.6、有語意票 −13.2，等於語意相似度要超過約 0.72 才加分；語意名次 10.2、關鍵字名次 0.7。
- dev 結果：
  | 版本 | dev | 修好 / 改壞 | 出處錯 | 該答卻說找不到 |
  |---|---|---|---|---|
  | 人調公式 | 236 | – | 46 | 12 |
  | 6 個特徵 | 236 | 8 / 8 | 42 | 16 |
  | 8 個特徵 | 236 | 6 / 6 | 45 | 13 |
- 結論：學到的排名讓「出處錯」少 4 題，但多出的正確第一名被下游的「找得到答案才回答」規則擋下，變成「該答卻說找不到」多 4 題。排名和回答與否必須一起學；下一步是訓練回答判斷器，或把下游的取捨規則一起納入特徵。

### 實驗：學到的回答判斷器（2026-12-14，只在 dev 上評估，未看 test）
- 位置：`semanticPointer`。系統準備說「找不到」時，由判斷器決定要不要指向排名第一的文件（排名用排序學習的 6 特徵權重）。
- 判斷器的特徵：第一名融合分數、與第二名的分差、語意相似度、關鍵字分數比例、有無關鍵字票、有無語意票、是否為學校規定頁、常數。只有 qa-bench 傳 `--gate` 才啟用。`makeRunner().answer(q, { drop })` 可以拿掉指定文件再作答。
- 教材：卡片題沿用交叉折，每題作答兩次：（a）原樣作答，第一名正確才標「該答」；（b）拿掉正確文件和同一份規定的頁面，一律標「不該答」。共 855 個案例，其中 90 個「該答」。
  - 原樣作答的 353 個案例中，第一名只有 25% 正確；人調門檻會出手 604 次，錯 518 次。
- dev 結果：兩個判斷器版本都是 221（基準 236）。版本 A 用全部教材、C=10；版本 B 只用答案存在的案例。
  | 版本 | dev | 該答卻說找不到 | 沒硬答（沒有答案的題目） |
  |---|---|---|---|
  | 基準 | 236 | 12 | 4/15 |
  | 判斷器 A／B | 221 | 37～38 | 7/15 |
  - 判斷器把原本正確的語意指向大多擋掉（例：受傷怎麼送醫、早修幾點開始、租屋問題問誰）。
- 原因：教材分布和實戰不符。交叉折讓系統在練習時少了自己的卡片，第一名正確率只有 25%；實戰的語意指向約 72% 正確（25 題中 18 題）。「拿掉正確文件」的反例又占六成，判斷器因此學成幾乎永遠不答。
- 結論：不在 dev 上調門檻補救，那等於用考題調參數。要讓回答判斷器可靠，需要分布接近真實的教材，例如由人標記的真實提問，或在不洩漏的前提下讓練習時的系統和實戰一樣完整。回答判斷器暫不採用；程式介面保留，預設不啟用。

### 使用者決定（2026-12-14）：真人題目＋模型標記＋人工抽檢
- 使用者會準備 500 多題真人提出的問題（原文不改）。題目不進公開的 repo。
- Claude 負責標記：直接讀嘉中原始文件（手冊章節、公告、學校網頁）判斷答案，不看問校務系統的輸出。每題給出正確文件（附連結）、證據原文、答案摘要、信心（高／中／低）、是否沒有答案（查過哪些地方）、備註。
- 使用者抽檢：「低信心」與「沒有答案」的題目全部檢查，其餘隨機抽 50 題。合格標準：50 題錯誤不超過 2 題；不合格就找出共同原因，整批重新標記。
- 通過之後：先剔除和 dev／test 重複或近似的題目，切出約 120 題作新驗證組（鎖起來不碰），其餘用來訓練排序權重和回答判斷器。新驗證組、舊 dev、舊 test 三組都進步才採用。
- 已知風險：標記者和系統都是語言模型，盲點可能相同，人工抽檢是唯一打破循環的環節。
