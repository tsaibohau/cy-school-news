"use strict";
/* 追蹤關鍵字（2026-12-24）：只看標題和分類、只算近期還沒過期的公告；
   按 × 真的刪得掉；畫面不出現沒有作用的設定。 */
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");
const read = (name) => fs.readFileSync(path.join(__dirname, "..", "docs", name), "utf8");

const NOW = Date.parse("2026-12-24T04:00:00Z");
class FixedDate extends Date { constructor(...a) { super(...(a.length ? a : [NOW])); } static now() { return NOW; } }

class Element {
  constructor() { this.listeners = {}; this.innerHTML = ""; this.textContent = ""; this.hidden = false; this.value = ""; this.dataset = {}; this.classList = { toggle() {}, contains() { return false; } }; }
  addEventListener(type, handler) { this.listeners[type] = handler; }
  setAttribute() {} removeAttribute() {} focus() {}
  insertAdjacentHTML(_where, html) { this.innerHTML += html; }
}
const response = (data) => ({ ok: true, status: 200, headers: { get: (n) => (n.toLowerCase() === "x-cynews-data-source" ? "network" : null) }, json: () => Promise.resolve(data) });
const notice = (id, date, title, extra) => Object.assign({ id: "cysh-" + id, date, first_seen: date + "T01:00:00Z", title, snippet: "", summary: "", category: "一般", source_category: "", school: "cysh", school_name: "嘉中", url: "https://example.test/" + id }, extra);

const ITEMS = [
  notice("title", "2026-12-20", "寒假活動報名"),
  notice("body", "2026-12-20", "課表更新", { summary: "歡迎參加活動", snippet: "活動內容如下" }),
  notice("workshop", "2026-12-20", "教師研習", { category: "研習活動", source_category: "活動訊息" }),
  notice("old", "2026-10-01", "校慶活動照片"),
  notice("old-open", "2026-10-01", "冬令營活動", { calendar_events: [{ kind: "deadline", date: "2027-01-10" }] }),
  notice("expired", "2026-12-20", "跨年活動", { calendar_events: [{ kind: "deadline", date: "2026-12-22" }] }),
  notice("exam", "2026-12-21", "期末考日程", { category: "段考考試" }),
];

async function openApp(keywords, permission) {
  const values = new Map([["cyNews.keywords", JSON.stringify(keywords)]]);
  const storage = { getItem: (k) => (values.has(k) ? values.get(k) : null), setItem: (k, v) => values.set(k, String(v)), removeItem: (k) => values.delete(k) };
  const elements = Object.fromEntries(["list", "subList", "matchedCount", "countLine", "updatedAt", "q", "schoolFilter", "calendarSchoolFilter", "catChips", "viewLatest", "viewSub", "tabLatest", "tabSub", "subBadge", "kwForm", "kwInput", "kwChips", "btnNotify", "notifyState", "btnRefresh", "refreshState", "profileBox", "profileHint", "profileForm", "profileSchool", "profileGrade", "accountEmail", "profileClass", "profileInterests", "profileCategories", "profileKeywords", "profileSave", "profileStatus", "personalizedToggle"].map((id) => [id, new Element()]));
  const document = { getElementById: (id) => elements[id], createElement: () => ({}), head: { appendChild() {} } };
  const Notification = function () {};
  Notification.permission = permission || "default";
  const window = { localStorage: storage, document, navigator: {}, Notification, setTimeout, scrollTo() {}, addEventListener() {}, __CYNEWS_TEST__: true, __CYNEWS_NO_SLIM__: true };
  const context = vm.createContext({ window, document, localStorage: storage, navigator: window.navigator, Notification, Date: FixedDate, URL, setTimeout, clearTimeout, console,
    fetch: (url) => Promise.resolve(/announcements/.test(String(url)) ? response({ generated_at: "2026-12-24T01:00:00Z", schools: [{ id: "cysh", short: "嘉中" }], categories: ["一般", "研習活動", "段考考試"], items: JSON.parse(JSON.stringify(ITEMS)) }) : { ok: false, status: 404, headers: { get: () => null }, json: () => Promise.resolve({}) }) });
  for (const file of ["notification-state.js", "profile.js", "relevance.js", "school-registry.js", "search-query.js", "announcement-sort.js", "account-sync.js", "app.js"]) vm.runInContext(read(file), context);
  await new Promise((resolve) => setTimeout(resolve, 20));
  return { elements, window, app: window.__cyNewsAppTest };
}
const shown = (run) => ITEMS.filter((it) => run.elements.subList.innerHTML.includes(it.title)).map((it) => it.id.slice(5));

(async function main() {
  /* 比對規則 */
  const root = {};
  vm.runInContext(read("notification-state.js"), vm.createContext({ window: root }));
  const match = root.CyNewsNotificationState.keywordMatches;
  assert.equal(match({ title: "寒假 AI 營報名" }, "ai"), true, "title match ignores case");
  assert.equal(match({ title: "課表更新", summary: "活動", snippet: "活動" }, "活動"), false, "a passing mention in the article does not count");
  assert.equal(match({ title: "教師研習", category: "研習活動" }, "活動"), false, "活動 is not the 研習活動 category");
  assert.equal(match({ title: "期末考", category: "段考考試" }, "段考"), true, "a category name can be tracked by how it starts");
  assert.equal(match({ title: "獲獎名單", category: "榮譽榜", categories: ["榮譽榜", "競賽"] }, "競賽"), true, "the second category counts too");
  assert.equal(match({ title: "x", category: "升學" }, "升"), false, "one character is too short to mean a category");
  assert.equal(match({ title: "x" }, "  "), false);

  /* 近期、還沒過期 */
  const run = await openApp(["活動"]);
  run.app.renderAll();
  assert.deepEqual(shown(run), ["title", "old-open"], "recent or still open; not body-only, old or already closed");
  assert.match(run.elements.matchedCount.textContent, /^2 則/, "the count is the same list");
  const exam = await openApp(["段考"]); exam.app.renderAll();
  assert.deepEqual(shown(exam), ["exam"]);
  const none = await openApp([]); none.app.renderAll();
  assert.deepEqual(shown(none), []); assert.doesNotMatch(none.elements.matchedCount.textContent, /則/);

  /* 標籤只有名字和 × */
  const chips = (await openApp(["活動", "<b>新生</b>"])).elements.kwChips.innerHTML;
  assert.equal(chips.replace(/<[^>]*>/g, "|").replace(/\|+/g, "|"), "|活動|×|&lt;b&gt;新生&lt;/b&gt;|×|");
  assert.doesNotMatch(chips, /提醒推播|單次/);

  /* 按 ×：同步出去的是原本的關鍵字，伺服器那一筆才刪得掉 */
  const app = read("app.js");
  const remove = app.slice(app.indexOf('el.kwChips.addEventListener("click"'), app.indexOf('el.btnNotify.addEventListener("click"'));
  const sent = [], sub = { id: "s1", keyword: "活動" }, state = { subscriptions: [sub] };
  let click = null;
  vm.runInNewContext(remove, { el: { kwChips: { addEventListener: (_t, fn) => { click = fn; } } }, notificationState: state, Date,
    NotificationState: { removeSubscription: root.CyNewsNotificationState.removeSubscription, save() {} },
    queueAccountMutation: (type, payload) => sent.push([type, payload]), syncSubscriptions() {}, renderSub() {}, renderBadge() {} });
  const button = { dataset: { id: "s1" }, closest: () => ({ textContent: "活動 · 提醒推播：未開啟 · 單次×" }) };
  click({ target: { closest: () => button } });
  assert.equal(sent.length, 1); assert.equal(sent[0][0], "subscription.delete"); assert.equal(sent[0][1].keyword, "活動");
  const Sync = require("../docs/account-sync.js");
  const box = new Map(), storage = { getItem: (k) => box.get(k) ?? null, setItem: (k, v) => box.set(k, v), removeItem: (k) => box.delete(k) };
  const account = new Sync.AccountLifecycle({ subscriptions: [], reads: [], preferences: { schema_version: 1, preferences: {} } }, storage);
  account.login("user-a", { subscriptions: [{ keyword: "活動", updated_at: "2026-01-01T00:00:00Z" }], reads: [], preferences: null });
  account.applyMutation(sent[0][0], sent[0][1]);
  assert.deepEqual(account.state().subscriptions.filter((row) => !row.deleted_at), [], "the keyword stays deleted after the next sync");

  /* 提醒推播：公開設定沒有推播金鑰時送不出去，整塊不顯示，待辦也沒有「設定提醒」 */
  const Push = require("../docs/push-subscription.js");
  const device = { navigator: { serviceWorker: {} }, Notification: {}, PushManager: {} };
  assert.equal(Push.supported(device, { vapidPublicKey: "" }), false);
  assert.match(read("index.html"), /id="reminderPushSection" class="[^"]*needs-push"/);
  assert.match(read("style.css"), /\.needs-push:not\(\.is-ready\) \{ display: none !important; \}/);
  assert.match(app, /classList\.toggle\("is-ready", state\.reminderPushReady\)/);
  assert.match(app, /canRemind = state\.reminderPushReady && /);

  /* 通知說明照實說：打開網站時才會檢查 */
  for (const permission of ["default", "granted"]) assert.match((await openApp(["活動"], permission)).elements.notifyState.textContent, /只有打開網站時才會檢查/);
  console.log("keyword tracking tests passed");
})().catch((error) => { console.error(error); process.exitCode = 1; });
