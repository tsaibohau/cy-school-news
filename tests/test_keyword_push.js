"use strict";
/* 關鍵字推播（2026-12-24）：網頁關著也收得到。這裡不連網路、不寄任何東西。
   資料庫行為在 tests/pg/keyword_push.sql；整條流程用假的伺服器跑在 tests/local/keyword_push_e2e.mjs。 */
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");
const root = path.join(__dirname, "..");
const read = (name) => fs.readFileSync(path.join(root, name), "utf8");
const Push = require("../docs/push-subscription.js");
const Tool = require("../tools/keyword-push.js");
const at = (iso) => new Date(iso);

(async function main() {
  const S = await import("../supabase/functions/keyword-push/push.js");

  /* 晚上 10 點到早上 7 點不寄 */
  for (const [time, quiet] of [["21:59", false], ["22:00", true], ["03:00", true], ["06:59", true], ["07:00", false], ["12:00", false]])
    assert.equal(S.isQuiet(at("2026-12-24T" + time + ":00+08:00")), quiet, time);

  /* 比對規則：伺服器和網頁兩份，用全部公告逐則比，答案要一模一樣 */
  const page = {}; vm.runInContext(read("docs/notification-state.js"), vm.createContext({ window: page }));
  const labels = require("../docs/category-labels.js");
  labels.setMap(JSON.parse(read("docs/data/cysh-labels.json")));
  const items = labels.applyAll(JSON.parse(read("docs/data/announcements.json")).items);
  const words = ["活動", "新生", "段考", "競賽", "ai", "AI", "升", "獎學金", "研習", " 志工 ", "", "教職員", "不會出現的字"];
  let hits = 0;
  for (const word of words) for (const item of items) {
    const web = page.CyNewsNotificationState.keywordMatches(item, word);
    assert.equal(S.keywordMatches(item, word), web, word + " / " + item.id); hits += web ? 1 : 0;
  }
  assert.ok(items.length > 100 && hits > 100, "the comparison ran on real notices");

  /* 誰收到哪幾則 */
  const now = at("2026-12-24T12:00:00+08:00");
  const notices = S.cleanNotices([
    { id: "cysh-1", title: "物理競賽報名", category: "競賽", first_seen: "2026-12-24T11:00:00+08:00", summary: "不該留下" },
    { id: "cysh-2", title: "英文競賽", category: "競賽", first_seen: "2026-12-24T09:00:00+08:00" },
    { id: "cysh-3", title: "競賽舊公告", category: "競賽", first_seen: "2026-12-20T09:00:00+08:00" },
    { id: "cysh-1", title: "重複", first_seen: "2026-12-24T11:00:00+08:00" },
    { id: "../bad", title: "x", first_seen: "2026-12-24T11:00:00+08:00" }, { id: "cysh-9", title: "沒有時間" }, null,
  ]);
  assert.deepEqual(notices.map((n) => n.id), ["cysh-1", "cysh-2", "cysh-3"]);
  assert.equal(notices[0].summary, undefined);
  const device = (more) => Object.assign({ activated_at: "2026-01-01T00:00:00Z", sent_ids: [], keywords: [{ keyword: "競賽", since: "2026-01-01T00:00:00Z" }] }, more);
  const ids = (more, when) => S.pickNotices(notices, device(more), when || now).map((row) => row.item.id);
  assert.deepEqual(ids(), ["cysh-1", "cysh-2"], "newest first; older than three days is never sent");
  assert.deepEqual(ids({ activated_at: "2026-12-24T10:00:00+08:00" }), ["cysh-1"], "turning it on does not replay older notices");
  assert.deepEqual(ids({ activated_at: "2026-12-24T12:00:00+08:00" }), []);
  assert.deepEqual(ids({ activated_at: "broken" }), [], "an unreadable time sends nothing");
  assert.deepEqual(ids({ keywords: [{ keyword: "競賽", since: "2026-12-24T10:00:00+08:00" }] }), ["cysh-1"], "a new keyword only covers later notices");
  assert.deepEqual(ids({ sent_ids: ["cysh-1"] }), ["cysh-2"], "never twice");
  assert.deepEqual(ids({ keywords: [] }), [], "no keyword, no notification");
  assert.deepEqual(ids({}, at("2026-12-25T07:15:00+08:00")), ["cysh-1", "cysh-2"], "held overnight, still sent in the morning");

  /* 一則寫清楚，多則合併成一則 */
  const one = S.buildPayload(S.pickNotices(notices, device({ sent_ids: ["cysh-2"] }), now));
  assert.deepEqual([one.title, one.body, one.url], ["「競賽」有新公告", "物理競賽報名", "./#notice=cysh-1"]);
  const many = S.buildPayload(S.pickNotices(notices, device(), now));
  assert.deepEqual([many.title, many.body, many.url], ["2 則符合追蹤的新公告", "物理競賽報名\n英文競賽", "./#tracked"]);
  assert.deepEqual([404, 410, 500, 429, 403, undefined].map(S.outcomeFor), ["invalid", "invalid", "retry", "retry", "retry", "retry"]);
  assert.equal(S.sameSecret("abc", "abc"), true);
  for (const [a, b] of [["abc", "abd"], ["ab", "abc"], ["abcd", "abc"], ["", ""], [null, "abc"], ["", undefined]]) assert.equal(S.sameSecret(a, b), false);

  /* 通知的網址真的留在本站，點了到得了 */
  const sw = read("docs/sw.js");
  const target = vm.runInNewContext(sw.slice(sw.indexOf("function safeNotificationTarget"), sw.indexOf('self.addEventListener("fetch"')) + "\nsafeNotificationTarget", { URL, self: { registration: { scope: "https://site.test/app/" } } });
  assert.equal(target(one.url), "https://site.test/app/#notice=cysh-1"); assert.equal(target(many.url), "https://site.test/app/#tracked");

  /* 抓完公告後的那一步 */
  assert.equal(Tool.publicKey(read("docs/account-config.js")), "", "the feature ships switched off");
  assert.equal(Tool.functionUrl("https://x.supabase.co/functions/v1/announcement-content-sync"), "https://x.supabase.co/functions/v1/keyword-push");
  assert.equal(Tool.functionUrl("https://x.test/other"), ""); assert.equal(Tool.functionUrl(""), "");
  const recent = Tool.recentNotices([{ id: "a", school: "cysh", title: "新", first_seen: "2026-12-24T11:00:00+08:00", snippet: "內文" }, { id: "b", school: "cysh", title: "舊", first_seen: "2026-12-01T11:00:00+08:00" },
    { id: "c", school: "pksh", title: "別校", first_seen: "2026-12-24T11:00:00+08:00" }, { id: "d", school: "cysh", title: "已下架", link_status: "gone", first_seen: "2026-12-24T11:00:00+08:00" }], now.getTime());
  assert.deepEqual(recent.map((r) => r.id), ["a"]); assert.equal(recent[0].snippet, undefined, "only id, title, category and time leave the workflow");
  let asked = 0;
  assert.equal(await Tool.waitForSite("https://site.test/", "n", { sleep: async () => {}, fetch: async () => ({ ok: true, json: async () => ({ items: ++asked < 3 ? [] : [{ id: "n" }] }) }) }), true);
  assert.equal(asked, 3);
  assert.equal(await Tool.waitForSite("https://site.test/", "n", { sleep: async () => {}, tries: 2, fetch: async () => { throw new Error("offline"); } }), false);
  const workflow = read(".github/workflows/scrape-hourly.yml");
  assert.ok(workflow.indexOf("run: node tools/keyword-push.js") > workflow.indexOf("提交更新後的資料"), "pushes are sent after the notices are saved");
  assert.match(workflow, /關鍵字推播[\s\S]{0,260}continue-on-error: true/);

  /* 這台裝置要怎麼開 */
  const key = { vapidPublicKey: "AQID" }, iphone = "Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X)";
  const full = { Notification: {}, PushManager: {}, navigator: { serviceWorker: {}, userAgent: iphone, standalone: true } };
  assert.equal(Push.setupStep(full, { vapidPublicKey: "" }), "off");
  assert.equal(Push.setupStep(full, key), "ready");
  assert.equal(Push.setupStep({ navigator: { serviceWorker: {}, userAgent: iphone } }, key), "home");
  assert.equal(Push.setupStep({ navigator: { serviceWorker: {}, userAgent: "Macintosh", platform: "MacIntel", maxTouchPoints: 5 } }, key), "home", "iPad");
  assert.equal(Push.setupStep({ navigator: { serviceWorker: {}, userAgent: iphone, standalone: true } }, key), "old");
  assert.equal(Push.setupStep({ navigator: { userAgent: "Old browser" } }, key), "none");

  /* 開關說的是伺服器上的真話；登出一定關得掉 */
  function device2({ rows = [], updateFails = false, session = true, workers }) {
    const log = [];
    const subscription = { endpoint: "https://push.test/1", unsubscribe: async () => { log.push("unsubscribe"); return true; } };
    const reg = { pushManager: { getSubscription: async () => subscription } };
    const chain = (result) => ({ eq() { return this; }, then: (ok, no) => result().then(ok, no) });
    const client = { from: () => ({ select: () => chain(async () => ({ data: rows, error: null })), update: () => chain(async () => { log.push("update"); if (updateFails) throw new Error("offline"); return { error: null }; }) }) };
    const auth = { getVerifiedSession: async () => { if (!session) throw new Error("expired"); return { user: { id: "u" } }; }, getClient: async () => client };
    const env = { Notification: { permission: "granted" }, PushManager: {}, navigator: { serviceWorker: workers || { ready: Promise.resolve(reg), getRegistration: async () => reg } } };
    return { log, manager: Push.createManager({ env, auth, config: key }) };
  }
  assert.equal((await device2({ rows: [{ active: true, invalidated_at: null }] }).manager.current()).active, true);
  for (const rows of [[], [{ active: false, invalidated_at: null }], [{ active: true, invalidated_at: "2026-12-01" }]]) {
    const one = device2({ rows });
    assert.equal((await one.manager.current()).active, false); assert.deepEqual(one.log, ["unsubscribe"], "a leftover or dead subscription is dropped on this device");
  }
  for (const options of [{}, { updateFails: true }, { session: false }]) {
    const one = device2(options);
    assert.deepEqual(await one.manager.disable(), { active: false }); assert.equal(one.log.at(-1), "unsubscribe");
  }
  assert.deepEqual(await device2({ workers: { ready: new Promise(() => {}), getRegistration: async () => undefined } }).manager.disable(), { active: false }, "sign-out never waits for a service worker that is not there");

  /* 畫面上的字 */
  const app = read("docs/app.js");
  const block = app.slice(app.indexOf("    function pushSetup() {"), app.indexOf("    function processFreshRecentNotifications("));
  function screen(step, push, permission) {
    const el = { btnNotify: {}, notifyState: {}, notifySteps: {} };
    vm.runInNewContext(block + "\nrefreshNotifyState();", { el, state: { keywordPush: Object.assign({ ready: true, active: false, busy: false, error: "" }, push) }, window: { Notification: { permission: permission || "default" }, CyNewsPushSubscription: { setupStep: () => step } } });
    return [el.btnNotify.hidden ? "" : el.btnNotify.textContent, el.notifyState.textContent, !el.notifySteps.hidden];
  }
  assert.deepEqual(screen("ready"), ["開啟通知", "還沒開啟。開啟後，網站關著也會收到。", false]);
  assert.deepEqual(screen("ready", { active: true }).slice(0, 1), ["關閉通知"]); assert.match(screen("ready", { active: true })[1], /網站關著也會/);
  assert.equal(screen("ready", { ready: false })[0], ""); assert.equal(screen("ready", {}, "denied")[0], "");
  assert.deepEqual(screen("home").filter((_, i) => i !== 1), ["", true], "iPhone in Safari gets the steps, not a button that cannot work");
  assert.equal(screen("none")[0], ""); assert.match(screen("none")[1], /收不到/);

  /* 開關按下去：做的時候別處來重畫不能打斷；失敗要說 */
  const toggle = app.slice(app.indexOf("      function refreshKeywordPush("), app.indexOf("      function renderReminderPush() {"));
  for (const fails of [false, true]) {
    let on = false, checks = 0;
    const box = { state: { keywordPush: { ready: false, active: false, busy: false, error: "" } }, accountPhase: "ACCOUNT_READY", pushSetup: () => "ready", refreshNotifyState() {}, toggleKeywordPush: null,
      pushManager: { current: async () => { checks += 1; return { active: on }; }, enable: async () => { box.refreshKeywordPush(); if (fails) throw new Error("network"); on = true; }, disable: async () => { on = false; } } };
    vm.runInNewContext(toggle, box);
    await box.refreshKeywordPush(); assert.deepEqual([box.state.keywordPush.ready, box.state.keywordPush.active, checks], [true, false, 1]);
    box.toggleKeywordPush(); assert.equal(box.state.keywordPush.busy, true); await new Promise((r) => setTimeout(r, 5));
    assert.deepEqual([box.state.keywordPush.busy, box.state.keywordPush.active, checks], [false, !fails, 2], "a redraw in the middle does not check a half-made subscription");
    assert.equal(box.state.keywordPush.error, fails ? "沒有設定成功，請稍後再試。" : "");
  }

  /* 點通知進來：舊畫面先重抓一次，找不到就給列表 */
  const opener = app.slice(app.indexOf("    function openFromNotification("), app.indexOf('    if (window.addEventListener) window.addEventListener("hashchange"'));
  async function open(hash, known) {
    const log = [], have = new Set(known);
    vm.runInNewContext(opener + "\nopenFromNotification(false);", { window: { location: { hash, pathname: "/app/", search: "" }, history: { replaceState: () => log.push("clean") } }, detailItem: (id) => have.has(id), fetchData: async () => { log.push("fetch"); if (hash.endsWith("new")) have.add("cysh-new"); },
      openDetail: (id) => log.push(id), openTracked: () => log.push("list") });
    await new Promise((r) => setTimeout(r, 2)); return log.join(",");
  }
  assert.equal(await open("#notice=cysh-1", ["cysh-1"]), "clean,cysh-1"); assert.equal(await open("#notice=cysh-new", []), "fetch,clean,cysh-new");
  assert.equal(await open("#notice=cysh-gone", []), "fetch,clean,list"); assert.equal(await open("#tracked", []), "clean,list"); assert.equal(await open("#other", []), "");

  /* 開站時的通知：推播負責關鍵字之後，不再跳第二次 */
  const fresh = app.slice(app.indexOf("    function processFreshRecentNotifications("), app.indexOf("    /* 手機瀏覽器（Android Chrome"));
  for (const [step, expected] of [["ready", 0], ["off", 1]]) {
    const shown = [], marked = [];
    vm.runInNewContext(fresh + "\nprocessFreshRecentNotifications([]);", { window: { Notification: { permission: "granted" } }, state: {}, notificationState: {}, pushSetup: () => step, showLocalNotification: (...a) => shown.push(a),
      NotificationState: { findCandidates: () => [{ id: "cysh-1", title: "x" }], markNotified: (_s, rows) => marked.push(...rows) } });
    assert.equal(shown.length, expected, step); assert.equal(marked.length, step === "ready" ? 1 : 0);
  }
  /* 日期提醒是另一個功能，填了推播金鑰也不會跟著冒出來 */
  assert.match(app, /reminderPushReady = !!\(.*reminderPush === true\)/); assert.match(read("docs/account-config.js"), /reminderPush: false/);

  /* 瀏覽器永遠碰不到寄送紀錄；私鑰不進 repo */
  const migration = read("supabase/migrations/20261224130000_keyword_push.sql");
  for (const fn of ["keyword_push_devices()", "claim_keyword_push(uuid, text[])", "finish_keyword_push(uuid, text[], text)"]) {
    assert.ok(migration.includes("revoke all on function public." + fn + " from public, anon, authenticated;")); assert.ok(migration.includes("grant execute on function public." + fn + " to service_role;"));
  }
  assert.doesNotMatch(read("docs/account-config.js") + read("docs/app.js") + read("docs/push-subscription.js"), /VAPID_PRIVATE_KEY/);
  console.log("keyword push tests passed");
})().catch((error) => { console.error(error); process.exitCode = 1; });
