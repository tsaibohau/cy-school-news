/* 管理員介面 → 問校務題庫（只有主要管理員看得到）。
   主要管理員把真人想出的問題貼進來（一行一題），存進 Supabase 的私有資料表；之後由模型對照官方文件標記答案、主要管理員抽檢。
   題目原文只存在私有資料表，不進公開的 repo。邏輯在 question-bank.js。 */
(function () {
  "use strict";
  if (window.CYNEWS_MOCK_ADMIN_MODE === true) return;
  var Q = window.CyNewsQuestionBank, Auth = window.CyNewsAccountAuth;
  if (!Q || !Auth || typeof document === "undefined") return;
  var anchor = document.querySelector("#viewAdmin > .section-heading");
  if (!anchor || document.getElementById("qbankPanel")) return;
  var controller = Auth.createController();

  var css = document.createElement("style");
  css.textContent =
    ".qbank-panel{margin:12px 0 20px;padding:14px;border:1px solid var(--line);border-radius:var(--radius);background:var(--card);box-shadow:var(--shadow)}" +
    ".qbank-panel h3{margin:0 0 4px;font-size:17px;letter-spacing:.06em}" +
    ".qbank-panel textarea{width:100%;min-height:9em;box-sizing:border-box;font-size:16px;line-height:1.6;padding:8px;border:1px solid var(--line);border-radius:10px;background:var(--paper);color:inherit}" +
    ".qbank-row{display:flex;flex-wrap:wrap;gap:8px;align-items:center;margin:8px 0}.qbank-row label{display:flex;gap:6px;align-items:center;font-size:14px}" +
    ".qbank-row select,.qbank-row input{min-height:40px;font-size:15px}" +
    ".qbank-actions{display:flex;flex-wrap:wrap;gap:8px;margin-top:8px}.qbank-actions button,.qbank-actions a{min-height:44px}" +
    ".qbank-counts{display:flex;flex-wrap:wrap;gap:6px;margin:8px 0;font-size:13px;color:var(--muted)}.qbank-counts span{padding:1px 8px;border-radius:999px;background:var(--chip-bg)}" +
    ".qbank-list{list-style:none;margin:8px 0 0;padding:0;max-height:22em;overflow:auto}" +
    ".qbank-list li{display:flex;gap:8px;align-items:flex-start;padding:6px 0;border-top:1px solid var(--line-soft)}" +
    ".qbank-list li span{flex:1;overflow-wrap:anywhere}.qbank-list li small{color:var(--muted)}.qbank-list li button{min-height:36px;flex:none}" +
    ".qbank-problems{margin:6px 0;padding-left:1.2em;font-size:14px;color:var(--seal)}";
  document.head.appendChild(css);

  var panel = document.createElement("section");
  panel.id = "qbankPanel"; panel.className = "qbank-panel"; panel.hidden = true;
  panel.setAttribute("aria-labelledby", "qbankTitle");
  panel.innerHTML =
    '<h3 id="qbankTitle">問校務題庫（真人提問）</h3>' +
    '<p class="hint">把同學真的會問的問題貼進來，一行一題，錯字和口語照原樣保留。之後會對照官方文件標出答案，抽檢通過才拿去訓練。' +
      '<strong>不要寫姓名、學號、電話或個人處境</strong>；含 Email、電話、身分證字號或六位以上數字的題目不會存。</p>' +
    '<label for="qbankInput" class="hint">題目（一行一題，可一次貼很多行）</label>' +
    '<textarea id="qbankInput" placeholder="翹課被抓到會怎樣&#10;段考是哪幾天&#10;學餐今天吃什麼"></textarea>' +
    '<div class="qbank-row">' +
      '<label>類別 <select id="qbankCategory"></select></label>' +
      '<label>批次 <input id="qbankBatch" type="text" maxlength="40" placeholder="例：第一批" size="10"></label>' +
    '</div>' +
    '<p id="qbankPreview" class="hint" aria-live="polite"></p>' +
    '<ul id="qbankProblems" class="qbank-problems" hidden></ul>' +
    '<div class="qbank-actions"><button id="qbankSave" class="btn-primary" type="button" disabled>存入題庫</button>' +
      '<button id="qbankExport" class="btn-ghost" type="button">下載全部題目（JSON）</button><a id="qbankDownload" class="btn-primary" hidden>儲存 JSON</a></div>' +
    '<div id="qbankCounts" class="qbank-counts" aria-live="polite"></div>' +
    '<details><summary>最近輸入的 30 題</summary><ul id="qbankList" class="qbank-list"></ul></details>' +
    '<p id="qbankStatus" class="hint" role="status" aria-live="polite"></p>';
  anchor.insertAdjacentElement("afterend", panel);
  function node(id) { return document.getElementById(id); }

  Q.CATEGORIES.forEach(function (c) {
    var o = document.createElement("option"); o.value = c; o.textContent = c; node("qbankCategory").appendChild(o);
  });

  var uid = "", rows = [], keys = new Set(), loaded = null, busy = false, downloadUrl = "";

  function status(text) { node("qbankStatus").textContent = text || ""; }
  function today() { var d = new Date(); return new Date(d.getTime() - d.getTimezoneOffset() * 60000).toISOString().slice(0, 10); }
  function friendly(error) {
    var msg = String((error && (error.message || error.code)) || error || "");
    if (/owner_only|42501/.test(msg)) return "只有主要管理員可以使用題庫。";
    if (/personal_data/.test(msg)) return "有題目含個人資料（Email、電話、身分證字號或長串數字），這批沒有存，請改寫後再存。";
    if (/PGRST202|42883|owner_(add|list|update|delete)_qa_question|does not exist/.test(msg)) return "資料庫還沒套用題庫功能（migration 20261214100000），請先在 Supabase 執行。";
    return "存取失敗，請稍後再試。";
  }
  function rpc(name, args) {
    return controller.getClient().then(function (c) {
      return c.rpc(name, args).then(function (r) { if (r.error) throw r.error; return r.data; });
    });
  }

  async function load(force) {
    if (loaded && !force) return loaded;
    loaded = (async function () {
      var all = [], offset = 0;
      for (;;) {
        var page = await rpc("owner_list_qa_questions", { page_size: 1000, page_offset: offset });
        all = all.concat(page || []);
        if (!page || page.length < 1000) break;
        offset += 1000;
      }
      rows = all; keys = new Set(rows.map(function (r) { return Q.keyOf(r.question); }));
      render();
      return rows;
    })();
    try { return await loaded; } catch (e) { loaded = null; status(friendly(e)); throw e; }
  }

  function render() {
    var c = Q.counts(rows), box = node("qbankCounts");
    box.textContent = "";
    var head = document.createElement("span"); head.textContent = "題庫共 " + c.total + " 題"; box.appendChild(head);
    Q.CATEGORIES.forEach(function (k) { if (c[k]) { var s = document.createElement("span"); s.textContent = k + " " + c[k]; box.appendChild(s); } });
    var list = node("qbankList"); list.textContent = "";
    rows.slice(-30).reverse().forEach(function (r) {
      var li = document.createElement("li"), t = document.createElement("span"), meta = document.createElement("small"), del = document.createElement("button");
      t.textContent = r.question;
      meta.textContent = r.category + (r.batch ? "・" + r.batch : "");
      t.appendChild(document.createElement("br")); t.appendChild(meta);
      del.type = "button"; del.className = "btn-ghost"; del.textContent = "刪除";
      del.setAttribute("aria-label", "刪除：" + r.question);
      del.addEventListener("click", function () { remove(r); });
      li.appendChild(t); li.appendChild(del); list.appendChild(li);
    });
    preview();
  }

  function preview() {
    var p = Q.parse(node("qbankInput").value, keys), problems = node("qbankProblems");
    var parts = [];
    if (p.ok.length) parts.push("可存 " + p.ok.length + " 題");
    if (p.duplicates.length) parts.push("重複 " + p.duplicates.length + " 題會略過");
    if (p.rejected.length) parts.push(p.rejected.length + " 題不能存");
    node("qbankPreview").textContent = parts.join("，");
    problems.textContent = "";
    p.rejected.slice(0, 10).forEach(function (r) { var li = document.createElement("li"); li.textContent = "第 " + r.line + " 行：" + r.reason; problems.appendChild(li); });
    problems.hidden = !p.rejected.length;
    node("qbankSave").disabled = busy || !p.ok.length || !uid;
    return p;
  }

  async function save() {
    if (busy || !uid) return;
    var p = preview();
    if (!p.ok.length) return;
    busy = true; node("qbankSave").disabled = true; status("儲存中…");
    var added = 0, dup = p.duplicates.length;
    try {
      await load();
      var category = node("qbankCategory").value, batch = node("qbankBatch").value.trim();
      var groups = Q.chunks(p.ok.map(function (r) { return r.question; }));
      for (var i = 0; i < groups.length; i++) {
        var res = await rpc("owner_add_qa_questions", { p_questions: groups[i], p_category: category, p_batch: batch, p_note: "" });
        var row = Array.isArray(res) ? res[0] : res;
        added += (row && row.added) || 0; dup += (row && row.duplicates) || 0;
      }
      /* 不能存的行留在輸入框裡讓人改寫，存好的拿掉。 */
      node("qbankInput").value = p.rejected.map(function (r) { return r.question; }).join("\n");
      busy = false;
      await load(true);
      status("新增 " + added + " 題" + (dup ? "，重複略過 " + dup + " 題" : "") + "。題庫共 " + rows.length + " 題。");
    } catch (e) {
      busy = false; preview(); status(friendly(e));
    }
  }

  async function remove(r) {
    if (busy || !window.confirm("刪除這一題？\n" + r.question)) return;
    busy = true;
    try {
      await rpc("owner_delete_qa_question", { p_id: r.id });
      busy = false;
      await load(true);
      status("已刪除。");
    } catch (e) { busy = false; status(friendly(e)); }
  }

  node("qbankInput").addEventListener("input", preview);
  node("qbankSave").addEventListener("click", save);
  node("qbankExport").addEventListener("click", async function () {
    try {
      await load(true);
      var file = Q.exportFile(rows, new Date().toISOString());
      if (downloadUrl) URL.revokeObjectURL(downloadUrl);
      downloadUrl = URL.createObjectURL(new Blob([JSON.stringify(file, null, 1)], { type: "application/json" }));
      var a = node("qbankDownload"); a.href = downloadUrl; a.download = "嘉義校訊_問校務題庫_" + today() + ".json";
      a.textContent = "儲存 JSON（" + file.questions.length + " 題）"; a.hidden = false;
    } catch (_) { /* status already says why */ }
  });

  async function refreshOwner() {
    try {
      var session = await controller.getVerifiedSession();
      var access = session && session.user && !/^mock\./.test(session.access_token || "") ? await controller.getAccountAccess() : null;
      var owner = !!access && access.status === "approved" && access.admin_role === "owner";
      var next = owner ? session.user.id : "";
      if (next !== uid) { uid = next; rows = []; keys = new Set(); loaded = null; }
      panel.hidden = !owner;
      if (owner) load().catch(function () {});
      preview();
    } catch (_) { uid = ""; panel.hidden = true; }
  }
  controller.onAuthStateChange(function () { refreshOwner(); }).catch(function () { panel.hidden = true; });
  refreshOwner();
  window.addEventListener("pagehide", function () { if (downloadUrl) URL.revokeObjectURL(downloadUrl); });
})();
