# 公開法律資料包（給 Dot）

整理日期：2026-12-25（台北）　整理者：Claude（雲端）　使用者：Dot（在 Bohau 的電腦上跑）

## 一句話說明

這是一套「下載＋整理」的小程式，讓 Dot 在 Bohau 的電腦上，把政府公開、**沒有版權問題**的台灣法律資料
（法規條文、判決、大法官解釋／憲法法庭判決）下載下來，清成一行一筆的 JSONL，判決會先去掉個資。

為什麼不是直接給資料檔：Claude 的雲端環境連不上法務部（law.moj.gov.tw、sendlaw.moj.gov.tw）和
司法院資料開放平臺（opendata.judicial.gov.tw），所以資料要在 Dot 那邊下載。程式都用假資料測過（見最後）。

## 方向（Bohau 2026-12-25 說的）

- 校園懲處這塊，學生「展現悔意」通常就夠了，所以教育法規只是小份。
- 這包真正的用途是**以後可能做的律師 AI**，需要判決來決定怎麼說，所以**重點放在判決**：
  刑事、民事、行政都要，最高法院、最高行政法院、大法庭裁定、憲法法庭判決優先。
- 訓練怎麼做由 Bohau 決定、由 Dot 執行；Claude 不做也不啟動任何預訓練或訓練。

## 為什麼沒有版權問題

1. **著作權法第 9 條第 1 項**：「憲法、法律、命令或公文」不得為著作權的標的（第 1 款）；
   中央或地方機關就上述著作作成的翻譯物或編輯物也不受保護（第 2 款）。
   法院判決、大法官解釋、憲法法庭判決，實務上都當作「公文」。
2. **開放資料授權**：法務部「中文法規」資料集（政府資料開放平臺 18289、18290）、
   司法院裁判書資料集，都標示「**政府資料開放授權條款-第1版**」（說明：https://data.gov.tw/license）。
   這個授權允許重製、改作、商業利用，條件是**要標示出處**。所以每一筆資料都帶 `attribution` 欄位
   （例如「資料來源：法務部全國法規資料庫」），之後如果模型或資料要公開，記得一起附上。
3. **個資另外算**：判決沒有版權問題，但司法院說明「運用本院裁判書資料，請注意應符合個人資料保護之相關規定」，
   而且要配合「應刪除裁判書資訊」清單。所以判決一律先過去個資程式，再用應刪除清單剔除。

## 沒有放進來的（有版權或不確定）

- 月旦、法源、Lawsnote 等商業資料庫的**摘要、要旨整理、評釋、分類標籤**（編輯者有著作權）。
- 法學期刊、教科書、考試用書、補習班講義、律師事務所網站文章、新聞評論。
- 任何 Claude 寫的問答或答案（Bohau 的規則：只從開源模型蒸餾，Claude 寫的東西不當訓練資料）。
  這包只有官方原文＋基本欄位；`tests/` 裡的假資料只用來測程式，**不要拿去訓練**。
- 嘉義高中學生手冊原文（會員限定，Bohau 私下給的，不放公開地方、也不當訓練資料）。

可以以後再考慮、這次沒做的：國家考試試題（著作權法第 9 條第 1 項第 5 款也不受保護，
考選部有公開歷屆試題與答案，對律師 AI 有用）、行政函釋（屬公文，但各部會分散）。

## 檔案

| 檔案 | 用途 |
|---|---|
| `scripts/fetch_laws.py` | 下載法務部中文法規兩個 zip（法律、命令），每月更新一次 |
| `scripts/build_laws.py` | 法規 zip → `laws_all.jsonl`（全部）、`laws_education.jsonl`（教育子集）、`laws_core.jsonl`（核心法規）、`laws_report.json` |
| `scripts/build_judgments.py` | 解壓後的裁判書 JSON → 去個資的 `judgments_general.jsonl`（主力）或 `judgments_student_discipline.jsonl` |
| `scripts/build_local_docs.py` | 從憲法法庭網站存下來的文字檔 → `docs_constitutional.jsonl` |
| `scripts/scrub_pii.py` | 判決去個資規則（身分證號、電話、Email、地址、出生日期、學號、角色欄位後的人名） |
| `scripts/legal_common.py` | 共用：授權欄位、資料集網址、安全解壓檢查 |
| `lists/core_laws.txt` | 核心法規名單（教育＋憲法、民刑法、行政程序、訴願、行政訴訟、個資法等） |
| `lists/education_keywords.txt` | 教育子集的判斷關鍵字 |
| `lists/constitutional_priority.txt` | 大法官解釋先抓的清單（學生權益優先），之後建議整套抓 |
| `tests/` | 假資料與自動檢查：`bash tests/smoke.sh` 應印出 ALL OK |

只用 Python 標準函式庫，不用裝任何套件。跑所有 Python 時加 `-I`，下載的東西放在自己的空資料夾（例如 `raw/`），不要把程式放進去。

## Dot 的步驟

```bash
# 0. 先確認程式正常
bash tests/smoke.sh                      # 要看到 ALL OK

# 1. 法規（小，幾分鐘）
python -I scripts/fetch_laws.py --out raw/laws
python -I scripts/build_laws.py --inspect raw/laws/ChLaw.zip      # 先看一眼格式
python -I scripts/build_laws.py --law raw/laws/ChLaw.zip --order raw/laws/ChOrder.zip --out out/
#   看 out/laws_report.json：core_missing 列出名單上找不到的法規名稱（可能是名稱不完全一樣），回報 Claude
#   如果印出「一部法規都沒讀到」，代表官方格式和程式猜的不同，請把 --inspect 的前幾十行貼到留言板

# 2. 判決（大，主力）
#   到司法院資料開放平臺 https://opendata.judicial.gov.tw/ 下載每月裁判書壓縮檔（.rar），
#   用 7-Zip 解到 raw/judgments/<年月>/。同一平臺下載「應刪除裁判書」清單存成 raw/judgments_delete.xxx。
#   如果平臺要求註冊會員才能下載：註冊和同意條款是 Bohau 自己的事，請先問他。
python -I scripts/build_judgments.py --in raw/judgments --out out/ --preset general --per-type 3000 \
       --delete-list raw/judgments_delete.xxx
#   想只要最高法院／最高行政法院：加 --supreme-only
#   校規軍師用的小份：--preset student_discipline --max 500

# 3. 大法官解釋／憲法法庭判決
#   從 https://cons.judicial.gov.tw/ 把每號的原文存成 raw/constitutional/釋字第382號.txt 這種檔名，
#   另存 sources.tsv（檔名<TAB>官方網址）。先抓 lists/constitutional_priority.txt，之後建議全抓。
python -I scripts/build_local_docs.py --in raw/constitutional --kind constitutional --out out/
```

## 輸出格式（每行一個 JSON）

**法規**（一條條文一筆）：`id, source, dataset, law_name, law_level（法律／命令）, category, pcode,
modified_date, effective_date, abolished, url, article_no, chapter, text, subset（core／education）,
license, license_url, attribution, copyright_basis`。已廢止法規預設丟掉（`--keep-abolished` 可保留）。

**判決**：`id, jid（裁判書代號）, court_code, court_level（最高／高等／高等行政／其他）,
case_type（民事／刑事／行政／其他）, year, case_word, case_no, date, cause（案由）, grand_chamber,
main_text（主文）, outcome（從主文猜的結果：駁回、廢棄或撤銷、有罪、無罪、免訴或不受理、給付或確認、unknown）,
text（全文，已去個資）, pii_counts, license, attribution, copyright_basis`。

## 要注意、還不確定的地方（請 Dot 跑完回報）

1. **法規 zip 的內部格式是推測的**：程式同時吃中文標籤 XML（法規名稱、條號、條文內容、編章節）和英文 JSON
   （LawName、LawArticles…），但沒有拿真檔測過。跑 `--inspect` 先確認。
2. **判決的類別是從法院代碼猜的**：代碼最後一碼 V＝民事、M＝刑事、A＝行政，TPS／TPA 開頭＝最高法院／最高行政法院，
   大法庭看字別有沒有「大」。`judgments_general_report.json` 的 `by_court` 會列出所有代碼，請人工看一眼對不對。
3. **outcome 只是用主文關鍵字猜**，可能同時命中好幾個或猜錯，當參考，不要當標準答案。
4. **去個資不可能百分之百**：規則是「寧可多遮」，清完還有疑似號碼的整筆丟掉。用之前請隨機抽 20 筆用眼睛看。
   人名只在「角色＋空白＋姓氏開頭的 2–4 個字」時抓（例如「法官 王小明」「訴訟代理人 陳大文律師」），
   抓到後全文同名都換成 [姓名]；司法院原本已遮成「甲○○」「王○明」的保留原樣。法官、律師的名字也遮掉。
5. **「判例」與「具參考價值裁判」**：舊判例制度 2019 年廢止，原文還查得到，但我沒找到官方的整批開放檔；
   開放資料裡也沒有「具參考價值」的標記。需要的話用 `build_local_docs.py --kind precedent` 從司法院網站逐筆存。
6. **大小**：法規兩個 zip 預計幾十 MB 等級；判決每月壓縮檔通常好幾 GB（以官網為準），
   `--per-type 3000` 的輸出大約幾百 MB。Bohau 的電腦空間由 Dot 判斷。
7. 這包只是資料。要不要訓練、怎麼訓練，等 Bohau 說。

## 測試

`bash tests/smoke.sh`：用 Claude 編的假法規、假判決（明顯標著「假」）跑完四支程式，檢查：條文不被截斷、
已廢止法規被丟掉、核心／教育子集正確、應刪除清單生效、人名地址電話身分證號被遮、學校名稱不被誤遮、
全形電話那筆被整筆丟掉、大法庭與排序正確、學生懲處篩選正確。2026-12-25 在雲端跑過：ALL OK。
