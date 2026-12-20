# 開放授權資料（問校務）

| 檔案 | 內容 |
|---|---|
| `sources.json` | 來源：頁面網址、抓取時的版本、授權與授權連結 |
| `facts.json` | 用自己的話改寫的資訊條，一條一件事 |
| `card-patches.json` | 要接到哪些意圖卡（加資訊條、法條、條件句） |

改完執行 `python tools/qa-intents/add_open_data.py`，再執行 `python tools/qa-intents/build_law_refs.py`。

授權：旭陵維基 CC BY-SA 3.0、維基百科 CC BY-SA 4.0，改作的資訊條以相同授權釋出；回答時一律標「非官方」並附授權連結。不收評價、綽號、八卦、傳聞、個人事件、照片和歌詞。
