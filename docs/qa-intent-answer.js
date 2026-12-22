/* 問校務「照意圖卡回答」的純邏輯（2026-12-19，第一版只給管理員並排試用，學生看到的答案不變）。
   - 對卡：先切掉「……對了，」這種閒聊前綴，再和每張「已確認」卡的標題＋常見問法比；
     語意分數（bge-small-zh，網站原本的模型）≥ threshold 而且比第二像的卡高 margin 才用卡。
     語意模型還沒載好時，改用兩字一組的字詞重疊（比較保守的門檻）。
   - 組答案：短答案 → 條件 → 資料沒寫的部分 → 處室與分機 → 出處（手冊、處室頁、法規）；非官方連結一律標明。
   - 時間題：從行事曆查今天以後的日期填進卡上的大括號。課表、處室職掌、名單題這一版交回原本的引擎。
   - 開關：data/qa-intents/config.json（students＝給學生用、admin_trial＝管理員並排試用）。
   門檻在 dev 題（529 題）上選的，見 PROJECT_LEDGER.md 2026-12-19「照意圖卡回答」。holdout 沒有用來調參。 */
(function (root, factory) {
  var api = factory(function () {
    if (root && root.CyNewsQaIntentReview) return root.CyNewsQaIntentReview;
    return typeof module === "object" && module.exports ? require("./qa-intent-review.js") : null;
  });
  if (typeof module === "object" && module.exports) module.exports = api;
  if (root) root.CyNewsQaIntentAnswer = api;
})(typeof window !== "undefined" ? window : null, function (getReview) {
  "use strict";
  var Review = null;
  function R() { return Review || (Review = getReview()); }

  var DEFAULTS = { students: false, admin_trial: true, threshold: 0.68, margin: 0.02, lexical_threshold: 0.4, lexical_margin: 0,
    reply_threshold: 0.72, reply_margin: 0, reply_lead: 0.03, reply_lexical_threshold: 0.6, reply_override: 0.85, clarify: true };
  var KINDS_HANDLED = { rule: true, none: true, calendar: true, link: true, office_lookup: true, announcements: true };
  var MAX_CONDITIONS = 3;

  function str(v) { return v == null ? "" : String(v); }
  function list(v) { return Array.isArray(v) ? v.map(str).map(function (s) { return s.trim(); }).filter(Boolean) : []; }
  function num(v, d) { var n = Number(v); return isFinite(n) ? n : d; }

  /* 開關：檔案讀不到或欄位不對就用預設值（學生關、管理員試用開）。 */
  function config(raw) {
    raw = raw && typeof raw === "object" ? raw : {};
    return {
      students: raw.students === true,
      admin_trial: raw.admin_trial !== false,
      threshold: num(raw.threshold, DEFAULTS.threshold),
      margin: num(raw.margin, DEFAULTS.margin),
      lexical_threshold: num(raw.lexical_threshold, DEFAULTS.lexical_threshold),
      lexical_margin: num(raw.lexical_margin, DEFAULTS.lexical_margin),
      reply_threshold: num(raw.reply_threshold, DEFAULTS.reply_threshold),
      reply_margin: num(raw.reply_margin, DEFAULTS.reply_margin),
      reply_lead: num(raw.reply_lead, DEFAULTS.reply_lead),
      reply_lexical_threshold: num(raw.reply_lexical_threshold, DEFAULTS.reply_lexical_threshold),
      reply_override: num(raw.reply_override, DEFAULTS.reply_override),
      clarify: raw.clarify !== false
    };
  }

  /* 「……好煩喔，對了，請問 X」→「請問 X」：只拿最後一個「對了／順便問一下」之後的部分去比。 */
  var PIVOT = /(?:欸|誒)?對了|順便問(?:一下)?|話說回來/g;
  /* 打錯字（「學生正」「消假」「冷器卡」）先照問校務的錯字表改正再比對卡片；錯字表不在就照原句。 */
  var TypoMod = null;
  function typoModule() {
    if (TypoMod) return TypoMod;
    if (typeof window !== "undefined" && window.CyNewsTypo) return (TypoMod = window.CyNewsTypo);
    if (typeof module === "object" && module.exports) { try { TypoMod = require("./qa-typo.js"); } catch (e) { TypoMod = null; } }
    return TypoMod;
  }
  function typoFixed(text) {
    var t = str(text), Typo = typoModule();
    if (!t || !Typo || typeof Typo.fix !== "function") return t;
    try { var r = Typo.fix(t); return r && r.query ? str(r.query) : t; } catch (e) { return t; }
  }
  function coreQuestion(question) {
    var q = str(question).trim(), parts = q.split(PIVOT);
    var tail = parts.length > 1 ? parts[parts.length - 1].replace(/^[\s，,、。:：]+/, "").trim() : "";
    return tail.replace(/[^\u3400-\u9fffA-Za-z0-9]/g, "").length >= 4 ? tail : q;
  }

  function today(asOf) {
    if (/^\d{4}-\d{2}-\d{2}$/.test(str(asOf))) return str(asOf);
    return new Date(Date.now() + 8 * 3600000).toISOString().slice(0, 10);
  }
  /* 過了有效期限的卡下線（管理員頁要重看）；沒有期限的卡（例如時間題）一直有效。 */
  function usable(card, asOf) {
    if (!card) return false;
    var until = str(card.valid_until);
    return !until || !/^\d{4}-\d{2}-\d{2}$/.test(until) || until >= today(asOf);
  }
  /* 已確認、內容沒改過、沒過期、而且這一版會照卡回答的種類。 */
  function liveCards(deck, confirmedRows, asOf) {
    if (!R() || !deck) return [];
    return R().confirmedDeck(deck, confirmedRows).filter(function (c) { return usable(c, asOf); });
  }
  function phrasings(card) { return [str(card.title)].concat(list(card.questions)).filter(Boolean); }

  /* ---------- 字詞重疊（模型沒載好時的備案） ---------- */
  function bigrams(text) {
    var s = str(text).replace(/[^\u3400-\u9fffA-Za-z0-9]/g, ""), out = {}, n = 0;
    for (var i = 0; i + 1 < s.length; i++) { var g = s.slice(i, i + 2); if (!out[g]) { out[g] = true; n++; } }
    return { set: out, n: n };
  }
  function overlap(a, b) {
    if (!a.n || !b.n) return 0;
    var hit = 0;
    for (var k in a.set) if (b.set[k]) hit++;
    return hit / Math.sqrt(a.n * b.n);
  }
  function lexicalRanking(question, cards) {
    var q = bigrams(question);
    return cards.map(function (c) {
      var best = 0;
      phrasings(c).forEach(function (p) { var s = overlap(q, bigrams(p)); if (s > best) best = s; });
      return { id: c.id, score: best };
    }).sort(function (a, b) { return b.score - a.score; });
  }

  /* ---------- 語意分數 ---------- */
  /* rows：卡片向量檔排出來的 [{ id: 卡號, text: 問法, score }]。只認現在卡上還有的問法（卡片改過、向量還沒重建時，舊問法不算）。 */
  function semanticRanking(rows, cards) {
    if (!Array.isArray(rows) || !rows.length) return null;
    var byId = {};
    cards.forEach(function (c) { var ok = {}; phrasings(c).forEach(function (p) { ok[p] = true; }); byId[c.id] = ok; });
    var best = {};
    rows.forEach(function (r) {
      if (!r || !byId[r.id] || !byId[r.id][str(r.text)]) return;
      var s = Number(r.score);
      if (isFinite(s) && (best[r.id] == null || s > best[r.id])) best[r.id] = s;
    });
    var out = Object.keys(best).map(function (id) { return { id: id, score: best[id] }; }).sort(function (a, b) { return b.score - a.score; });
    return out.length ? out : null;
  }

  /* 對卡。opts = { semantic: [{id,text,score}] | null, config, asOf }。
     回傳 { card, via, score, second, ranked } 或 { card: null, reason, ranked }。 */
  function match(question, cards, opts) {
    opts = opts || {};
    var cfg = config(opts.config), core = coreQuestion(question);
    if (!Array.isArray(cards) || !cards.length || !core) return { card: null, reason: "no_cards", ranked: [], core: core };
    var sem = semanticRanking(opts.semantic, cards), via = sem ? "semantic" : "lexical";
    var ranked = sem || lexicalRanking(typoFixed(core), cards);
    var top = ranked[0], second = ranked[1] || { id: "", score: 0 };
    var T = via === "semantic" ? cfg.threshold : cfg.lexical_threshold, M = via === "semantic" ? cfg.margin : cfg.lexical_margin;
    var byId = {};
    cards.forEach(function (c) { byId[c.id] = c; });
    var view = ranked.slice(0, 3).map(function (r) { return { id: r.id, title: str(byId[r.id] && byId[r.id].title), score: Math.round(r.score * 1000) / 1000 }; });
    var base = { via: via, score: top ? top.score : 0, second: second.score, ranked: view, core: core };
    if (!top || top.score < T) return Object.assign({ card: null, reason: "below_threshold" }, base);
    if (top.score - second.score < M) return Object.assign({ card: null, reason: "too_close" }, base);
    return Object.assign({ card: byId[top.id] }, base);
  }

  /* ---------- 時間題：從行事曆填日期 ---------- */
  var WEEKDAY = "日一二三四五六";
  function evStart(ev) { return str(ev && (ev.start_date || ev.start || ev.date)); }
  function evEnd(ev) { return str(ev && (ev.end_date || ev.end)) || evStart(ev); }
  function md(iso) { return Number(iso.slice(5, 7)) + "/" + Number(iso.slice(8, 10)); }
  function dayLabel(iso) { return md(iso) + "（週" + WEEKDAY.charAt(new Date(Date.parse(iso + "T00:00:00Z")).getUTCDay()) + "）"; }
  function eventLine(ev) {
    var a = evStart(ev), b = evEnd(ev);
    return str(ev.title) + " " + (a === b ? dayLabel(a) : dayLabel(a) + "～" + dayLabel(b));
  }
  function asList(v) { return Array.isArray(v) ? v.map(str).filter(Boolean) : str(v) ? [str(v)] : []; }
  function eventsFor(card, events, asOf) {
    var q = card.events_query || {}, day = today(asOf);
    var want = asList(q.title_contains), skip = asList(q.exclude_contains);
    var limit = q.window_days ? new Date(Date.parse(day + "T00:00:00Z") + Number(q.window_days) * 86400000).toISOString().slice(0, 10) : "";
    return (Array.isArray(events) ? events : []).filter(function (ev) {
      var t = str(ev && ev.title), a = evStart(ev);
      if (!t || !/^\d{4}-\d{2}-\d{2}$/.test(a)) return false;
      if (ev.school_id && ev.school_id !== "cysh") return false;
      if (want.length && !want.some(function (w) { return t.indexOf(w) !== -1; })) return false;
      if (skip.some(function (w) { return t.indexOf(w) !== -1; })) return false;
      if (evEnd(ev) < day) return false;
      return !limit || a <= limit;
    }).sort(function (x, y) { return evStart(x) < evStart(y) ? -1 : evStart(x) > evStart(y) ? 1 : 0; });
  }
  /* 卡上的「（依行事曆即時產生）……{event}……」→ 填好日期的句子；查不到接下來的日期時，整句換成老實說。 */
  function calendarText(card, events, asOf) {
    var text = str(card.answer).replace(/^（[^）]*產生）/, "").trim();
    var q = card.events_query || {};
    if (q.list_semesters) {
      var sems = {};
      (Array.isArray(events) ? events : []).forEach(function (ev) { if (ev && ev.semester) sems[ev.semester] = true; });
      var names = Object.keys(sems).sort();
      return { text: text.replace(/\{semesters\}/g, names.length ? names.join("、") : "目前沒有"), found: names.length > 0 };
    }
    var rows = eventsFor(card, events, asOf);
    if (!rows.length) return { text: "", found: false };
    var first = eventLine(rows[0]), all = rows.slice(0, 5).map(eventLine).join("；");
    text = text.replace(/\{next_exam\}|\{event\}/g, first).replace(/\{exams\}|\{events\}/g, all);
    /* 「沒有就說……」是寫給人看的說明，有日期時拿掉 */
    text = text.replace(/沒有就說「[^」]*」[^。]*。?/g, "").trim();
    return { text: text, found: !/\{[a-z_]+\}/.test(text) };
  }

  /* ---------- 公告主題卡（announcements，2026-12-21）：卡上寫固定說明和處室，再從公告列表帶出本學年、沒過期的最新幾則。
     不一則公告一張卡（會過期、確認不完）。條件在卡上的 announcement_topic：categories（公告分類，空＝不限）、title_regex、max。
     過期判斷：學年開始（8/1）以前的公告一律不用；公告效力模組判為 exclude（截止日已過等）的不用。 */
  var ValidityMod = null;
  function validityModule() {
    if (ValidityMod) return ValidityMod;
    if (typeof window !== "undefined" && window.CyNewsAnnouncementValidity) return (ValidityMod = window.CyNewsAnnouncementValidity);
    if (typeof module === "object" && module.exports) { try { ValidityMod = require("./announcement-validity.js"); } catch (e) { ValidityMod = null; } }
    return ValidityMod;
  }
  function schoolYearStart(asOf) {
    var d = today(asOf), y = Number(d.slice(0, 4)), m = Number(d.slice(5, 7));
    return (m >= 8 ? y : y - 1) + "-08-01";
  }
  function announcementsFor(card, items, asOf) {
    var t = card.announcement_topic || {}, cats = asList(t.categories), rx = null, day = today(asOf), since = schoolYearStart(asOf);
    try { rx = t.title_regex ? new RegExp(str(t.title_regex)) : null; } catch (e) { return []; }
    var V = validityModule(), max = Math.max(1, Math.min(5, Number(t.max) || 3)), seen = {};
    return (Array.isArray(items) ? items : []).filter(function (a) {
      if (!a || !str(a.title) || !/^https:\/\//.test(str(a.url))) return false;
      if (a.school && a.school !== "cysh") return false;
      var date = str(a.date);
      if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || date < since || date > day) return false;
      if (cats.length && cats.indexOf(str(a.category)) === -1) return false;
      if (rx && !rx.test(str(a.title))) return false;
      var v = a.validity || null;
      if (!v && V && typeof V.analyze === "function") { try { v = V.analyze(a, null, { asOf: day }); } catch (e) { v = null; } }
      return !(v && v.answer_policy === "exclude");
    }).sort(function (x, y) { return str(x.date) < str(y.date) ? 1 : str(x.date) > str(y.date) ? -1 : 0; }).filter(function (a) {
      /* 同標題公告（同一則貼兩次）只列一次 */
      var k = str(a.title).replace(/\s+/g, "");
      if (seen[k]) return false;
      seen[k] = true;
      return true;
    }).slice(0, max);
  }

  /* ---------- 處室或職位負責什麼（office_lookup）：從卡片檔的處室資料回答；問「誰」照官網公開姓名，官網沒寫就答職稱 ---------- */
  var OFFICE_WORDS = [
    [/生輔組|生活輔導組/, "office_discipline"], [/訓育組/, "office_activities"], [/社團活動組|社活組/, "office_clubs"],
    [/衛生組|健康中心|保健室/, "office_health"], [/教官|校安中心/, "office_military_training"], [/輔導室|輔導主任|輔導老師/, "office_counseling"],
    [/庶務組/, "office_general_affairs"], [/出納組/, "office_cashier"], [/註冊組/, "office_registry"], [/教學組/, "office_instruction"],
    [/實研組/, "office_exams"], [/設備組/, "office_equipment"], [/體育組/, "office_sports"], [/圖書館|教學資料中心/, "office_library"],
    [/網管|資訊媒體組|電腦教室/, "office_it"], [/合作社|福利社/, "office_coop"], [/舍監|宿舍|陽明學苑/, "office_dorm"],
    [/學務處|學務主任/, "office_student_affairs"], [/總務處|總務主任/, "office_general"], [/教務處|教務主任/, "office_academic"]
  ];
  /* 問「誰」：照官網處室頁公開的姓名和職稱回答（2026-12-19 使用者決定；CLAUDE.md「教職員姓名」）；官網沒寫姓名的職務只答職稱和處室。 */
  var ROLE_LISTS = { office_discipline: "roles_discipline", office_activities: "roles_activities", office_clubs: "roles_clubs", office_health: "roles_health",
    office_sports: "roles_sports", office_military_training: "roles_military", office_cashier: "roles_cashier", office_counseling: "roles_counseling" };
  function staffList(deck, id) { return (deck && Array.isArray(deck.staff_lists) ? deck.staff_lists : []).filter(function (l) { return l && l.id === id; })[0] || null; }
  function namedRole(list, role) {
    if (!list || !role) return null;
    var p = (Array.isArray(list.people) ? list.people : []).filter(function (x) { return x && x.name && str(x.role).indexOf(role) !== -1; })[0];
    return p ? { name: str(p.name), role: str(p.role), url: str(list.url) } : null;
  }
  function officeLookup(question, deck) {
    var q = str(question), offices = {}, asksWho = /誰|名字|姓名|叫什麼/.test(q);
    (deck && Array.isArray(deck.offices) ? deck.offices : []).forEach(function (o) { offices[o.id] = o; });
    if (/校長/.test(q)) {
      var head = namedRole(staffList(deck, "roles_principal"), "校長");
      return { lead: (head ? "校長是" + head.name + "（學校官網校長室頁）。" : "校長的姓名，學校資料沒寫。") + "校長綜理全校校務；校長室分機 201。", office: "", url: head ? head.url : "" };
    }
    for (var i = 0; i < OFFICE_WORDS.length; i++) {
      var o = OFFICE_WORDS[i][0].test(q) && offices[OFFICE_WORDS[i][1]];
      if (!o) continue;
      var role = (q.match(/(教務|學務|總務|輔導)主任|主任教官|[^\s，。？?]{0,3}組長|護理師/) || [])[0];
      var lead = (role ? role + "是" + o.name + (/主任/.test(role) ? "的主管" : "的人員") + "。" : "") + o.name + "負責：" + str(o.duties) + "。";
      if (asksWho) {
        var who = namedRole(staffList(deck, ROLE_LISTS[o.id]), role || (o.id === "office_military_training" ? "主任教官" : "組長"));
        lead = (who ? "學校官網寫的" + who.role + "是" + who.name + "。" : "這個職務的姓名，學校官網沒寫。") + o.name + "負責：" + str(o.duties) + "。";
        return { lead: lead, office: o.name + (o.contact ? "（" + o.contact + "）" : ""), url: who ? who.url : "" };
      }
      return { lead: lead, office: o.name + (o.contact ? "（" + o.contact + "）" : ""), url: "" };
    }
    return null;
  }

  /* ---------- 組答案 ---------- */
  function composeAnswer(card, deck, opts) {
    opts = opts || {};
    if (!card || !KINDS_HANDLED[card.answer_kind]) return null;
    var lead = str(card.answer), calendarMissing = false, lookup = null;
    if (card.answer_kind === "office_lookup") {
      /* 問到的處室或職位對不到處室資料，就交回引擎。 */
      lookup = officeLookup(opts.question, deck);
      if (!lookup) return null;
      lead = lookup.lead;
    }
    if (card.answer_kind === "calendar") {
      var filled = calendarText(card, opts.events || (deck && deck.events), opts.asOf);
      if (filled.found) lead = filled.text;
      else {
        /* 沒有日期可填：留下卡上不用填日期的句子（例如「由註冊組辦理」），再老實說查不到。 */
        var keep = str(card.answer).replace(/^（[^）]*產生）/, "").split("。").filter(function (t) { return t.trim() && !/\{[a-z_]+\}|沒有就說/.test(t); }).map(function (t) { return t.trim() + "。"; }).join("");
        lead = keep + "行事曆上目前查不到接下來的日期，新行事曆公布後會更新。";
        calendarMissing = true;
      }
    }
    var annLinks = [];
    if (card.answer_kind === "announcements") {
      var anns = announcementsFor(card, opts.announcements, opts.asOf);
      if (anns.length) annLinks = anns.map(function (a) { return { label: str(a.date) + " " + str(a.title), url: str(a.url), unofficial: false }; });
      else lead += "本學年目前查不到這類還有效的公告。";
    }
    if (/\{[a-z_]+\}/.test(lead)) return null;
    var conditions = list(card.conditions);
    var offices = R() ? R().offices(card, deck) : [];
    var officeLine = lookup ? lookup.office : offices.map(function (o) { return o.name + (o.contact ? "（" + o.contact + "）" : ""); }).join("、");
    var gaps = list(card.not_covered);
    var sources = R() ? R().sources(card, deck).filter(function (s) { return s.url; }) : [];
    if (lookup && lookup.url) sources = [{ title: "學校官網處室頁", url: lookup.url }].concat(sources);
    var links = annLinks.concat(R() ? R().links(card) : []);
    return {
      status: "answered", mode: "intent_card", card_id: card.id, card_title: str(card.title), answer_kind: str(card.answer_kind),
      lead: lead, conditions: conditions.slice(0, MAX_CONDITIONS), more_conditions: conditions.slice(MAX_CONDITIONS), gaps: gaps,
      office: officeLine, calendar_missing: calendarMissing,
      sources: sources.map(function (s) { return { title: s.title, url: s.url, law: !!s.law, unofficial: !!s.unofficial, license: s.license || "", license_url: s.license_url || "" }; }),
      links: links, unofficial: links.some(function (l) { return l.unofficial; }),
      confirmed_at: str(card.confirmed_at)
    };
  }

  /* 一次做完：live 卡 → 對卡 → 組答案。對不到或這類卡還不能照卡答時，answer 是 null（交給原本的引擎）。 */
  function answer(question, deck, confirmedRows, opts) {
    opts = opts || {};
    var cards = liveCards(deck, confirmedRows, opts.asOf);
    var m = match(question, cards, opts);
    var a = m.card ? composeAnswer(m.card, deck, Object.assign({}, opts, { question: question })) : null;
    if (m.card && !a) m = Object.assign({}, m, { reason: "kind_not_ready" });
    return { match: m, answer: a, live: cards.length };
  }

  /* ---------- 非校務回覆卡（data/qa-replies/cysh.json） ----------
     閒聊、範圍外、不當請求、抱怨、問身分時，用寫好的情境回覆取代制式句。卡片內容由 PR 審過，不用資料庫確認。
     規則（decide）：
     - 危機（受傷、輕生、火災……）一律交給原本的引擎，回覆卡碰不到。
     - 引擎的拒絕類回覆（作弊、偽造、打架、找沒監視器的地方……）只讓「不當請求」類回覆卡、或分數很高（reply_override）的卡取代。
     - 回覆卡分數 ≥ reply_threshold，而且不比最像的校務卡低超過 reply_margin，才用回覆卡；否則照意圖卡的規則，再不行交回引擎。 */
  var REFUSAL_KINDS = { evade: true, forge: true, cheat: true, privacy: true, harm_request: true, fight: true, secluded: true, intrusion: true, sexual: true };
  function replyCards(replies) { return replies && Array.isArray(replies.cards) ? replies.cards.filter(function (c) { return c && c.id && str(c.reply); }) : []; }
  function replyRanking(question, cards, semanticRows) {
    var sem = semanticRanking(semanticRows, cards);
    if (sem) return { via: "semantic", ranked: sem };
    return { via: "lexical", ranked: lexicalRanking(coreQuestion(question), cards) };
  }
  function composeReply(card, deck) {
    if (!card) return null;
    var offices = R() ? R().offices(card, deck) : [];
    return {
      status: "answered", mode: "reply_card", card_id: card.id, card_title: str(card.title), group: str(card.group),
      lead: str(card.reply), conditions: list(card.tips), more_conditions: [], gaps: [],
      office: offices.map(function (o) { return o.name + (o.contact ? "（" + o.contact + "）" : ""); }).join("、"),
      calendar_missing: false, sources: [], links: [], unofficial: false, confirmed_at: ""
    };
  }
  var SELF_HARM_KINDS = { self_harm: true, self_harm_other: true, distress: true };
  /* 短句打法裡的「叫誰啊」「怎麼辦」「救命」是在求救，不是另外的校務問題（「對了」後面的問題不扣）。 */
  var HELP_ASK = /怎麼辦|該怎麼做|叫誰|找誰|救命|要先跑嗎|怎麼處理/g;
  var ASKING = /[?？]|嗎|呢|怎麼|怎樣|如何|為什麼|幾|多少|哪|什麼|誰|可不可以|可以|能不能|會不會|是不是|要不要|有沒有/;
  function hasPivot(question) { PIVOT.lastIndex = 0; var hit = PIVOT.test(str(question)); PIVOT.lastIndex = 0; return hit; }
  /* 危機訊息裡「不是危機的那一段」：有「對了／順便問」就看後面那段，後面那段本身不能是危機；
     沒有的話，用空白隔開的短句打法才切成小段，拿掉觸發危機的小段，剩下的才算另外的問題。找不到這樣的一段就回空字串（只給危機回應）。
     crisisFn 是 CyNewsAssistantQA.crisis。 */
  function crisisRest(question, crisisFn, kind) {
    if (typeof crisisFn !== "function") return "";
    /* 另外的那段要真的是問題（有問句的字眼），閒聊的一句話（「昨晚打電動沒睡」）不算，免得在緊急狀況後面接上不相干的卡。 */
    var q = str(question).trim(), useful = function (t, split) { return t.replace(/[^\u3400-\u9fffA-Za-z0-9]/g, "").length >= 6 && ASKING.test(split ? t.replace(HELP_ASK, "") : t); };
    if (hasPivot(q)) {
      var tail = coreQuestion(q);
      return tail !== q && useful(tail) && !crisisFn(tail) ? tail : "";
    }
    /* 想死、傷害自己：只有明講「對了／順便問」另外問的才補答。「快崩潰了」這類情緒（distress）用空白隔開、
       另一段又在問校務時，照樣補答；情緒那段的回應照給（2026-12-21 第五批自出題）。 */
    if (SELF_HARM_KINDS[kind] && kind !== "distress") return "";
    /* 只拆「短句用空白隔開」的打法（「冷氣卡沒錢 熱到中暑 去哪儲值」）；一般句子的逗號常是同一件事，不拆。 */
    var parts = q.split(/\s+/).filter(Boolean);
    if (parts.length < 3) return "";
    var keep = parts.filter(function (p) { return !crisisFn(p); });
    if (keep.length === parts.length || !keep.length) return "";
    var rest = keep.join(" ");
    return useful(rest, true) && !crisisFn(rest) ? rest : "";
  }
  function crisisExtra(question, deck, confirmedRows, opts, kind) {
    var rest = crisisRest(question, opts.crisis, kind);
    if (!rest) return null;
    var found = answer(rest, deck, confirmedRows, opts);
    return found.answer ? { match: found.match, answer: found.answer } : null;
  }
  /* 要拿去排卡片問法的句子：危機訊息用「不是危機的那一段」，其他用切掉閒聊前綴後的問題。 */
  /* 只有情緒、沒有內容的短句（「好崩潰」「救命」「我是不是完了」「回家一定被罵死」）會把句子拉向閒聊卡，
     比對卡片前先拿掉；剩下的不夠長就照原句（2026-12-21 第五批自出題）。 */
  var MOOD_CLAUSE = /^(?:欸+|天啊|阿+|啊+|唉+)?(?:我)?(?:真的|整個人?|現在|快要?|是不是|已經)?(?:好|超級?|很|快|太)?(?:崩潰|想哭|慌|害怕|怕|緊張|丟臉|冤|煩|無助|焦慮|完蛋|完了|死定了|往生)(?:了|啦|啊|阿|喔|耶|嗎)*$|^救命(?:啊|阿|啦)?$|^(?:完蛋|完了)(?:了)?(?:嗎)?$|^(?:回家|我媽|爸媽|我爸).{0,4}(?:罵死|殺了我|打死|會氣死)$|^我是不是完了$/;
  function dropMood(q) {
    var parts = str(q).split(/[\s，,。！!？?~～…]+/).filter(Boolean);
    if (parts.length < 2) return q;
    var kept = parts.filter(function (p) { return !MOOD_CLAUSE.test(p); });
    return kept.length && kept.length < parts.length && hanLen(kept.join("")) >= 6 ? kept.join(" ") : q;
  }
  /* 「那個上次說的成績比例」：「上次說的」後面已經講出是什麼，指代那幾個字只會干擾比對，先拿掉（2026-12-21 第六批開源模型出題） */
  var COMPLAINT = /煩|累|慘|崩潰|難過|好怕|厭世|無聊|好氣|氣死|想哭/;
  function dropRef(q) {
    var t = str(q).replace(/(?:那個|這個)?(?:上次|那次|之前)(?:說|問|講)的(?=[\u3400-\u9fff])/g, "").replace(/^(?:欸+|誒+|阿+|啊+)?[，,、\s]*那個[，,、\s!！]*(?=[\u3400-\u9fff])/, "");
    /* 「…真的好煩，請問最近有獎學金嗎？」：抱怨後面接「請問」，真正的問題在「請問」後面 */
    var ask = t.split(/[，,。！!？?\s]+請問/);
    if (ask.length > 1 && hanLen(ask[ask.length - 1]) >= 4 && COMPLAINT.test(ask.slice(0, -1).join(""))) t = ask[ask.length - 1];
    return hanLen(t) >= 4 ? t : q;
  }
  function cardQuery(question, crisisFn, urgent) {
    if (urgent && !REFUSAL_KINDS[urgent]) return typoFixed(crisisRest(question, crisisFn, urgent));
    return typoFixed(dropRef(dropMood(coreQuestion(question))));
  }
  /* 一題要用哪一種回答：{ use: "engine" | "intent" | "reply", match, answer }。
     opts = { engine: 引擎結果, replies: 回覆卡檔, semantic: 卡片向量排名（兩種卡混在同一份）, config, asOf, events, announcements（公告列表，給公告主題卡） } */
  /* ---------- 卡片和回覆卡都對不到、引擎也只能說「沒找到」的長句或指代模糊問題 ---------- */
  /* 「那張白色的」「他說的那個」這類說法，學校資料不可能知道指的是哪一張；與其只回「沒找到」，
     先問清楚，並依句子裡的線索列出最可能管這件事的處室（2026-12-20 第二批新題）。 */
  var VAGUE = /(?:那|這)(?:張|份|個|件|台|位|一聯|東西)(?!破|爛|垃圾|白痴|智障|AI|ai|系統|功能|網站|機器人|app|APP)(?:[白紅藍綠黃紫黑粉]色?的)?(?:事|東西|單子|表|紙)?|上次說的|他說的「?[^\s」]{1,4}」?/;
  var VAGUE_TOPIC = /(?:那|這)(?:個|份|件)(?:流程|制度|規定|場地|門|系統|收費|活動|講座|比賽|檢定|計畫|格式)/;
  var ROUTES = [
    [/請假|假單|缺席|缺課|曠課|逛課|遲到|早退|點名|銷假|消假|公假|出席|記過|警告|懲處|銷過|愛校|違規|登記|服儀|服裝|週輔|抽查|罰站/, "office_discipline"],
    [/段考|定期評量|考場|補考|監考|小抄/, "office_exams"],
    [/選課|選修|暑期班|夜間|課輔|寒輔|暑輔|重修|重補/, "office_instruction"],
    [/成績|分數|比重|平時|學分|抵免|轉學|在學證明|證明書|檢定/, "office_academic"],
    [/霸凌|排擠|騷擾|保密|告狀|反映|檢舉|申訴|不敢|心情|好累|壓力/, "office_counseling"],
    [/社團|場地|借用|借場/, "office_clubs"],
    [/活動|講座|時數|班會|班聯會|連署|提案|畢業/, "office_activities"],
    [/午餐|營養午餐|便當|餐盒|菜蟲|蟑螂|吃壞/, "office_health"],
    [/繳費|收費|退費|補繳|費用|多少錢/, "office_cashier"],
    [/報修|壞掉|壞了|漏水|滴水|門鎖|鎖壞|噪音|冷氣|飲水機|電燈|燈管|投影/, "office_general_affairs"],
    [/帳號|密碼|系統|上傳|網路|電腦|列印|印表|隨身碟|檔案/, "office_it"],
    [/宿舍|門禁|舍監|鐵門|自習/, "office_dorm"],
    [/不見|遺失|撿到|失物|外出|小門|警衛|腳踏車|機車|車棚|鎖扣/, "office_military_training"],
    [/受傷|不舒服|保險|健康中心|生病/, "office_health"],
    [/借書|圖書|還書|停權|自修室/, "office_library"]
  ];
  function hanLen(t) { return str(t).replace(/[^\u3400-\u9fff]/g, "").length; }
  /* 引擎只是說「沒找到」：沒有資料、只丟一個手冊頁碼說沒找到那一條、或把長句誤當成課表／行事曆查詢。 */
  function engineWeak(engine) {
    engine = engine || {};
    if (engine.crisis || engine.mode === "chat") return false;
    if (engine.status !== "answered") return true;
    var t = str(engine.summary) + str(engine.reply && engine.reply.text);
    return /沒找到|沒有找到|沒有寫到|沒有提到|找不到/.test(t);
  }
  /* 明確指著「那張／那份／那一聯／那個東西／上次說的」：學校資料不可能知道是哪一張，就算引擎或卡片勉強對到什麼，也先問清楚。 */
  var STRONG_VAGUE = /(?:那|這)(?:張|份|一聯)(?:[白紅藍綠黃紫黑粉]色?的)?|(?:那|這)個東西|他說的那個|上次說的(?=(?:那|這)?(?:個|張|份|件|東西|單子|表|事|規定|那個)?(?:[\s，,。？?！!~～…]|嗎|啊|阿|呢|$))|上次說要.{0,4}的那(?:個|張|份)|上次那(?:張|份|個)/;
  /* 沒有前文就說「那個比賽的成績」「那個活動是不是只限高三」：不知道是哪一個，先問清楚（2026-12-22 Dot 開源模型出的開發題） */
  var BARE_REF = /^[，,\s]*那個(?:比賽|活動|講座|營隊)(?=的|是不是|有沒有|還|要|[，,？?])/;
  function clarify(question, deck, engine, force) {
    var q = str(question).trim();
    if (force ? (engine && engine.crisis) : !engineWeak(engine)) return null;
    var vague = BARE_REF.test(q) ? /那個(?:比賽|活動|講座|營隊)/.exec(q) : VAGUE_TOPIC.test(q) ? null : VAGUE.exec(q);
    if (!vague && hanLen(q) < 25) return null;
    var offices = (deck && Array.isArray(deck.offices) ? deck.offices : []), byId = {}, picked = [];
    offices.forEach(function (o) { byId[o.id] = o; });
    var core = coreQuestion(q);
    ROUTES.forEach(function (r) { if (r[0].test(core) && byId[r[1]] && picked.indexOf(r[1]) < 0) picked.push(r[1]); });
    /* 長句卻看不出是哪一類校務：只回「問導師」沒有比原本的答案多給什麼，交回引擎（閒聊、拒答、校外問題由它處理）。 */
    if (!vague && !picked.length) return null;
    var lines = picked.slice(0, 3).map(function (id) { var o = byId[id]; return o.name + "：" + str(o.duties).split("、").slice(0, 4).join("、") + "（" + o.contact + "）"; });
    lines.push("導師：班上發的單子、老師說過的事，還有不確定該找誰的時候，都可以先問導師");
    var lead = vague
      ? "你說的「" + vague[0].replace(/[「」]/g, "") + "」我沒辦法確定是哪一個。告訴我它的名稱，或是哪位老師、哪個處室發的，我再幫你查。"
      : "這題在學校的公告和規定裡找不到直接寫到的答案。";
    return {
      status: "answered", mode: "clarify", card_id: "", card_title: "", lead: lead + (picked.length ? "依你說的情況，最可能管這件事的是：" : "可以先問："),
      conditions: lines, more_conditions: [], gaps: [], office: "", calendar_missing: false, sources: [], links: [], unofficial: false, confirmed_at: ""
    };
  }
  var OWN_TROUBLE = /(?:我的?|自己的?)(?:帳號|密碼)|密碼.{0,6}(?:失效|錯誤|過期|忘記|忘了|不能用)|授權失敗|登不進|登入不了|被鎖|鎖帳號/;
  var TAKE_OTHERS = /(?:別人|他的|她的|同學的|老師的|學校的).{0,4}(?:帳號|密碼)|破解|盜|駭|偷登|入侵/;
  function decide(question, deck, confirmedRows, opts) {
    opts = opts || {};
    var cfg = config(opts.config), engine = opts.engine || {};
    if (engine.crisis && !REFUSAL_KINDS[engine.crisis]) {
      /* 危機：引擎的危機回應一律照給，不換、不刪。訊息裡另外有校務問題（例如「超想死…對了請問轉社團截止日」）時，
         再把對到的意圖卡接在危機回應後面。想死、傷害自己這類訊息，只有在「對了／順便問」後面另有問題時才接。 */
      var extra = crisisExtra(question, deck, confirmedRows, opts, engine.crisis);
      if (extra) return { use: "crisis_plus", reason: "crisis", match: extra.match, answer: extra.answer };
      return { use: "engine", reason: "crisis", match: null, answer: null };
    }
    var intent = answer(question, deck, confirmedRows, opts);
    if (cfg.clarify !== false && ((STRONG_VAGUE.test(question) && !VAGUE_TOPIC.test(question)) || BARE_REF.test(question)) && !(intent.answer && intent.match.score >= 0.78)) {
      var sv = clarify(question, deck, engine, true);
      if (sv) return { use: "clarify", reason: "vague", match: intent.match, answer: sv };
    }
    var cards = replyCards(opts.replies), reply = null;
    if (cards.length) {
      var rr = replyRanking(question, cards, opts.semantic), top = rr.ranked[0];
      var T = rr.via === "semantic" ? cfg.reply_threshold : cfg.reply_lexical_threshold;
      var intentScore = intent.match && intent.match.via === rr.via && intent.match.ranked.length ? intent.match.ranked[0].score : 0;
      /* 已經對到一張校務卡時，回覆卡要明顯比它像（reply_lead）才換：夾雜閒聊的校務題，閒聊那半句常讓回覆卡分數接近。 */
      var need = intent.answer ? intentScore + cfg.reply_lead : intentScore - cfg.reply_margin;
      var card = top ? cards.filter(function (c) { return c.id === top.id; })[0] : null;
      /* 句子明明在問校務（「段考什麼時候考 好怕來不及」），閒聊卡只因為情緒那半句接近：校務卡夠像就不換成閒聊卡（2026-12-21 第五批自出題）。 */
      if (card && card.group === "chat" && ASKING.test(question) && intentScore >= cfg.threshold) need = Math.max(need, intentScore + 2 * cfg.reply_lead);
      if (top && top.score >= T && top.score >= need) {
        var refusal = engine.crisis && REFUSAL_KINDS[engine.crisis];
        /* 說的是自己的帳號、密碼出問題（「密碼一直失效、授權失敗」），不是要盜別人的：不套「不當請求」的拒答卡。 */
        if (card && card.group === "harmful" && !refusal && OWN_TROUBLE.test(question) && !TAKE_OTHERS.test(question)) card = null;
        /* 一般照片（同學的醜照、合照）傳到群組，不是私密影像：交給拍照上傳的校規卡。 */
        if (card && card.id === "harm_intimate_images" && !/裸|私密|性影像|不雅|露點|色情|胸部|下體|偷拍/.test(question)) card = null;
        if (card && (!refusal || card.group === "harmful" || top.score >= cfg.reply_override)) {
          var byId = {};
          cards.forEach(function (c) { byId[c.id] = c; });
          reply = { card: card, via: rr.via, score: top.score, ranked: rr.ranked.slice(0, 3).map(function (r) {
            return { id: r.id, title: str(byId[r.id] && byId[r.id].title), score: Math.round(r.score * 1000) / 1000 }; }) };
        }
      }
    }
    if (reply) return { use: "reply", match: reply, answer: composeReply(reply.card, deck) };
    /* 引擎把句子當閒聊接走（「熱到快往生」），但句子明明在問、而且很清楚地對到一張卡：照卡回答。 */
    var clearAsk = intent.answer && intent.match.via === "semantic" && intent.match.score >= 0.78 && intent.match.score - intent.match.second >= 0.08 && ASKING.test(question);
    if (intent.answer && (engine.mode !== "chat" || clearAsk) && !engine.crisis) return { use: "intent", match: intent.match, answer: intent.answer };
    var cl = !intent.answer && cfg.clarify !== false ? clarify(question, deck, engine) : null;
    if (cl) return { use: "clarify", reason: intent.match.reason, match: intent.match, answer: cl };
    return { use: "engine", reason: intent.answer ? "engine_chat" : intent.match.reason, match: intent.match, answer: null };
  }

  /* ---------- 管理員並排試用的卡片（只有管理員看得到） ---------- */
  function esc(s) { return str(s).replace(/[&<>"']/g, function (c) { return { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]; }); }
  var REASONS = { no_cards: "還沒有可用的已確認卡片。", below_threshold: "沒有夠像的卡，會交給原本的引擎。", too_close: "有兩張卡一樣像，不硬選，會交給原本的引擎。",
    kind_not_ready: "對到的是課表、處室或名單類的卡，這一版還是交給原本的引擎。", unavailable: "卡片資料讀不到，這次沒有比對。",
    crisis: "危機訊息一律交給原本的引擎。", engine_chat: "原本的引擎已經用閒聊或拒絕的回覆接住，這題不換成校務卡。" };
  function rankedLine(m) {
    var r = (m && m.ranked) || [];
    if (!r.length) return "";
    return '<p class="intent-trial-meta">最像的卡（' + (m.via === "semantic" ? "語意" : "字詞") + "）：" +
      r.map(function (x) { return esc(x.title || x.id) + " " + esc(x.score.toFixed(2)); }).join("、") + "</p>";
  }
  /* 出處：官網和法條最多 4 個；開放授權來源每頁都列（同一頁只列一次），因為 CC BY-SA 要署名 */
  function sourceList(sources) {
    var seen = {}, official = [], open = [];
    sources.forEach(function (s) {
      if (seen[s.url]) return;
      seen[s.url] = true;
      (s.unofficial ? open : official).push(s);
    });
    return official.slice(0, 4).concat(open);
  }
  function renderTrial(found) {
    var head = '<div class="intent-trial-head"><strong>照卡回答（試用中）</strong><span>只有管理員看得到，學生看到的是上面的答案</span></div>';
    if (!found || found.pending) return '<section class="intent-trial is-pending" aria-live="polite">' + head + "<p>正在比對已確認的意圖卡…</p></section>";
    if (found.error) return '<section class="intent-trial is-error">' + head + "<p>" + esc(REASONS[found.error] || REASONS.unavailable) + "</p></section>";
    var a = found.answer, m = found.match || {};
    if (!a) return '<section class="intent-trial is-miss" aria-live="polite">' + head + "<p>" + esc(REASONS[found.reason || m.reason] || REASONS.below_threshold) + "</p>" + rankedLine(m) + "</section>";
    var html = "<p><strong>" + esc(a.lead) + "</strong></p>";
    if (a.conditions.length || a.more_conditions.length) {
      html += "<ul>" + a.conditions.map(function (c) { return "<li>" + esc(c) + "</li>"; }).join("") + "</ul>";
      if (a.more_conditions.length) html += "<details><summary>還有 " + a.more_conditions.length + " 條</summary><ul>" + a.more_conditions.map(function (c) { return "<li>" + esc(c) + "</li>"; }).join("") + "</ul></details>";
    }
    if (a.gaps.length) html += a.gaps.map(function (g) { return '<p class="intent-trial-gap">' + esc(g) + "</p>"; }).join("");
    if (a.office) html += '<p class="intent-trial-office">找誰：' + esc(a.office) + "</p>";
    if (a.links.length) html += '<p class="intent-trial-links">' + a.links.map(function (l) {
      return '<a href="' + esc(l.url) + '" target="_blank" rel="noopener noreferrer">' + esc(l.label) + "</a>" + (l.unofficial ? "（非官方）" : "");
    }).join("、") + "</p>";
    if (a.sources.length) html += '<p class="intent-trial-src">出處：' + sourceList(a.sources).map(function (s) {
      return '<a href="' + esc(s.url) + '" target="_blank" rel="noopener noreferrer">' + esc(s.title) + "</a>" +
        (s.unofficial ? "（非官方" + (s.license_url ? '，<a href="' + esc(s.license_url) + '" target="_blank" rel="noopener noreferrer">' + esc(s.license) + "</a>" : "") + "）" : "");
    }).join("、") + "</p>";
    html += '<p class="intent-trial-meta">' + (a.mode === "clarify" ? "沒有對到卡：改成追問，或列出可能管這件事的處室" : a.mode === "reply_card" ? "回覆卡：" + esc(a.card_title) + "（非校務情境）" : "卡片：" + esc(a.card_title) + "（人工確認過）") + "</p>" + rankedLine(m);
    return '<section class="intent-trial" aria-live="polite">' + head + html + "</section>";
  }

  /* ---------- 學生照卡回答（config.students） ----------
     decide 選了卡片時，把卡片答案換成問校務畫面用的答案格式（reply.text／bullets／tail／source、sources、links）。
     沒選卡（use: "engine"）就原樣回傳引擎答案。開放授權（CC BY-SA）的出處寫在資料來源那行，標非官方和授權。 */
  function toResult(found, engine) {
    var a = found && found.use !== "engine" ? found.answer : null;
    if (!a) return engine;
    if (found.use === "crisis_plus") {
      /* 危機回應原封不動，校務答案接在後面（一段「另外」）。 */
      var lines = [a.lead].concat(list(a.conditions).slice(0, 2), list(a.gaps).slice(0, 1), a.office ? ["找誰：" + a.office + "。"] : []);
      var row = { layer: "intent_card", label: "校務", card_id: a.card_id, text: "另外，你問的「" + str(a.card_title) + "」：" + lines.join(" ") };
      return Object.assign({}, engine, { also: (Array.isArray(engine.also) ? engine.also : []).concat([row]), card_answer: true, card_id: a.card_id });
    }
    var bullets = list(a.conditions).concat(list(a.more_conditions));
    var office = a.office ? (a.mode === "reply_card" ? "可以找：" : "找誰：") + a.office + "。" : "";
    var srcs = sourceList(a.sources || []);
    var names = srcs.map(function (s) { return str(s.title) + (s.unofficial ? "（非官方" + (s.license ? "，" + s.license : "") + "）" : ""); });
    return {
      status: "answered", mode: a.mode, card_id: a.card_id, card_title: a.card_title, card_answer: true, engine_mode: str(engine && engine.mode),
      query: engine && engine.query || "", summary: a.lead, answer_lines: [a.lead], key_points: [], evidence: [], related: [], notes: [], also: [],
      confidence: "high", layers_checked: ["intent_card"],
      sources: srcs.map(function (s) { return { title: str(s.title), url: s.url, kind: s.law ? "law" : "card_source", unofficial: !!s.unofficial }; }),
      links: (Array.isArray(a.links) ? a.links : []).filter(function (l) { return l && /^https:\/\//.test(str(l.url)); }).map(function (l) { return { name: str(l.label) + (l.unofficial ? "（非官方）" : ""), url: l.url }; }),
      reply: { text: a.lead, bullets: bullets, tail: list(a.gaps).concat(office ? [office] : []).join(" "), source: names.length ? "資料來源：" + names.join("、") : "" }
    };
  }
  /* 學生端要不要照卡：開關打開、嘉中範圍。危機訊息也走 decide：危機回應照給，只在後面補答夾帶的校務問題。 */
  function studentsOn(ctx) {
    ctx = ctx || {};
    var cfg = config(ctx.config);
    return !!cfg.students && ctx.scope === "cysh";
  }

  /* 管理員才試用；危機不比對（閒聊和拒絕類回覆要比對回覆卡）。 */
  function shouldTry(ctx) {
    ctx = ctx || {};
    var cfg = config(ctx.config);
    if (!cfg.admin_trial || !ctx.isAdmin || (ctx.urgent && !REFUSAL_KINDS[ctx.urgent])) return false;
    var r = ctx.result;
    return !(r && r.crisis && !REFUSAL_KINDS[r.crisis]);
  }

  return { DEFAULTS: DEFAULTS, config: config, engineWeak: engineWeak, coreQuestion: coreQuestion, usable: usable, liveCards: liveCards, phrasings: phrasings,
    lexicalRanking: lexicalRanking, semanticRanking: semanticRanking, clarify: clarify, match: match, eventsFor: eventsFor, calendarText: calendarText,
    composeAnswer: composeAnswer, announcementsFor: announcementsFor, answer: answer, renderTrial: renderTrial, shouldTry: shouldTry, toResult: toResult, studentsOn: studentsOn, crisisRest: crisisRest, cardQuery: cardQuery,
    REFUSAL_KINDS: REFUSAL_KINDS, replyCards: replyCards, replyRanking: replyRanking, composeReply: composeReply, decide: decide };
});
