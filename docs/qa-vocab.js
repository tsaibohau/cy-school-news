/* 問校務詞彙卡（嘉中）：Qwen 離線讀學生手冊章節與學校網頁後，寫出學生會用的說法（terms）與問法（questions）。
   資料：data/qa-vocab/cysh.json（tools/qa_vocab_cards.py 產生），問句的語意向量在 data/qa-vocab/vectors/。
   卡片只給問校務與搜尋比對用（item.vocab），畫面上不顯示；不是學校的正式內容。載入失敗就照舊不用。 */
(function (root) {
  "use strict";
  var MAX_TERMS = 12, MAX_QUESTIONS = 8;
  var cards = null, loading = null;

  function text(value, max) {
    var s = String(value == null ? "" : value).replace(/\s+/g, " ").trim();
    return s && s.length <= max ? s : "";
  }

  /* 只收合格的卡：嘉中文件、字串長度與數量有上限。 */
  function setCards(doc) {
    var rows = doc && doc.version === 1 && doc.cards && typeof doc.cards === "object" ? doc.cards : {};
    cards = {};
    Object.keys(rows).forEach(function (id) {
      var row = rows[id];
      if (!/^cysh-/.test(id) || !row || typeof row !== "object") return;
      var terms = (Array.isArray(row.terms) ? row.terms : []).map(function (t) { return text(t, 8); }).filter(function (t) { return t.length >= 2; }).slice(0, MAX_TERMS);
      var questions = (Array.isArray(row.questions) ? row.questions : []).map(function (q) { return text(q, 40); }).filter(Boolean).slice(0, MAX_QUESTIONS);
      if (terms.length || questions.length) cards[id] = { terms: terms, questions: questions };
    });
    return cards;
  }

  /* 一份文件套用一次：item.vocab 放學生的說法。 */
  function apply(item) {
    if (!cards || !item || typeof item !== "object") return item;
    var card = cards[String(item.id)];
    if (card && card.terms.length && !item.vocab) item.vocab = card.terms.slice();
    return item;
  }

  function applyAll(items) {
    (items || []).forEach(apply);
    return items;
  }

  function card(id) { return cards && cards[String(id)] || null; }

  function load(fetcher) {
    if (cards) return Promise.resolve(cards);
    if (loading) return loading;
    var get = fetcher || (root.fetch && root.fetch.bind(root));
    if (!get) return Promise.resolve(setCards(null));
    loading = get("data/qa-vocab/cysh.json", { cache: "no-cache" })
      .then(function (res) { return res && res.ok ? res.json() : null; })
      .then(setCards, function () { return setCards(null); });
    return loading;
  }

  var api = { MAX_TERMS: MAX_TERMS, MAX_QUESTIONS: MAX_QUESTIONS, load: load, setCards: setCards, apply: apply, applyAll: applyAll, card: card,
    ready: function () { return !!cards; } };
  if (typeof module !== "undefined" && module.exports) module.exports = api;
  root.CyNewsQaVocab = api;
})(typeof window !== "undefined" ? window : globalThis);
