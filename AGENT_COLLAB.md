# AGENT_COLLAB.md — 多個 AI 代理的協作規則

> **English summary for every agent (Claude, Codex, Gemini, Copilot, humans):**
> Before you change anything, read this file, then claim your work on the claim board
> (branch `agents/board`, folder `claims/`). If an active claim or an open PR already touches
> the same files, do not start: pick other work or ask Bohau. Only Bohau merges, and only after
> he says 「合併」. Holdout and acceptance question sets are for measuring only, never for tuning.

這份規則補在 `AGENTS.md`、`CLAUDE.md`、`PROJECT_LEDGER.md` 的既有規定上面，不取代它們。
三份檔案有衝突時，以較嚴格的那條為準；還不確定就停下來問 Bohau。
`CLAUDE.md` 的「鐵則」不只給 Claude，**所有代理都要遵守**。

目的只有一個：兩個代理不要同時做同一件事、改同一批檔案，也不要把別人做到一半的東西從頭重做。

---

## 1. 開工前必讀順序（Read order）

1. `git fetch origin` 並從最新的 `origin/main` 開分支（AGENTS.md 第 1 條）。
2. 本檔 `AGENT_COLLAB.md`。
3. `AGENTS.md`、`CLAUDE.md`（流程與鐵則）。
4. `PROJECT_LEDGER.md`：第 0 節「永久工作規則」，再看**檔尾最新的三到五筆**（帳本的第 10 節是舊的，最新進度在檔尾）。
5. 認領表：`agents/board` 分支的 `claims/`（看法見第 3 節）。
6. 開著的 PR 和最近有動的分支（第 4 節的指令）。
7. 你要接的工作如果有交接筆記（認領檔的 `handoff` 欄位），讀完再動手。

> Read order: fetch main → AGENT_COLLAB.md → AGENTS.md → CLAUDE.md → tail of PROJECT_LEDGER.md → claim board → open PRs/branches → handoff notes.

---

## 2. 名詞

| 名詞 | 意思 |
| --- | --- |
| 代理（agent） | 做事的 AI 或人。名稱用小寫英文：`claude`、`codex`、`gemini`、`copilot`、`human`。同一家有多個工作階段時，在認領檔的 `session` 寫清楚是哪一個。 |
| 認領（claim） | 「我正在做這件事、會改這些檔案」的登記。一件工作一個檔案。 |
| 認領表（claim board） | `agents/board` 分支上的 `claims/` 資料夾。這個分支只放認領檔，**永遠不合併進 main**，也不會觸發部署或 Actions。 |
| 獨占（exclusive） | 只有認領者能改這些路徑，直到釋放。 |
| 預告（soft） | 「我之後會改這裡」。別人可以改，但要在自己的 PR 說明寫出來，並先讀對方的交接筆記。 |

---

## 3. 認領表怎麼讀、怎麼寫（Claim board）

### 為什麼放在獨立分支
- main 不能直接推（AGENTS.md 第 6 條），如果認領要走 PR，等合併時早就撞車了。
- `agents/board` 是一個只放文字檔的獨立分支，每個代理都能直接推，不影響正式站。
- 一件工作一個檔案，兩個代理同時認領也不會產生合併衝突。
- 這個 repo 是公開的：認領檔**不寫**題目原文、個資、密鑰、私人資料庫內容、表單連結。

### 讀（Read）
```bash
git fetch origin agents/board
for f in $(git ls-tree --name-only FETCH_HEAD claims/ | grep '\.yml$'); do echo "== $f"; git show FETCH_HEAD:$f; done
```
不用 git 的代理可以直接看網頁：
https://github.com/tsaibohau/cy-school-news/tree/agents/board/claims

### 寫（Write）
```bash
git fetch origin agents/board
git worktree add /tmp/agents-board FETCH_HEAD        # 不會動到你的工作分支
cd /tmp/agents-board
cp claims/_template.yml claims/<agent>-<slug>.yml    # 填好欄位
git add claims && git commit -m "claim: <agent>-<slug>"
git push origin HEAD:agents/board                    # 被拒絕就 git pull --rebase origin agents/board 再推
```
- 只改自己的認領檔。別人的檔案只能照第 6 節「接手」的規定改狀態。
- 不 force-push、不刪別人的檔案、不改寫這個分支的歷史。
- 推不了的代理（例如只能在最後開 PR 的雲端代理）：開工前先跟派工的人說，由 Bohau 或他指定的 Claude 工作階段代為登記，`agent` 照填真正做事的代理。

### 認領檔欄位（見 `claims/_template.yml`）
| 欄位 | 必填 | 說明 |
| --- | --- | --- |
| `id` | 是 | 等於檔名去掉 `.yml`，格式 `<agent>-<slug>` |
| `agent` / `session` | 是 | 誰在做；`session` 寫工作階段或頻道名稱，讓人找得到 |
| `task` | 是 | 一句話說要做什麼 |
| `status` | 是 | `active` 施工中／`waiting` 等人決定或等資料／`review` PR 等合併／`done` 完成／`dropped` 放棄 |
| `lock` | 是 | `exclusive` 或 `soft` |
| `paths` | 是 | 會改的 repo 路徑（可用 `docs/data/qa-intents/**`）；repo 外的資源用前綴：`db:` 資料庫表、`set:` 題組、`ext:` 外部服務 |
| `branch` / `pr` | 有就填 | 分支名稱、PR 編號 |
| `started` / `updated` | 是 | 台北時間，ISO 格式，例如 `2026-12-21T10:00+08:00` |
| `waiting_on` | `waiting` 時必填 | 等誰、等什麼 |
| `next` | 是 | 下一個唯一動作 |
| `handoff` | 是 | 交接筆記在哪（第 12 節） |

範本（和 `agents/board` 上的 `claims/_template.yml` 相同）：
```yaml
id: codex-qa-typo-fix
agent: codex
session: "Codex 雲端任務：錯字容錯"
task: "問校務：常見錯字也能對到意圖卡"
status: active            # active | waiting | review | done | dropped
lock: exclusive           # exclusive | soft
paths:
  - docs/qa-typo.js
  - tests/test_qa_typo.js
branch: codex/qa-typo-fix
pr:
started: 2026-12-21T10:00+08:00
updated: 2026-12-21T10:00+08:00
waiting_on:
next: "補錯字表並加測試"
handoff: "PR 說明"
```

---

## 4. 開工前查撞車（Check before you start）

1. 讀認領表（第 3 節）。
2. 看開著的 PR：網頁 https://github.com/tsaibohau/cy-school-news/pulls ，或 `gh api "repos/tsaibohau/cy-school-news/pulls?state=open&per_page=100"`。
3. 看最近兩週有動的分支，以及它們改了哪些檔案：
   ```bash
   git fetch origin --prune
   git for-each-ref --sort=-committerdate --format='%(committerdate:short) %(refname:short)' refs/remotes/origin | head -20
   git diff --name-only origin/main...origin/<branch>
   ```
4. 判斷：
   - 你的 `paths` 和**有效的獨占認領**或**開著的 PR**重疊 → **不要開工**。改做別的，或問 Bohau 要誰讓。
   - 只和「預告」重疊 → 可以做，PR 說明寫「與 `<claim id>` 重疊」，並先讀對方的交接筆記。
   - 沒有重疊 → 先寫認領檔並推上 `agents/board`，**推成功後**才開分支動手。
5. 兩個代理幾乎同時認領同一批路徑：`started` 較早的那一份有效，較晚的把自己改成 `dropped` 並寫明原因。

> If your paths overlap an active exclusive claim or an open PR, do not start. Claim first, push the claim, then branch.

---

## 5. 有效期限與失效（Expiry）

| 狀態 | 什麼時候算失效 |
| --- | --- |
| `active` | `updated` 超過 **24 小時**沒更新 |
| `review` | PR 已合併或已關閉，認領檔還沒改 |
| `waiting` | 不會自動失效。等的是 Bohau 的決定，只有 Bohau 能叫別人接手 |
| `done` / `dropped` | 已釋放，路徑誰都能認領 |

- 施工中的代理每完成一個步驟、或至少每 24 小時，更新一次 `updated` 和 `next`。
- `waiting` 的認領預設用 `soft`；正在開 PR 改檔案的那段時間才用 `exclusive`。

---

## 6. 接手（Takeover）

只有下列情況可以接手別人的工作：認領已失效（第 5 節），或 Bohau 指定你接。

1. 讀對方的交接筆記、分支和 PR，**從對方最後的成功點繼續**，不從頭重做（帳本 0.1）。
2. 在對方的認領檔把 `status` 改成 `dropped`，加一行 `taken_over_by: <你的 id>`，其他內容不動。
3. 新建自己的認領檔，加 `takeover_from: <對方 id>`。
4. 不要在對方的分支上 force-push 或改寫歷史；要改就從對方分支開新分支。
5. 在帳本寫一筆「接手」紀錄：從哪裡接、為什麼。

---

## 7. 高衝突檔案（Owner files）

下面這些檔案同一時間只能有**一份獨占認領**。持有那份認領的代理就是當下的「擁有者」，釋放（`done`／`dropped`）後才換人。

| 範圍 | 規定 |
| --- | --- |
| `docs/assistant-qa.js`、`docs/qa-intent-answer.js`、`docs/qa-intent-review.js` | 問校務引擎與照卡回答，一次一人 |
| `docs/data/qa-intents/**`、`docs/data/qa-replies/**` | 卡片檔。改一個字卡片雜湊就變，要重新確認；**`cysh-vectors.*` 由 Actions 產生，不手改** |
| `docs/data/qa-intents/config.json` 的 `students` | 學生開關，**只有 Bohau 說了才能改** |
| `docs/data/qa-facts/**`、`tools/qa-facts/**`、`docs/data/knowledge/**` | 資訊條與法規庫 |
| 版本號：`docs/index.html`、`docs/sw.js` 裡的 `?v=` 與 `docs/sw.js` 的 `cy-news-vNNN` | 每個 PR 都會改，最容易撞。**合併前最後一步**才在最新 main 上加版本號 |
| `db:private.qa_intent_reviews`、`db:private.qa_question_bank` | 正式資料庫寫入：要有獨占認領，寫入前備份、寫入後核對（帳本慣例） |
| `set:holdout`、`set:accept*` | 驗收題組，見第 8 節 |
| `PROJECT_LEDGER.md` | **共用、只往檔尾加**，不必認領；衝突時兩邊的新段落都保留 |
| `docs/data/announcements.json` | 機器人專屬，任何代理都不改（AGENTS.md 第 5 條） |
| `.github/workflows/**` | 先問 Bohau（AGENTS.md 第 8 條） |

---

## 8. 驗收題組（holdout／新驗收集）

- holdout 和新收的驗收題組**只用來量分，不拿來調整**。調整只用 dev 題（帳本 2026-12-16、2026-12-20）。
- 量 holdout 或新驗收集要先有獨占認領 `set:holdout`（或對應題組），**一個改版只量一次**；兩個代理不能各自「量一次」。
- 量過、看過或拿來修的題組要在帳本標「不乾淨」，之後不再當乾淨驗收。
- 題目原文只放在私人資料庫，不進 repo、不進認領表、不進交接筆記；紀錄只寫題號和分數。

> Holdout and acceptance sets: measure only, one measurement per release, with an exclusive claim. Never tune on them. Never copy question text into the repo or the board.

---

## 9. 分支、PR、合併

- 分支：`<agent>/<area>-<slug>`，例如 `claude/qa-safety-longq`、`codex/qa-typo-fix`、`gemini/calendar-sync`。一個分支只屬於一個代理。
- PR 一律先開草稿。PR 說明第一行寫：`Agent: <agent> | Claim: <claim id>`，並附英文 summary。
- **只有 Bohau 合併，而且要等他說「合併」**（CLAUDE.md 流程第 3 條、AGENTS.md 第 6 條）。代理不合併、不核准別人的 PR，也不推進別人的分支。
- 一次只做一個功能（CLAUDE.md 流程第 2 條）；一份認領對應一件工作、一條分支。

---

## 10. 完成時（Finish）

1. 同一個 PR 裡更新 `PROJECT_LEDGER.md`（格式照帳本第 9 節）。
2. PR 等合併時，把認領改成 `review`，填 `pr`。
3. 合併或關閉後，把認領改成 `done` 或 `dropped`，然後把檔案移到 `claims/done/`，讓 `claims/` 只留還有效的工作。
4. 正式資料庫有寫入的，寫進帳本的下一筆紀錄（例如卡片重新確認了幾張）。

---

## 11. 撞到或不確定時（Conflicts and doubt）

- **不覆蓋別人的成果**：發現 main、別人的分支或資料庫跟你預期不同，先停，讀帳本和認領表找原因。
- 合併衝突只處理自己分支；`announcements.json` 和 Actions 產生的檔案一律以 main 為準。
- 不確定某件事是不是別人在做、某個檔案能不能改：**先不改**，在認領檔寫 `waiting_on: Bohau：<要決定的事>`，然後在你和 Bohau 的對話裡問他。
- Bohau 親口的指示優先於認領表；照做後把認領表改成符合他的話，並寫進帳本。
- 同一個方法失敗兩次就換方法或停下來回報（帳本 0.2）。

---

## 12. 交接筆記格式（Handoff note）

放在 PR 說明，或 `agents/board` 分支的 `handoff/<claim id>.md`，認領檔的 `handoff` 欄位指過去。
每個代理都要能只靠這份筆記接手。

```markdown
# <claim id> 交接筆記
- 目標：
- 最後成功點：branch、commit、PR、部署狀態
- 精確中斷點：
- 已排除原因／試過沒採用：
- 禁止重做：
- 資料在哪：（檔案路徑、資料庫表名；不寫題目原文、不寫密鑰）
- 等誰決定：
- 下一個唯一動作：
- 更新時間：2026-12-21T10:00+08:00
```

只有 Claude Duet 工作階段看得到專案資料夾（`/mnt/project-files/`）；其他代理看不到。要交給別的代理的東西，一定要放進 repo、PR 或 `agents/board`。

---

## 13. 這份規則怎麼改

規則本身也走草稿 PR，等 Bohau 說「合併」。改了要在帳本記一筆。
