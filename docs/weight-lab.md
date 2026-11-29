# 權重實驗室

在 GitHub Actions 上評估搜尋、問校務與公告分類的權重。內文是會員內容，所以評估在 CI 機器上進行，
**只把分數、權重與公告編號帶出來，內文不離開受保護的環境**。

## 跑什麼

| 項目 | 資料 | 說明 |
|---|---|---|
| 標準題 | `tests/fixtures/qa-gold-2026-10-26.json` | 2026-10-26 人工標註的 20 題，在目前的嘉中資料上重問一次 |
| 改寫題組 | `tests/fixtures/weight-lab/paraphrase-groups.json` | 同一個意思、不同問法，看答案來源是否一致 |
| 搜尋排名 | `tests/fixtures/search-ranking-cases.json` | 搜尋題的 MRR |
| 分類器權重掃描 | `tests/fixtures/category_scoring_eval.json` | 掃 `TITLE_MULT`、`OFFICE_MULT`、`MIN_SCORE`；只用訓練組挑選，保留組與新資料組只用來驗證 |

每次都跑「訪客（只有標題）」；設定好下面的金鑰後，也會跑「會員（含內文）」，兩者並排比較。

## 怎麼跑

GitHub → **Actions** → 左側「權重實驗室」→ **Run workflow**（可填評估日期，留空是今天）。
結果顯示在該次執行的 Summary，完整報告在 artifact `weight-lab-report`（保存 30 天）。

本機也可以跑公開資料的版本：

```bash
node tools/weight_lab/lab.js --out weight-lab-report
python tools/weight_lab/classifier_sweep.py --out weight-lab-report
```

## 開啟「會員（含內文）」模式（一次性設定，約 10 分鐘）

1. **部署資料庫函式**：套用 `supabase/migrations/20261129090000_weight_lab_member_content_export.sql`
   （`supabase db push`，或在 Supabase SQL Editor 執行）。
2. **部署 Edge Function**：`supabase functions deploy weight-lab-content`。
3. **產生權杖**：在自己的電腦執行 `openssl rand -hex 32`，得到一串 64 字元的亂碼。
   這把權杖只能讀嘉中內文，跟內文同步用的 `ANNOUNCEMENT_CONTENT_SYNC_TOKEN` 是分開的，可以單獨撤銷。
4. **Supabase 後台**：Edge Functions → Secrets，新增 `WEIGHT_LAB_TOKEN` = 上一步的亂碼。
5. **GitHub**：Settings → Secrets and variables → Actions
   - Secrets 新增 `WEIGHT_LAB_TOKEN` = 同一串亂碼
   - Variables 新增 `WEIGHT_LAB_URL` = `https://<專案代號>.supabase.co/functions/v1/weight-lab-content`
   - `SUPABASE_PUBLISHABLE_KEY` 沿用現有設定

權杖不要貼進聊天、issue 或任何檔案；只放在上面兩個後台。

**撤銷**：刪掉 Supabase 的 `WEIGHT_LAB_TOKEN`（或改成少於 32 字元），出口立刻關閉；實驗室會自動退回只跑訪客模式。

## 安全設計

- **唯讀、只有嘉中**：資料庫函式只 `select`，只回傳 `cysh-` 開頭的公告，與 `can_view_school_content()` 一致。
- **瀏覽器碰不到**：函式只授權給 `service_role`，`anon`、`authenticated` 都不能呼叫；只能經由 Edge Function，並且要帶獨立權杖。
- **公開倉庫的紀錄是公開的**：抓取腳本只印筆數；報告只有分數、我們自己寫的題目與公告編號，不含任何回答文字。
- **洩漏檢查**：報告寫出前，會比對所有會員內文的片段；任何 15 字以上的內文出現在報告裡，就整份不寫並以錯誤結束。
- **用完即刪**：內文只存在 CI 機器的暫存區，最後一步無論成功失敗都會刪除；artifact 只上傳報告。
- **不打學校網站**：內文從資料庫讀，不重新爬取；爬蟲排程完全不變。

## 讀報告要注意

- 標準題只標了**公告**。答案來自行事曆、學生手冊、校網頁面、官方文件或系統入口的，列為「其他來源回答（未評分）」，不算答錯。
  未評分的比例高，代表標準題需要重新標註（允許任何來源當正解），這是 Label Studio 問校務專案要補的。
- 分類器掃描找到的「訓練組最佳」只是提案：保留組沒有進步就維持原設定；有進步也要人工確認後才改 `scraper/category_scorer.py`。
