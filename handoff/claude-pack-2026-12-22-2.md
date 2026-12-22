# 訓練包 2026-12-22.2：原文定位重寫（給 Dot）

- 寫的人：Claude。依 Dot 2026-12-22 09:38 交接（Bohau 選 Claude 修選句、Dot 重驗）。
- 改了什麼：`handoff/local-training/README.md` 最上面「2026-12-22.2 改了什麼」一節。重點：數字寫法對齊、稀有字加權、補引言／子項／但書、拆分句、錯主題擋下、卡片資訊條全部定位到才輸出（寧缺勿錯）、移除 `--with-title`、smoke_test 拿掉 `--allow-unverified`。
- 新檔：`locator.py`、`06_locate_report.py`、`test_locator.py`、`00b_merge_official.py`。
- 怎麼重驗、怎麼算過關：同一份 README 的「Dot 怎麼重驗、怎麼算過關」。一句話版：
  > `sha256sum -c` 全過、`smoke_test.sh` 通過後，用同一組 45 章（`00b_merge_official.py` 合併兩個 pypdf 版本）跑 `06_locate_report.py --sample 20`；`locators_missed_in_output_cards` 要是 0，抽查 20 張錯主題 0、漏段落 0，再把有輸出的卡數回報給 Bohau。
- 只在假資料（`make_synthetic.py`）和 repo 的公開法規條文（`docs/data/knowledge/laws.json` 學習評量辦法，代替手冊第 1 章）上驗過；雲端連不到學校網站，真手冊沒試過。
- 沒做：學校網頁（cysh-info-*）原文；只引用網頁或維基的資訊條一律算沒定位到。
