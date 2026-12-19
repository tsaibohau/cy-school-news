/* 管理員介面的分頁與「總覽」。
   原本所有管理功能一路往下排，要捲很久；這裡在最上面加一排分頁：總覽／帳號／權限／公告／問校務／審核。
   不搬動任何既有的節點（別的模組會在 #viewAdmin 底下插東西、也靠位置找節點），
   只替 #viewAdmin 的直屬子節點貼上 data-admin-tab，再用 CSS 藏起不是目前分頁的部分。
   「總覽」顯示瀏覽計數器（visit-counter.js 記、資料庫只存每天的總數）。 */
(function (root) {
  "use strict";

  var TABS = [
    { id: "overview", label: "總覽" },
    { id: "accounts", label: "帳號" },
    { id: "access", label: "權限" },
    { id: "news", label: "公告" },
    { id: "qa", label: "問校務" },
    { id: "review", label: "審核" },
  ];
  var STORE = "cynews.admin.tab";

  /* 直屬子節點屬於哪個分頁；不認得的回傳 ""（每個分頁都顯示，寧可多不可少） */
  function tabFor(node) {
    if (!node || node.nodeType !== 1) return "";
    var id = node.id || "", cls = " " + (node.className || "") + " ";
    if (id === "adminOverview") return "overview";
    if (id === "memberCapabilityEditor" || id === "publicCapabilityEditor") return "access";
    if (id === "qbankPanel" || id === "qintentPanel") return "qa";
    if (id === "qreviewPanel") return "review";
    if (id === "labelPanel" || cls.indexOf(" admin-cleanup ") >= 0) return "news";
    if (id === "adminTabs" || id === "adminTitleRow") return "";
    if (/^admin(Metrics|Filters|Status|Accounts)$/.test(id) || cls.indexOf(" admin-pagination ") >= 0 ||
        cls.indexOf(" admin-subheading ") >= 0 || cls.indexOf(" assistant-intro ") >= 0) return "accounts";
    return "";
  }

  /* ---- 數字整理（純函式，測試會直接呼叫） ---- */
  function summarize(rows) {
    rows = Array.isArray(rows) ? rows : [];
    var n = function (v) { var x = Number(v); return isFinite(x) && x > 0 ? x : 0; };
    var days = rows.map(function (r) { return { day: String(r.day || "").slice(0, 10), views: n(r.views), visitors: n(r.visitors) }; });
    var sum = function (list, key) { return list.reduce(function (s, r) { return s + r[key]; }, 0); };
    var last7 = days.slice(-7), today = days[days.length - 1] || { day: "", views: 0, visitors: 0 };
    var first = rows[0] || {};
    return {
      days: days,
      today: today,
      week: { views: sum(last7, "views"), visitors: sum(last7, "visitors") },
      month: { views: sum(days, "views"), visitors: sum(days, "visitors") },
      total: { views: n(first.total_views), visitors: n(first.total_visitors) },
      since: first.first_day ? String(first.first_day).slice(0, 10) : "",
      peak: days.reduce(function (m, r) { return r.views > m ? r.views : m; }, 0),
    };
  }

  function fmt(n) { return Number(n || 0).toLocaleString("zh-TW"); }
  function esc(s) { return String(s).replace(/[&<>"']/g, function (c) { return { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]; }); }
  function md(day) { var p = String(day).split("-"); return p.length === 3 ? Number(p[1]) + "/" + Number(p[2]) : day; }

  /* 30 根長條：同一個顏色、頂端圓角、條與條之間留 2px；滑過去（或聚焦）看那天的數字 */
  function chartSvg(s) {
    var days = s.days, W = 600, H = 120, gap = 2, top = 8;
    if (!days.length) return "";
    var bw = (W - gap * (days.length - 1)) / days.length, max = Math.max(1, s.peak);
    var bars = days.map(function (d, i) {
      var h = d.views ? Math.max(3, Math.round((H - top) * d.views / max)) : 0;
      var x = (i * (bw + gap)).toFixed(1), label = md(d.day) + "：瀏覽 " + fmt(d.views) + " 次、訪客 " + fmt(d.visitors) + " 位";
      var r = Math.min(4, bw / 2, h);
      var path = h ? "M" + x + " " + H + "V" + (H - h + r) + "q0 -" + r + " " + r + " -" + r + "h" + (bw - 2 * r).toFixed(1) + "q" + r + " 0 " + r + " " + r + "V" + H + "Z" : "";
      return '<g class="visit-bar' + (i === days.length - 1 ? " is-today" : "") + '" tabindex="0" data-tip="' + esc(label) + '" aria-label="' + esc(label) + '">' +
        '<rect x="' + x + '" y="0" width="' + bw.toFixed(1) + '" height="' + H + '" fill="transparent"></rect>' +
        (path ? '<path d="' + path + '"></path>' : "") + "</g>";
    }).join("");
    return '<svg class="visit-chart" viewBox="0 0 ' + W + " " + (H + 1) + '" preserveAspectRatio="none" role="group" aria-label="最近 ' + days.length + ' 天每日瀏覽次數">' +
      '<line x1="0" x2="' + W + '" y1="' + H + '" y2="' + H + '" class="visit-axis"></line>' + bars + "</svg>";
  }

  function tableHtml(s) {
    return '<table class="visit-table"><thead><tr><th scope="col">日期</th><th scope="col">瀏覽</th><th scope="col">訪客</th></tr></thead><tbody>' +
      s.days.slice().reverse().map(function (d) { return "<tr><td>" + esc(d.day) + "</td><td>" + fmt(d.views) + "</td><td>" + fmt(d.visitors) + "</td></tr>"; }).join("") +
      "</tbody></table>";
  }

  function statsHtml(s) {
    var tile = function (label, value, sub) {
      return '<div class="visit-tile"><span>' + label + "</span><strong>" + fmt(value) + "</strong><small>" + sub + "</small></div>";
    };
    return '<div class="visit-tiles">' +
      tile("今天瀏覽", s.today.views, "訪客 " + fmt(s.today.visitors) + " 位") +
      tile("近 7 天", s.week.views, "訪客 " + fmt(s.week.visitors) + " 人次") +
      tile("近 30 天", s.month.views, "訪客 " + fmt(s.month.visitors) + " 人次") +
      tile("累計", s.total.views, s.since ? "自 " + esc(s.since) + " 起" : "尚無紀錄") +
      "</div>" +
      '<div class="visit-chart-wrap"><div class="visit-chart-head"><span>每日瀏覽（最近 30 天）</span><span class="visit-peak">最高 ' + fmt(s.peak) + "</span></div>" +
      chartSvg(s) +
      '<div class="visit-ticks"><span>' + esc(md(s.days[0] ? s.days[0].day : "")) + "</span><span>今天</span></div>" +
      '<p class="visit-tip" aria-live="polite"></p></div>' +
      "<details class=\"visit-details\"><summary>看每天的數字</summary>" + tableHtml(s) + "</details>";
  }

  function friendly(error) {
    var msg = String((error && (error.message || error.code)) || error || "");
    if (/admin_only|42501/.test(msg)) return "只有管理員可以看瀏覽統計。";
    if (/PGRST202|42883|admin_site_visit_stats|does not exist/.test(msg)) return "資料庫還沒套用瀏覽計數器（migration 20261216100000）。";
    return "目前讀不到瀏覽統計，請稍後再試。";
  }

  var api = { TABS: TABS, tabFor: tabFor, summarize: summarize, chartSvg: chartSvg, statsHtml: statsHtml, friendly: friendly };
  if (typeof module !== "undefined" && module.exports) module.exports = api;
  if (root && typeof root === "object") root.CyNewsAdminShell = api;

  /* ---- 以下只在瀏覽器執行 ---- */
  if (!root || !root.document || root.CYNEWS_MOCK_ADMIN_MODE === true) return;
  var doc = root.document, view = doc.getElementById("viewAdmin");
  if (!view || doc.getElementById("adminTabs")) return;

  /* 管理員入口一出現，就把這台裝置標成「自己人」，瀏覽計數器以後不算它 */
  var adminTab = doc.getElementById("tabAdmin");
  function markIfAdmin() {
    if (adminTab && !adminTab.hidden) {
      var V = root.CyNewsVisitCounter;
      if (V && V.markAdminDevice) V.markAdminDevice(root.localStorage);
      else { try { root.localStorage.setItem("cynews.visit.admin", "1"); } catch (_) {} }
    }
  }
  if (adminTab) new MutationObserver(markIfAdmin).observe(adminTab, { attributes: true, attributeFilter: ["hidden"] });
  markIfAdmin();

  var titleRow = view.querySelector(":scope > .section-heading:not(.admin-subheading)");
  var nav = doc.createElement("nav");
  nav.id = "adminTabs"; nav.className = "admin-tabs"; nav.setAttribute("aria-label", "管理功能分頁");
  nav.innerHTML = TABS.map(function (t) { return '<button type="button" data-admin-tab-button="' + t.id + '">' + t.label + "</button>"; }).join("");
  if (titleRow) titleRow.insertAdjacentElement("afterend", nav); else view.insertBefore(nav, view.firstChild);

  var overview = doc.createElement("section");
  overview.id = "adminOverview"; overview.className = "admin-card admin-overview"; overview.setAttribute("aria-labelledby", "adminOverviewTitle");
  overview.innerHTML = '<div class="admin-card-head"><h3 id="adminOverviewTitle">網站瀏覽</h3><button id="adminVisitRefresh" class="btn-ghost" type="button">重新整理</button></div>' +
    '<p class="hint">每次開站算一次瀏覽（同一個分頁 30 分鐘內重整不重算）；同一台裝置一天只算一位訪客。只算正式網站，登入過管理員的裝置不算。只存每天的總數，不記錄是誰。</p>' +
    '<div id="adminVisitStats" class="visit-stats"><p class="hint">尚未載入。</p></div>';
  nav.insertAdjacentElement("afterend", overview);

  var current = "overview";
  try { current = root.localStorage.getItem(STORE) || "overview"; } catch (_) {}
  if (!TABS.some(function (t) { return t.id === current; })) current = "overview";

  function tagChildren() {
    Array.prototype.forEach.call(view.children, function (c) {
      var t = tabFor(c);
      if (t) { if (c.getAttribute("data-admin-tab") !== t) c.setAttribute("data-admin-tab", t); }
      else if (c.hasAttribute("data-admin-tab")) c.removeAttribute("data-admin-tab");
    });
    /* 沒有內容的分頁（例如聯席管理員看不到題庫）就不顯示按鈕 */
    var any = {};
    Array.prototype.forEach.call(view.children, function (c) { var t = c.getAttribute("data-admin-tab"); if (t && !c.hidden) any[t] = true; });
    any.overview = true;
    Array.prototype.forEach.call(nav.children, function (b) {
      var id = b.getAttribute("data-admin-tab-button"), show = !!any[id];
      if (b.hidden === show) b.hidden = !show;
    });
    if (!any[current]) select("overview", true);
  }

  function select(id, quiet) {
    current = id;
    view.setAttribute("data-admin-current", id);
    Array.prototype.forEach.call(nav.children, function (b) {
      var on = b.getAttribute("data-admin-tab-button") === id;
      b.setAttribute("aria-pressed", on ? "true" : "false");
      b.classList.toggle("is-active", on);
    });
    if (!quiet) { try { root.localStorage.setItem(STORE, id); } catch (_) {} }
    if (id === "overview") loadStats(false);
  }

  nav.addEventListener("click", function (e) {
    var b = e.target.closest && e.target.closest("[data-admin-tab-button]");
    if (b) select(b.getAttribute("data-admin-tab-button"));
  });

  var queued = false;
  new MutationObserver(function () {
    if (queued) return; queued = true;
    (root.requestAnimationFrame || root.setTimeout)(function () { queued = false; tagChildren(); });
  }).observe(view, { childList: true, subtree: true, attributes: true, attributeFilter: ["hidden"] });

  /* ---- 讀統計 ---- */
  var loading = null, loadedAt = 0;
  var statsBox = doc.getElementById("adminVisitStats");
  function loadStats(force) {
    if (view.hidden) return;
    if (loading || (!force && Date.now() - loadedAt < 60000)) return;
    var Auth = root.CyNewsAccountAuth;
    if (!Auth || typeof Auth.createController !== "function") { statsBox.innerHTML = '<p class="hint">登入系統尚未載入。</p>'; return; }
    statsBox.setAttribute("aria-busy", "true");
    loading = Auth.createController().getClient().then(function (c) {
      return c.rpc("admin_site_visit_stats", { p_days: 30 }).then(function (r) { if (r.error) throw r.error; return r.data; });
    }).then(function (rows) {
      loadedAt = Date.now();
      statsBox.innerHTML = statsHtml(summarize(rows));
    }, function (error) {
      statsBox.innerHTML = '<p class="hint">' + esc(friendly(error)) + "</p>";
    }).then(function () { loading = null; statsBox.removeAttribute("aria-busy"); });
  }
  doc.getElementById("adminVisitRefresh").addEventListener("click", function () { loadStats(true); });

  /* 滑過或聚焦長條時，下面那行顯示當天數字 */
  function tip(e) {
    var g = e.target.closest && e.target.closest(".visit-bar");
    var out = statsBox.querySelector(".visit-tip");
    if (!out) return;
    Array.prototype.forEach.call(statsBox.querySelectorAll(".visit-bar.is-hover"), function (n) { n.classList.remove("is-hover"); });
    if (g) { g.classList.add("is-hover"); out.textContent = g.getAttribute("data-tip"); }
  }
  statsBox.addEventListener("mouseover", tip);
  statsBox.addEventListener("focusin", tip);

  /* 管理頁一被打開就讀（app.js 只切換 hidden） */
  new MutationObserver(function () { if (!view.hidden && current === "overview") loadStats(false); })
    .observe(view, { attributes: true, attributeFilter: ["hidden"] });

  tagChildren();
  select(current, true);
})(typeof window !== "undefined" ? window : this);
