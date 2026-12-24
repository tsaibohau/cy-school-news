"""B3 的測試：全部是虛構卡片和虛構問句（不是手冊內容），用假的向量器。分數沒有意義，只檢查機制。"""
import json, sys, tempfile
from pathlib import Path
sys.path.insert(0, str(Path(__file__).resolve().parent))
import b3_select as B

# 小試的樣子：只有日間部卡在卡片組裡，進修部版本只寫在 other_scopes
CARDS = {"cards": [{"id": "pet", "scope": "all"},
                   {"id": "lunch", "scope": "day", "other_scopes": ["night"]},
                   {"id": "uniform", "scope": "day"},          # 只適用日間部、手冊沒有進修部版
                   {"id": "bike", "scope": "all"}],
         "conflicts": []}
INDEX = [("可以養寵物嗎", "pet"), ("宿舍能養貓嗎", "pet"), ("學校可以帶狗來嗎", "pet"),
         ("午餐怎麼訂", "lunch"), ("營養午餐多少錢", "lunch"), ("午餐可以退訂嗎", "lunch"),
         ("制服在哪裡買", "uniform"), ("制服要繡學號嗎", "uniform"), ("可以不穿制服嗎", "uniform"),
         ("腳踏車停哪裡", "bike"), ("腳踏車要登記嗎", "bike"), ("腳踏車被偷怎麼辦", "bike")]
CALIB = [
    {"q": "我可以養貓嗎", "route": "cards", "cards": ["pet"]},
    {"q": "腳踏車停車位在哪", "route": "cards", "cards": ["bike"]},
    {"q": "手機可以帶嗎", "route": "none", "cards": []},
    {"q": "日間部午餐要怎麼訂", "route": "cards", "cards": ["lunch"]},
    {"q": "午餐要怎麼訂", "route": "ask_scope", "cards": [], "ask_scope": ["lunch"]},
    {"q": "制服可以不穿嗎", "route": "cards", "cards": ["uniform"]},
]
EVAL = [
    {"q": "學校能養狗嗎", "route": "cards", "cards": ["pet"]},
    {"q": "圖書館幾點開", "route": "none", "cards": []},
    {"q": "午餐怎麼退訂", "route": "ask_scope", "cards": [], "ask_scope": ["lunch"]},
    {"q": "可以養貓嗎午餐怎麼訂", "route": "ask_scope", "cards": ["pet"], "ask_scope": ["lunch"]},
    {"q": "進修部制服在哪裡買", "route": "none", "cards": []},
]


def write(d, name, items):
    p = Path(d) / name
    p.write_text("\n".join(json.dumps(x, ensure_ascii=False) for x in items) + "\n", encoding="utf-8")
    return str(p)


def sel_with(thr, cards=CARDS, index=INDEX):
    s = B.B3(cards["cards"], cards["conflicts"], [{"q": q, "card": c} for q, c in index], B.FakeEmbedder())
    s.thr = {c: thr.get(c, 2.0) for c in s.cards}     # 2.0 ＝ 一定不過門檻
    return s


def run():
    # 1. 一題問兩件事、其中一件有進修部版本：確定的卡照給，只針對那張反問學制
    r = sel_with({"pet": 0.0, "lunch": 0.0}).decide("可以養貓嗎午餐怎麼訂")
    assert r["route"] == "ask_scope" and r["cards"] == ["pet"] and r["ask_scope"] == ["lunch"], r
    # 2. 講了進修部、選到的卡只適用日間部（手冊也沒有進修部版）：不給，說沒找到適用的
    r = sel_with({"uniform": 0.0}).decide("進修部制服在哪裡買")
    assert r["route"] == "none" and r["why"] == "no_card_for_this_scope" and r["wrong_scope"] == ["uniform"], r
    # 3. 講了進修部、卡片有進修部版但不在卡片組：也不給日間部那張
    r = sel_with({"lunch": 0.0}).decide("進修部午餐怎麼訂")
    assert r["route"] == "none" and r["wrong_scope"] == ["lunch"], r
    # 4. 講了進修部、全校適用的卡照給；日間部的卡丟掉
    r = sel_with({"pet": 0.0, "uniform": 0.0}).decide("進修部可以養寵物嗎")
    assert r["route"] == "cards" and r["cards"] == ["pet"] and r["wrong_scope"] == ["uniform"], r
    # 5. 講了日間部：日間部卡照給，不反問
    r = sel_with({"lunch": 0.0}).decide("日間部午餐怎麼訂")
    assert r["route"] == "cards" and r["cards"] == ["lunch"], r
    # 6. 沒講學制、只適用日間部而且沒有別的版本：照給（沒有東西可以問）
    r = sel_with({"uniform": 0.0}).decide("制服在哪裡買")
    assert r["route"] == "cards" and r["cards"] == ["uniform"], r
    # 7. 兩張都過、都沒有學制問題：兩張都給
    r = sel_with({"pet": 0.0, "bike": 0.0}).decide("寵物和腳踏車")
    assert r["route"] == "cards" and set(r["cards"]) == {"pet", "bike"}, r
    # 8. 都沒過：none
    r = sel_with({}).decide("可以養寵物嗎")
    assert r["route"] == "none" and r["why"] == "no_card", r
    # 9. 超過 3 張：太籠統，反問
    r = sel_with({c: 0.0 for c in ("pet", "lunch", "uniform", "bike")}).decide("學校規定")
    assert r["route"] == "ask" and len(r["cards"]) == 3, r
    # 10. 擴大到 90 張以後：兩版都在卡片組裡（conflicts），講了進修部就換成進修部那張
    both = {"cards": [{"id": "lunch-day", "scope": "day"}, {"id": "lunch-night", "scope": "night"}],
            "conflicts": [["lunch-day", "lunch-night"]]}
    idx = [("午餐怎麼訂", "lunch-day"), ("晚餐便當怎麼訂", "lunch-night")]
    s = sel_with({"lunch-day": 0.0}, both, idx)
    assert s.decide("進修部午餐怎麼訂")["cards"] == ["lunch-night"]
    r = s.decide("午餐怎麼訂")
    assert r["route"] == "ask_scope" and r["ask_scope"] == ["lunch-day"], r
    # 11. 校準：反問學制的卡也算正例（不然門檻會變成 1.0，永遠選不到）
    s = sel_with({})
    thr = s.calibrate(CALIB)
    assert all(0 <= t <= 1.0 for t in thr.values()) and thr["lunch"] < 1.0, thr
    # 12. 量分數
    gold = [{"q": "a", "route": "cards", "cards": ["pet"]},
            {"q": "b", "route": "none", "cards": []},
            {"q": "c", "route": "cards", "cards": ["pet", "bike"]},
            {"q": "d", "route": "ask_scope", "cards": ["pet"], "ask_scope": ["lunch"]},
            {"q": "e", "route": "ask_scope", "cards": ["lunch"]},          # 舊寫法：cards 當成要反問的卡
            {"q": "f", "route": "cards", "cards": ["lunch"]}]
    pred = [{"route": "cards", "cards": ["pet"], "ask_scope": []},
            {"route": "cards", "cards": ["bike"], "ask_scope": []},
            {"route": "cards", "cards": ["pet"], "ask_scope": []},
            {"route": "ask_scope", "cards": ["pet"], "ask_scope": ["lunch"]},
            {"route": "cards", "cards": ["lunch"], "ask_scope": []},
            {"route": "ask_scope", "cards": [], "ask_scope": ["lunch"]}]
    m = B.measure(gold, pred)
    assert m["answerable"]["correct"] == 1 and m["answerable"]["asked_scope"] == 1, m
    assert m["out_of_scope"]["picked_card"] == 1 and m["two_things"]["partial"] == 1, m
    assert m["scope_unknown"]["asked_right"] == 1 and m["scope_unknown"]["gave_without_asking"] == 1, m
    # 13. 整條跑一次（假向量）：檔案格式讀得進、輸出寫得出
    d = tempfile.mkdtemp()
    cards = Path(d) / "cards.json"
    cards.write_text(json.dumps(CARDS, ensure_ascii=False), encoding="utf-8")
    rep = B.main(["--fake-embedder", "--cards", str(cards), "--index", write(d, "index.jsonl", [{"q": q, "card": c} for q, c in INDEX]),
                  "--calib", write(d, "calib.jsonl", CALIB), "--eval", write(d, "dev.jsonl", EVAL), "--out", d + "/out"])
    assert sum(v["n"] for v in rep["eval"]["dev"]["metrics"].values()) == len(EVAL)
    line = json.loads((Path(d) / "out" / "dev.b3.jsonl").read_text(encoding="utf-8").splitlines()[0])
    assert {"pred", "pred_cards", "pred_ask_scope", "pred_why", "wrong_scope", "scores"} <= set(line)
    print("全部通過（13 組）；虛構資料的分數沒有意義，只檢查機制")


run()
