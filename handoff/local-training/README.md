# 問校務本機訓練包（出題＋蒸餾小改寫模型）

給 Bohau 自己的電腦（NVIDIA 16 GB 顯示卡）用。全部在自己電腦上跑，**零費用**，不呼叫任何付費 API。
腳本副本放在 repo 的 `agents/board` 分支 `handoff/local-training/`（2026-12-21 Bohau 同意，讓 Dot 拿得到）；**產出的題目、改寫和模型檔都不要放進公開 repo**。

**誰負責（2026-12-21 Bohau：把跑訓練監督的工作交給 Dot）**：在 Bohau 電腦上執行和監督 01～05（出題、老師改寫、蒸餾、匯出、評測）是 **Dot** 的事；回答程式、卡片檔、評分和要不要接到網站是 **Claude** 的事。電腦上每次安裝、下載都要 Bohau 先說好。

版本：2026-12-22.8（Claude 寫腳本；題目和改寫都由開源模型產生）

## 2026-12-22.8 改了什麼（Dot：第七版整條模式過關，但老師改寫抽查有重大錯漏）
Dot 驗第七版：整條模式過關，Bohau 22:52 同意正式改寫。Dot 用本機開源老師跑 02：171 個樣本 136 個過程式檢查；
固定 seed 抽 7 個過了的 train 改寫，有 2 個重大錯漏，Dot 就停了，沒有訓練：
- `article:cysh-handbook-115-02:35`（簡短第 2 個）：漏掉補考的命題範圍，還漏掉「事先持證明文件請假、經核准才可以」這些必要條件。
- `article:cysh-handbook-115-02:15`（簡短第 1 個）：把四個事項各自的期限合成一個不存在的範圍，還把負責的人放錯。

**為什麼舊的檢查放過了**：舊的 `rewrite_check.py` 只看阿拉伯數字和處室名稱。「五個上班日」「兩個上班日」是中文數字，沒被當成數字；
條件、例外、範圍、誰負責完全沒檢查；簡短風格的提示還寫著「兩三句講完重點」，等於叫老師刪東西。

**這版改法（只多擋、不放寬；選句和整條的門檻都沒動）**
- **提示（`prompts.json` 2026-12-22.8）**：每一條規定都要留下，簡短也一樣；每個期限寫在它自己的事項旁邊，不能合成範圍；
  「除…外、事先、持證明、請假、經○○核准、才能、不得、為原則、範圍」照原詞保留；誰做什麼不能換人。
- **程式檢查（`rewrite_check.py`，`check_version` 2026-12-22.8）**新增：
  `missing_quantity`（中文數字的數量也要在，例如五個上班日、兩次、百分之三十）、
  `invented_range`（改寫湊出原文沒有的範圍，例如「二到五個上班日」）、
  `unbound_quantity`（每個數量要跟原文那一句的事項挨在一起，不能接到別的事項）、
  `missing_clause`（原文每一句規定至少要留下它自己的一個關鍵詞，整句漏掉就退）、
  `missing_condition`（原文有核准、事先、證明、請假、範圍、不得、除…外、才能、為原則、為限、放棄、不再通知、公告、但書，改寫就要有）、
  `missing_actor`／`actor_swapped`（原文提到的人或單位要在；做某件事的人不能換成別人）、
  `simplified`（簡體字改成算沒過）、`chatter`（「好的，以下是…」「希望對你有幫助」這種客套話）。
  條名和項目編號裡的數字（「第1條」「(二)」）不用照抄。
- **第二道關：開源模型逐條核對**（`02` 預設會做，`--judge-model` 可換別的本機模型）：程式檢查過了，再請本機開源模型把原文拆成一條條規定，
  逐條回答改寫有沒有保留、意思一不一樣。JSON 讀不懂、拆出來比原文句數少、任何一條沒保留或意思變了、模型自己說不確定 → 都退。
  `--no-judge` 只給除錯用，那樣產生的改寫 `03` 不收。
- **舊改寫不能接著用**：`02` 發現輸出檔裡有舊提示或舊檢查產生的改寫就停下，要換新的 `--out`／`--rejected` 檔名；
  `03` 只收 `check_version` 2026-12-22.8 而且逐條核對通過的改寫（之前那 136 筆不能拿來訓練）。

**驗過的**
- 新的回歸測試 `test_rewrite_check.py`（全是編的假規定，照 Dot 說的兩種錯型做）：錯的 8 種全擋下（期限合成範圍、數字接錯事項、中文數字改掉、
  換人、短版刪條件、整句漏掉、客套話、簡體字），忠實的 5 種（親切、簡短、步驟）都能過；逐條核對 7 種情況（含讀不懂、拆太少、不確定）都照預期。
- 我在私人真手冊上自測（真原文和模型輸出都沒放進這裡）：704 段整條原文照抄全部能過檢查；兩個出錯的段落，Dot 描述的那種錯改都會被擋下。
  也用雲端的小型開源模型（Qwen2.5 1.5B／3B，只拿來試檢查，不當訓練資料）改寫幾段，看檢查會不會誤擋：被擋的都是真的有問題
  （簡體字、客套話、刪條件、自己加句子）。這些小模型品質比 Dot 用的老師差很多，通過率不能代表正式結果。
- `test_locator.py`、試跑 `smoke_test.sh` 都過。

**會少一些**：簡短風格會比較長；改寫要照原詞保留規定用語，比較不口語。寧可少、不要錯。舊版備份：`exports/backup/local-training-2026-12-22.7/`。

### Dot 怎麼重驗、怎麼算過關（2026-12-22.8）
1. `sha256sum -c SHA256SUMS` 全過；`bash smoke_test.sh <repo>` 最後一行是「試跑完成：定位測試通過…」（裡面也跑 `test_rewrite_check.py`）。
2. 同一組 45 章、同一個已批准的開源老師，`02 --unit article` 用**新的** `--out`／`--rejected` 檔名，先跑小批：train 組原文，
   一定要包含 `article:cysh-handbook-115-02:35` 和 `:15` 的三種風格。
3. 抽查：那兩段的三種風格逐字對原文；再用固定 seed 20261222 抽至少 20 個通過的改寫。**重大錯漏要 0**
   （漏規定、期限或數字接錯事項、條件／例外／範圍／責任人不見或換掉、多出原文沒有的事）。
4. 回報給 Bohau：通過率、被退的原因分布（`check.issues` 的 kind，含 `judge_fail`／`judge_unsure`）、抽查結果。通過率低於 50% 就停。
5. 舊檔留著給本機診斷，不混進新批；正式全量重跑要等 Bohau 明確同意；過關前不訓練。

## 2026-12-22.7 改了什麼（Dot 驗第六版：進步不少，但還不能訓練）
Dot 用同一組 45 章驗 2026-12-22.6：選句 96 段可用、53 段不清楚的表格被擋掉，抽 20 段還有 2 段缺前文或混在一起；
整條 691 段抽 10 段，有 1 段只剩表格的附註，另外發現制服規定接錯位置。Dot 建議：不完整的段落整段擋掉再重驗。

**這次在 Dot 給的真手冊原文上重現、找到原因（原文只拿來測定位程式，沒有放進訓練包、沒有推上公開 repo）**
- 先核對：45 章的 `detail_revision` 和網站卡片資料庫、Dot 給的檔案全部對得上。
- **編號上下層判反了**：有的章是「6、7、8、」在上層、「(一)(二)(三)」在下層，舊版用固定層級，把「(三)」當成「7、」的上層，
  hb27-02 就把第 6 項的子項和第 7、8 項混在一起。現在照每一章自己出現的順序決定上下層。
- **缺前文**：hb20-05 只留了子項，漏了「第六條…」和「（一）…類：」；hb19-03「三、持有…證明，須利用午休外出之同學。」
  沒帶前面說明「下列這些同學可以離開教室」的那句引言，單獨看不懂。現在選到的段落都會帶上所有上層標題和清單的引言；
  上層標題太長（超過 150 字）或和選到的段落之間被小標題、圖表、附註隔開，就整段不用（`no_context`／`context_uncertain`）。
- **跨條混段**：hb39-02 第 4、5 條混在一起；hb19-06「八、」和下一個大項「肆、」混在一起。現在選句模式選到的段落如果屬於兩條以上，
  整段不用（`multi_article`），不會再去湊。
- **制服接錯位置**：第 13 章服儀有示範圖和多欄說明表，PDF 抽出來是一堆零碎的圖說，會被接到前一條後面。
  現在有「圖」「示範圖」「圖樣」或表格標題的地方，到下一個同層條文之前都算圖表區，兩種模式都不用。
- **只剩附註**：第 35 章「…指數表」下面的編號附註和表格殘列被當成條文。現在有附註卻沒有確定的表格一起，整段不用；
  「指數表、一覽表、對照表」這種表格標題後面的區塊也算圖表區。
- **截斷**：:270 截在括號中間，是 PDF 的頁碼行把句子切斷。現在先拿掉頁碼行；括號沒成對、第一句用標點開頭、
  最後一句沒有句尾標點的段落都不用。
- 其他：認得「第 5 條」（中間有空格）、「第十七條之一」「第17-1條」「( 四)」「a.」；「第5條 獎懲標準」這種條名自成一行，
  不和條文黏成「獎懲標準不負責任者…」。

**選句門檻 `locator.DEFAULTS` 一個都沒動，只多擋、不放寬。**

**數量（我在真手冊上跑的，還沒經過 07 開源模型核對）**：選句可用 82 段（train 66／val 9／test 7），
擋掉的有 `multi_article` 48、`table_excluded` 19、`context_uncertain`／`no_context`／`figure_zone` 共 9 等；
整條 704 段，另外有 406 個段落單位因為和上層之間被小標題或圖表隔開、不知道屬於哪一條而不用。比第六版少學一點，但不會學錯。

**我自己先抽查了一輪（seed 20261222）**：選句 20 段、整條 10 段，全部主題對、沒漏、沒混、沒截斷（抽查中找到 hb19-03 缺引言、
hb19-06 混大項，都修好了再重抽）。我私下用真手冊寫了回歸測試（不放進公開 repo），第六版在那份測試上有 14 個錯，這版全過。
假資料也照真手冊的樣子補了 5 章脫敏版（獎懲細則、「第 5 條」、附註殘列、圖說、指數表），`test_locator.py` 25 張假卡全過；試跑全過（小模型約 27.6 MB）。

舊版備份：`exports/backup/local-training-2026-12-22.6/`。

### Dot 怎麼重驗、怎麼算過關（2026-12-22.7）
1. `sha256sum -c SHA256SUMS` 全過；`bash smoke_test.sh <repo>` 最後一行是「試跑完成：定位測試通過…」。
2. 同一組 45 章：`06 ... --sample 20 --article-sample 10` → `07`（同一個本機模型）→ `06 ... --checks out/checks.jsonl --sample 20 --article-sample 10`。
3. 抽查（固定 seed 20261222）：`sample.md` 選句 20 段、`article_sample.md` 整條 10 段。另外直接看這些：
   hb20-05（要帶「第六條」和「（一）」標題）、hb39-02、hb19-06、hb27-02（不能混條）、hb19-03（要帶前面那句清單引言）、
   hb07-02（`table_excluded`）、第 13 章示範圖附近、第 35 章 :117 一帶的指數表附註、第 28 章 :0（這些都應該被擋掉或完整）。
4. 過關標準：**零錯主題、零漏內容、零混段、零截斷**（選句和整條都算）；沒有只剩附註、只剩圖說、修訂紀錄的段落。
   回報 `facts.usable_for_training`、`facts.table_excluded`、`facts.context_excluded`、`articles.passages`、`articles.excluded_2026_12_22_6` 給 Bohau。
5. 不要為了數量放寬門檻；**過關前不訓練**；用哪一種模式由 Bohau 決定。

## 2026-12-22.6 改了什麼（Dot 驗第五版：還不能訓練）
Dot 用同一組 45 章驗 2026-12-22.5：選句 135 段被模型接受，抽 20 段錯主題 0，但 hb07-02（學雜費減免時間）表格缺表頭、
缺「同上」那幾列；整條抽 10 段有 3 段有問題：第 13 章 :27 表格還是掛在外套後面、表頭 :25 和列分家，第 28 章 :0 還是章名＋修訂紀錄，
第 35 章 :36 只剩但書和下一張附表的標題（另外 :49 運動鞋掛錯、:16 併進下一個大項、:1 章首修訂紀錄）。
Dot 建議：讀不完整的表格直接排除，寧可少學也不要學錯。

**為什麼第五版的修法在真手冊上沒生效（老實說）**
- 我的假資料是我自己編的，真手冊 PDF 抽出來的樣子不一樣，第五版只在假資料上試過。
- 最主要的一個錯：判斷「這行像不像表格」是整行看的，但條列標題（「一、服裝規定如下：」）後面緊接的表頭會和標題被算成同一行，
  所以表頭沒被認出來、被接到標題後面，和下面的列分家（就是 :25 和 :27 分開的樣子）。
- 「（一）外套：」這種子項也是冒號結尾，第五版把它當成表格的引言，所以表格掛到外套後面。
- 修訂紀錄的日期寫法不只「○年○月○日」（還有「93.06.21」這種），和章名接在一起時也沒認到。
- 「壹、貳、」這種大項第五版不認得，下一個大項會被併進前一段。

**這版改法（選句門檻 `locator.DEFAULTS` 一個都沒動，只多擋、不放寬）**
- **表格讀不確定就整段不用**（兩種模式都是）。確定的條件：有表頭、每一列欄數和表頭一樣、沒有「同上」、
  列和列中間沒夾別的句子、前面是「…：／…如下」引言或章名、同一條裡沒有被隔開的另一串表格列。
  只提到「附表」「下表」卻沒讀到表格的也不用。選句模式選到表格的某一列，就拿整張表；整張表不確定就記 `table_excluded`。
- **切行先切段再看**：條列標題後面緊接的表頭會自己成一行；三欄以上、格子裡有逗號的表格列也認得出來。
- **整條模式的保守排除**：還有任何修訂紀錄（各種日期寫法＋通過／修正／實施…）→ 整段不用；第一句是「但」「前項」「同上」
  這種要接前文的、或最後一句是「…如下：」卻沒有下文 → 不用；從長條文拆出來、裡面沒有任何有編號項目的零散句子 → 不用；
  段落中間有像標題的行 → 不用。
- **認得「壹、貳、」「第一章／第一節」大項**；選句模式拿整條時不會往上爬到這種大項。
- 報表 `06`：`facts.table_excluded`、`articles.excluded_2026_12_22_6`（各種排除的數量）。

**新的假資料回歸測試**（照 Dot 描述的真手冊樣子做的脫敏版，字都是編的）：表頭在外套子項前面、列有逗號（像第 13 章 :25／:27）、
「（二）鞋子：」後面只有一列運動鞋（像 :49）、點號日期的修訂紀錄和章名接成一行（像第 28 章 :0）、但書後面接附表標題（像第 35 章 :36）、
「壹、貳、」大項（像 :16）、表格有「同上」（像選句 hb07-02）。第五版跑同一組：4 種出錯；第六版全部擋下，條文本身還在。
公開法規試題不變（選句 14/16、別章誤收 5/492），試跑全過（小模型 27.5 MB）。

**會少學一些**：第十章那兩張跟在一般子項後面的表格（第五版會拆出來用）現在也整張不用；有「依下表」引言的表格照用。
真手冊上會少多少，要看 Dot 的報表。我能看到的只有假資料和公開法規，真手冊的排版還是可能有我沒想到的樣子，所以抽查還是要做。
舊版備份：`exports/backup/local-training-2026-12-22.5/`。

### Dot 怎麼重驗、怎麼算過關（2026-12-22.6）
1. `sha256sum -c SHA256SUMS` 全過；`bash smoke_test.sh <repo>` 最後一行是「試跑完成：定位測試通過…」。
2. 同一組 45 章：`06 ... --sample 20 --article-sample 10` → `07`（同一個本機模型）→ `06 ... --checks out/checks.jsonl --sample 20 --article-sample 10`。
3. 抽查（固定 seed 20261222）：`sample.md` 選句 20 段、`article_sample.md` 整條 10 段。另外直接看：hb07-02（應該是 `table_excluded`）、
   第 13 章 :25／:27／:49／:16／:1、第 28 章 :0、第 35 章 :36（這些都應該被排除，或變成不含錯誤的段落）。
4. 過關標準：**零錯主題、零漏內容、零混段、零截斷**（選句和整條都算）；沒有讀不確定的表格；沒有修訂紀錄；沒有只剩但書的段落。
   回報 `facts.usable_for_training`、`facts.table_excluded`、`articles.passages`、`articles.excluded_2026_12_22_6` 給 Bohau。
5. 不要為了數量放寬門檻；**過關前不訓練**；用哪一種模式由 Bohau 決定。

## 2026-12-22.5 改了什麼（Dot 驗第四版：選句模式過關，整條模式有兩個問題）
Dot 用同一組 45 章驗 2026-12-22.4：**選句模式過關**（07 核對 152 段，133 段可用；抽 20 段錯主題 0、漏內容 0；上次 6 條都補齊或擋下）。
整條模式 929 段抽 10 段：沒有截斷，但 1 段混段（第 13 章服儀表格的裙裝列被接到「外套」子項後面，`article:cysh-handbook-115-13:45`）、
1 段只有修訂紀錄不是規定（`article:cysh-handbook-115-28:0`）。Bohau：選句門檻不動，只修整條模式。

**這版只改整條模式**（`locator.py` 的選句門檻、`DEFAULTS` 一個都沒動）
- **表格整張一段**：表格（表頭＋各列＋表下的「註」）自己成一段，前面帶表格的引言；表太長就分幾段，每段都重複表頭和附註。
  表格前面那一句不是「…如下表：」這種引言（例如「（二）外套：…」），表格就**不算**那個子項的，不會接在它後面；
  一條裡有這種表格時，就算整條放得下也拆開寫，免得老師模型把裙裝當成外套的規定。
- **欄位只剩一格空白的表格**：PDF 有時把欄位間的空白縮成一格，舊版會把幾列接成一行（「鞋款 顏色皮鞋 黑色」）。
  現在「中文字之間有空白、沒有句子標點、60 字以內」的行當成表格的一列，不和上下行接起來。
  （這條也會影響選句模式切段，但只有這種表格行；Dot 重驗選句模式時一起看。）
- **修訂紀錄不算規定**：「中華民國九十三年六月二十一日校務會議通過」「九十八年一月五日修正」這種行拿掉；
  拿掉以後只剩章名或什麼都不剩的段落整段不用。「本辦法經校務會議通過後實施」這種沒有日期的施行條文照留。
- **報表**：`06` 的 `articles` 多了 `history_only_skipped`、`history_lines_dropped`；新增整條模式抽查表 `article_sample.md`（固定 seed，預設 10 段）。

**新的假資料回歸測試**：第十章（服儀：外套子項後面接裙裝表格、鞋款表格只用一格空白）、第十一章（章首三行修訂紀錄）。
舊版（第四版）跑同一組：裙裝表格接到外套後面、修訂紀錄被當成一段規定；第五版兩個都對，表格每段都有表頭和註。
公開法規試題結果不變（選句 14/16、別章誤收 5/492）。試跑全過，小模型 27.4 MB。舊版備份：`exports/backup/local-training-2026-12-22.4/`。

### （舊版 2026-12-22.5 的重驗方法，留作紀錄）
1. `sha256sum -c SHA256SUMS` 全過；`bash smoke_test.sh <repo>` 最後一行是「試跑完成：定位測試通過…」。
2. 同一組 45 章：`python 06_locate_report.py --db cy-school-news/docs/data/qa-intents/cysh.json --official-dir official --sample 20 --article-sample 10`。
3. 選句模式：`07_check_coverage.py`（同一個本機模型），再跑一次 `06 ... --checks out/checks.jsonl --sample 20 --article-sample 10`。
4. 抽查（固定 seed 20261222）：`sample.md` 選句 20 段、`article_sample.md` 整條 10 段。另外直接看
   `article:cysh-handbook-115-13:*`（服儀表格那幾段）和第 28 章開頭。
5. 過關標準：**零錯主題、零漏內容、零混段、零截斷**（選句和整條都算）；表格段每段都有表頭、欄位和附註；沒有只剩修訂紀錄的段落。
   回報 `facts.usable_for_training`、`articles.passages`、`articles.history_only_skipped` 給 Bohau。
6. 不要為了數量放寬門檻；**過關前不訓練**（不跑正式的 02 老師改寫和 03 蒸餾）；用哪一種模式由 Bohau 決定。

## 2026-12-22.4 改了什麼（Dot 驗第三版：176 段可用、錯主題 0，但 20 段抽查有 6 段漏內容沒被抓到）
Dot 用同一組 45 章驗 2026-12-22.3：176 段被接受、116 段排除；抽查 20 段主題全對，但 6 段漏了重要內容，程式卻判完整
（hb39-01 漏家長／法定代理人代為申訴、hb29-01 漏夜間自習開放規定、hb10-06 漏補考成績取整數、hb40-09 圖書索回條文被切一半、
hb32-02 漏正副會長任期、hb24-03 漏申請人資格和書面／言詞／電子郵件管道），hb40-02 也還漏「開館時間可以還書」。

**共同原因（三個）**
1. 完整度是「整條摘要的關鍵詞合起來 80%」：一條摘要常講 3～4 件事，漏掉其中一件，合計還是 80% 以上（hb40-02 是 0.883）。
2. 只算「原文也有的稀有詞」：摘要換了說法（家長／法定代理人、口頭／言詞、非住宿生），那一句的詞原文沒有，就整句從分母消失，漏了也不扣分；到處都有的詞（申訴、四捨五入）也不算。
3. 選的是「句子」不是「整條」：長條文按句號切開、PDF 在「；」「。」後面斷行，就只拿到前半條。

**這版的改法**
- **整條拿**：選到哪一段，就拿它所在的整條（例如「九、」到「十、」之間全部：子項、但書、斷行後的句子、表格、附註）。整條超過 700 字才退到小一層。長條文不再按句號切；「；」後面的斷行接回去。
- **逐分句檢查**：摘要切成一句一句（「例如…」這種摘要自己舉的例子不算），**每一句**都要在選到的原文找到「自己的證據」（別句沒有的詞，照稀有度加權要 80%）、數字要在同一條裡對上。缺哪一句，就到同一章找「能補上這一句」的整條加進來（最多 3 條，優先靠近的），補不到就記 `partial`，不用。
- **換了說法的句子不再假裝沒事**：一句的詞在這章幾乎都找不到，記 `needs_check`（字面證明不了）；整條摘要大多對不上這章（多半是別章的事）記 `unverifiable`，不用。少數常見的換說法放在 `locator.py` 的 `SYNONYMS`（家長↔法定代理人、口頭↔言詞、非住宿生↔通學生……）。
- **多一道開源模型核對**（新檔 `07_check_coverage.py`）：本機 Qwen 讀「原文段落」和「資訊條」，逐點回答原文有沒有寫到；全部寫到才算過。`ok` 的也核一次，`needs_check` 的只有核過才能用。模型的回答只拿來決定過不過，不進訓練資料。`02` 的 fact 模式現在必須給 `--checks`（不想核對要明白加 `--skip-llm-check`，正式產資料前先問 Bohau）。
- **拆開找的時候修剪**：某一部分找到別條、拿掉以後每一句結果都不變，就拿掉。
- **新的「整條模式」**（`--unit article`，給 Bohau 選，見下面的建議）：不用資訊條，直接把每一章切成一整條一段當訓練單位。

**新的假資料回歸測試**：第八、九章各放一個 Dot 的漏法（家長／法定代理人在隔壁條、非住宿生申請在隔壁條、四捨五入在下一條而且別條也有、條文在「。」後斷行、任期在隔壁條而且「1」能從「高一」湊到、申請人和管道分兩條還換說法、開館時間還書是獨立一句），每種都要整條帶上；再加一條「很安靜」這種原文完全沒有的句子，要記 `needs_check`、沒過核對不能進訓練資料。舊版（第三版）跑同一組題目：2 條「漏了卻判完整」、3 條根本沒輸出；第四版 7 條都完整輸出。

**在公開法規上試**（repo 的「高級中等學校學生學習評量辦法」代替手冊第 1 章）：16 條資訊條 14 條 ok（第三版 13 條），另外 2 條記 `partial`，我回原文看，兩條**真的**只選到一半（學年總平均那句、導師記錄那條在隔壁條），新檢查抓到了；拿別章 492 條去配，只接受 5 條（和第三版一樣，都是兩章寫同一件事）。真手冊的樣子我看不到，要靠 Dot 實測。

**我的老實評估和建議**
- 字面比對永遠沒辦法保證「一點都沒漏」：資訊條是我整理過的摘要，常常換了說法。第四版把能補的都補了（整條拿、逐句查、換說法標出來、開源模型再核一次），應該會少漏很多，但不會是零。
- 建議**訓練資料改用整條模式**（`--unit article`）：學生模型要學的是「把官方原文改寫成好懂的話」，不需要知道資訊條。直接把手冊每一條當練習題，就**不會有「漏了資訊條某一點」的問題**，也完全不用 Claude 寫的摘要（更符合「只蒸餾開源模型」）；段數也會比 176 多（假資料：fact 模式 15 段、整條模式 41 段）。老師改寫是不是忠於原文，照樣有 `rewrite_check.py` 擋。
- 資訊條定位（第四版＋開源模型核對）留到「上線時哪張卡要配哪幾條原文」那一步再用，那時漏一點只會讓網站顯示原文，不會教壞模型。
- 舊版備份：專案檔案 `exports/backup/local-training-2026-12-22.3/`。

### （舊版 2026-12-22.4 的重驗方法，留作紀錄）
1. `sha256sum -c SHA256SUMS` 全過；`bash smoke_test.sh <repo>` 最後一行是「試跑完成：定位測試通過…」。
2. 同一組 45 章：`python 06_locate_report.py --db cy-school-news/docs/data/qa-intents/cysh.json --official-dir official --sample 20`，記下 `facts.by_status`、`facts.needs_check`、`articles.passages`。
3. 用老師同一個開源模型核對：`python 07_check_coverage.py --db cy-school-news/docs/data/qa-intents/cysh.json --official-dir official --backend ollama --model qwen2.5:14b-instruct-q4_K_M`，再跑一次 `06 ... --checks out/checks.jsonl --sample 20`。
4. 抽查新的 `sample.md` 20 段：**錯主題 0**、**漏內容 0**；另外在 `facts.jsonl` 找 Dot 上次的 6 條（hb39-01、hb29-01、hb10-06、hb40-09、hb32-02、hb24-03）和 hb40-02、hb17-03、hb13-12：要嘛完整、要嘛被擋下（`partial`／`unverifiable`／核對沒過），**不能再有「漏了卻判完整」**。
5. 整條模式：抽 10 段 `02 ... --unit article` 的輸入（或直接看 `official_article_passages` 的結果），確認每段是一整條、沒有切在句子中間、沒有混到別條。
6. 不要為了數量放寬門檻；過關前不跑 02 的正式老師改寫和蒸餾；**用哪一種模式（fact 或 article）由 Bohau 決定**。

## 2026-12-22.3 改了什麼（Dot 09:56 第二次重驗：11 張有輸出、錯主題 0、3 張漏段落）
Dot 用同一組 45 章重驗 2026-12-22.2：118 張只有 11 張有輸出，錯主題 0 張，但有 3 張漏必要段落（作息表下面的獨立附註、和借書不相鄰的還書條款、服儀表格的長褲欄位和裙裝子項）。這版：

**1. 「只找到一部分」不再算完整（補齊檢查）**
- 每條資訊條定位後，再檢查：資訊條裡說到、而且這一章原文也有的關鍵詞和數字，選到的段落要有 80% 以上。
- 不夠就到同一章裡找「最能補上缺的詞」的段落（可以不相鄰，例如借書和還書分在第一條和第五條），最多補 3 段；補完還不夠就記成 `partial`，**不用**。
- 只靠一個數字對上的段落不算（常常是別的主題），除非它就在已選段落前後 3 段內。

**2. 三種漏法各補一個規則**
- 表格：看起來像表格的行（有時間、或欄位之間有空白）各自一段；選到某一行會帶上**表頭**、表格前面的「依下表…：」，還有表格後面緊接的 **「註：」「備註」「※」**。
- 子項：選到子項只帶上它的引言，不再把引言底下所有兄弟項目一起帶（之前會整串帶進來、變成太長被丟掉）；「…如下：」引言連同底下子項也會當成一段一起比對（裙裝那種子項各自不像、合起來才講完的情況）。
- 分在兩處的同一件事：靠補齊檢查找回來（上面第 1 點）。

**3. 訓練單位改成「一條資訊條一段原文」**（`02`、`05` 的 `--unit fact`，預設）
- 原因：118 張卡裡 32 張根本沒有手冊出處、27 張混了學校網頁出處（網頁原文還沒做），整張卡算的話這 59 張永遠出不來；剩下 51 張只要有一條沒找全就整張丟。
- 改法：每條資訊條自己定位、自己做補齊檢查，成功的那段原文就是一個訓練單位；同一段原文只留一份；train／val／test 依原文內容分組，同一段不會同時出現在兩組。
- 品質不降：每一段都要通過同樣的錯主題擋法和補齊檢查。整張卡的算法還在（`--unit card`），報表兩種都算。

**4. 其他**
- 分數 0.33～0.40 之間只有遠遠贏過第二名（差 0.20 以上）才接受；用公開法規試過，這樣不會多收錯主題。
- 一段原文上限 700 字；學生模型一次讀 768 字，超過的整筆不用、不截斷（之前 384 會把長的截掉一半）。
- 報表 `06_locate_report.py` 改以資訊條為主：多少條 ok、多少條 `partial`、各在哪一組；抽查表一段一段列。
- 新的假資料回歸測試：作息表＋表下附註、借還書分在不相鄰兩條、服儀表格欄位＋裙裝子項、一半講別章的事（要被擋下）。
- 舊版備份：專案檔案 `exports/backup/local-training-2026-12-22.2/`。

**只在假資料和公開法規上驗過**：用 repo 的「高級中等學校學生學習評量辦法」代替手冊第 1 章：16 條資訊條 13 條 ok（抽看都對題、子項和但書有帶上），1 條 `partial`、2 條擋下；拿別章 492 條去配只接受 5 條，都是兩章寫同一件事。真手冊的表格長怎樣我看不到，表格和附註規則要靠 Dot 實測。

### （舊版 2026-12-22.3 的重驗方法，留作紀錄）
1. `sha256sum -c SHA256SUMS` 全過；`bash smoke_test.sh <repo>` 最後一行是「試跑完成：定位測試通過…」。
2. 同一組 45 章：`python 00b_merge_official.py <6.21.4 的資料夾> <7.4.2 的資料夾> --out official`。
3. `python 06_locate_report.py --db cy-school-news/docs/data/qa-intents/cysh.json --official-dir official --sample 20`
4. 建議的過關標準（由 Bohau 決定）：
   - `summary.json` 的 `facts.ok_with_complete_below_threshold` 是 0；
   - 抽查 `sample.md` 的 20 段：**錯主題 0 段**、**漏必要段落 0 段**（特別看 cal_dismissal 的 hb17-03、lib_hours 的 hb40-02、care_gender 的 hb13-12 這三條，`facts.jsonl` 裡找得到）；
   - 回報 `facts.ok_unique_passages`（能用的原文段落數）和 `facts.by_status` 給 Bohau。
   - 不要為了數量放寬門檻。
5. 過關前不跑 02 的正式老師改寫和蒸餾。

## 2026-12-22.2 改了什麼（Dot 09:27 實測：原文定位品質關卡沒過）
Dot 用真手冊（45/47 章雜湊對上）跑舊版定位：118 張候選卡只有 63 張有結果、漏 102 個定位器，抽查有選錯主題、漏必要段落。這版重寫定位（新檔 `locator.py`）：
- **數字寫法對齊**：摘要寫「1 天、8 點 50 分」，手冊寫「一日、八時五十分」。比對前兩邊都轉成同一種寫法（只用來比對，輸出還是原文原字）。條列編號（「七、」）的數字不算。
- **錯主題擋下**：用整章的稀有字加權，常見字（學生、規定、辦理）不再把錯的段落拉高；分數門檻 0.40；定位器的數字要出現在選到的段落；要有稀有字當「錨」；最高分和第二名太接近（分不出是哪段）就不選。
- **漏段落補齊**：選到子項會補上「…如下：」引言，選到引言會補上底下子項，長條文的續句、緊接的「但」書一起帶；一條摘要併了好幾條規定時拆成分句，每個分句都要定位到。
- **寧缺勿錯**：一張卡的資訊條**全部**都要定位到才輸出（引用學校網頁、維基的資訊條沒有原文，也算沒定位到）；補完超過 900 字也不輸出，不截斷。所以有輸出的卡會比 63 張少，但每張都完整。
- **卡片標題不再能放進輸入**：`--with-title` 移除（DOT_RULES 第 2 條：標題是 Claude 寫的）。
- 新檔：`06_locate_report.py`（定位報表＋抽查表）、`test_locator.py`（假資料定位測試）、`00b_merge_official.py`（兩個 pypdf 版本的重建結果逐章挑雜湊對上的）。
- `smoke_test.sh` 加跑定位測試和報表；拿掉 `--allow-unverified`；假卡的標題另藏一個哨兵，出題以外的產出出現就失敗。
- 舊版備份：專案檔案 `exports/backup/local-training-2026-12-22.1/`。

**只在假資料和公開法規上驗過**：雲端連不到學校網站，沒有真手冊。我用 repo 裡 `docs/data/knowledge/laws.json` 的「高級中等學校學生學習評量辦法」條文（就是手冊第 1 章的內容）代替手冊試：手冊第 1 章 16 條資訊條定位到 13 條，抽看都對題、引言和子項有帶上；拿另外 492 條別章的資訊條去配這份條文，只有 5 條被接受，而且都是同一件事（假別、缺課三分之一、獎懲種類這類兩章都寫到的規定）。真手冊的排版（PDF 斷行、表格）可能讓結果不同，要 Dot 實測。

### （舊版 2026-12-22.2 的重驗方法，留作紀錄）
1. `sha256sum -c SHA256SUMS` 全過；`bash smoke_test.sh <repo>` 最後一行是「試跑完成：定位測試通過…」。
2. 用同一組 45 章（兩個 pypdf 版本各跑 `00_official_text.py`，再 `python 00b_merge_official.py <6.21.4 的資料夾> <7.4.2 的資料夾> --out official`）。
3. `python 06_locate_report.py --db cy-school-news/docs/data/qa-intents/cysh.json --official-dir official --sample 20`，看 `out/locate/summary.json` 和 `out/locate/sample.md`。
4. 建議的過關標準（由 Bohau 決定）：
   - `locators_missed_in_output_cards` 是 0（有輸出的卡沒有漏定位器）；
   - 抽查 20 張有輸出的卡：**錯主題 0 張**、**漏必要段落 0 張**；
   - 有輸出的卡數記下來給 Bohau 看（預期比 63 少；太少的話再談放寬 `--min-coverage`，例如 0.8，但那就會有缺段落的卡）。
5. 過關前不跑 02 的正式老師改寫和蒸餾。


## 2026-12-22 改了什麼（Dot 回報的兩個問題）
1. **舊的 smoke_test 會讀卡片答案**：它吃真的 `cysh.json`，02 預設又是 `--source card`。現在 smoke_test 全部用 `make_synthetic.py` 編的假卡和假手冊頁面，假卡答案裡藏了一個哨兵字串，跑完檢查所有產出，出現就算失敗。用法改成 `bash smoke_test.sh <cy-school-news 路徑>`。
2. **`--source facts` 讀的是資訊條摘要，不是官方原文**：公開 repo 裡沒有官方逐字原文（網站把手冊各章原文存成會員限定的檔，不進公開輸出）。所以：
   - 新增 `00_official_text.py`：用 repo 自己的爬蟲程式從學校網站的學生手冊 PDF 重建各章原文，寫到本機 `official/`，每章記 PDF 網址、sha256、頁碼，並和公開 `docs/data/school-info/cysh.json` 裡網站當初的雜湊比對（`revision_match`）。
   - 新增 `--source official`（02、05 的預設）：輸入只放手冊原文句子。資訊條只拿來在原文裡**定位**要抄哪幾句，摘要的字不進輸入。雜湊對不上的章節預設不用（`--allow-unverified` 才用）。
   - `--source facts` 現在要加 `--allow-summaries` 才會跑。
   - 目前只做學生手冊：118 張可改寫的卡裡 **79 張**有手冊出處；只引用學校網頁的 31 張、沒有官方出處的 8 張會跳過。學校網頁原文還沒做。
   - 舊版備份在專案檔案 `exports/backup/local-training-2026-12-21.1/`。

## 這套東西做兩件事

1. **出新題目**（`01_gen_questions.py`）：開源模型 Qwen2.5（14B 為主、7B 為備）照每張意圖卡的主題，用五種口氣出題。輸出 JSONL，每一行記下模型名稱、模型檔 sha256、指示版本、亂數種子。題目之後由 Dot 或 Claude 匯入私人題庫。
2. **蒸餾一個小改寫模型**（`02`～`05`）：
   - 老師：開源 Qwen2.5-14B-Instruct，把卡片的事實改寫成口語回答。
   - 檢查：`rewrite_check.py` 擋掉漏掉或多出數字、處室名稱的改寫。
   - 學生：約 46M 參數的中文 T5（`uer/t5-small-chinese-cluecorpussmall`，詞表精簡後），全參數微調。
   - 匯出：ONNX 4-bit，試跑量到 **29.9 MB**（編碼器 12.5 MB＋解碼器 17.4 MB），可以在瀏覽器裡跑。

### 兩條規則（Bohau 2026-12-21）
- 題目由開源模型生成；**不用 Claude 的輸出訓練或蒸餾**。訓練資料只有卡片檔裡的事實（輸入）和開源老師的改寫（目標）。`prompts.json` 的出題和改寫指示是 Claude 寫的，但裡面沒有任何題目或答案範例。
- Claude 以前自己寫的第三、四、五批題目（adv3／adv4／adv5）不放進這裡。
- 卡片的答案句是 Claude 整理、Claude 確認的；資訊條也是整理過的摘要。Bohau 2026-12-22 選「只讀原文」，所以 02、05 預設 `--source official`：老師的輸入只有官方手冊原文句子，`--source card`／`--source facts` 只在明確指定時才用。
- holdout 和盲測驗收集的題目不能拿來訓練、不能拿來調參數。

## 要裝的東西（裝之前你自己決定）

| 東西 | 用途 | 大小 | 從哪裡裝 |
| --- | --- | --- | --- |
| NVIDIA 顯示卡驅動 | GPU | 已經有就不用 | NVIDIA 官網 |
| Python 3.11 或 3.12 | 跑腳本 | 約 100 MB | python.org |
| Git | 抓 repo 的卡片檔 | 約 300 MB | git-scm.com |
| **跑開源模型的程式（三選一）** | 出題、老師改寫 | | |
| ├ A. Ollama（Windows 最簡單） | | 約 1 GB | ollama.com |
| ├ B. llama.cpp 官方 `llama-server` | | 約 300 MB | github.com/ggml-org/llama.cpp 的 Releases（Windows 選 CUDA 版 zip） |
| └ C. llama-cpp-python（Linux） | | 編譯要 CUDA Toolkit | `requirements-gen-llamacpp.txt` |
| Qwen2.5-14B-Instruct Q4_K_M | 出題、老師 | 9.0 GB | 見下面「下載模型」 |
| Qwen2.5-7B-Instruct Q4_K_M（備用） | 14B 太慢時用 | 4.7 GB | 同上 |
| PyTorch（CUDA 版） | 訓練學生 | 約 3～5 GB | pytorch.org 官方指令 |
| `requirements-distill.txt` 的套件 | 匯出 ONNX、評測 | 約 1 GB | PyPI |
| 學生模型 uer/t5-small-chinese-cluecorpussmall | 學生起點 | 220 MB | Hugging Face，第一次訓練時自動下載 |

**磁碟合計**：只用 14B 約 16 GB；兩個 Qwen 都下載約 21 GB。產出的資料和模型不到 1 GB。

授權：Qwen2.5-14B／7B-Instruct 是 Apache-2.0。學生模型 uer/t5-small 的模型卡沒寫授權，正式上線前要再確認。

## 下載模型（只從官方來源）

**A. Ollama**（Ollama 官方模型庫裡的 Qwen2.5）：
```
ollama pull qwen2.5:14b-instruct-q4_K_M
ollama pull qwen2.5:7b-instruct-q4_K_M      # 備用，可不裝
```

**B／C. GGUF 檔**（Qwen 官方 Hugging Face 倉庫，14B 分三片、7B 分兩片）：
```
pip install -U "huggingface_hub[cli]"
huggingface-cli download Qwen/Qwen2.5-14B-Instruct-GGUF --include "qwen2.5-14b-instruct-q4_k_m*.gguf" --local-dir models
```
分片檔放在同一個資料夾，用的時候指定第一片 `qwen2.5-14b-instruct-q4_k_m-00001-of-00003.gguf`。
（2026-12-21 查過的官方倉庫版本：Qwen/Qwen2.5-14B-Instruct-GGUF commit `b466e1f8`。）

## 一步一步

以下指令在這個資料夾裡打。Windows 用 PowerShell，把 `python` 換成 `py` 也可以。

### 0. 準備
```
git clone https://github.com/tsaibohau/cy-school-news.git
python -m venv .venv
# Windows： .venv\Scripts\activate     Linux： source .venv/bin/activate
pip install torch --index-url https://download.pytorch.org/whl/cu124
pip install -r requirements-distill.txt
```
`cu124` 要配你的驅動版本；pytorch.org 首頁會給你正確的那一行。

先用假模型、假資料確認程式能動（約 5 分鐘，會下載 220 MB 學生模型；不讀真的卡片和手冊）：
```
pip install -r requirements-distill.txt   # 已含 pypdf
bash smoke_test.sh cy-school-news
```
最後一行要是「試跑完成：定位測試通過，訓練資料沒有讀到卡片答案或標題」。

### 0.5 重建官方手冊原文（幾分鐘）
```
python 00_official_text.py --repo cy-school-news --fetch
```
（或先自己從學校網站「學生手冊」頁下載完整版 PDF，改用 `--pdf 檔名.pdf`。`--fetch` 只連 www.cysh.cy.edu.tw。）
看印出的 `revision_match`：和章節數一樣代表每章都和網站用的文字一字不差；`mismatch` 列出的章節多半是 pypdf 版本不同、空白抽得不一樣。Dot 12-22 實測：pypdf 6.21.4 對上 43 章、7.4.2 對上 20 章，兩個版本各跑一次再用 `00b_merge_official.py` 逐章挑，可以到 45/47。`--allow-unverified` 要 Bohau 個別同意才用。

重建完先跑定位報表，過關才往下：
```
python 06_locate_report.py --db cy-school-news/docs/data/qa-intents/cysh.json --official-dir official --sample 20
```
`official/` 是手冊原文，網站上是會員限定，**不要 commit 進 repo**。

下面的指令都假設 repo 抓在這個資料夾裡（`cy-school-news/`）。

### 1. 出題（約 30～60 分鐘）
開好模型伺服器（A：Ollama 裝好就在背景跑；B：`llama-server -m models\qwen2.5-14b-instruct-q4_k_m-00001-of-00003.gguf -ngl 99 --port 8080`）。

先試 3 個主題：
```
python 01_gen_questions.py --db cy-school-news/docs/data/qa-intents/cysh.json --backend ollama --model qwen2.5:14b-instruct-q4_K_M --limit-topics 3 --out out/questions-try.jsonl
```
看一下 `out/questions-try.jsonl` 的題目像不像學生會問的。可以的話跑全部（129 張卡＋3 類，每類 5 句，約 660 句）：
```
python 01_gen_questions.py --db cy-school-news/docs/data/qa-intents/cysh.json --backend ollama --model qwen2.5:14b-instruct-q4_K_M --out out/questions.jsonl
```
- B 改成 `--backend openai --url http://127.0.0.1:8080 --model qwen2.5-14b`；C 改成 `--backend llama_cpp --model models/…-00001-of-00003.gguf`。
- 中斷了重跑同一行就好，會接續、不會重複。
- 出現簡體字：加 `--to-traditional`（要 `pip install opencc-python-reimplemented`）。
- 想要一份乾淨的驗收集：用不同的 `--seed` 和 `--batch-name` 另外跑一份，**跑完不要看、不要拿去調**，直接交給 Dot 收進私人題庫當盲測。

### 2. 老師改寫（約 1～2 小時）
整條模式（建議，等 Bohau 選）：
```
python 02_teacher_rewrites.py --db cy-school-news/docs/data/qa-intents/cysh.json --source official --official-dir official --unit article --backend ollama --model qwen2.5:14b-instruct-q4_K_M --samples 3
```
資訊條模式（要先跑 07 核對）：
```
python 07_check_coverage.py --db cy-school-news/docs/data/qa-intents/cysh.json --official-dir official --backend ollama --model qwen2.5:14b-instruct-q4_K_M
python 02_teacher_rewrites.py --db cy-school-news/docs/data/qa-intents/cysh.json --source official --official-dir official --checks out/checks.jsonl --backend ollama --model qwen2.5:14b-instruct-q4_K_M --samples 3
```
05 評測時 `--unit` 要和 02 一樣（`--unit article` 或預設的 fact）。
能用的原文段落（看 06 的 `facts.ok_unique_passages`）× 3 種風格 × 3 個樣本。預設 `--unit fact`（一條資訊條一段原文）。通過檢查的寫進 `out/teacher_pairs.jsonl`，沒過的在 `out/teacher_rejected.jsonl`。
- `--db` 只拿來知道每張卡引用了手冊哪幾條、要定位哪幾句；卡片答案句不會被讀。
- 要放處室名稱加 `--with-offices`（預設不放）。`--with-title` 已移除。
- 先抽幾筆 `out/teacher_pairs.jsonl` 的 `input`，確認定位到的原文句子對不對題，再跑全部。
- 通過率太低（少於一半）：先看 `python rewrite_check.py --db cy-school-news/docs/data/qa-intents/cysh.json --in out/teacher_rejected.jsonl`，多半是 7B 會漏數字，換回 14B。

### 3. 訓練學生（GPU 約 5～15 分鐘）
```
python 03_train_student.py --pairs out/teacher_pairs.jsonl --official-dir official --out out/student
```
- 預設精簡詞表（21,228 → 約 3,400 個字），模型才會在 30 MB 以內。
- 想更小更快：加 `--keep-layers 4`（試跑量到 21.4 MB，品質可能掉一些）。
- 卡片依 id 固定分成 train 85／val 16／test 17 張；test 的卡訓練時完全沒看過。

### 4. 匯出 ONNX 4-bit（約 1 分鐘）
```
python 04_export_onnx.py --model out/student --out out/student-onnx
```
會印出每個檔的大小和是不是在 10–30 MB 內。

### 5. 評測
```
python 05_eval_student.py --db cy-school-news/docs/data/qa-intents/cysh.json --official-dir official --pairs out/teacher_pairs.jsonl --model out/student
python 05_eval_student.py --db cy-school-news/docs/data/qa-intents/cysh.json --official-dir official --pairs out/teacher_pairs.jsonl --onnx out/student-onnx
python 05_eval_student.py --db cy-school-news/docs/data/qa-intents/cysh.json --official-dir official --all-cards --onnx out/student-onnx
```
前兩行比較壓縮前後在 test 卡上的通過率；第三行看全部卡上線後有幾張會被退回原文。

## 做完之後交回來的東西
- `out/questions.jsonl`：Dot 匯入私人題庫（開發用；盲測驗收集另一批、不給 Claude 看題目）。**不要 commit 進 repo。**
- `out/student-onnx/export_info.json` 和 05 印出的兩份摘要：Dot 把數字寫進 `handoff/`（不含題目原文），Bohau 看過分數後決定要不要讓 Claude 開草稿 PR 試接到網站。
- 模型檔先留在你電腦上，要不要放上網站等看過分數再決定。

## 要老實說的限制
- 這麼小的學生模型改寫時偶爾會漏數字或亂接字。網站上真的要用的話，每次輸出都要先過 `rewrite_check.py` 同一套檢查，沒過就顯示卡片原文。
- 只讀原文、而且每段都要通過補齊檢查才用，能練的原文段落不多（最多約 270 條手冊資訊條）；`--samples` 加到 5 會比較穩，老師時間也會多一倍。
- 雲端試跑只用假資料和 CPU，分數沒有意義；真正的品質要等你電腦跑完 05 才知道。
- 原文定位（用資訊條找手冊裡最像的句子）只在假資料上試過；學校網站雲端連不到，真的手冊還沒試，第一次跑要抽查。
- 用原文訓練的學生模型，上線時輸入也要是原文句子，而手冊原文在網站上是會員限定；要不要給學生看、怎麼放，是之後接到網站時要決定的事。
- 時間都是估計值，看顯示卡型號差很多。

## 檔案
| 檔案 | 內容 |
| --- | --- |
| `00_official_text.py` | 從學校官方 PDF 重建手冊各章原文（`official/`），和網站雜湊比對 |
| `00b_merge_official.py` | 合併不同 pypdf 版本的重建結果，每章挑雜湊對上的 |
| `locator.py` | 原文定位：正規化、計分、拿整條、逐分句檢查、拒絕條件 |
| `06_locate_report.py` | 定位報表和抽查表（重驗用；以資訊條為單位，也算整張卡和整條模式的段數） |
| `07_check_coverage.py` | 第四版：本機開源模型核對「原文段落有沒有寫到資訊條的每一點」，結果給 02 的 `--checks` |
| `test_locator.py` | 假資料定位測試 |
| `make_synthetic.py` | 試跑用的假卡、假手冊（含哨兵字串） |
| `prompts.json` | 出題和改寫的指示、五種口氣、三種風格（可以改，改了請改 version） |
| `lt_common.py` | 共用：讀卡片檔、讀官方原文、在原文裡定位句子、呼叫本機模型（只連 127.0.0.1） |
| `01_gen_questions.py` | 出題 |
| `02_teacher_rewrites.py` | 老師改寫＋檢查 |
| `rewrite_check.py` | 數字、處室、長度檢查（也可以單獨跑） |
| `03_train_student.py` | 學生訓練（詞表精簡、可減層、修正 uer T5 的結束符號） |
| `04_export_onnx.py` | ONNX 匯出＋4-bit 量化 |
| `05_eval_student.py` | 評測 |
| `smoke_test.sh` | 假模型、假資料流程試跑，檢查沒有讀卡片答案 |
| `requirements-*.txt` | 套件清單 |
