/* 問校務「意圖卡」人工確認的純邏輯：排序、待確認標記、改過的欄位、內容雜湊、只放行按過「對」的卡。畫面在 admin-qa-intent-ui.js。
   卡片在 data/qa-intents/<school>.json；確認結果在資料庫（migration 20261219140000_qa_intent_reviews）。
   上線規則：只有 status = confirmed，而且確認時的內容雜湊和現在的卡一樣，才會被 confirmedDeck() 放行；
   草稿卡、先不要的卡、確認後 JSON 又被改過的卡，一律不上線。 */
(function (root, factory) {
  var api = factory();
  if (typeof module === "object" && module.exports) module.exports = api;
  else root.CyNewsQaIntentReview = api;
})(typeof self !== "undefined" ? self : this, function () {
  "use strict";

  /* 可以在管理員頁直接改的欄位（和資料庫 private.qa_intent_edits_ok 一致） */
  var EDITABLE = ["title", "answer", "conditions", "not_covered", "questions", "offices", "valid_until"];
  var LIST_FIELDS = { conditions: 1, not_covered: 1, questions: 1, offices: 1 };
  var LABELS = { title: "意圖名稱", answer: "短答案", conditions: "條件和例外", not_covered: "資料沒寫的部分", questions: "常見問法", offices: "處室", valid_until: "有效期限" };
  var MAX = { title: 80, answer: 600, item: 300, items: 20 };

  function str(v) { return v == null ? "" : String(v); }
  function list(v) { return Array.isArray(v) ? v.map(str).map(function (s) { return s.trim(); }).filter(Boolean) : []; }

  /* 參與雜湊的內容：學生會看到、或決定怎麼回答的欄位 */
  /* 依名單回答的卡（staff_lookup）：名單本身也算卡片內容，名單一改就要重新確認 */
  function staffFor(card, deck) {
    if (!card || card.answer_kind !== "staff_lookup" || !deck) return [];
    return (Array.isArray(deck.staff_lists) ? deck.staff_lists : []).concat(Array.isArray(deck.staff_lists_unofficial) ? deck.staff_lists_unofficial : []);
  }
  function hashSource(card, deck) {
    card = card || {};
    return JSON.stringify([str(card.id), str(card.title), list(card.questions), str(card.answer), list(card.conditions),
      list(card.not_covered), list(card.offices), card.valid_until || null, str(card.answer_kind), card.events_query || null, list(card.fact_refs),
      card.link || null, card.source_links || null, staffFor(card, deck).map(function (l) { return [l.id || l.subject || l.office, l.url || (l.source_unofficial && l.source_unofficial.page) || "", l.people]; })]
      /* 引用的法規條文（law_refs）：有引用才加進雜湊，沒有法條的卡雜湊和以前一樣，確認紀錄不會失效 */
      .concat(list(card.law_refs).length ? [["law_refs", list(card.law_refs)]] : []));
  }
  /* FNV-1a 32 位元，兩輪（正向、反向）接成 16 個十六進位字。只用來偵測「卡片改過沒有」，不是安全用途。 */
  function fnv(s) {
    var h = 0x811c9dc5;
    for (var i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 0x01000193) >>> 0; }
    return ("0000000" + h.toString(16)).slice(-8);
  }
  function cardHash(card, deck) { var s = hashSource(card, deck); return fnv(s) + fnv(s.split("").reverse().join("")); }

  /* 需要人判斷的地方：資料矛盾、卡片用了推論、處室是推定的、查不到卡、時間題 */
  function flags(card) {
    card = card || {};
    var out = [];
    list(card.conflicts).forEach(function (t) { out.push({ kind: "conflict", label: "待確認", text: t }); });
    if (card.note) out.push({ kind: "note", label: "推論", text: str(card.note) });
    if (card.office_inferred) out.push({ kind: "inferred", label: "處室是推定的", text: "資料沒寫誰負責，處室是依職掌推定的，請確認。" });
    if (card.answer_kind === "none" || card.data_status === "none") out.push({ kind: "none", label: "查不到卡", text: "學校資料沒寫，答案會老實說沒有資料，並指向處室。" });
    if (card.answer_kind === "calendar") out.push({ kind: "calendar", label: "時間題", text: "答案會從行事曆即時產生，卡上的大括號會換成當天查到的日期。" });
    if (card.link && card.link.unofficial) out.push({ kind: "link", label: "非官方連結", text: "回答會附上非官方網站的連結：" + str(card.link.label) + "。只連到固定頁面，不轉述內容。" });
    if (card.answer_kind === "staff_lookup") out.push({ kind: "staff", label: "名單題", text: "答案從學校官網的老師名單、處室職務名單產生；官網沒有的科目用旭陵維基的在職名單（非官方，附授權）。名單改了要重新確認。" });
    if (card.answer_kind === "timetable") out.push({ kind: "calendar", label: "課表題", text: "要先知道班級，答案從課表產生。" });
    /* 過了有效期限：問校務不再照這張卡回答（docs/qa-intent-answer.js usable），要重看、更新期限 */
    var today = new Date(Date.now() + 8 * 3600000).toISOString().slice(0, 10);
    if (/^\d{4}-\d{2}-\d{2}$/.test(str(card.valid_until)) && str(card.valid_until) < today) out.push({ kind: "expired", label: "過期", text: "有效期限 " + str(card.valid_until) + " 已過，問校務不會照這張卡回答；請重看內容、更新期限。" });
    return out;
  }
  function needsJudgement(card) { return flags(card).some(function (f) { return f.kind === "conflict" || f.kind === "note" || f.kind === "inferred"; }); }
  function bankTotal(card) { var b = card && card.bank_count; return Number(b && b.total) || 0; }

  /* 順序：要人判斷的卡排最前面，其餘依題庫題數多到少，同數依卡號 */
  function order(cards) {
    return (Array.isArray(cards) ? cards.slice() : []).sort(function (a, b) {
      var j = (needsJudgement(b) ? 1 : 0) - (needsJudgement(a) ? 1 : 0);
      if (j) return j;
      var n = bankTotal(b) - bankTotal(a);
      if (n) return n;
      return str(a.id) < str(b.id) ? -1 : str(a.id) > str(b.id) ? 1 : 0;
    });
  }

  /* 把改過的欄位套到卡上（只認 EDITABLE 的欄位） */
  function merge(card, edits) {
    var out = {}, k;
    for (k in card) if (Object.prototype.hasOwnProperty.call(card, k)) out[k] = card[k];
    edits = edits && typeof edits === "object" ? edits : {};
    EDITABLE.forEach(function (f) { if (Object.prototype.hasOwnProperty.call(edits, f)) out[f] = edits[f]; });
    return out;
  }

  function lines(text) { return str(text).split(/\r?\n/).map(function (s) { return s.trim(); }).filter(Boolean); }

  /* 表單 → 只留下真的改過的欄位。form 的清單欄位是「一行一條」的文字。回傳 { edits, errors } */
  function diffEdits(card, form, knownOffices) {
    var edits = {}, errors = [];
    card = card || {}; form = form || {};
    EDITABLE.forEach(function (f) {
      if (!Object.prototype.hasOwnProperty.call(form, f)) return;
      var v = form[f];
      if (LIST_FIELDS[f]) {
        v = Array.isArray(v) ? list(v) : lines(v);
        if (v.length > MAX.items) errors.push(LABELS[f] + "最多 " + MAX.items + " 條。");
        if (v.some(function (s) { return s.length > MAX.item; })) errors.push(LABELS[f] + "每條最多 " + MAX.item + " 字。");
        if (f === "offices" && knownOffices) v.forEach(function (o) { if (!knownOffices[o]) errors.push("不認得的處室：" + o); });
        if (JSON.stringify(v) !== JSON.stringify(list(card[f]))) edits[f] = v;
      } else if (f === "valid_until") {
        v = str(v).trim();
        if (v && !/^\d{4}-\d{2}-\d{2}$/.test(v)) errors.push("有效期限要是日期（例如 2027-07-31），或留空。");
        if ((v || null) !== (card.valid_until || null)) edits[f] = v || null;
      } else {
        v = str(v).trim();
        if (!v) errors.push(LABELS[f] + "不能空白。");
        if (v.length > MAX[f]) errors.push(LABELS[f] + "最多 " + MAX[f] + " 字。");
        if (v !== str(card[f]).trim()) edits[f] = v;
      }
    });
    return { edits: edits, errors: errors };
  }

  function byId(rows, key) { var m = {}; (Array.isArray(rows) ? rows : []).forEach(function (r) { if (r && r[key || "card_id"]) m[r[key || "card_id"]] = r; }); return m; }

  /* 一張卡現在的狀態：todo（還沒看）、confirmed、held（先不要）、stale（確認後卡片改過，要重看） */
  function cardState(card, review, deck) {
    if (!review || !review.status) return "todo";
    if (review.card_hash && review.card_hash !== cardHash(card, deck)) return "stale";
    return review.status === "confirmed" ? "confirmed" : "held";
  }
  var STATE_LABELS = { todo: "還沒看", confirmed: "已確認", held: "先不要", stale: "卡片改過，要重看" };

  function summary(cards, reviews, deck) {
    var m = byId(reviews), s = { total: 0, todo: 0, confirmed: 0, held: 0, stale: 0 };
    (Array.isArray(cards) ? cards : []).forEach(function (c) { s.total++; s[cardState(c, m[c.id], deck)]++; });
    return s;
  }

  /* 篩選：todo 包含 stale（都要人看）；all 全部 */
  function filter(cards, reviews, which, deck) {
    var m = byId(reviews);
    return order(cards).filter(function (c) {
      var st = cardState(c, m[c.id], deck);
      if (which === "all") return true;
      if (which === "todo") return st === "todo" || st === "stale";
      return st === which;
    });
  }

  /* 上線閘門：只放行按過「對」、而且內容沒變的卡，並套上改過的欄位 */
  function confirmedDeck(deck, confirmedRows) {
    var cards = deck && Array.isArray(deck.intents) ? deck.intents : [];
    var m = byId(confirmedRows);
    return cards.filter(function (c) {
      var r = m[c.id];
      return !!r && (r.status == null || r.status === "confirmed") && !!r.card_hash && r.card_hash === cardHash(c, deck);
    }).map(function (c) { var out = merge(c, m[c.id].edits); out.status = "confirmed"; out.confirmed_at = m[c.id].reviewed_at || null; return out; });
  }

  /* 出處：資訊條原文＋https 連結；再接上引用的法規條文（全國法規資料庫、教育部主管法規查詢系統，只留這兩個網站的 https 連結） */
  var LAW_URL = /^https:\/\/(law\.moj\.gov\.tw|edu\.law\.moe\.gov\.tw)\//;
  function sources(card, deck) {
    var facts = byId(deck && deck.facts, "id"), laws = byId(deck && deck.laws, "id");
    return list(card && card.fact_refs).map(function (id) {
      var f = facts[id];
      if (!f) return { id: id, title: id, text: "", url: "" };
      var url = /^https:\/\//.test(str(f.url)) ? str(f.url) : "";
      /* 開放授權來源（旭陵維基、維基百科）：標非官方，附授權連結（CC BY-SA 要署名與授權） */
      var o = f.source_unofficial || null;
      if (o) return { id: id, title: str(f.source_title) || id, text: str(f.text), url: url, unofficial: true,
        license: str(o.license), license_url: /^https:\/\//.test(str(o.license_url)) ? str(o.license_url) : "" };
      return { id: id, title: str(f.source_title) || id, text: str(f.text), url: url };
    }).concat(list(card && card.law_refs).map(function (id) {
      var l = laws[id];
      if (!l) return { id: id, title: id, text: "", url: "", law: true };
      return { id: id, title: str(l.law) + " " + str(l.article) + (l.kind === "行政規則" ? "（行政規則）" : ""), text: str(l.text),
        url: LAW_URL.test(str(l.url)) ? str(l.url) : "", law: true };
    }));
  }
  /* 卡上要給學生的連結（非官方連結、官網頁面），只留 https */
  function links(card) {
    var out = [];
    if (card && card.link && /^https:\/\//.test(str(card.link.url))) out.push({ label: str(card.link.label) || str(card.link.url), url: str(card.link.url), unofficial: !!card.link.unofficial });
    (card && Array.isArray(card.source_links) ? card.source_links : []).forEach(function (l) {
      if (l && /^https:\/\//.test(str(l.url))) out.push({ label: str(l.label) || str(l.url), url: str(l.url), unofficial: false });
    });
    return out;
  }
  /* 名單題要給人看的名單：每份一行（科目或處室、人數、官網連結、名字） */
  function staffLists(card, deck) {
    return staffFor(card, deck).map(function (l) {
      var people = (Array.isArray(l.people) ? l.people : []).map(function (p) {
        var extra = str(p && (p.role || p.teaches));
        return str(p && p.name) + (extra ? "（" + extra + "）" : "");
      }).filter(Boolean);
      var src = l.source_unofficial || null, url = str(l.url || (src && src.page));
      var lic = src && /^https:\/\//.test(str(src.license_url)) ? str(src.license_url) : "";
      return { id: str(l.id || l.subject || l.office), title: str(l.subject || l.office), kind: str(l.kind), url: /^https:\/\//.test(url) ? url : "",
        note: str(l.note), fetched: str(l.fetched), people: people, unofficial: !!src,
        source: src ? str(src.label || src.name) : "", license: src ? str(src.license) : "", license_url: lic };
    });
  }
  function offices(card, deck) {
    var o = byId(deck && deck.offices, "id");
    return list(card && card.offices).map(function (id) { var x = o[id]; return x ? { id: id, name: str(x.name), contact: str(x.contact), duties: str(x.duties) } : { id: id, name: id, contact: "", duties: "" }; });
  }

  function friendly(error) {
    var msg = String((error && (error.message || error.code)) || error || "");
    if (/reviewer_only|42501/.test(msg)) return "你沒有審核權。請主要管理員在「審核」分頁授權。";
    if (/invalid_edits/.test(msg)) return "改過的內容格式不對，請檢查每個欄位。";
    if (/invalid_status/.test(msg)) return "按鈕狀態不對，請重新整理再試。";
    if (/PGRST202|42883|qa_intent_|does not exist/.test(msg)) return "資料庫還沒套用意圖卡確認（migration 20261219140000）。";
    if (/fetch|network|Failed/i.test(msg)) return "連不上網路，請稍後再試。";
    return "存檔失敗，請稍後再試。";
  }

  return { EDITABLE: EDITABLE, LABELS: LABELS, LIST_FIELDS: LIST_FIELDS, STATE_LABELS: STATE_LABELS, cardHash: cardHash, flags: flags,
    needsJudgement: needsJudgement, order: order, merge: merge, lines: lines, diffEdits: diffEdits, cardState: cardState, summary: summary,
    filter: filter, confirmedDeck: confirmedDeck, sources: sources, links: links, staffLists: staffLists, offices: offices, friendly: friendly };
});
