/* 嘉中公告的人工（Claude）分類：主分類＋次分類，蓋過關鍵字規則的 category。
   資料：data/cysh-labels.json（只有分類名稱，不含內文）。預覽用：載入失敗就維持原本的分類。 */
(function (root) {
  "use strict";
  var CATEGORIES = ["段考考試", "升學", "招生編班", "選課", "競賽", "榮譽榜", "獎助學金", "研習活動",
    "社團", "生活學務", "教職員", "行政公告", "一般"];
  var map = null, loading = null;

  function valid(name) { return CATEGORIES.indexOf(name) !== -1; }

  function setMap(doc) {
    var rows = doc && doc.items && typeof doc.items === "object" ? doc.items : {};
    map = {};
    Object.keys(rows).forEach(function (id) {
      var cats = Array.isArray(rows[id]) ? rows[id].filter(valid).slice(0, 2) : [];
      if (cats.length && cats[0] !== cats[1]) map[id] = cats;
    });
    return map;
  }

  /* 一則公告套用一次：category 換成主分類，categories 放主＋次分類，rule_category 留原本的。 */
  function apply(item) {
    if (!map || !item || typeof item !== "object") return item;
    var cats = map[String(item.id)];
    if (!cats || item.categories === cats) return item;
    if (!item.rule_category) item.rule_category = item.category || "";
    item.category = cats[0];
    item.categories = cats;
    return item;
  }

  function applyAll(items) {
    (items || []).forEach(apply);
    return items;
  }

  /* 公告屬於這個分類嗎（主分類或次分類）。 */
  function inCategory(item, cat) {
    if (!item) return false;
    if (item.category === cat) return true;
    return Array.isArray(item.categories) && item.categories.indexOf(cat) !== -1;
  }

  function load(fetcher) {
    if (map) return Promise.resolve(map);
    if (loading) return loading;
    var get = fetcher || (root.fetch && root.fetch.bind(root));
    if (!get) return Promise.resolve(setMap(null));
    loading = get("data/cysh-labels.json", { cache: "no-cache" })
      .then(function (res) { return res && res.ok ? res.json() : null; })
      .then(setMap, function () { return setMap(null); });
    return loading;
  }

  var api = { CATEGORIES: CATEGORIES, load: load, setMap: setMap, apply: apply, applyAll: applyAll, inCategory: inCategory,
    ready: function () { return !!map; } };
  if (typeof module !== "undefined" && module.exports) module.exports = api;
  root.CyNewsCategoryLabels = api;
})(typeof window !== "undefined" ? window : globalThis);
