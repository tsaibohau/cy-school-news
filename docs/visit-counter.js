/* 瀏覽計數器：開站時送一個「+1」到 Supabase，管理員介面「總覽」看得到每天的數字。
   只送一個布林值（這台裝置今天是不是第一次來），不送網址、帳號、裝置編號或任何個人資料。
   同一個分頁 30 分鐘內重新整理不重算；自動化瀏覽器、開了「請勿追蹤」、本機開發、預覽站，
   以及登入過管理員的裝置（我們自己修網站時的瀏覽）都不算。
   失敗就算了，絕不影響網站。 */
(function (root) {
  "use strict";
  var DAY_KEY = "cynews.visit.day";
  var SEEN_KEY = "cynews.visit.seen";
  var REVISIT_MS = 30 * 60 * 1000;
  var ADMIN_KEY = "cynews.visit.admin";

  function taipeiDay(now) {
    /* 台灣沒有日光節約，固定 UTC+8 */
    return new Date((now == null ? Date.now() : now) + 8 * 3600 * 1000).toISOString().slice(0, 10);
  }

  function hostOf(url) {
    var m = /^https?:\/\/([^\/:?#]+)/i.exec(String(url || ""));
    return m ? m[1].toLowerCase() : "";
  }

  function skip(env) {
    env = env || {};
    var nav = env.navigator || {};
    var host = String((env.location && env.location.hostname) || "").toLowerCase();
    var cfg = env.CYNEWS_ACCOUNT_CONFIG || {};
    if (nav.webdriver) return "automation";
    if (nav.doNotTrack === "1" || nav.globalPrivacyControl === true) return "do_not_track";
    if (!host || host === "localhost" || host === "127.0.0.1" || host === "[::1]" || /\.local$/.test(host)) return "local";
    /* 只算正式網站；Vercel 預覽、測試站不算 */
    var production = hostOf(cfg.productionRedirectUrl);
    if (production && host !== production) return "not_production";
    try { if (env.localStorage && env.localStorage.getItem(ADMIN_KEY) === "1") return "admin_device"; } catch (_) {}
    return "";
  }

  /* 管理員登入過的裝置：以後都不算（admin-shell.js 看到管理員分頁出現時呼叫） */
  function markAdminDevice(local) {
    try { if (local) local.setItem(ADMIN_KEY, "1"); return true; } catch (_) { return false; }
  }

  /* 回傳 null 表示這次不用算；否則 { newVisitor } 並更新本機紀錄 */
  function plan(local, session, now) {
    now = now == null ? Date.now() : now;
    var day = taipeiDay(now);
    try {
      var seen = Number(session && session.getItem(SEEN_KEY)) || 0;
      if (seen && now - seen >= 0 && now - seen < REVISIT_MS) return null;
      if (session) session.setItem(SEEN_KEY, String(now));
    } catch (_) { /* 無痕模式等存不了就照算 */ }
    var newVisitor = true;
    try {
      newVisitor = !local || local.getItem(DAY_KEY) !== day;
      if (local) local.setItem(DAY_KEY, day);
    } catch (_) { newVisitor = true; }
    return { newVisitor: newVisitor };
  }

  function record(env) {
    env = env || root;
    try {
      if (skip(env)) return Promise.resolve(false);
      var cfg = env.CYNEWS_ACCOUNT_CONFIG || {};
      var fetcher = env.fetch;
      if (!cfg.supabaseUrl || !cfg.supabaseAnonKey || typeof fetcher !== "function") return Promise.resolve(false);
      var p = plan(env.localStorage, env.sessionStorage, Date.now());
      if (!p) return Promise.resolve(false);
      return fetcher(String(cfg.supabaseUrl).replace(/\/+$/, "") + "/rest/v1/rpc/record_site_visit", {
        method: "POST",
        keepalive: true,
        credentials: "omit",
        referrerPolicy: "no-referrer",
        headers: { "Content-Type": "application/json", apikey: cfg.supabaseAnonKey, Authorization: "Bearer " + cfg.supabaseAnonKey },
        body: JSON.stringify({ p_new_visitor: p.newVisitor }),
      }).then(function (r) { return !!(r && r.ok); }, function () { return false; });
    } catch (_) { return Promise.resolve(false); }
  }

  var api = { taipeiDay: taipeiDay, skip: skip, plan: plan, record: record, markAdminDevice: markAdminDevice, DAY_KEY: DAY_KEY, SEEN_KEY: SEEN_KEY, ADMIN_KEY: ADMIN_KEY };
  if (typeof module !== "undefined" && module.exports) module.exports = api;
  if (root && typeof root === "object") root.CyNewsVisitCounter = api;
  if (root && root.document && !root.CYNEWS_NO_VISIT_COUNT) {
    /* 等頁面閒下來再送，不跟首屏搶網路 */
    var go = function () { record(root); };
    if (typeof root.requestIdleCallback === "function") root.requestIdleCallback(go, { timeout: 4000 });
    else root.setTimeout(go, 1500);
  }
})(typeof window !== "undefined" ? window : this);
