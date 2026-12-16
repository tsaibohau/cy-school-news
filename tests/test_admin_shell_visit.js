/* 瀏覽計數器（visit-counter.js）與管理員分頁（admin-shell.js）的純邏輯，加上 migration 的權限契約。 */
const assert = require("assert");
const fs = require("fs");
const path = require("path");
const read = (p) => fs.readFileSync(path.join(__dirname, "..", p), "utf8");
const V = require("../docs/visit-counter.js");
const S = require("../docs/admin-shell.js");

function store(init) {
  const m = new Map(Object.entries(init || {}));
  return { getItem: (k) => (m.has(k) ? m.get(k) : null), setItem: (k, v) => m.set(k, String(v)), m };
}

/* 台灣日期：UTC 16:00 已經是隔天 */
assert.strictEqual(V.taipeiDay(Date.UTC(2026, 11, 15, 16, 0)), "2026-12-16");
assert.strictEqual(V.taipeiDay(Date.UTC(2026, 11, 15, 15, 59)), "2026-12-15");

/* 不算的情況 */
assert.strictEqual(V.skip({ navigator: { webdriver: true }, location: { hostname: "x.github.io" } }), "automation");
assert.strictEqual(V.skip({ navigator: { doNotTrack: "1" }, location: { hostname: "x.github.io" } }), "do_not_track");
assert.strictEqual(V.skip({ navigator: { globalPrivacyControl: true }, location: { hostname: "x.github.io" } }), "do_not_track");
assert.strictEqual(V.skip({ navigator: {}, location: { hostname: "localhost" } }), "local");
assert.strictEqual(V.skip({ navigator: {}, location: { hostname: "127.0.0.1" } }), "local");
assert.strictEqual(V.skip({ navigator: {}, location: { hostname: "tsaibohau.github.io" } }), "");
/* 只算正式網站；管理員裝置不算 */
const prodCfg = { productionRedirectUrl: "https://tsaibohau.github.io/cy-school-news/" };
assert.strictEqual(V.skip({ navigator: {}, location: { hostname: "tsaibohau.github.io" }, CYNEWS_ACCOUNT_CONFIG: prodCfg }), "");
assert.strictEqual(V.skip({ navigator: {}, location: { hostname: "cy-school-news-review-git-x.vercel.app" }, CYNEWS_ACCOUNT_CONFIG: prodCfg }), "not_production");
const adminLocal = store();
assert.strictEqual(V.markAdminDevice(adminLocal), true);
assert.strictEqual(V.skip({ navigator: {}, location: { hostname: "tsaibohau.github.io" }, CYNEWS_ACCOUNT_CONFIG: prodCfg, localStorage: adminLocal }), "admin_device");
assert.strictEqual(V.skip({ navigator: {}, location: { hostname: "tsaibohau.github.io" }, CYNEWS_ACCOUNT_CONFIG: prodCfg, localStorage: store() }), "");
assert.strictEqual(V.markAdminDevice({ setItem() { throw new Error("full"); } }), false);

/* 第一次來：新訪客；30 分鐘內同分頁重整：不算；之後再算但不是新訪客；隔天又是新訪客 */
const t0 = Date.UTC(2026, 11, 16, 2, 0);
const local = store(), session = store();
assert.deepStrictEqual(V.plan(local, session, t0), { newVisitor: true });
assert.strictEqual(V.plan(local, session, t0 + 10 * 60e3), null);
assert.deepStrictEqual(V.plan(local, session, t0 + 31 * 60e3), { newVisitor: false });
assert.deepStrictEqual(V.plan(local, store(), t0 + 2 * 3600e3), { newVisitor: false }, "new tab same day is a view, not a new visitor");
assert.deepStrictEqual(V.plan(local, store(), t0 + 24 * 3600e3), { newVisitor: true });
/* 存不了（無痕模式）照算 */
const broken = { getItem() { throw new Error("no"); }, setItem() { throw new Error("no"); } };
assert.deepStrictEqual(V.plan(broken, broken, t0), { newVisitor: true });

/* record：只送一個布林值到 record_site_visit，不帶帳號；失敗不丟錯 */
(async () => {
  const calls = [];
  const env = {
    navigator: {}, location: { hostname: "tsaibohau.github.io" },
    CYNEWS_ACCOUNT_CONFIG: { supabaseUrl: "https://example.supabase.co/", supabaseAnonKey: "anon" },
    localStorage: store(), sessionStorage: store(),
    fetch: (url, init) => { calls.push({ url, init }); return Promise.resolve({ ok: true }); },
  };
  assert.strictEqual(await V.record(env), true);
  assert.strictEqual(calls.length, 1);
  assert.strictEqual(calls[0].url, "https://example.supabase.co/rest/v1/rpc/record_site_visit");
  assert.deepStrictEqual(JSON.parse(calls[0].init.body), { p_new_visitor: true });
  assert.strictEqual(calls[0].init.credentials, "omit");
  assert.strictEqual(calls[0].init.referrerPolicy, "no-referrer");
  assert.strictEqual(await V.record(env), false, "reload within 30 minutes is not counted");
  env.sessionStorage = store();
  env.fetch = () => Promise.reject(new Error("offline"));
  assert.strictEqual(await V.record(env), false);
  assert.strictEqual(await V.record({ navigator: {}, location: { hostname: "a.b" }, CYNEWS_ACCOUNT_CONFIG: {}, fetch: env.fetch }), false);
  /* 管理員裝置：完全不送 */
  const sent = [];
  const adminEnv = Object.assign({}, env, { localStorage: store({ "cynews.visit.admin": "1" }), sessionStorage: store(), fetch: (u) => { sent.push(u); return Promise.resolve({ ok: true }); } });
  assert.strictEqual(await V.record(adminEnv), false);
  assert.strictEqual(sent.length, 0, "admin devices never send a count");

  /* 管理員分頁：每個既有區塊都分到對的分頁，不認得的留在每一頁 */
  const el = (id, className) => ({ nodeType: 1, id: id || "", className: className || "" });
  assert.strictEqual(S.tabFor(el("qbankPanel", "qbank-panel")), "qa");
  assert.strictEqual(S.tabFor(el("labelPanel", "label-panel")), "news");
  assert.strictEqual(S.tabFor(el("", "admin-cleanup")), "news");
  assert.strictEqual(S.tabFor(el("memberCapabilityEditor", "capability-editor")), "access");
  assert.strictEqual(S.tabFor(el("publicCapabilityEditor", "capability-editor")), "access");
  assert.strictEqual(S.tabFor(el("adminAccounts", "admin-accounts")), "accounts");
  assert.strictEqual(S.tabFor(el("", "section-heading admin-subheading")), "accounts");
  assert.strictEqual(S.tabFor(el("", "admin-pagination")), "accounts");
  assert.strictEqual(S.tabFor(el("adminOverview", "admin-card")), "overview");
  assert.strictEqual(S.tabFor(el("", "section-heading")), "");
  assert.strictEqual(S.tabFor(el("somethingNew", "")), "");

  /* 統計整理 */
  const rows = [
    { day: "2026-12-14", views: 10, visitors: 4, total_views: 100, total_visitors: 40, first_day: "2026-11-01" },
    { day: "2026-12-15", views: 0, visitors: 0, total_views: 100, total_visitors: 40, first_day: "2026-11-01" },
    { day: "2026-12-16", views: "7", visitors: "3", total_views: "100", total_visitors: "40", first_day: "2026-11-01" },
  ];
  const s = S.summarize(rows);
  assert.deepStrictEqual(s.today, { day: "2026-12-16", views: 7, visitors: 3 });
  assert.deepStrictEqual(s.month, { views: 17, visitors: 7 });
  assert.deepStrictEqual(s.total, { views: 100, visitors: 40 });
  assert.strictEqual(s.since, "2026-11-01");
  assert.strictEqual(s.peak, 10);
  const html = S.statsHtml(s);
  assert.match(html, /今天瀏覽/);
  assert.strictEqual((html.match(/class="visit-bar/g) || []).length, 3);
  assert.match(html, /<table class="visit-table">/, "numbers are also available as a table");
  assert.strictEqual(S.summarize([]).today.views, 0);
  assert.match(S.friendly({ code: "PGRST202" }), /migration 20261216100000/);
  assert.match(S.friendly({ code: "42501" }), /只有管理員/);

  /* migration：只存每日總數；記錄開放給訪客，讀取限管理員 */
  const sql = read("supabase/migrations/20261216100000_site_visit_counter.sql");
  const table = sql.match(/create table if not exists private\.site_visit_daily \(([\s\S]*?)\n\);/)[1];
  assert.doesNotMatch(table, /\b(ip|user_id|device|url|agent|referr?er)\b/i, "no identifying columns");
  assert.match(sql, /revoke all on table private\.site_visit_daily from public, anon, authenticated/);
  assert.match(sql, /grant execute on function public\.record_site_visit\(boolean\) to anon, authenticated/);
  assert.match(sql, /revoke all on function public\.admin_site_visit_stats\(integer\) from public, anon/);
  assert.match(sql, /not public\.is_app_admin\(\)/);
  assert.match(sql, /Asia\/Taipei/);

  /* 頁面有載入兩支程式，離線殼層也有；隱私說明有寫 */
  const index = read("docs/index.html"), sw = read("docs/sw.js"), legal = read("docs/legal.html");
  for (const f of ["admin-shell.js?v=1", "visit-counter.js?v=1"]) {
    assert(index.includes('<script src="' + f + '" defer></script>'), f + " in index.html");
    assert(sw.includes('"./' + f + '"'), f + " in sw.js SHELL");
  }
  assert(index.indexOf("admin-shell.js") > index.indexOf("admin-question-bank-ui.js"), "shell loads after the admin panels");
  assert.match(legal, /瀏覽計數器/);
  assert.match(legal, /管理員帳號的裝置/);
  assert.match(read("docs/admin-shell.js"), /markAdminDevice\(root\.localStorage\)/);
  console.log("test_admin_shell_visit: all passed");
})().catch((e) => { console.error(e); process.exit(1); });
