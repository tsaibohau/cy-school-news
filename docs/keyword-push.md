# 關鍵字推播：網頁關著也收得到

狀態：**程式寫好、還沒打開**（2026-12-24）。`docs/account-config.js` 的 `vapidPublicKey` 是空的，所以畫面不會出現、也不會寄。

## 怎麼運作

1. GitHub Actions 照原本的時間抓公告（早上 7 點到晚上 7 點每小時一次，加晚上 9 點），存檔後等網站換上新資料。
2. `tools/keyword-push.js` 把最近三天公告的編號、標題、分類送到 Edge Function `keyword-push`。沒有另外的排程，不用 pg_cron。
3. 函式看每台裝置的關鍵字，符合的用 Web Push 寄出去。寄的是 Apple、Google 等瀏覽器公司的免費推播服務，內容有加密。
4. 手機跳通知；點了打開那則公告，多則就打開符合追蹤的列表。

| 情況 | 會怎樣 |
| --- | --- |
| 比對規則 | 跟網頁同一條：標題有這個字，或分類名稱用這個字開頭。測試會拿全部公告比對兩份程式 |
| 同一則 | 每台裝置只寄一次。寄之前先在資料庫佔住，兩次執行撞在一起也不會重複 |
| 第一次開、關掉再開、新加關鍵字 | 只收之後抓到的公告，不會一次跳舊的 |
| 一次很多則 | 合併成一則「N 則符合追蹤的新公告」 |
| 晚上 10 點到早上 7 點 | 不寄，早上第一次抓公告時一起寄 |
| 寄失敗 | 下一次再寄，最多補三天 |
| 裝置失效（刪掉 App、收回權限） | 推播服務回報失效後就停用 |
| 登出、換帳號、關掉通知、刪掉關鍵字 | 不再寄 |
| 原本「打開網站時」的關鍵字通知 | 打開推播後由推播負責，不會跳兩次 |

限制：iPhone、iPad 要 iOS 16.4 以上，而且要先「加入主畫面」，從主畫面打開再登入一次。GitHub 的排程有時會晚幾分鐘到幾十分鐘，所以不是秒到。

## 上線步驟

每一步都要 Bohau 先同意；前一步沒成功就不做下一步。

| # | 做什麼 | 改到哪裡 | 誰做 | 怎麼退回 |
| --- | --- | --- | --- | --- |
| 1 | 合併關鍵字修正的 PR，再合併這個 PR | 網站、工作流程（功能還是關著） | Bohau 說「合併」 | revert PR，快取號加一 |
| 2 | 套用 migration `20261224130000_keyword_push.sql` | 正式資料庫：一個欄位、一個觸發、一張寄送紀錄表、三支只給伺服器用的函式 | Claude，Bohau 同意後 | 執行下面的「退回資料庫」 |
| 3 | 產生一組推播金鑰：`npx web-push generate-vapid-keys` | 只在自己的電腦上，不進 repo、不貼到聊天 | Bohau（或請 Dot 在他的電腦上跑） | 不用退 |
| 4 | Supabase 網站 → Edge Functions → Secrets，新增三個：`VAPID_PUBLIC_KEY`、`VAPID_PRIVATE_KEY`、`VAPID_SUBJECT`（填 `https://tsaibohau.github.io/cy-school-news/`）。如果已經有這三個就沿用，不要換 | Supabase 密鑰 | Bohau 自己貼 | 刪掉這三個 |
| 5 | 部署 Edge Function `keyword-push` | Supabase | Claude，Bohau 同意後 | 刪掉這個函式 |
| 6 | 開一個小 PR，把**公開**金鑰填進 `docs/account-config.js`，改版本號 | 網站：到這一步才真的打開 | Claude 開 PR，Bohau 說「合併」 | 把公開金鑰改回空的，快取號加一：馬上不寄、畫面也收起來 |
| 7 | iPhone：Safari 打開網站 → 分享 →「加入主畫面」→ 從主畫面打開並登入 →「我的」→「開啟通知」→ 允許 | 自己的手機 | Bohau | 按「關閉通知」 |
| 8 | 驗收：先加一個常出現的關鍵字（例如「轉知」），關掉網站，等下一次抓公告；再試登出後收不到 | 無 | Bohau 看手機，Claude 看執行紀錄的數字 | — |

不用另外設定 GitHub 的密鑰：這一步用的是同步公告內文時已經有的 `ANNOUNCEMENT_CONTENT_SYNC_TOKEN` 和 `ANNOUNCEMENT_CONTENT_SYNC_URL`。全部不用花錢：Web Push 免費，函式一天大約呼叫 14 次，在 Supabase 免費額度內。

### 退回資料庫

```sql
drop function if exists public.finish_keyword_push(uuid, text[], text);
drop function if exists public.claim_keyword_push(uuid, text[]);
drop function if exists public.keyword_push_devices();
drop table if exists private.keyword_push_deliveries;
drop trigger if exists user_push_subscriptions_stamp_activation on public.user_push_subscriptions;
drop function if exists private.stamp_push_activation();
alter table public.user_push_subscriptions drop column if exists activated_at;
```

## 建議，還沒做：日期提醒要不要一起接上

「待辦、行事曆快到了提醒我」是另一套程式（`reminder-worker`），有部署但從來沒動過。可以用同一個開關和同一組金鑰，但要另外處理：

- 它靠每分鐘的排程（pg_cron、pg_net 都沒開）。可以改成跟這裡一樣，抓公告時順便叫它，但提醒時間只能準到一小時左右。
- 它寄出的網址放在 `data.url`，網站讀的是 `url`，所以現在點了只會回首頁，要先修。

建議先讓關鍵字推播穩定跑一兩週，再決定。在那之前 `reminderPush` 保持 `false`，畫面不會出現日期提醒的設定。

## 測試

- `node tests/test_keyword_push.js`：規則、合併、夜間、開關文字、登出、工作流程順序。
- `tests/pg/keyword_push.sql`：本機 Postgres 上的資料庫行為。
- `tests/local/keyword_push_e2e.mjs`：真的跑函式、真的加密，資料庫和推播服務都是假的。
