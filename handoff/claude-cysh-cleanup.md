# claude-cysh-cleanup 交接筆記

- 目標：把和嘉中無關的程式碼從這個專案移除，嘉中的功能完全不變。
- 最後成功點：第一批 = 分支 `claude/cysh-cleanup-1`、PR #214（刪 27 個檔案、改 3 處引用），Bohau 12-23 19:37 說「合併」後合併，main = f08ede8f。退回方法：對 f08ede8f 開一個 revert PR。
- 第二批：PR #216，Bohau 12-23 19:58 說「合併」，檢查後 22:16 合併，main = 6f4b9e95，快取 v235。退回方法：revert 6f4b9e95，再把快取號改成下一號。
- 合併後看過：五個分頁、問校務兩題正常；第一次新程式的抓取 51353603189 成功（約 2 分半），公告 1,549 則、封存 1,011 則，一則都沒少，全是嘉中；私有備份 75 個檔合併後沒有被動過。
- 小事：洩漏掃描會印「WARNING 2 entries」。那是 `scraper/fetch_state.json` 裡爬蟲自己的兩個記事欄（`__source_status__`、`__member_detail_backfill__`），只有嘉中網址，不是外洩。第三批可以順手把它們算成公開。
- 小事：11 個嘉中列表頁回報錯誤，合併前每次也是 11 個，不是這次造成的。
- 等誰決定：第三批，要 Bohau 另外點頭。
- 下一個唯一動作：沒有。
- 更新時間：2026-12-23T22:23+08:00

## 第二批：名單縮到只剩嘉中（會動到網站檔案，等新介面上線）

照順序做：

1. **爬蟲先只抓嘉中。** `scraper/config.json`、`scraper/school_registry.py`、`docs/school-registry.js` 三份名單在同一個提交一起縮，因為 `test_school_registry_sync.py` 會比對。
2. **補三個洞（同一個 PR）：**
   - 洩漏警報會變瞎。`restricted_split.py verify` 是拿 `docs/school-registry.js` 的學校代號來找外洩。實測：名單縮成一間後，故意放一筆別校資料，警報回報「沒問題」；用完整名單掃同一份就抓得到。做法：把其他學校的代號和網域另存一份給掃描器用，留到第三批才刪。
   - 切分本身仍然安全。實測拿切分前的舊資料（57 間別校）配只剩嘉中的名單去切，10,237 筆別校資料全部移走，用完整名單掃描也是零外洩。因為它是「只准嘉中留下」。
   - 網頁 `visibleSchool()` 是「藏起名單上的別校」。名單縮短後，別校變成「不認識」，管理員合併私有資料時反而會顯示出來。要改成「只顯示嘉中」，並停止合併私有資料。
3. **選過別校的裝置要退回「全部」。** `app.js` 的 `loadSchool()`、登出後的 `restoreAnonymous()` 和訪客設定會直接沿用存著的學校代號。代號不在名單時，公告清單會被篩成空的。找不到就改用 `all`，不刪使用者存的設定。
4. **拿掉別校 adapter**：先拿掉 `adapters/__init__.py` 最後一行匯入，再刪 `ccms`、`ischool_json`、`parser_cms`、`tadnews`、`wordpress`，以及 `test_source_adapters.py`、`fixtures/sites/`、`fixtures/tls/`、`scraper/certs/`。留 `__init__.py` 和 `common.py`。
5. **改寫測試**：11 個測試拿別校當例子（清單：test_assistant_qa、test_calendar_adapter、test_list_dates、test_pwa_notification、test_qa_school_docs、test_relevance、test_restricted_schools、test_school_info、test_school_sites、test_token_backfill；test_pksh_windows_handoff 第一批已刪）。
6. 清零星的嘉女段落、說明頁文字；最後才加版本號（`index.html`、`sw.js`）。

不要刪：`cross-school.js`（活動頁用它整理資料）、`activity-overview.js`、`schools.html`、`adapters/common.py`。`sw.js` 的 `SHELL` 少一個檔案，離線快取會整個裝不起來。

### 第二批實際做法和計畫不同的地方

- 私有備份改成「凍結」（`docs/restricted-files.json` 的 `private_copy`）：工作流程不下載也不上傳，別校資料一筆都不動。照舊還原再上傳的話，名單變短會把幾個檔裡的學校清單洗成空的。
- `school-registry.js` 留著附近學校的校名，問校務才會對「嘉女…」的問題照實說沒有開放。
- `test_source_adapters.py` 沒有刪，改寫成嘉中的主迴圈、TLS、舊日期測試。
- `scraper/school_rules.py` 只有嘉女用，一起刪了。

## 第三批：拆掉「分開存放」（只有方案，要 Bohau 另外點頭）

前提：第二批上線，且公開資料穩定只有嘉中。

1. 先決定私人儲存區裡別校資料的去留：另外備份、保留或刪除。這是 Bohau 的決定，代理不要動。
2. 把 6 個工作流程裡的 `restricted-data` 還原／切分步驟拿掉：scrape-hourly、calendar-daily、announcement-prune、school-info-backfill、token-backfill、qwen-annotate。
3. 留一個「公開檔只能有嘉中」的小檢查，取代原本的洩漏警報。
4. 刪 `restricted_split.py`、`restricted_sync.py`、`restricted-files.json`、`restricted-data.js` 和對應測試。
5. 資料庫的 migration 舊檔不刪；要停用函式或權限，另寫新的 migration。

## 禁止重做／已排除

- 不改寫 git 歷史、不刪分支、不動資料庫裡的別校資料和使用者資料。
