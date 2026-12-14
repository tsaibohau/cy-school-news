/* 問校務題庫（真人提問）的純邏輯：拆行、去重、個資檢查、匯出。畫面在 admin-question-bank-ui.js。
   規則跟資料庫一致（supabase/migrations/20261214100000_qa_question_bank.sql）：
   keyOf＝忽略空白、標點、英文大小寫後的比對鍵；personal＝Email、電話、身分證字號、六位以上數字一律不收。 */
(function (root, factory) {
  var api = factory();
  if (typeof module === "object" && module.exports) module.exports = api;
  else root.CyNewsQuestionBank = api;
})(typeof self !== "undefined" ? self : this, function () {
  "use strict";
  var CATEGORIES = ["未分類", "校規手冊", "公告活動", "學校資訊", "可能沒有答案"];
  var MIN_LEN = 2, MAX_LEN = 200, MAX_BATCH = 200;
  var PUNCT = /[\s　，。、？！：；「」『』（）《》〈〉…～—・·．!"#$%&'()*+,\-./:;<=>?@[\\\]^_`{|}~]+/g;

  function keyOf(question) { return String(question || "").toLowerCase().replace(PUNCT, ""); }

  /* 回傳個資種類（給畫面顯示），沒有就回傳空字串。 */
  function personal(question) {
    var q = String(question || "");
    if (/[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/.test(q)) return "Email";
    if (/(^|[^0-9])09[0-9]{2}[- ]?[0-9]{3}[- ]?[0-9]{3}([^0-9]|$)/.test(q)) return "手機號碼";
    if (/(^|[^0-9])0[2-8][- ]?[0-9]{3,4}[- ]?[0-9]{3,4}([^0-9]|$)/.test(q)) return "電話號碼";
    if (/(^|[^A-Za-z0-9])[A-Z][12][0-9]{8}([^0-9]|$)/.test(q)) return "身分證字號";
    if (/[0-9]{6,}/.test(q)) return "學號或長串數字";
    return "";
  }

  /* 把貼上的文字拆成題目：一行一題，去掉行首編號（1. 、(2)、3、…），略過空行與同一次貼上裡的重複。
     existingKeys：題庫裡已有的比對鍵（Set），這些會算成重複。 */
  function parse(text, existingKeys) {
    var known = existingKeys instanceof Set ? existingKeys : new Set();
    var seen = new Set(), ok = [], duplicates = [], rejected = [];
    String(text || "").split(/\r?\n/).forEach(function (line, i) {
      var q = line.replace(/^\s*(?:[(（]?\d{1,3}[)）.、．]\s*|[-*•・]\s+)/, "").trim();
      if (!q) return;
      var row = { line: i + 1, question: q };
      if (q.length < MIN_LEN) { row.reason = "太短"; rejected.push(row); return; }
      if (q.length > MAX_LEN) { row.reason = "超過 " + MAX_LEN + " 字"; rejected.push(row); return; }
      var p = personal(q);
      if (p) { row.reason = "含" + p; rejected.push(row); return; }
      var k = keyOf(q);
      if (!k) { row.reason = "只有標點"; rejected.push(row); return; }
      if (known.has(k) || seen.has(k)) { duplicates.push(row); return; }
      seen.add(k); ok.push(row);
    });
    return { ok: ok, duplicates: duplicates, rejected: rejected };
  }

  function chunks(list, size) {
    var out = [];
    for (var i = 0; i < list.length; i += size || MAX_BATCH) out.push(list.slice(i, i + (size || MAX_BATCH)));
    return out;
  }

  function counts(rows) {
    var out = { total: 0 };
    CATEGORIES.forEach(function (c) { out[c] = 0; });
    (rows || []).forEach(function (r) { out.total++; out[r.category] = (out[r.category] || 0) + 1; });
    return out;
  }

  function exportFile(rows, exportedAt) {
    return {
      kind: "cysh-qa-question-bank", version: 1, exported_at: exportedAt || "",
      note: "真人提問題庫；題目原文不進公開的 repo。",
      questions: (rows || []).map(function (r) {
        return { id: r.id, question: r.question, category: r.category, batch: r.batch || "", note: r.note || "", created_at: r.created_at || "" };
      })
    };
  }

  return { CATEGORIES: CATEGORIES, MIN_LEN: MIN_LEN, MAX_LEN: MAX_LEN, MAX_BATCH: MAX_BATCH, keyOf: keyOf, personal: personal, parse: parse, chunks: chunks, counts: counts, exportFile: exportFile };
});
