/* 管理員介面 → 問校務：意圖卡確認。
   一次看一張卡（意圖名、短答案、條件、資料沒寫的部分、處室、出處、有效期限），按「對／改／先不要」。
   「改」直接在卡上改欄位，改好按「用這版（對）」；只想留話就寫備註按「先不要」。
   只有按過「對」、而且之後卡片 JSON 沒再被改過的卡，才會被問校務拿來回答（qa-intent-review.js 的 confirmedDeck）。
   看得到這一頁的人和「審核」分頁一樣：主要管理員，以及被授予審核權的聯席管理員。 */
(function () {
  "use strict";
  if (window.CYNEWS_MOCK_ADMIN_MODE === true) return;
  var I = window.CyNewsQaIntentReview, Auth = window.CyNewsAccountAuth;
  if (!I || !Auth || typeof document === "undefined") return;
  var anchor = document.querySelector("#viewAdmin > .section-heading");
  if (!anchor || document.getElementById("qintentPanel")) return;
  var controller = Auth.createController();
  var SCHOOL = "cysh", DECK_URL = "data/qa-intents/cysh.json?v=4";

  var css = document.createElement("style");
  css.textContent =
    ".qintent-counts{display:flex;flex-wrap:wrap;gap:6px;margin:8px 0;font-size:13px}.qintent-counts span{padding:2px 10px;border-radius:999px;background:var(--chip-bg)}" +
    ".qintent-progress{height:8px;border-radius:999px;background:var(--line-soft);overflow:hidden;margin:6px 0}.qintent-progress span{display:block;height:100%;background:var(--accent)}" +
    ".qintent-filters{display:flex;flex-wrap:wrap;gap:6px;margin:8px 0}.qintent-filters button{min-height:40px}.qintent-filters button[aria-pressed=true]{outline:2px solid var(--accent)}" +
    ".qintent-nav{display:flex;align-items:center;justify-content:space-between;gap:8px;margin:8px 0}.qintent-nav button{min-height:44px;min-width:84px}" +
    ".qintent-card{padding:12px;border:1px solid var(--line);border-radius:12px;background:var(--paper)}" +
    ".qintent-card h4{margin:0 0 2px;font-size:18px;overflow-wrap:anywhere}.qintent-sub{font-size:13px;color:var(--muted);margin:0 0 8px}" +
    ".qintent-flags{display:flex;flex-direction:column;gap:6px;margin:0 0 10px}" +
    ".qintent-flag{padding:8px 10px;border-radius:10px;background:var(--chip-bg);font-size:14px;line-height:1.5;overflow-wrap:anywhere}" +
    ".qintent-flag b{margin-right:6px}.qintent-flag[data-kind=conflict],.qintent-flag[data-kind=note],.qintent-flag[data-kind=inferred]{border-left:4px solid var(--seal,#a23b2a)}" +
    ".qintent-label{font-size:13px;color:var(--muted);margin:10px 0 2px;font-weight:700}" +
    ".qintent-answer{font-size:16px;line-height:1.7;margin:0;overflow-wrap:anywhere;white-space:pre-wrap}" +
    ".qintent-card ul{margin:0;padding-left:1.2em;font-size:15px;line-height:1.6}.qintent-card li{overflow-wrap:anywhere}" +
    ".qintent-card details{margin-top:8px}.qintent-card summary{min-height:36px;line-height:36px;cursor:pointer}" +
    ".qintent-src li{margin:4px 0}.qintent-src small{display:block;color:var(--muted)}" +
    ".qintent-review{margin:10px 0 0;font-size:13px;color:var(--muted);overflow-wrap:anywhere}" +
    ".qintent-actions{display:grid;grid-template-columns:repeat(3,1fr);gap:8px;margin:12px 0 6px}.qintent-actions button{min-height:48px;font-size:16px}" +
    ".qintent-actions button[data-a=confirmed][aria-pressed=true]{background:#2f6f4f;color:#fff;border-color:#2f6f4f}" +
    ".qintent-actions button[data-a=held][aria-pressed=true]{background:#8a5a12;color:#fff;border-color:#8a5a12}" +
    ".qintent-note{width:100%;box-sizing:border-box;min-height:44px;font-size:16px;padding:0 10px;border:1px solid var(--line);border-radius:10px;background:var(--paper);color:inherit}" +
    ".qintent-edit label{display:block;font-size:13px;font-weight:700;color:var(--muted);margin:10px 0 2px}" +
    ".qintent-edit textarea,.qintent-edit input[type=text],.qintent-edit input[type=date]{width:100%;box-sizing:border-box;font-size:16px;line-height:1.6;padding:8px;border:1px solid var(--line);border-radius:10px;background:var(--paper);color:inherit}" +
    ".qintent-edit textarea{min-height:5em}.qintent-offices{display:flex;flex-direction:column;gap:2px}.qintent-offices label{display:flex;gap:8px;align-items:center;font-weight:400;color:inherit;margin:0;min-height:36px}" +
    ".qintent-edit-actions{display:flex;flex-wrap:wrap;gap:8px;margin-top:10px}.qintent-edit-actions button{min-height:48px;flex:1 1 9em}" +
    ".qintent-errors{color:var(--seal,#a23b2a);font-size:14px;margin:6px 0;padding-left:1.2em}";
  document.head.appendChild(css);

  var panel = document.createElement("section");
  panel.id = "qintentPanel"; panel.className = "qbank-panel qintent-panel"; panel.hidden = true;
  panel.setAttribute("aria-labelledby", "qintentTitle");
  panel.innerHTML =
    '<h3 id="qintentTitle">意圖卡確認</h3>' +
    '<p class="hint">問校務之後會「查卡回答」：學生的問題先對到一張卡，再照卡上的短答案回答。一張一張看，內容對就按<strong>對</strong>；' +
      '要修就按<strong>改</strong>；還不確定就按<strong>先不要</strong>（可以寫一句原因）。<strong>只有按過「對」的卡才會被問校務使用</strong>，其他的不上線。' +
      '標著「待確認」「推論」「處室是推定的」的卡排在最前面，需要你判斷。</p>' +
    '<div id="qintentCounts" class="qintent-counts" aria-live="polite"></div>' +
    '<div class="qintent-progress" aria-hidden="true"><span id="qintentBar"></span></div>' +
    '<div id="qintentFilters" class="qintent-filters" role="group" aria-label="篩選"></div>' +
    '<div id="qintentNav" class="qintent-nav" hidden><button id="qintentPrev" class="btn-ghost" type="button">上一張</button>' +
      '<span id="qintentPos" class="hint"></span><button id="qintentNext" class="btn-ghost" type="button">下一張</button></div>' +
    '<div id="qintentView"></div>' +
    '<p id="qintentStatus" class="hint" role="status" aria-live="polite"></p>';
  anchor.insertAdjacentElement("afterend", panel);
  function node(id) { return document.getElementById(id); }

  var FILTERS = [["todo", "還沒看"], ["held", "先不要"], ["confirmed", "已確認"], ["all", "全部"]];
  var uid = "", deck = null, deckLoading = null, reviews = [], which = "todo", pos = 0, editing = false, busy = false, list = [];

  function status(text) { node("qintentStatus").textContent = text || ""; }
  function rpc(name, args) {
    return controller.getClient().then(function (c) {
      return c.rpc(name, args || {}).then(function (r) { if (r.error) throw r.error; return r.data; });
    });
  }
  function el(tag, cls, text) { var e = document.createElement(tag); if (cls) e.className = cls; if (text != null) e.textContent = text; return e; }
  function reviewOf(card) { return reviews.filter(function (r) { return r.card_id === card.id; })[0] || null; }
  function knownOffices() { var m = {}; (deck.offices || []).forEach(function (o) { m[o.id] = true; }); return m; }

  function renderFilters() {
    var box = node("qintentFilters"), s = I.summary(deck.intents, reviews, deck); box.textContent = "";
    FILTERS.forEach(function (f) {
      var n = f[0] === "todo" ? s.todo + s.stale : f[0] === "all" ? s.total : s[f[0]];
      var b = el("button", "btn-ghost", f[1] + " " + n); b.type = "button";
      b.setAttribute("aria-pressed", which === f[0] ? "true" : "false");
      b.addEventListener("click", function () { which = f[0]; pos = 0; editing = false; render(); });
      box.appendChild(b);
    });
    var counts = node("qintentCounts"); counts.textContent = "";
    [["已確認", s.confirmed], ["先不要", s.held], ["還沒看", s.todo], ["改過要重看", s.stale]].forEach(function (x) {
      if (x[0] === "改過要重看" && !x[1]) return;
      counts.appendChild(el("span", "", x[0] + " " + x[1]));
    });
    counts.appendChild(el("span", "", "共 " + s.total + " 張"));
    node("qintentBar").style.width = (s.total ? Math.round(100 * (s.confirmed + s.held) / s.total) : 0) + "%";
  }

  function addList(parent, label, items) {
    if (!items || !items.length) return;
    parent.appendChild(el("div", "qintent-label", label));
    var ul = el("ul"); items.forEach(function (t) { ul.appendChild(el("li", "", t)); }); parent.appendChild(ul);
  }

  function renderCard(base) {
    var review = reviewOf(base), card = I.merge(base, review && review.edits), state = I.cardState(base, review, deck);
    var box = el("article", "qintent-card");
    box.appendChild(el("h4", "", card.title));
    box.appendChild(el("p", "qintent-sub", (card.group || "") + "・題庫 " + ((card.bank_count && card.bank_count.total) || 0) + " 題・" + I.STATE_LABELS[state]));
    var flags = I.flags(card);
    if (flags.length) {
      var fl = el("div", "qintent-flags");
      flags.forEach(function (f) { var d = el("div", "qintent-flag"); d.setAttribute("data-kind", f.kind); d.appendChild(el("b", "", f.label)); d.appendChild(document.createTextNode(f.text)); fl.appendChild(d); });
      box.appendChild(fl);
    }
    box.appendChild(el("div", "qintent-label", "短答案"));
    box.appendChild(el("p", "qintent-answer", card.answer));
    addList(box, "條件和例外", card.conditions);
    addList(box, "資料沒寫的部分（會老實說沒寫）", card.not_covered);
    addList(box, "處室", I.offices(card, deck).map(function (o) { return o.name + (o.contact ? "：" + o.contact : ""); }));
    var staff = I.staffLists(card, deck);
    if (staff.length) {
      var std = el("details"); std.appendChild(el("summary", "", "名單（" + staff.length + " 份，共 " + staff.reduce(function (n, l) { return n + l.people.length; }, 0) + " 人）"));
      var stl = el("ul", "qintent-src");
      staff.forEach(function (l) {
        var li = el("li"), small = el("small");
        var head = (l.unofficial ? "【非官方】" : "") + l.title + "・" + l.people.length + " 人" + (l.fetched ? "・" + l.fetched + " 抓取" : "") + (l.note ? "・" + l.note : "");
        if (l.url) { var a = el("a", "", head); a.href = l.url; a.target = "_blank"; a.rel = "noopener"; small.appendChild(a); } else small.textContent = head;
        if (l.unofficial) {
          small.appendChild(document.createTextNode("・" + l.source + "・"));
          if (l.license_url) { var la = el("a", "", l.license || "授權"); la.href = l.license_url; la.target = "_blank"; la.rel = "noopener"; small.appendChild(la); }
        }
        li.appendChild(small); li.appendChild(document.createTextNode(l.people.join("、")));
        stl.appendChild(li);
      });
      std.appendChild(stl); box.appendChild(std);
    }
    var lk = I.links(card);
    if (lk.length) {
      box.appendChild(el("div", "qintent-label", "回答附的連結"));
      var lul = el("ul");
      lk.forEach(function (l) { var li = el("li"), a = el("a", "", l.label); a.href = l.url; a.target = "_blank"; a.rel = "noopener"; li.appendChild(a); if (l.unofficial) li.appendChild(document.createTextNode("（非官方）")); lul.appendChild(li); });
      box.appendChild(lul);
    }
    box.appendChild(el("div", "qintent-label", "有效期限"));
    box.appendChild(el("p", "qintent-answer", (card.valid_until ? "到 " + card.valid_until : "沒有期限") + (card.review_when ? "；" + card.review_when + "要重看" : "")));

    var qd = el("details"); qd.appendChild(el("summary", "", "常見問法（" + (card.questions || []).length + "）"));
    var qul = el("ul"); (card.questions || []).forEach(function (q) { qul.appendChild(el("li", "", q)); }); qd.appendChild(qul); box.appendChild(qd);

    var src = I.sources(card, deck);
    if (src.length) {
      var sd = el("details"); sd.appendChild(el("summary", "", "出處原文（" + src.length + "）"));
      var sul = el("ul", "qintent-src");
      src.forEach(function (s) {
        var li = el("li", "", s.text || "（找不到這條資訊）");
        var small = el("small");
        if (s.url) { var a = el("a", "", s.title); a.href = s.url; a.target = "_blank"; a.rel = "noopener"; small.appendChild(a); } else small.textContent = s.title;
        if (s.unofficial) small.appendChild(el("span", "", "（非官方，" + (s.license || "開放授權") + "）"));
        li.appendChild(small); sul.appendChild(li);
      });
      sd.appendChild(sul); box.appendChild(sd);
    }

    if (review) {
      var edited = Object.keys(review.edits || {}).map(function (k) { return I.LABELS[k] || k; });
      box.appendChild(el("p", "qintent-review", I.STATE_LABELS[state] + "・" + (review.reviewed_by_name || "") + "・" + String(review.reviewed_at || "").replace("T", " ").slice(0, 16) +
        (edited.length ? "・改過：" + edited.join("、") : "") + (review.note ? "・備註：" + review.note : "")));
    }

    if (editing) box.appendChild(editForm(base, card, review));
    else {
      var actions = el("div", "qintent-actions");
      [["confirmed", "對"], ["edit", "改"], ["held", "先不要"]].forEach(function (a) {
        var b = el("button", a[0] === "confirmed" ? "btn-primary" : "btn-ghost", a[1]); b.type = "button"; b.setAttribute("data-a", a[0]);
        if (a[0] !== "edit") b.setAttribute("aria-pressed", state === a[0] ? "true" : "false");
        b.setAttribute("aria-label", a[1] + "：" + card.title);
        b.addEventListener("click", function () {
          if (a[0] === "edit") { editing = true; render(); return; }
          save(base, a[0], (review && review.edits) || {}, note.value);
        });
        actions.appendChild(b);
      });
      box.appendChild(actions);
      var note = el("input", "qintent-note"); note.type = "text"; note.maxLength = 300; note.placeholder = "備註或「先不要」的原因（選填）";
      note.value = (review && review.note) || ""; note.setAttribute("aria-label", "備註：" + card.title);
      box.appendChild(note);
      if (review) {
        var undo = el("button", "btn-ghost", "收回（回到還沒看）"); undo.type = "button"; undo.style.marginTop = "8px"; undo.style.minHeight = "44px";
        undo.addEventListener("click", function () { save(base, null, {}, ""); });
        box.appendChild(undo);
      }
    }
    return box;
  }

  function editForm(base, card, review) {
    var form = el("form", "qintent-edit"), fields = {};
    function area(key, value, rows) {
      var id = "qintentEdit_" + key, l = el("label", "", I.LABELS[key] + (I.LIST_FIELDS[key] ? "（一行一條）" : "")); l.setAttribute("for", id);
      var t = el(rows ? "textarea" : "input"); t.id = id; if (!rows) t.type = "text"; else t.rows = rows;
      t.value = Array.isArray(value) ? value.join("\n") : (value || "");
      form.appendChild(l); form.appendChild(t); fields[key] = t;
    }
    area("title", card.title);
    area("answer", card.answer, 4);
    area("conditions", card.conditions, 4);
    area("not_covered", card.not_covered, 2);
    area("questions", card.questions, 4);
    var ol = el("label", "", "處室"); form.appendChild(ol);
    var ob = el("div", "qintent-offices"), chosen = {}; (card.offices || []).forEach(function (o) { chosen[o] = true; });
    var boxes = (deck.offices || []).map(function (o) {
      var lab = el("label"), c = el("input"); c.type = "checkbox"; c.value = o.id; c.checked = !!chosen[o.id];
      lab.appendChild(c); lab.appendChild(document.createTextNode(o.name)); ob.appendChild(lab); return c;
    });
    form.appendChild(ob);
    var dl = el("label", "", "有效期限（留空＝沒有期限）"); dl.setAttribute("for", "qintentEdit_valid_until"); form.appendChild(dl);
    var date = el("input"); date.id = "qintentEdit_valid_until"; date.type = "date"; date.value = card.valid_until || ""; form.appendChild(date);
    var nl = el("label", "", "備註（選填）"); nl.setAttribute("for", "qintentEdit_note"); form.appendChild(nl);
    var note = el("input"); note.id = "qintentEdit_note"; note.type = "text"; note.maxLength = 300; note.value = (review && review.note) || ""; form.appendChild(note);
    var errs = el("ul", "qintent-errors"); errs.hidden = true; form.appendChild(errs);

    function collect() {
      var f = {}; Object.keys(fields).forEach(function (k) { f[k] = fields[k].value; });
      // 「先選的處室在前」：保留原本順序，新勾的接在後面
      var picked = boxes.filter(function (c) { return c.checked; }).map(function (c) { return c.value; });
      f.offices = (base.offices || []).filter(function (o) { return picked.indexOf(o) >= 0; }).concat(picked.filter(function (o) { return (base.offices || []).indexOf(o) < 0; }));
      f.valid_until = date.value;
      var d = I.diffEdits(base, f, knownOffices());
      errs.textContent = ""; errs.hidden = !d.errors.length;
      d.errors.forEach(function (e) { errs.appendChild(el("li", "", e)); });
      return d.errors.length ? null : d.edits;
    }
    var actions = el("div", "qintent-edit-actions");
    [["confirmed", "改好了，用這版（對）", "btn-primary"], ["held", "存起來，先不要", "btn-ghost"], ["cancel", "取消", "btn-ghost"]].forEach(function (a) {
      var b = el("button", a[2], a[1]); b.type = "button"; b.setAttribute("data-a", a[0]);
      b.addEventListener("click", function () {
        if (a[0] === "cancel") { editing = false; render(); return; }
        var edits = collect(); if (!edits) return;
        save(base, a[0], edits, note.value);
      });
      actions.appendChild(b);
    });
    form.appendChild(actions);
    form.addEventListener("submit", function (e) { e.preventDefault(); });
    return form;
  }

  function render() {
    if (!deck) return;
    renderFilters();
    list = I.filter(deck.intents, reviews, which, deck);
    if (pos >= list.length) pos = Math.max(0, list.length - 1);
    var view = node("qintentView"); view.textContent = "";
    node("qintentNav").hidden = !list.length;
    if (!list.length) { view.appendChild(el("p", "hint", which === "todo" ? "每張卡都看過了。" : "這裡目前沒有卡。")); return; }
    node("qintentPos").textContent = "第 " + (pos + 1) + " / " + list.length + " 張";
    node("qintentPrev").disabled = pos === 0; node("qintentNext").disabled = pos >= list.length - 1;
    view.appendChild(renderCard(list[pos]));
  }

  async function save(base, statusValue, edits, note) {
    if (busy) return; busy = true;
    var title = I.merge(base, edits).title;
    status("存檔中…");
    try {
      var at = await rpc("qa_intent_mark", { p_school: SCHOOL, p_card_id: base.id, p_status: statusValue, p_edits: edits || {},
        p_note: note || "", p_card_hash: I.cardHash(base, deck), p_deck_version: (deck.meta && deck.meta.version) || "" });
      reviews = reviews.filter(function (r) { return r.card_id !== base.id; });
      if (statusValue) reviews.push({ card_id: base.id, status: statusValue, edits: edits || {}, note: (note || "").trim(), card_hash: I.cardHash(base, deck), reviewed_at: at, reviewed_by_name: "我" });
      editing = false;
      // 在「還沒看」裡按完，下一張會自動補上同一個位置；其他篩選停在原處
      render();
      status(statusValue ? "「" + title + "」已記為「" + (statusValue === "confirmed" ? "對" : "先不要") + "」" + (Object.keys(edits || {}).length ? "（含修改）" : "") + "。"
        : "「" + title + "」已收回，回到還沒看。");
    } catch (e) { status(I.friendly(e)); }
    busy = false;
  }

  node("qintentPrev").addEventListener("click", function () { if (pos > 0) { pos--; editing = false; render(); } });
  node("qintentNext").addEventListener("click", function () { if (pos < list.length - 1) { pos++; editing = false; render(); } });

  function loadDeck() {
    if (deck) return Promise.resolve(deck);
    if (!deckLoading) {
      deckLoading = fetch(DECK_URL, { cache: "no-cache" }).then(function (r) { if (!r.ok) throw new Error("fetch " + r.status); return r.json(); })
        .then(function (d) { deck = d; return d; }, function (e) { deckLoading = null; throw e; });
    }
    return deckLoading;
  }

  async function load() {
    status("載入意圖卡…");
    try {
      var both = await Promise.all([loadDeck(), rpc("qa_intent_list_reviews", { p_school: SCHOOL })]);
      reviews = both[1] || [];
      render(); status("");
    } catch (e) { status(I.friendly(e)); }
  }

  async function refresh() {
    try {
      var session = await controller.getVerifiedSession();
      var access = session && session.user && !/^mock\./.test(session.access_token || "") ? await controller.getAccountAccess() : null;
      var admin = !!access && access.status === "approved" && !!access.is_admin;
      var reviewer = admin ? !!(await rpc("is_qa_reviewer")) : false;
      var next = reviewer ? session.user.id : "";
      if (next !== uid) { uid = next; reviews = []; pos = 0; editing = false; node("qintentView").textContent = ""; }
      panel.hidden = !reviewer;
      if (reviewer) load();
    } catch (_) { uid = ""; panel.hidden = true; }
  }
  controller.onAuthStateChange(function () { refresh(); }).catch(function () { panel.hidden = true; });
  refresh();
})();
