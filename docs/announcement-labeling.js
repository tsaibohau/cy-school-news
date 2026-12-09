/* 公告分類標記：純邏輯（不碰畫面、不碰網路），瀏覽器與 Node 測試共用。
   計劃見 docs/qa-language-model-training-plan.md；分類定義見 docs/classification-labeling-guide.md。 */
(function (root, factory) {
  var api = factory();
  if (typeof module === "object" && module.exports) module.exports = api;
  else root.CyNewsLabeling = api;
})(typeof self !== "undefined" ? self : this, function () {
  "use strict";

  /* 網站現有的 13 個分類（與 scraper/category_scorer.py 一致）。順序＝按鈕順序。 */
  var CATEGORIES = [
    { id: "段考考試", hint: "學生的段考、模擬考、補考、考程考場、成績、重補修" },
    { id: "升學", hint: "升大學：學測、繁星、個人申請、特殊選才、校系說明、學習歷程" },
    { id: "招生編班", hint: "本校招生：新生報到、編班、轉學考、國中生入學" },
    { id: "選課", hint: "選課、多元選修、微課程、加退選、寒暑輔、課表與調課" },
    { id: "競賽", hint: "比賽、徵件的報名與辦法（得獎結果歸榮譽榜）" },
    { id: "榮譽榜", hint: "得獎、賀、榮獲、榜單喜訊" },
    { id: "獎助學金", hint: "給學生的獎學金、助學金、補助、減免" },
    { id: "研習活動", hint: "給學生的講座、營隊、研習、參訪、展覽、志工、典禮" },
    { id: "社團", hint: "社團、社課、選社、轉社、校隊、班聯會" },
    { id: "生活學務", hint: "請假、服儀、學生證、交通安全、午餐、宿舍、健康、霸凌防治" },
    { id: "教職員", hint: "給老師與職員：教師研習、人事、甄選、採購招標、會計、政風、公文" },
    { id: "行政公告", hint: "全校行政：行事曆、放假停課、停電施工、系統維護、場地、問卷" },
    { id: "一般", hint: "以上都不是，或看不出是哪一類" },
  ];
  var IDS = CATEGORIES.map(function (c) { return c.id; });

  /* 盲測集：公告編號雜湊後約 1/33（全部約 9,800 則 → 約 300 則），而且只取凍結日以前的公告。
     雜湊固定，所以每台裝置、每次重整抽到的都一樣；凍結日之後的新公告永遠不會進盲測集。 */
  var BLIND_MODULUS = 33;
  var BLIND_FREEZE = "2026-12-08";
  var TRAIN_TARGET = 600;

  function fnv1a(text) {
    var h = 0x811c9dc5;
    var s = String(text || "");
    for (var i = 0; i < s.length; i++) {
      h ^= s.charCodeAt(i);
      h = Math.imul(h, 0x01000193) >>> 0;
    }
    return h >>> 0;
  }
  function validId(id) { return typeof id === "string" && /^[a-z][a-z0-9]{1,15}-[A-Za-z0-9._-]{1,150}$/.test(id); }
  function schoolOf(item) { return String((item && item.school) || String((item && item.id) || "").split("-")[0] || ""); }
  function dayOf(item) {
    var d = String((item && (item.date || item.first_seen)) || "").slice(0, 10);
    return /^\d{4}-\d{2}-\d{2}$/.test(d) ? d : "";
  }
  function isBlind(item) {
    if (!item || !validId(item.id)) return false;
    var d = dayOf(item);
    return !!d && d <= BLIND_FREEZE && fnv1a("blind:" + item.id) % BLIND_MODULUS === 0;
  }
  function isLabel(value) { return IDS.indexOf(value) !== -1; }

  /* 公開檔＋私有資料合併後的公告與歷史公告：依編號去重，保留標題非空者。 */
  function catalog(lists) {
    var map = new Map();
    (lists || []).forEach(function (list) {
      (Array.isArray(list) ? list : []).forEach(function (item) {
        if (!item || !validId(item.id) || !String(item.title || "").trim()) return;
        if (!map.has(item.id)) map.set(item.id, item);
      });
    });
    return Array.from(map.values());
  }

  /* 出題順序。
     盲測集：雜湊順序（等於隨機，但固定）。
     訓練資料：規則看不出來的（一般）先，再來是規則判成少數類別的，最後其他；同一組內用雜湊順序。
     畫面上不顯示規則的猜測，避免標記的人被它帶著走。 */
  function queue(items, doneIds, mode, guessMap) {
    var done = doneIds instanceof Set ? doneIds : new Set(doneIds || []);
    if (mode === "qwen") return qwenQueue(items, done, guessMap);
    var pool = items.filter(function (item) { return !done.has(item.id) && (mode === "blind" ? isBlind(item) : !isBlind(item)); });
    var counts = {};
    items.forEach(function (item) { var c = String(item.category || ""); counts[c] = (counts[c] || 0) + 1; });
    function rank(item) {
      if (mode === "blind") return 0;
      var c = String(item.category || "");
      if (!isLabel(c) || c === "一般") return 0;
      return 1 + (counts[c] || 0);
    }
    return pool.map(function (item) { return { item: item, rank: rank(item), h: fnv1a("order:" + item.id) }; })
      .sort(function (a, b) { return a.rank - b.rank || a.h - b.h || (a.item.id < b.item.id ? -1 : 1); })
      .map(function (row) { return row.item; });
  }

  /* Qwen 先猜的分類（tools/qwen_annotate.py 產生，放私有儲存 qwen/annotations.json.gz）。
     回傳 Map：公告編號 → { label, version }；格式不對就回空的 Map。 */
  function guesses(doc) {
    var map = new Map();
    if (!doc || doc.schema_version !== 1 || !Array.isArray(doc.items)) return map;
    /* 版本＝模型:提示詞[.修正規則]，標記時一起存，之後才分得出是哪一版猜的 */
    var version = String(doc.model || "") + ":" + String(doc.prompt_version || "") + (doc.rules ? "." + String(doc.rules) : "");
    if (!/^[A-Za-z0-9._:-]{3,60}$/.test(version)) return map;
    doc.items.forEach(function (row) {
      if (row && validId(row.id) && isLabel(row.category)) map.set(row.id, { label: row.category, version: version });
    });
    return map;
  }

  /* 「Qwen 確認」出題：只出盲測集以外、Qwen 猜過、還沒標的。
     Qwen 和規則意見不同的先出（最需要人判斷），其餘用雜湊順序。 */
  function qwenQueue(items, done, guessMap) {
    var map = guessMap instanceof Map ? guessMap : new Map();
    return items.filter(function (item) { return !done.has(item.id) && !isBlind(item) && map.has(item.id); })
      .map(function (item) {
        return { item: item, rank: map.get(item.id).label === item.category ? 1 : 0, h: fnv1a("order:" + item.id) };
      })
      .sort(function (a, b) { return a.rank - b.rank || a.h - b.h || (a.item.id < b.item.id ? -1 : 1); })
      .map(function (row) { return row.item; });
  }

  /* 存進資料庫的內容：只有分類需要的欄位，不含內文、連結以外的個資欄位。
     「Qwen 確認」模式另外記下 Qwen 當時猜什麼；盲測集一律不帶（必須是人自己判斷的）。 */
  function record(item, label, mode, guess) {
    if (!item || !validId(item.id)) throw new Error("公告編號不符。");
    if (!isLabel(label)) throw new Error("分類不在清單內。");
    var out = {
      p_announcement_id: item.id,
      p_label: label,
      p_label_set: mode === "blind" ? "blind" : "train",
      p_school: schoolOf(item).slice(0, 40),
      p_title: String(item.title || "").trim().slice(0, 300),
      p_office: String(item.source_category || "").trim().slice(0, 120),
      p_published_on: dayOf(item) || null,
      p_rule_category: isLabel(item.category) ? item.category : null,
    };
    if (mode === "qwen" && guess && isLabel(guess.label) && /^[A-Za-z0-9._:-]{1,60}$/.test(String(guess.version || ""))) {
      out.p_model_label = guess.label;
      out.p_model_version = guess.version;
    }
    return out;
  }

  function blindTotal(items) { return items.filter(isBlind).length; }

  function stats(items, labels, uid, today) {
    var mine = (labels || []).filter(function (row) { return !uid || row.labeler === uid; });
    var blind = mine.filter(function (row) { return row.label_set === "blind"; }).length;
    /* updated_at 是伺服器的 UTC 時間；換成本地日期再比，台灣早上 8 點前才不會算成昨天 */
    function localDay(at) {
      var d = new Date(at || "");
      return isNaN(d.getTime()) ? String(at || "").slice(0, 10) : new Date(d.getTime() - d.getTimezoneOffset() * 60000).toISOString().slice(0, 10);
    }
    var todayCount = mine.filter(function (row) { return localDay(row.updated_at) === today; }).length;
    var byLabel = {}, checked = 0, right = 0;
    mine.forEach(function (row) {
      byLabel[row.label] = (byLabel[row.label] || 0) + 1;
      if (row.label_set !== "blind" && isLabel(row.model_label)) { checked++; if (row.model_label === row.label) right++; }
    });
    return { blindDone: blind, blindTotal: blindTotal(items), trainDone: mine.length - blind, trainTarget: TRAIN_TARGET,
      today: todayCount, byLabel: byLabel, qwenChecked: checked, qwenRight: right };
  }

  /* 兩個人都標過的公告：一致的比例（計劃要求 ≥ 90%）。 */
  function agreement(labels) {
    var by = new Map();
    (labels || []).forEach(function (row) {
      if (!by.has(row.announcement_id)) by.set(row.announcement_id, []);
      by.get(row.announcement_id).push(row.label);
    });
    var both = 0, same = 0;
    by.forEach(function (list) {
      if (list.length < 2) return;
      both++;
      if (list.every(function (v) { return v === list[0]; })) same++;
    });
    return { overlap: both, agree: same, rate: both ? same / both : null };
  }

  /* 下載檔：tools/classification_train.py 直接讀這個格式。 */
  function exportFile(labels, exportedAt) {
    return {
      format: "cy-news-classification-labels",
      version: 1,
      taxonomy: IDS.slice(),
      exported_at: exportedAt,
      blind_freeze: BLIND_FREEZE,
      labels: (labels || []).map(function (row) {
        return { announcement_id: row.announcement_id, label: row.label, label_set: row.label_set, labeler: row.labeler,
          school: row.school, title: row.title, office: row.office || "", published_on: row.published_on || null,
          rule_category: row.rule_category || null, model_label: row.model_label || null,
          model_version: row.model_version || null, updated_at: row.updated_at };
      }),
    };
  }

  return {
    CATEGORIES: CATEGORIES, IDS: IDS, BLIND_MODULUS: BLIND_MODULUS, BLIND_FREEZE: BLIND_FREEZE, TRAIN_TARGET: TRAIN_TARGET,
    fnv1a: fnv1a, validId: validId, isBlind: isBlind, isLabel: isLabel, catalog: catalog, queue: queue, guesses: guesses,
    record: record, stats: stats, agreement: agreement, exportFile: exportFile, blindTotal: blindTotal,
  };
});
