/* 管理員介面 → 公告分類標記（只有主要管理員看得到）。
   一次一則：看標題、處室、日期，點一個分類就存進資料庫並跳下一則。
   「Qwen 確認」模式：Qwen 先猜好（tools/qwen_annotate.py，放私有儲存），只要按「對／不對」，不對再點正確的分類。
   盲測集與訓練資料模式不顯示任何猜測（規則或 Qwen 都不顯示），避免被帶著走。
   標記只存在 Supabase 的私有資料表，只有主要管理員讀得到。 */
(function () {
  "use strict";
  if (window.CYNEWS_MOCK_ADMIN_MODE === true) return;
  var L = window.CyNewsLabeling, Auth = window.CyNewsAccountAuth;
  if (!L || !Auth || typeof document === "undefined") return;
  var anchor = document.querySelector("#viewAdmin > .section-heading");
  if (!anchor || document.getElementById("labelPanel")) return;
  var controller = Auth.createController();

  var css = document.createElement("style");
  css.textContent =
    ".label-panel{margin:12px 0 20px;padding:14px;border:1px solid var(--line);border-radius:var(--radius);background:var(--card);box-shadow:var(--shadow)}" +
    ".label-panel h3{margin:0 0 4px;font-size:17px;letter-spacing:.06em}" +
    ".label-modes{display:flex;gap:8px;margin:8px 0}.label-modes button{flex:1;min-height:44px}" +
    ".label-modes button[aria-pressed=true]{background:var(--ink);border-color:var(--ink);color:var(--paper)}" +
    ".label-meter{position:relative}" +
    /* 原生 progress 留給讀螢幕軟體；畫面上用會滑動的漸層條 */
    ".label-progress{position:absolute;width:1px;height:1px;overflow:hidden;clip-path:inset(50%);opacity:0}" +
    ".label-bar{position:relative;height:10px;margin:2px 0 4px;border-radius:999px;background:var(--chip-bg);overflow:hidden}" +
    ".label-bar i{position:absolute;inset:0 auto 0 0;width:0;border-radius:inherit;background:linear-gradient(90deg,var(--accent),var(--sun,#E39B2D));transition:width .4s cubic-bezier(.3,1.3,.5,1)}" +
    ".label-plus{position:absolute;right:2px;top:-6px;color:var(--accent);font-weight:800;pointer-events:none;animation:label-plus .7s ease-out forwards}" +
    "@keyframes label-plus{from{opacity:1;transform:none}to{opacity:0;transform:translateY(-18px)}}" +
    ".label-card.is-entering{animation:label-in .22s ease-out}" +
    "@keyframes label-in{from{opacity:0;transform:translateX(20px)}to{opacity:1;transform:none}}" +
    ".label-grid button{transition:transform .12s ease,background-color .15s ease,border-color .15s ease}" +
    ".label-grid button:active{transform:scale(.94)}" +
    ".label-grid button.is-picked{animation:label-pick .4s ease-out}" +
    "@keyframes label-pick{0%{background:var(--seal-soft);box-shadow:0 0 0 0 color-mix(in srgb,var(--seal) 55%,transparent)}100%{box-shadow:0 0 0 14px transparent}}" +
    ".label-burst{position:fixed;left:50%;top:45%;z-index:60;pointer-events:none}" +
    ".label-burst span{position:absolute;font-size:24px;animation:label-burst 1s ease-out forwards}" +
    "@keyframes label-burst{from{opacity:1;transform:translate(-50%,-50%) scale(.5)}to{opacity:0;transform:translate(calc(-50% + var(--dx)),calc(-50% + var(--dy))) scale(1.15)}}" +
    ".label-cheer{color:var(--seal);font-weight:700}" +
    ".label-card{margin:10px 0;padding:10px 12px;border:1px solid var(--line-soft);border-radius:10px;background:var(--paper)}" +
    ".label-meta{display:flex;flex-wrap:wrap;gap:6px;color:var(--muted);font-size:13px}" +
    ".label-meta span{padding:1px 8px;border-radius:999px;background:var(--chip-bg)}" +
    ".label-title{margin:8px 0;font-size:18px;line-height:1.6;overflow-wrap:anywhere}" +
    ".label-body{max-height:9.5em;overflow:auto;white-space:pre-wrap;font-size:14px;color:var(--muted)}" +
    ".label-grid{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:8px}" +
    ".label-grid button{min-height:48px;padding:6px 4px;font-size:15px;line-height:1.3}" +
    ".label-grid button.is-current{outline:3px solid var(--seal);outline-offset:1px}" +
    ".label-actions{display:flex;flex-wrap:wrap;gap:8px;margin-top:10px}.label-actions button,.label-actions a{min-height:44px}" +
    ".label-qwen{margin:10px 0;padding:10px 12px;border-radius:10px;background:var(--chip-bg)}" +
    ".label-qwen p{margin:0 0 8px;font-size:15px}.label-qwen strong{font-size:20px;letter-spacing:.04em}" +
    ".label-yesno{display:grid;grid-template-columns:1fr 1fr;gap:8px}.label-yesno button{min-height:56px;font-size:18px;font-weight:700}" +
    ".label-guide dl{display:grid;grid-template-columns:auto 1fr;gap:4px 10px;margin:8px 0;font-size:14px}.label-guide dt{font-weight:700}" +
    "@media (max-width:360px){.label-grid{grid-template-columns:repeat(2,minmax(0,1fr))}}";
  document.head.appendChild(css);

  var panel = document.createElement("section");
  panel.id = "labelPanel"; panel.className = "label-panel"; panel.hidden = true;
  panel.setAttribute("aria-labelledby", "labelTitle");
  panel.innerHTML =
    '<h3 id="labelTitle">公告分類標記</h3>' +
    '<p id="labelIntro" class="hint">幫問校務學會分辨公告類型。一次一則，點一個分類就會存下並跳到下一則；看不出來就按「跳過」。先標完「盲測集」，它是之後比較新舊方法用的考卷。</p>' +
    '<button id="labelStart" class="btn-primary" type="button">開始標記</button>' +
    '<div id="labelWork" hidden>' +
      '<div class="label-modes" role="group" aria-label="標記範圍"><button id="labelModeQwen" class="btn-ghost" type="button" aria-pressed="false">Qwen 確認</button><button id="labelModeBlind" class="btn-ghost" type="button" aria-pressed="false">盲測集</button><button id="labelModeTrain" class="btn-ghost" type="button" aria-pressed="false">訓練資料</button></div>' +
      '<div class="label-meter"><p id="labelCount" class="hint" aria-live="polite"></p><progress id="labelProgress" class="label-progress" value="0" max="1"></progress><div class="label-bar" aria-hidden="true"><i id="labelBarFill"></i></div></div>' +
      '<article id="labelCard" class="label-card" aria-live="polite"><div id="labelMeta" class="label-meta"></div><p id="labelItemTitle" class="label-title"></p>' +
        '<div class="label-actions"><button id="labelShowBody" class="btn-ghost" type="button">顯示內文</button><a id="labelOpen" class="btn-ghost" target="_blank" rel="noopener">看原文 ↗</a></div>' +
        '<p id="labelBody" class="label-body" hidden></p></article>' +
      '<div id="labelQwen" class="label-qwen" hidden><p>Qwen 猜：<strong id="labelQwenGuess"></strong></p>' +
        '<div id="labelYesNo" class="label-yesno" role="group" aria-label="Qwen 猜得對嗎"><button id="labelYes" class="btn-primary" type="button">對</button><button id="labelNo" class="btn-ghost" type="button">不對</button></div></div>' +
      '<div id="labelGrid" class="label-grid" role="group" aria-label="選擇分類"></div>' +
      '<div class="label-actions"><button id="labelBack" class="btn-ghost" type="button">上一則</button><button id="labelSkip" class="btn-ghost" type="button">跳過</button><button id="labelUndo" class="btn-ghost" type="button" hidden>刪除這則的標記</button></div>' +
      '<details class="label-guide"><summary>分類說明</summary><dl id="labelGuide"></dl><p class="hint"><a href="https://github.com/tsaibohau/cy-school-news/blob/main/docs/classification-labeling-guide.md" target="_blank" rel="noopener">完整標記手冊 ↗</a>。教師研習歸「教職員」，學生研習歸「研習活動」；比賽報名歸「競賽」，得獎歸「榮譽榜」。</p></details>' +
      '<div class="label-actions"><button id="labelExport" class="btn-ghost" type="button">下載全部標記（JSON）</button><a id="labelDownload" class="btn-primary" hidden>儲存 JSON</a></div>' +
    '</div>' +
    '<p id="labelStatus" class="hint" role="status" aria-live="polite"></p>';
  anchor.insertAdjacentElement("afterend", panel);
  function node(id) { return document.getElementById(id); }

  L.CATEGORIES.forEach(function (c) {
    var b = document.createElement("button");
    b.type = "button"; b.className = "btn-ghost"; b.textContent = c.id; b.dataset.label = c.id;
    b.setAttribute("aria-label", c.id + "：" + c.hint);
    node("labelGrid").appendChild(b);
    var dt = document.createElement("dt"), dd = document.createElement("dd");
    dt.textContent = c.id; dd.textContent = c.hint;
    node("labelGuide").append(dt, dd);
  });

  var QWEN_OBJECT = "qwen/annotations.json.gz", guessMap = new Map(), picking = false;
  var uid = "", items = [], labels = [], mode = "blind", list = [], skipped = new Set(), history = [], current = null, busy = false, loaded = null, downloadUrl = "";

  function status(text) { node("labelStatus").textContent = text || ""; node("labelStatus").classList.remove("label-cheer"); }
  function today() { var d = new Date(); return new Date(d.getTime() - d.getTimezoneOffset() * 60000).toISOString().slice(0, 10); }
  function friendly(error) {
    var msg = String((error && (error.message || error.code)) || error || "");
    if (/owner_only|42501/.test(msg)) return "只有主要管理員可以標記。";
    if (/PGRST202|42883|owner_(save|list|delete)_announcement_label|does not exist/.test(msg)) {
      return "資料庫還沒套用標記功能的更新（migration " + (mode === "qwen" ? "20261209150000" : "20261208100000") + "），請先在 Supabase 執行。";
    }
    return "存取失敗，請稍後再試。";
  }
  function rpc(name, args) {
    return controller.getClient().then(function (c) {
      return c.rpc(name, args).then(function (r) { if (r.error) throw r.error; return r.data; });
    });
  }
  function labelOf(id) {
    for (var i = labels.length - 1; i >= 0; i--) if (labels[i].announcement_id === id && labels[i].labeler === uid) return labels[i];
    return null;
  }
  function doneIds() { return new Set(labels.filter(function (r) { return r.labeler === uid; }).map(function (r) { return r.announcement_id; })); }

  async function fetchJson(url) {
    var res = await window.fetch(url, { cache: "no-store" });
    if (!res.ok) throw new Error("公告資料載入失敗。");
    var json = await res.json();
    var R = window.CyNewsRestricted;
    return R && R.loadMerged ? R.loadMerged(url, json) : json;
  }
  async function loadLabels() {
    var all = [], offset = 0;
    for (;;) {
      var page = await rpc("owner_list_announcement_labels", { page_size: 1000, page_offset: offset });
      page = Array.isArray(page) ? page : [];
      all = all.concat(page);
      if (page.length < 1000) break;
      offset += 1000;
    }
    labels = all;
  }
  /* Qwen 的猜測在私有儲存；沒有（還沒跑過、不是管理員、網路失敗）就是空的，Qwen 模式不能選 */
  async function loadGuesses() {
    var R = window.CyNewsRestricted;
    try { guessMap = L.guesses(R && R.fetchBlob ? await R.fetchBlob(QWEN_OBJECT, { force: true }) : null); } catch (_) { guessMap = new Map(); }
    node("labelModeQwen").disabled = !guessMap.size;
    node("labelModeQwen").title = guessMap.size ? "" : "Qwen 還沒產生猜測（每天凌晨在 GitHub Actions 跑）";
  }
  function load() {
    if (loaded) return loaded;
    status("正在載入全部學校的公告與已標記的資料…");
    loaded = Promise.all([fetchJson("data/announcements.json"), fetchJson("data/archive.json"), loadLabels(), loadGuesses()]).then(function (res) {
      items = L.catalog([res[0] && res[0].items, res[1] && res[1].items]);
      setMode(L.queue(items, doneIds(), "qwen", guessMap).length ? "qwen" : (function (s) { return s.blindDone < s.blindTotal ? "blind" : "train"; })(L.stats(items, labels, uid, today())));
      status("");
    }).catch(function (error) { loaded = null; status(error && error.message && !error.code ? error.message : friendly(error)); throw error; });
    return loaded;
  }

  function rebuild() { list = L.queue(items, doneIds(), mode, guessMap).filter(function (it) { return !skipped.has(it.id); }); }
  function setMode(next) {
    mode = next; rebuild(); history = []; picking = false;
    node("labelModeQwen").setAttribute("aria-pressed", String(mode === "qwen"));
    node("labelModeBlind").setAttribute("aria-pressed", String(mode === "blind"));
    node("labelModeTrain").setAttribute("aria-pressed", String(mode === "train"));
    show(list[0] || null);
  }
  function renderCount() {
    var s = L.stats(items, labels, uid, today());
    var done = mode === "blind" ? s.blindDone : mode === "qwen" ? s.qwenChecked : s.trainDone;
    var total = mode === "blind" ? s.blindTotal : mode === "qwen" ? s.qwenChecked + list.length : s.trainTarget;
    var agree = L.agreement(labels);
    if (mode === "qwen") {
      node("labelCount").textContent = "Qwen 確認 " + done + " / " + total + " 則｜Qwen 猜對 " + s.qwenRight + " 則" +
        (s.qwenChecked ? "（" + Math.round(s.qwenRight / s.qwenChecked * 100) + "%）" : "") + "｜今天標了 " + s.today + " 則";
    } else {
      node("labelCount").textContent = (mode === "blind" ? "盲測集 " : "訓練資料 ") + done + " / " + total + " 則｜今天標了 " + s.today + " 則" +
        (agree.overlap ? "｜兩人都標過 " + agree.overlap + " 則，一致 " + Math.round(agree.rate * 100) + "%" : "");
    }
    node("labelProgress").max = Math.max(1, total); node("labelProgress").value = Math.min(done, total);
    node("labelBarFill").style.width = (total ? Math.min(100, done / total * 100) : 0).toFixed(1) + "%";
    return { done: done, total: total, today: s.today };
  }
  /* 標記時的小回饋：減少動態時只留文字，不跳動畫 */
  var calm = !!(window.matchMedia && window.matchMedia("(prefers-reduced-motion: reduce)").matches);
  function replay(el, cls) { el.classList.remove(cls); void el.offsetWidth; el.classList.add(cls); }
  function plusOne() {
    if (calm) return;
    var p = document.createElement("span"); p.className = "label-plus"; p.textContent = "+1";
    node("labelCount").parentNode.appendChild(p);
    setTimeout(function () { p.remove(); }, 800);
  }
  function burst() {
    if (calm) return;
    var box = document.createElement("div"); box.className = "label-burst"; box.setAttribute("aria-hidden", "true");
    ["🎉", "✨", "🌟", "🎊", "✨", "💮", "🎉", "⭐"].forEach(function (e, i) {
      var s = document.createElement("span"), a = i / 8 * Math.PI * 2;
      s.textContent = e; s.style.setProperty("--dx", Math.round(Math.cos(a) * 110) + "px"); s.style.setProperty("--dy", Math.round(Math.sin(a) * 90) + "px");
      box.appendChild(s);
    });
    document.body.appendChild(box);
    setTimeout(function () { box.remove(); }, 1100);
  }
  function cheer(c) {
    if (c.total && c.done === c.total) return "🎉 " + (mode === "blind" ? "盲測集" : mode === "qwen" ? "Qwen 猜過的公告" : "訓練資料") + "全部標完了，辛苦了！";
    if (c.today && c.today % 50 === 0) return "🔥 今天已經標了 " + c.today + " 則，太強了！";
    if (c.today && c.today % 10 === 0) return "✨ 今天第 " + c.today + " 則！";
    return "";
  }
  function show(item) {
    current = item; renderCount();
    node("labelBody").hidden = true; node("labelBody").textContent = "";
    var card = node("labelCard"), grid = node("labelGrid"), qwen = node("labelQwen");
    if (!item) {
      card.hidden = true; grid.hidden = true; qwen.hidden = true; node("labelSkip").hidden = true; node("labelUndo").hidden = true;
      status(mode === "blind" ? "盲測集已經全部標完，謝謝！可以切到「訓練資料」繼續。"
        : mode === "qwen" ? "Qwen 猜過的公告都確認完了。新的猜測每天凌晨產生。" : "目前沒有待標的公告了。");
      return;
    }
    var guess = mode === "qwen" ? guessMap.get(item.id) || null : null;
    if (guess && labelOf(item.id)) picking = true; /* 回上一則改答案：直接給分類按鈕 */
    qwen.hidden = !guess;
    if (guess) {
      node("labelQwenGuess").textContent = guess.label + (picking && !labelOf(item.id) ? "（不對）" : "");
      node("labelYesNo").hidden = picking; node("labelYes").disabled = busy; node("labelNo").disabled = busy;
    }
    card.hidden = false; grid.hidden = !!guess && !picking; node("labelSkip").hidden = false;
    var registry = window.CyNewsSchoolRegistry, school = registry && registry.find ? registry.find(String(item.school || item.id.split("-")[0])) : null;
    var meta = node("labelMeta"); meta.replaceChildren();
    [school ? school.short : String(item.school || ""), String(item.date || "").slice(0, 10), String(item.source_category || "")].forEach(function (t) {
      if (!t) return; var s = document.createElement("span"); s.textContent = t; meta.appendChild(s);
    });
    if (node("labelItemTitle").textContent !== item.title && !calm) replay(card, "is-entering");
    node("labelItemTitle").textContent = item.title;
    var open = node("labelOpen");
    if (/^https?:\/\//.test(String(item.url || ""))) { open.href = item.url; open.hidden = false; } else { open.removeAttribute("href"); open.hidden = true; }
    node("labelShowBody").hidden = !(controller.getMemberAnnouncementDetail && window.CyNewsAnnouncementCSV);
    var mine = labelOf(item.id);
    Array.prototype.forEach.call(grid.children, function (b) {
      var on = !!mine && b.dataset.label === mine.label;
      b.classList.toggle("is-current", on); b.setAttribute("aria-pressed", String(on)); b.disabled = busy;
    });
    node("labelUndo").hidden = !mine;
    node("labelBack").disabled = !history.length;
  }
  /* 換題後讓標題和分類按鈕留在畫面上，手機不用每題往下捲 */
  function keepInView() {
    var card = node("labelCard"), grid = node("labelGrid");
    if (card.hidden || !card.getBoundingClientRect) return;
    if (card.getBoundingClientRect().top < 0 || grid.getBoundingClientRect().bottom > window.innerHeight) card.scrollIntoView({ block: "start" });
  }
  function next() {
    picking = false;
    rebuild();
    var after = list.filter(function (it) { return !current || it.id !== current.id; });
    show(after[0] || null);
    keepInView();
  }

  async function save(label) {
    if (!current || busy) return;
    var item = current, payload;
    try { payload = L.record(item, label, mode, mode === "qwen" ? guessMap.get(item.id) : null); } catch (e) { status(e.message); return; }
    var picked = node("labelGrid").querySelector('button[data-label="' + label + '"]');
    if (picked && !calm) replay(picked, "is-picked");
    var old = labelOf(item.id), wasNew = !old;
    busy = true; show(item);
    try {
      var at = await rpc("owner_save_announcement_label", payload);
      labels = labels.filter(function (r) { return !(r.announcement_id === item.id && r.labeler === uid); });
      labels.push({ announcement_id: item.id, labeler: uid, label: label, label_set: payload.p_label_set, school: payload.p_school,
        title: payload.p_title, office: payload.p_office, published_on: payload.p_published_on, rule_category: payload.p_rule_category,
        model_label: payload.p_model_label || (wasNew ? null : (old && old.model_label) || null),
        model_version: payload.p_model_version || (wasNew ? null : (old && old.model_version) || null),
        updated_at: at || new Date().toISOString() });
      if (!history.length || history[history.length - 1].id !== item.id) history.push(item);
      busy = false;
      var c = renderCount(), msg = wasNew ? cheer(c) : "";
      if (wasNew) { plusOne(); if (navigator.vibrate) { try { navigator.vibrate(msg ? [20, 40, 20] : 12); } catch (_) {} } }
      if (msg) burst();
      status(msg || "已存：" + label);
      node("labelStatus").classList.toggle("label-cheer", !!msg);
      next();
    } catch (error) {
      busy = false; show(item); status(friendly(error));
    }
  }

  node("labelGrid").addEventListener("click", function (e) {
    var b = e.target.closest("button[data-label]"); if (b) save(b.dataset.label);
  });
  node("labelYes").addEventListener("click", function () {
    var guess = current && guessMap.get(current.id); if (guess) save(guess.label);
  });
  node("labelNo").addEventListener("click", function () {
    if (!current || busy) return;
    picking = true; show(current);
    status("那正確的是哪一類？點下面的分類。");
    var first = node("labelGrid").querySelector("button"); if (first && first.focus) first.focus();
  });
  node("labelSkip").addEventListener("click", function () { if (current) { skipped.add(current.id); if (!history.length || history[history.length - 1].id !== current.id) history.push(current); } status(""); next(); });
  node("labelBack").addEventListener("click", function () {
    var prev = history.pop(); if (!prev) return;
    skipped.delete(prev.id); status("改答案：點另一個分類就會更新。"); show(prev);
  });
  node("labelUndo").addEventListener("click", async function () {
    if (!current || busy) return;
    var item = current; busy = true; show(item);
    try {
      await rpc("owner_delete_announcement_label", { p_announcement_id: item.id });
      labels = labels.filter(function (r) { return !(r.announcement_id === item.id && r.labeler === uid); });
      busy = false; status("已刪除這則的標記。"); show(item);
    } catch (error) { busy = false; show(item); status(friendly(error)); }
  });
  node("labelShowBody").addEventListener("click", async function () {
    if (!current) return;
    var item = current, body = node("labelBody");
    body.hidden = false; body.textContent = "載入中…";
    try {
      var row = await controller.getMemberAnnouncementDetail(item.id);
      if (current !== item) return;
      var text = row ? window.CyNewsAnnouncementCSV.textOf(row.detail) : "";
      body.textContent = text ? text.replace(/\s+\n/g, "\n").slice(0, 400) + (text.length > 400 ? "…" : "") : "沒有內文，請看原文。";
    } catch (_) { if (current === item) body.textContent = "內文載入失敗，請看原文。"; }
  });
  node("labelModeQwen").addEventListener("click", function () { skipped.clear(); setMode("qwen"); status(""); });
  node("labelModeBlind").addEventListener("click", function () { skipped.clear(); setMode("blind"); status(""); });
  node("labelModeTrain").addEventListener("click", function () { skipped.clear(); setMode("train"); status(""); });
  node("labelExport").addEventListener("click", async function () {
    try {
      await loadLabels(); renderCount();
      var file = L.exportFile(labels, new Date().toISOString());
      if (downloadUrl) URL.revokeObjectURL(downloadUrl);
      downloadUrl = URL.createObjectURL(new Blob([JSON.stringify(file, null, 1)], { type: "application/json" }));
      var a = node("labelDownload"); a.href = downloadUrl; a.download = "嘉義校訊_分類標記_" + today() + ".json";
      a.textContent = "儲存 JSON（" + file.labels.length + " 則）"; a.hidden = false;
    } catch (error) { status(friendly(error)); }
  });
  node("labelStart").addEventListener("click", function () {
    node("labelStart").hidden = true; node("labelIntro").hidden = true; node("labelWork").hidden = false;
    load().catch(function () { node("labelStart").hidden = false; node("labelIntro").hidden = false; node("labelWork").hidden = true; });
  });

  async function refreshOwner() {
    try {
      var session = await controller.getVerifiedSession();
      var access = session && session.user && !/^mock\./.test(session.access_token || "") ? await controller.getAccountAccess() : null;
      var owner = !!access && access.status === "approved" && access.admin_role === "owner";
      var next = owner ? session.user.id : "";
      if (next !== uid) { uid = next; labels = []; items = []; loaded = null; guessMap = new Map(); skipped.clear(); history = []; node("labelStart").hidden = false; node("labelWork").hidden = true; }
      panel.hidden = !owner;
    } catch (_) { uid = ""; panel.hidden = true; }
  }
  controller.onAuthStateChange(function () { refreshOwner(); }).catch(function () { panel.hidden = true; });
  refreshOwner();
  window.addEventListener("pagehide", function () { if (downloadUrl) URL.revokeObjectURL(downloadUrl); });
})();
