/* Local PWA Notification V3 行為測試:Node 內建 assert/vm,不引入依賴。 */
"use strict";

const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

const repo = path.resolve(__dirname, "..");
const stateSource = fs.readFileSync(path.join(repo, "docs", "notification-state.js"), "utf8");
const profileSource = fs.readFileSync(path.join(repo, "docs", "profile.js"), "utf8");
const relevanceSource = fs.readFileSync(path.join(repo, "docs", "relevance.js"), "utf8");
const registrySource = fs.readFileSync(path.join(repo, "docs", "school-registry.js"), "utf8");
assert.match(registrySource, /id: "pksh"[\s\S]*short: "北港高中"/,
  "the browser school registry must accept PKSH instead of resetting its filter");
const searchQuerySource = fs.readFileSync(path.join(repo, "docs", "search-query.js"), "utf8");
const appSource = fs.readFileSync(path.join(repo, "docs", "app.js"), "utf8");
const indexSource = fs.readFileSync(path.join(repo, "docs", "index.html"), "utf8");
assert.match(indexSource, /<select id="schoolFilter" aria-label="選擇公告學校">/,
  "announcement school filter must be a keyboard-accessible native select");
assert.doesNotMatch(indexSource, /id="schoolSeg"/, "school segmented buttons must be removed");
assert.match(appSource, /function displayTitle\(it\)/, "UI must guard invalid source titles");
assert.match(appSource, /function displaySnippet\(it\)/, "UI must remove source metadata from snippets");
assert.match(appSource, /Legacy RulingDigital records may contain the ::: access-key label/);
assert.match(appSource, /公告標題暫時無法解析/, "invalid title fallback must fail readably");
const swSource = fs.readFileSync(path.join(repo, "docs", "sw.js"), "utf8");

class MemoryStorage {
  constructor(entries) { this.values = new Map(Object.entries(entries || {})); }
  getItem(key) { return this.values.has(key) ? this.values.get(key) : null; }
  setItem(key, value) { this.values.set(key, String(value)); }
  removeItem(key) { this.values.delete(key); }
}

class FixedDate extends Date {
  constructor(...args) {
    super(args.length ? args[0] : "2026-08-19T00:00:00.000Z");
  }
  static now() { return Date.parse("2026-08-19T00:00:00.000Z"); }
}

function loadStateApi(storage, idPrefix = "sub") {
  const root = {
    localStorage: storage,
    Date: FixedDate,
    crypto: null,
  };
  const context = vm.createContext({ window: root, Date: FixedDate });
  vm.runInContext(stateSource, context);
  return { api: root.CyNewsNotificationState, context, root };
}

class FakeElement {
  constructor() {
    this.listeners = {};
    this.innerHTML = "";
    this.textContent = "";
    this.hidden = false;
    this.value = "";
    this.dataset = {};
    this.classList = { toggle() {} };
  }
  addEventListener(type, handler) { this.listeners[type] = handler; }
  setAttribute() {}
  insertAdjacentHTML(_where, html) { this.innerHTML += html; }
  focus() {}
  emit(type, event = {}) {
    const target = event.target || this;
    if (!target.closest) target.closest = () => null;
    if (this.listeners[type]) this.listeners[type]({ target, preventDefault() {} });
  }
}

function makeDocument() {
  const ids = [
    "list", "subList", "countLine", "updatedAt", "q", "schoolFilter", "calendarSchoolFilter", "catChips",
    "viewLatest", "viewSub", "tabLatest", "tabSub", "subBadge", "kwForm",
    "kwInput", "kwChips", "btnNotify", "notifyState", "btnRefresh", "refreshState",
    "profileBox", "profileHint", "profileForm", "profileSchool", "profileGrade", "accountEmail",
    "profileClass", "profileInterests", "profileCategories", "profileKeywords",
    "profileSave", "profileStatus", "personalizedToggle",
  ];
  const elements = Object.fromEntries(ids.map((id) => [id, new FakeElement()]));
  return {
    elements,
    getElementById(id) { return elements[id]; },
    createElement() {
      return { set src(_value) {}, onload: null, onerror: null };
    },
    head: { appendChild() {} },
  };
}

function response(data, source = "network") {
  return {
    ok: true,
    status: 200,
    headers: { get(name) { return name.toLowerCase() === "x-cynews-data-source" ? source : null; } },
    json() { return Promise.resolve(data); },
  };
}

function apiResponse(status, data) {
  return {
    ok: status >= 200 && status < 300,
    status,
    headers: { get() { return null; } },
    json() { return Promise.resolve(data); },
  };
}

function dataOf(items) {
  return {
    generated_at: "2026-08-19T01:00:00Z",
    schools: [{ id: "cysh", short: "嘉中" }],
    categories: ["一般", "段考考試"],
    items,
  };
}

function item(id, firstSeen, title) {
  return {
    id, first_seen: firstSeen, title, snippet: "", category: "一般",
    source_category: "", school: "cysh", school_name: "嘉中",
    url: "https://example.test/" + id,
  };
}

function makeNotification(behavior = {}) {
  function Notification(title, options) {
    if (behavior.throwOnCreate) throw new Error("notification failed");
    Notification.calls.push({ title, options });
  }
  Notification.permission = behavior.permission || "granted";
  Notification.calls = [];
  Notification.requestPermission = () => Promise.resolve(Notification.permission);
  return Notification;
}

async function flush() {
  await new Promise((resolve) => setImmediate(resolve));
  await new Promise((resolve) => setImmediate(resolve));
}

async function createApp({ storage, responses, notification, controller = null, location = null, crypto = null, accountAuth = null, accountConfig = null, swRegistration = null, slim = false }) {
  const document = makeDocument();
  const queue = responses.slice();
  const fetchRequests = [];
  const window = {
    localStorage: storage,
    document,
    navigator: { serviceWorker: Object.assign({ controller, register: () => Promise.resolve() },
      swRegistration ? { ready: Promise.resolve(swRegistration) } : {}) },
    Notification: notification,
    setTimeout,
    scrollTo() {},
    addEventListener() {},
    __CYNEWS_TEST__: true,
    __CYNEWS_NO_SLIM__: !slim,
    requestIdleCallback: slim ? () => 0 : undefined,  /* the background full load only runs when a test asks for it */  /* these tests queue one response per full-file request */
  };
  if (location) window.location = location;
  if (crypto) window.crypto = crypto;
  if (accountAuth) window.CyNewsAccountAuth = accountAuth;
  if (accountConfig) window.CYNEWS_ACCOUNT_CONFIG = accountConfig;
  const context = vm.createContext({
    window,
    document,
    localStorage: storage,
    navigator: window.navigator,
    Notification: notification,
    fetch: (url, options) => {
      /* 「今天」頁會另外讀行事曆和課表；這些測試只排公告檔的回應，所以分開處理 */
      if (/data\/(?:calendar-|class-timetables)/.test(String(url))) return Promise.resolve({ ok: false, status: 404, json: () => Promise.resolve({}), headers: { get: () => null } });
      fetchRequests.push({ url, options: options || {} });
      const next = queue.shift();
      return next instanceof Error ? Promise.reject(next) : Promise.resolve(next);
    },
    Date: FixedDate,
    URL,
    setTimeout,
    clearTimeout,
    console,
  });
  vm.runInContext(stateSource, context);
  vm.runInContext(profileSource, context);
  vm.runInContext(relevanceSource, context);
  vm.runInContext(registrySource, context);
  vm.runInContext(searchQuerySource, context);
  vm.runInContext(appSource, context);
  await flush();
  return { context, window, document, app: window.__cyNewsAppTest, queue, fetchRequests };
}

function addSubscription(app, document, keyword) {
  document.elements.kwInput.value = keyword;
  document.elements.kwForm.emit("submit");
}

// 手機上 new Notification() 會丟錯；有 Service Worker 控制頁面時必須改用 showNotification。
async function testMobileUsesServiceWorkerNotification() {
  const storage = new MemoryStorage({ "cyNews.keywords": JSON.stringify(["考試"]) });
  const future = item("cysh-sw", "2026-08-20T00:00:00Z", "期中考試程");
  const shown = [];
  const notification = makeNotification({ throwOnCreate: true });
  const registration = { showNotification: (title, options) => { shown.push({ title, options }); return Promise.resolve(); } };
  await createApp({ storage, responses: [response(dataOf([future]))], notification, controller: {}, swRegistration: registration });
  await flush();
  assert.equal(shown.length, 1, "phones receive the keyword notification through the service worker");
  assert.equal(shown[0].title, "校訊");
  const again = [];
  await createApp({ storage, responses: [response(dataOf([future]))], notification: makeNotification({ throwOnCreate: true }), controller: {},
    swRegistration: { showNotification: (title) => { again.push(title); return Promise.resolve(); } } });
  await flush();
  assert.equal(again.length, 0, "a delivered service-worker notification is recorded and not repeated");
}

async function testRepeatedAppOpens() {
  const storage = new MemoryStorage({ "cyNews.keywords": JSON.stringify(["考試"]) });
  const future = item("cysh-1", "2026-08-20T00:00:00Z", "期中考試程");
  const first = await createApp({ storage, responses: [response(dataOf([future]))], notification: makeNotification() });
  assert.equal(first.window.Notification.calls.length, 1);
  const secondNotification = makeNotification();
  const second = await createApp({ storage, responses: [response(dataOf([future]))], notification: secondNotification });
  assert.equal(secondNotification.calls.length, 0, "reopening PWA must not repeat delivery");
}

async function testRepeatedRefreshAndRender() {
  const storage = new MemoryStorage();
  const notification = makeNotification();
  const appRun = await createApp({
    storage,
    responses: [
      response(dataOf([])),
      response(dataOf([item("a", "2026-08-20T00:00:00Z", "考試")])),
      response(dataOf([item("a", "2026-08-20T00:00:00Z", "考試")])),
    ],
    notification,
  });
  addSubscription(appRun.app, appRun.document, "考試");
  await appRun.app.fetchData();
  assert.equal(notification.calls.length, 1);
  appRun.app.renderAll();
  assert.equal(notification.calls.length, 1, "renderAll must never notify");
  await appRun.app.fetchData();
  assert.equal(notification.calls.length, 1, "refreshing same data must not notify twice");
}

async function testArchiveDoesNotNotify() {
  const storage = new MemoryStorage();
  const notification = makeNotification();
  const appRun = await createApp({
    storage,
    responses: [
      response(dataOf([])),
      response({ items: [item("archive-1", "2026-08-20T00:00:00Z", "社團") ] }),
    ],
    notification,
  });
  addSubscription(appRun.app, appRun.document, "社團");
  appRun.app.ensureArchive();
  await flush();
  assert.equal(notification.calls.length, 0, "archive loading must never notify");
}

async function testSubscriptionBaselineAndLaterMatch() {
  const storage = new MemoryStorage();
  const notification = makeNotification();
  const oldMatch = item("old", "2026-08-18T00:00:00Z", "社團公告");
  const newMatch = item("new", "2026-08-20T00:00:00Z", "社團公告");
  const appRun = await createApp({ storage, responses: [response(dataOf([oldMatch]))], notification });
  addSubscription(appRun.app, appRun.document, "社團");
  assert.match(appRun.document.elements.subList.innerHTML, /社團公告/,
    "historical matches must remain visible after creating a subscription");
  assert.equal(notification.calls.length, 0, "new subscriptions must not notify historical matches");
  appRun.queue.push(response(dataOf([oldMatch, newMatch])));
  await appRun.app.fetchData();
  assert.equal(notification.calls.length, 1, "later matching announcements must notify");
}

async function testTwoKeywordsOneNotificationAndReadSeparate() {
  const storage = new MemoryStorage({ "cyNews.lastSeen": "2026-08-18T00:00:00Z" });
  const notification = makeNotification();
  const future = item("same", "2026-08-20T00:00:00Z", "考試社團");
  const appRun = await createApp({ storage, responses: [response(dataOf([]))], notification });
  addSubscription(appRun.app, appRun.document, "考試");
  addSubscription(appRun.app, appRun.document, "社團");
  appRun.queue.push(response(dataOf([future])));
  await appRun.app.fetchData();
  assert.equal(notification.calls.length, 1);
  assert.match(notification.calls[0].options.body, /有 1 則/);
  assert.equal(storage.getItem("cyNews.lastSeen"), "2026-08-18T00:00:00Z",
    "delivery must not mark an item read");
  const ids = JSON.parse(storage.getItem("cyNews.notificationState")).notifiedIds;
  assert.deepEqual(ids, ["same"]);
}

async function testWatermarkPreventsEvictedIdRedelivery() {
  const storage = new MemoryStorage();
  const notification = makeNotification();
  const articleA = item("A", "2026-08-20T00:00:00Z", "考試");
  const bulk = Array.from({ length: 501 }, (_, i) => item(
    "bulk-" + i,
    new Date(Date.parse("2026-08-21T00:00:00Z") + i * 1000).toISOString(),
    "考試",
  ));
  const appRun = await createApp({
    storage,
    responses: [response(dataOf([])), response(dataOf([articleA]))],
    notification,
  });
  addSubscription(appRun.app, appRun.document, "考試");
  await appRun.app.fetchData();
  assert.equal(notification.calls.length, 1);

  appRun.queue.push(response(dataOf(bulk)));
  await appRun.app.fetchData();
  const afterBulk = JSON.parse(storage.getItem("cyNews.notificationState"));
  assert.equal(afterBulk.notifiedIds.length, 500);
  assert.ok(!afterBulk.notifiedIds.includes("A"), "bulk delivery must evict A from the bounded ID list");
  const watermarkAfterBulk = afterBulk.notifiedThrough;

  appRun.queue.push(response(dataOf([articleA])));
  await appRun.app.fetchData();
  const afterReload = JSON.parse(storage.getItem("cyNews.notificationState"));
  assert.equal(notification.calls.length, 2, "evicted A must not be redelivered");
  assert.equal(afterReload.notifiedThrough, watermarkAfterBulk, "watermark must not move backwards");
}

async function testTabDoesNotResetDedupe() {
  const storage = new MemoryStorage({ "cyNews.keywords": JSON.stringify(["考試"]) });
  const notification = makeNotification();
  const future = item("tab-1", "2026-08-20T00:00:00Z", "考試");
  const appRun = await createApp({ storage, responses: [response(dataOf([future])), response(dataOf([future]))], notification });
  assert.equal(notification.calls.length, 1);
  appRun.document.elements.tabSub.emit("click");
  const afterTab = storage.getItem("cyNews.lastSeen");
  assert.equal(afterTab, null, "anonymous users stay in the announcement archive instead of opening subscriptions");
  await appRun.app.fetchData();
  assert.equal(notification.calls.length, 1, "tab switching must not reset notification dedupe");
}

async function testUiFiltersNeverNotify() {
  const storage = new MemoryStorage({ "cyNews.keywords": JSON.stringify(["考試"]) });
  const notification = makeNotification();
  const future = item("filter-1", "2026-08-20T00:00:00Z", "考試");
  const appRun = await createApp({
    storage,
    responses: [
      response(dataOf([future])),
      response({ items: [item("archive-filter", "2026-08-20T00:00:00Z", "考試歷史")] }),
    ],
    notification,
  });
  assert.equal(notification.calls.length, 1);

  appRun.document.elements.q.value = "考試";
  appRun.document.elements.q.emit("input");
  await flush();
  appRun.document.elements.schoolFilter.value = "cysh";
  appRun.document.elements.schoolFilter.emit("change");
  appRun.document.elements.catChips.emit("click", {
    target: { dataset: { cat: "一般" }, closest: () => ({ dataset: { cat: "一般" } }) },
  });
  assert.equal(notification.calls.length, 1, "search and filters must never notify");
}

async function testLegacyMigration() {
  const legacyKeywords = JSON.stringify(["考試", "社團"]);
  const storage = new MemoryStorage({
    "cyNews.keywords": legacyKeywords,
    "cyNews.lastSeen": "2026-08-18T00:00:00Z",
  });
  const { api } = loadStateApi(storage);
  const state = api.load({ storage, now: new FixedDate(), idFactory: (() => {
    let n = 0; return () => "legacy-" + (++n);
  })() });
  assert.equal(state.version, 3);
  assert.deepEqual(Array.from(state.subscriptions, (s) => s.keyword), ["考試", "社團"]);
  assert.ok(state.subscriptions.every((s) => s.createdAt === "2026-08-19T00:00:00.000Z"));
  assert.equal(state.notifiedThrough, "2026-08-19T00:00:00.000Z");
  assert.equal(storage.getItem("cyNews.keywords"), legacyKeywords);
  assert.equal(storage.getItem("cyNews.lastSeen"), "2026-08-18T00:00:00Z");
  api.removeSubscription(state, state.subscriptions[0].id);
  api.save(state, storage);
  const reloaded = api.load({ storage });
  assert.deepEqual(Array.from(reloaded.subscriptions, (s) => s.keyword), ["社團"],
    "legacy keywords must not recreate deleted V2 subscriptions");
}

function testV2MigrationPreservesIds() {
  const v2 = {
    version: 2,
    subscriptions: [{ id: "sub-existing", keyword: "考試", createdAt: "2026-08-18T00:00:00Z" }],
    notifiedIds: ["already-sent"],
  };
  const storage = new MemoryStorage({
    "cyNews.notificationState": JSON.stringify(v2),
    "cyNews.keywords": JSON.stringify(["社團"]),
  });
  const { api } = loadStateApi(storage);
  const state = api.load({ storage, now: new FixedDate() });
  assert.equal(state.version, 3);
  assert.deepEqual(Array.from(state.notifiedIds), ["already-sent"]);
  assert.equal(state.notifiedThrough, "2026-08-19T00:00:00.000Z");
  assert.deepEqual(Array.from(state.subscriptions, (s) => s.keyword), ["考試"],
    "V2 subscriptions remain authoritative over legacy keywords");
}

function testNewSubscriptionKeepsCreatedAtBaseline() {
  const storage = new MemoryStorage();
  const { api } = loadStateApi(storage);
  const state = {
    version: 3,
    subscriptions: [],
    notifiedIds: [],
    notifiedThrough: "2026-08-19T00:00:00Z",
  };
  api.addSubscription(state, "考試", {
    now: new FixedDate("2026-08-21T00:00:00Z"),
    idFactory: () => "new-sub",
  });
  const candidates = api.findCandidates([
    item("before-sub", "2026-08-20T00:00:00Z", "考試"),
    item("after-sub", "2026-08-22T00:00:00Z", "考試"),
  ], state);
  assert.deepEqual(Array.from(candidates, (it) => it.id), ["after-sub"],
    "a new subscription must use its later createdAt baseline, not revive history");
}

function testNotifiedIdsCap() {
  const storage = new MemoryStorage();
  const { api } = loadStateApi(storage);
  const state = api.load({ storage, idFactory: () => "one" });
  api.markNotified(state, Array.from({ length: 501 }, (_, i) => "id-" + i), storage);
  assert.equal(state.notifiedIds.length, 500);
  assert.equal(state.notifiedIds[0], "id-1");
  assert.equal(state.notifiedIds[499], "id-500");
}

async function testCacheDoesNotNotify() {
  const storage = new MemoryStorage({ "cyNews.keywords": JSON.stringify(["考試"]) });
  const future = item("cached", "2026-08-20T00:00:00Z", "考試");
  const cachedNotification = makeNotification();
  const cached = await createApp({
    storage,
    responses: [response(dataOf([future]), "cache")],
    notification: cachedNotification,
    controller: {},
  });
  assert.equal(cachedNotification.calls.length, 0, "cache/offline data must not notify");
}

async function testPermissionFailureDoesNotPersist() {
  const storage = new MemoryStorage({ "cyNews.keywords": JSON.stringify(["考試"]) });
  const notification = makeNotification({ throwOnCreate: true });
  await createApp({
    storage,
    responses: [response(dataOf([item("fail", "2026-08-20T00:00:00Z", "考試")]), "network")],
    notification,
  });
  const state = JSON.parse(storage.getItem("cyNews.notificationState"));
  assert.deepEqual(state.notifiedIds, []);
  assert.equal(state.notifiedThrough, "2026-08-19T00:00:00.000Z",
    "a failed Notification must not advance the watermark");
}

async function testTopicFirstSearchExcludesBodyOnlyMatches() {
  const dorm = Object.assign(item("dorm", "2026-08-20T00:00:00Z", "學生宿舍申請作業"), { summary: "欲申請住宿者請完成登記。" });
  const admission = Object.assign(item("admission", "2026-08-21T00:00:00Z", "大學申請入學說明"), { summary: "新生住宿與宿舍資訊另行公告。" });
  const appRun = await createApp({ storage: new MemoryStorage(), responses: [response(dataOf([admission, dorm]))], notification: makeNotification() });
  appRun.document.elements.q.value = "宿舍申請";
  appRun.document.elements.q.emit("input");
  await new Promise((resolve) => setTimeout(resolve, 250));
  assert.match(appRun.document.elements.list.innerHTML, /學生宿舍申請作業/, "a title-level dormitory match remains visible");
  assert.doesNotMatch(appRun.document.elements.list.innerHTML, /大學申請入學說明/, "a body-only dormitory mention cannot pollute the result");
}

async function testSchoolScopedDataLoading() {
  const storage = new MemoryStorage({ "cyNews.school.v1": "cysh" });
  const manifest = {
    generated_at: "2026-08-19T01:00:00Z",
    categories: ["一般"],
    category_slugs: { "一般": "general" },
    schools: [
      { id: "cysh", short: "嘉中", current: "data/schools/cysh/current.json" },
      { id: "cygsh", short: "嘉女", current: "data/schools/cygsh/current.json" },
      { id: "pksh", short: "北港高中", current: "data/schools/pksh/current.json" },
    ],
  };
  const shard = {
    generated_at: manifest.generated_at,
    school: manifest.schools[0],
    items: [item("cysh-only", "2026-08-20T00:00:00Z", "嘉中公告")],
  };
  const run = await createApp({
    storage,
    responses: [response(manifest), response(shard)],
    notification: makeNotification({ permission: "default" }),
  });
  assert.match(run.fetchRequests[0].url, /data\/schools\/manifest\.json/);
  assert.match(run.fetchRequests[1].url, /data\/schools\/cysh\/current\.json/);
  assert.equal(run.app.getState().data.items[0].id, "cysh-only");
  assert.equal(run.app.getState().data.schools.length, 1, "guests only see 嘉中; other schools are for co-admins and owners");
  assert.equal(run.document.elements.schoolFilter.value, "cysh");
  assert.match(run.document.elements.schoolFilter.innerHTML, /<option value="all">所有學校<\/option>/);
  assert.match(run.document.elements.schoolFilter.innerHTML, /<option value="cysh">嘉中<\/option>/);
  assert.doesNotMatch(run.document.elements.schoolFilter.innerHTML, /cygsh|嘉女/);
  assert.doesNotMatch(run.document.elements.schoolFilter.innerHTML, /pksh|北港高中/);

  run.queue.push(response({ items: [] }));
  run.app.ensureArchive();
  await flush();
  assert.match(run.fetchRequests.at(-1).url, /data\/schools\/cysh\/archive\.json/);
}

async function testSchoolSelectionFallbackAndPersistence() {
  const storage = new MemoryStorage();
  storage.setItem("cyNews.adminView.v1", "1"); // 以前聯席管理員看得到其他學校；2026-12-23 起畫面只做嘉中
  const combined = dataOf([item("cysh-1", "2026-08-20T00:00:00Z", "嘉中公告")]);
  combined.schools = [{ id: "cysh", short: "嘉中" }, { id: "cygsh", short: "嘉女" }];
  const run = await createApp({ storage, responses: [response(combined)], notification: makeNotification() });
  assert.doesNotMatch(run.document.elements.schoolFilter.innerHTML, /cygsh|嘉女/, "an old co-admin flag does not bring other schools back");
  run.queue.push(new Error("manifest unavailable"), response(combined));
  run.document.elements.schoolFilter.value = "cysh";
  run.document.elements.schoolFilter.emit("change");
  await flush();
  assert.equal(storage.getItem("cyNews.school.v1"), "cysh", "school selection persists in localStorage");
  assert.equal(run.app.getState().school, "cysh");
  assert.match(run.fetchRequests.at(-2).url, /data\/schools\/manifest\.json/);
  assert.match(run.fetchRequests.at(-1).url, /data\/announcements\.json/,
    "a failed shard manifest must safely fall back to the combined snapshot");
  assert.equal(run.app.getState().data.items[0].id, "cysh-1");
}

async function testRefreshStatusContract() {
  const current = await createApp({
    storage: new MemoryStorage(),
    responses: [response(dataOf([])), response(dataOf([]))],
    notification: makeNotification(),
  });
  current.document.elements.btnRefresh.emit("click");
  assert.equal(current.document.elements.btnRefresh.disabled, true, "refresh disables repeated taps immediately");
  assert.equal(current.document.elements.refreshState.textContent, "正在取得雲端已發布資料…");
  await flush();
  assert.equal(current.document.elements.btnRefresh.disabled, false);
  assert.equal(current.document.elements.refreshState.textContent, "同步完成；雲端尚未發布新版本",
    "same generated_at is described as no newly published cloud version, not a server scrape");

  const cached = await createApp({
    storage: new MemoryStorage(),
    responses: [response(dataOf([])), response(dataOf([]), "cache")],
    notification: makeNotification(),
    controller: {},
  });
  cached.document.elements.btnRefresh.emit("click");
  await flush();
  assert.equal(cached.document.elements.refreshState.textContent, "目前顯示離線快取，未取得雲端新資料");

  const failed = await createApp({
    storage: new MemoryStorage(), responses: [response(dataOf([])), new Error("offline")], notification: makeNotification(),
  });
  failed.document.elements.btnRefresh.emit("click");
  await flush();
  assert.equal(failed.document.elements.refreshState.textContent, "無法取得雲端資料，已保留目前畫面");
  assert.ok(failed.app.getState().data, "failed refresh preserves the current dataset");
}

async function testPersonalizedStrongMatchAndReasons() {
  const storage = new MemoryStorage();
  const notification = makeNotification();
  const appRun = await createApp({ storage, responses: [response(dataOf([]))], notification });
  const state = appRun.app.getState();
  state.profile = { schema_version: 1, school_id: "cysh", grade_level: 1, class_name: "109", interests: [], tracked_categories: [], tracked_keywords: [] };
  state.personalizedNotifications = true;
  appRun.app.getNotificationState().personalizedThrough = "2026-08-19T00:00:00Z";
  appRun.queue.push(response(dataOf([item("personal-strong", "2026-08-20T00:00:00Z", "高一 109班 物理競賽")])));
  await appRun.app.fetchData();
  assert.equal(notification.calls.length, 1);
  assert.match(notification.calls[0].options.body, /與你相關/);
  const stateOnDisk = JSON.parse(storage.getItem("cyNews.notificationState"));
  assert.equal(stateOnDisk.personalizedThrough, "2026-08-20T00:00:00Z");
}

async function testPersonalizedDifferentSchoolAndClass() {
  const storage = new MemoryStorage();
  const notification = makeNotification();
  const appRun = await createApp({ storage, responses: [response(dataOf([]))], notification });
  const state = appRun.app.getState();
  state.profile = { schema_version: 1, school_id: "cysh", grade_level: 1, class_name: "109", interests: [], tracked_categories: [], tracked_keywords: [] };
  state.personalizedNotifications = true;
  appRun.app.getNotificationState().personalizedThrough = "2026-08-19T00:00:00Z";
  appRun.queue.push(response(dataOf([Object.assign(item("personal-other-school", "2026-08-20T00:00:00Z", "高一 109班 物理競賽"), { school: "cygsh", school_name: "嘉女" })])));
  await appRun.app.fetchData();
  assert.equal(notification.calls.length, 0, "different school must not qualify");

  const second = await createApp({ storage: new MemoryStorage(), responses: [response(dataOf([]))], notification: makeNotification() });
  const secondState = second.app.getState();
  secondState.profile = state.profile;
  secondState.personalizedNotifications = true;
  second.app.getNotificationState().personalizedThrough = "2026-08-19T00:00:00Z";
  second.queue.push(response(dataOf([item("personal-class", "2026-08-20T00:00:00Z", "校內活動 109班")])));
  await second.app.fetchData();
  assert.equal(second.window.Notification.calls.length, 1, "explicit class must qualify");
}

async function testPersonalizedBaselineAndDedup() {
  const storage = new MemoryStorage({ "cyNews.keywords": JSON.stringify(["物理競賽"]) });
  const notification = makeNotification();
  const appRun = await createApp({ storage, responses: [response(dataOf([]))], notification });
  const state = appRun.app.getState();
  state.profile = { schema_version: 1, school_id: "cysh", grade_level: 1, class_name: "", interests: [], tracked_categories: [], tracked_keywords: [] };
  state.personalizedNotifications = true;
  appRun.app.getNotificationState().personalizedThrough = "2026-08-19T00:00:00Z";
  appRun.queue.push(response(dataOf([
    item("personal-dedup", "2026-08-20T00:00:00Z", "高一物理競賽報名"),
  ])));
  await appRun.app.fetchData();
  assert.equal(notification.calls.length, 1, "keyword + profile must produce one delivery");
  const ids = JSON.parse(storage.getItem("cyNews.notificationState")).notifiedIds;
  assert.deepEqual(ids, ["personal-dedup"]);

  const old = item("personal-old", "2026-08-18T00:00:00Z", "高二物理競賽");
  const noFloodNotification = makeNotification();
  const noFlood = await createApp({ storage: new MemoryStorage(), responses: [response(dataOf([old]))], notification: noFloodNotification });
  const noFloodState = noFlood.app.getState();
  noFloodState.profile = { schema_version: 1, school_id: "cysh", grade_level: 2, class_name: "", interests: [], tracked_categories: [], tracked_keywords: [] };
  noFloodState.personalizedNotifications = true;
  noFlood.app.getNotificationState().personalizedThrough = "2026-08-20T00:00:00Z";
  noFlood.queue.push(response(dataOf([old])));
  await noFlood.app.fetchData();
  assert.equal(noFloodNotification.calls.length, 0, "profile enable/change must not flood history");
}

function testServiceWorkerContract() {
  assert.match(appSource, /isExplicitlyImportant/);
  assert.match(appSource, /data-read-id/);
  assert.match(appSource, /read\.upsert/);
  assert.match(appSource, /it\.date is publication date/);
  assert.match(swSource, /cy-news-v234/);
  assert.match(swSource, /addEventListener\("push"/);
  assert.match(swSource, /showNotification/);
  assert.match(swSource, /addEventListener\("notificationclick"/);
  assert.match(swSource, /safeNotificationTarget/);
  assert.match(swSource, /existing\.navigate\(target\)/, "an existing PWA window navigates to the notification target before focus");
  assert.match(swSource, /target\.origin === scope\.origin/, "notification targets stay on the current deployment origin");
  assert.match(swSource, /target\.pathname\.indexOf\(scope\.pathname\) === 0/, "notification targets stay inside the current PWA scope");
  assert.match(swSource, /Never cache auth callback URLs/);
  assert.match(swSource, /\.\/profile\.js/);
  assert.match(swSource, /\.\/relevance\.js/);
  assert.doesNotMatch(swSource, /cy-news-v19"/);
  assert.match(swSource, /\.\/notification-state\.js/);
  assert.match(swSource, /\.\/calendar-state\.js/);
  assert.match(swSource, /\.\/supabase-sync\.js/);
  assert.match(swSource, /\.\/account-auth\.js/);
  assert.match(swSource, /\.\/account-sync\.js/);
  assert.match(swSource, /\.\/task-state\.js/);
  assert.match(swSource, /\.\/today\.js/);
  const shellList = swSource.slice(swSource.indexOf("var SHELL"), swSource.indexOf("self.addEventListener(\"install\""));
  assert.doesNotMatch(shellList, /\.\/data\//, "big data files (timetables, calendar events) are cached on first use, not precached at install");
  assert.match(swSource, /url\.pathname\.indexOf\("\/data\/"\) !== -1/, "data files are cached the first time they are fetched");
  assert.match(swSource, /\.\/announcement-validity-reviewed\.js\?v=52/, "PWA caches reviewed validity records");
  assert.match(swSource, /\.\/announcement-validity\.js\?v=53/, "PWA caches the validity module with the same shell revision");
  assert.match(swSource, /searchParams\.has\("code"\)/);
  assert.match(swSource, /searchParams\.has\("access_token"\)/);
  assert.match(swSource, /searchParams\.has\("refresh_token"\)/);
  assert.match(swSource, /url\.origin !== location\.origin/);
  assert.match(swSource, /Never cache auth callback URLs or token-bearing query strings/);
  assert.match(swSource, /X-CyNews-Data-Source/);
  assert.match(swSource, /markDataSource\(res, "network"\)/);
  assert.match(swSource, /markDataSource\(hit, "cache"\)/);
}


async function testSlimFirstLoad() {
  /* First load reads the small latest snapshot, then upgrades to the full file in the background. */
  /* more than one page (200) of items, so showing the snapshot's end is not what triggers the full load */
  const recent = Array.from({ length: 250 }, (_, i) => item("new-" + i, "2026-08-20T00:00:00Z", "最新公告" + i));
  const slimDoc = Object.assign(dataOf(recent), { partial: true, total_items: 251 });
  const full = dataOf(recent.concat([item("old-1", "2026-01-20T00:00:00Z", "較舊公告")]));
  const run = await createApp({ storage: new MemoryStorage(), responses: [response(slimDoc), response(full)], notification: makeNotification(), slim: true });
  assert.match(run.fetchRequests[0].url, /data\/announcements-latest\.json/, "first request is the slim snapshot");
  assert.equal(run.app.getState().partial, true);
  assert.equal(run.app.getState().data.items.length, 250);
  assert.match(run.document.elements.countLine.textContent, /完整資料載入中/);
  await run.app.loadFullData();
  assert.match(run.fetchRequests[1].url, /data\/announcements\.json/, "then the full file");
  assert.equal(run.app.getState().partial, false);
  assert.equal(run.app.getState().data.items.length, 251);
  await run.app.loadFullData();
  assert.equal(run.fetchRequests.length, 2, "the full file is only fetched once");

  /* The snapshot does not exist yet (before the first scraper run): fall back to the full file. */
  const notFound = { ok: false, status: 404, json: () => Promise.resolve({}), headers: { get: () => null } };
  const fallback = await createApp({ storage: new MemoryStorage(), responses: [notFound, response(full)], notification: makeNotification(), slim: true });
  assert.match(fallback.fetchRequests[0].url, /announcements-latest\.json/);
  assert.match(fallback.fetchRequests[1].url, /data\/announcements\.json/);
  assert.equal(fallback.app.getState().partial, false);
  assert.equal(fallback.app.getState().data.items.length, 251);

  /* Searching needs every announcement: the full file starts loading as soon as a query is typed. */
  const searching = await createApp({ storage: new MemoryStorage(), responses: [response(slimDoc), response(full)], notification: makeNotification(), slim: true });
  searching.document.elements.q.value = "較舊";
  searching.document.elements.q.emit("input");
  await flush();
  await new Promise((resolve) => setTimeout(resolve, 400));
  assert.ok(searching.fetchRequests.some((req) => /data\/announcements\.json/.test(req.url)), "a search triggers the full load");
}

async function testSchoolSwitchReloadsFullData() {
  /* 完整檔載完後換學校（登入後切到自己的學校也走這條路）：新學校先畫精簡快照，之後要重新下載它的完整檔。
     以前會沿用上一份資料早已完成的下載，完整資料永遠不來；問校務因此不停重試，分頁記憶體一路漲到當掉。 */
  const recent = Array.from({ length: 250 }, (_, i) => item("new-" + i, "2026-08-20T00:00:00Z", "最新公告" + i));
  const slimDoc = Object.assign(dataOf(recent), { partial: true, total_items: 251 });
  const full = dataOf(recent.concat([item("old-1", "2026-01-20T00:00:00Z", "較舊公告")]));
  const run = await createApp({ storage: new MemoryStorage(), responses: [response(slimDoc), response(full)], notification: makeNotification(), slim: true });
  await run.app.loadFullData();
  assert.equal(run.app.getState().partial, false);

  const manifest = {
    generated_at: "2026-08-19T01:00:00Z",
    categories: ["一般"],
    category_slugs: { "一般": "general" },
    schools: [{ id: "cysh", short: "嘉中", current: "data/schools/cysh/current.json" }],
  };
  /* more than one page again, so reaching the end of the list is not what starts the download */
  const shardSlim = Object.assign(dataOf(recent), { school: manifest.schools[0], partial: true });
  const shardFull = Object.assign(dataOf(recent.concat([item("cysh-old", "2026-01-21T00:00:00Z", "嘉中較舊公告")])), { school: manifest.schools[0] });
  run.queue.push(response(manifest), response(shardSlim));
  run.document.elements.schoolFilter.value = "cysh";
  run.document.elements.schoolFilter.emit("change");
  await flush();
  await flush();
  assert.match(run.fetchRequests.at(-1).url, /data\/schools\/cysh\/latest\.json/, "the new school starts from its snapshot");
  assert.equal(run.app.getState().dataSchool, "cysh");
  assert.equal(run.app.getState().partial, true);

  run.queue.push(response(manifest), response(shardFull));
  await run.app.loadFullData();
  assert.match(run.fetchRequests.at(-1).url, /data\/schools\/cysh\/current\.json/, "the new school's full file is downloaded, not the old finished one reused");
  assert.equal(run.app.getState().partial, false);
  assert.ok(run.app.getState().data.items.some((row) => row.id === "cysh-old"));
}

(async function () {
  await testSlimFirstLoad();
  await testSchoolSwitchReloadsFullData();
  await testRepeatedAppOpens();
  await testRepeatedRefreshAndRender();
  await testRefreshStatusContract();
  await testArchiveDoesNotNotify();
  await testMobileUsesServiceWorkerNotification();
  await testTopicFirstSearchExcludesBodyOnlyMatches();
  await testSchoolScopedDataLoading();
  await testSchoolSelectionFallbackAndPersistence();
  await testSubscriptionBaselineAndLaterMatch();
  await testTwoKeywordsOneNotificationAndReadSeparate();
  await testWatermarkPreventsEvictedIdRedelivery();
  await testTabDoesNotResetDedupe();
  await testUiFiltersNeverNotify();
  await testLegacyMigration();
  testV2MigrationPreservesIds();
  testNewSubscriptionKeepsCreatedAtBaseline();
  testNotifiedIdsCap();
  await testCacheDoesNotNotify();
  await testPermissionFailureDoesNotPersist();
  await testPersonalizedStrongMatchAndReasons();
  await testPersonalizedDifferentSchoolAndClass();
  await testPersonalizedBaselineAndDedup();
  testServiceWorkerContract();
  console.log("PWA Notification V3 tests passed (11 acceptance areas + guards)");
})().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});

