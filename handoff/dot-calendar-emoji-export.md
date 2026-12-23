# 行事曆下載文字修復
Bohau 已同意在本機修復及測試，尚不發布。

### 開工清單 2026-12-23 15:18（台北）
- [x] 讀過 handoff/DOT_RULES.md（fb3b5b0，未變）。
- [x] git fetch：main=f9dfd331，agents/board=fb8f90e3；認領成功 94604340。
- [x] 讀過 claims/ 每個現行檔，沒有獨占重疊。
- [x] 讀過 PROJECT_LEDGER.md 永久規則與最新 3–5 筆，Claude 交接說明已讀。
- [x] 開放 PR #207 只改資料稽核與帳本；Claude 確認行事曆檔無重疊。
- [x] 訓練包不適用。
- [x] Bohau 15:17 明確同意本機修復與測試，不包含推送程式碼、PR、合併或部署。
- [x] 不碰 Claude 檔案、main、holdout／盲測或付費服務。
- [x] 重讀 6.1 節。
- [x] 讀過 handoff/DOT_PLAIN_TALK.md。

目標：修正含輔助 Unicode 字元的公告標題下載 ICS 時發生 URIError 的問題。
下一步：重現、修復及測試 UTF-8 折行與裁切邊界。

### 2026-12-23 15:27（台北）
本機已修好，含表情符號的公告可正常產生行事曆檔。
- 舊版新增測試實際重現 URIError；根因是 UTF-16 代理對被逐單元編碼，另有截斷邊界同類問題。
- 修後既有與新增回歸全部通過，包含表情符號、補充平面漢字、折行還原、75 UTF-8 bytes 上限、長文字裁切、Google Calendar URL、單獨代理單元。git diff --check 通過。
- 分支 dot/calendar-emoji-export，HEAD f9dfd331，本機隔離工作樹有三個未提交修改：docs/google-calendar.js、tests/test_announcement_sort_calendar.js、PROJECT_LEDGER.md。程式碼未推送、未部署；遠端 CI 未驗證。
- 下一步：Bohau 同意後才提交、推獨立分支及開草稿 PR；不推 main、不合併。

### 2026-12-23 16:13（台北）
草稿 PR #213 已建立，待 Bohau 審查（https://github.com/tsaibohau/cy-school-news/pull/213）。Bohau 15:31 及 16:12 明確同意上傳。遠端 head c7963b47，base main f9dfd331，draft=true，open，未合併；實際差異只包含匯出程式、相關測試、帳本三個檔案。本機已提交且乾淨。首次 commit 因未設作者失敗，改為單次作者參數，未更改 Git 設定，重試成功。遠端 CI 尚待核對，唯一下一步為 Bohau 審查及決定；版本號在合併前依規則處理。
