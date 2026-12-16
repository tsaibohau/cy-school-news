# 專案
校務公告 PWA。`scraper/` 爬蟲，`docs/` 網站（GitHub Pages）。
資料流：Actions → scrape.py → announcements.json → 網站。
後端 Supabase；staging 與正式環境分開，main 就是正式版。

# 流程
1. 開工先同步遠端 main，讀 `PROJECT_LEDGER.md`，從最後成功點繼續。
2. 一次只做一個功能。先說明原因、修法、驗證方式，我同意才改。
3. 在 `claude/xxx` 分支修改並開 PR，我說「合併」才合併。只有我明確指示的小修改可直推 main。
4. 完成時附上實際測試結果。改爬蟲或解析邏輯必跑 `python tests/test_parser.py`。
5. 完成、失敗或中斷都寫進帳本：成功點、失敗點、已排除原因、下一步。

# 鐵則
- 不手動修改 `announcements.json`；衝突以 main 為準。
- 不更動 Actions 排程頻率；有必要時先問我。
- 資料庫變更一律用 migration，並保留 RLS。
- 密鑰、題庫原文不得進 repo；測試只用改寫過的句子。
- 不放其他學校的資料；資訊條不寫教職員姓名。
- 新功能若會送出資料，要更新隱私說明頁。
- 不用付費服務。找根本原因，不為了分數灌題目。

# 溝通
用繁體中文，先講原理再給選項。
