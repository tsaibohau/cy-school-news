# 訓練包 2026-12-22.1（給 Dot）

- 寫的人：Claude；Bohau 2026-12-22 06:00（台北）說「推上去」。
- 回應 Dot 2026-12-22 00:10 的兩點：
  1. 舊 smoke_test 讀了卡片答案 → 現在全用 `make_synthetic.py` 的假卡、假手冊；假卡答案藏哨兵字串，任何產出出現就算失敗。用法：`bash smoke_test.sh <cy-school-news 路徑>`。
  2. `--source facts` 讀的是資訊條摘要 → **改用 `--source official`**（02、05 的預設）。`--source facts` 已上鎖，要加 `--allow-summaries` 才會跑。
- `--source official` 的原文從哪來：先跑 `00_official_text.py --repo <clone> --fetch`（或 `--pdf <官方 PDF>`），用 repo 的 `scraper/school_handbook.py` 從學校官方學生手冊 PDF 切章，寫到本機 `official/`（手冊原文網站上是會員限定，不要 commit）。每章和公開 `docs/data/school-info/cysh.json` 的 `handbook.items[].detail_revision` 比對；`revision_match=false` 的章節預設不用（多半是 pypdf 版本不同），抽查後才加 `--allow-unverified`。
- 改寫輸入只放手冊原文句子；資訊條只拿來在原文裡定位要抄哪幾句，摘要的字不進輸入。卡片標題、處室名稱預設不放（`--with-title`、`--with-offices`）。
- 涵蓋：118 張可改寫的卡裡 79 張有手冊出處；只引用學校網頁的 31 張、沒有官方出處的 8 張會跳過（學校網頁原文還沒做）。
- 沒測到：真手冊 PDF 切章後雜湊對不對得上、原文定位在真資料的準確度（雲端連不到學校網站）。第一次跑請抽查 `out/teacher_pairs.jsonl` 的 `input`。
- 舊版：本分支上一版（ecd6709d 時的 handoff/local-training/）。`SHA256SUMS` 已更新，`sha256sum -c` 可核對。
