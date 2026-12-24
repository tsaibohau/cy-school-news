"use strict";
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const root = path.join(__dirname, "..");
const index = fs.readFileSync(path.join(root, "docs", "index.html"), "utf8");
const style = fs.readFileSync(path.join(root, "docs", "style.css"), "utf8");
const app = fs.readFileSync(path.join(root, "docs", "app.js"), "utf8");

assert.match(index, /立即檢查更新/, "refresh control uses truthful wording across staging and production");
assert.match(index, /id="refreshState"[^>]*role="status"[^>]*aria-live="polite"/, "refresh progress is announced accessibly");
assert.match(app, /正在取得雲端已發布資料/);
assert.match(app, /同步完成；雲端尚未發布新版本/);
assert.match(app, /目前顯示離線快取，未取得雲端新資料/);
assert.match(style, /--sans: -apple-system, BlinkMacSystemFont, "PingFang TC"/, "one readable system font family is used across the interface");
const cyshColor = style.match(/--cysh:\s*([^;]+);/);
const cygshColor = style.match(/--cygsh:\s*([^;]+);/);
assert.ok(cyshColor && cygshColor && cyshColor[1] !== cygshColor[1], "the two schools use distinct calendar colors");
/* 2026-12-23：畫面上只有嘉中，行事曆改用「哪一種事」分記號，而且形狀也不同，不只靠顏色 */
for (const kind of ["exam", "off", "mine", "due"]) assert.match(style, new RegExp("\\.mark\\.is-" + kind + " \\{[^}]*(?:border-radius|box-shadow)"), kind + " has its own shape");
assert.match(index, /class="calendar-legend"[\s\S]*考試[\s\S]*放假[\s\S]*學校活動[\s\S]*公告截止[\s\S]*我的/, "the calendar explains its marks");
assert.doesNotMatch(index, /<option value="(?:cysh|cygsh|fjsh|pksh|ccjh)">/, "school options are generated from the registry, never hardcoded");
assert.match(app, /\["adminClassificationSchool", "adminArchiveSchool"\][\s\S]*CyNewsSchoolRegistry\.schools\(\)/, "admin school selectors come from the registry");
assert.match(index, /<footer class="foot">[\s\S]*<a href="schools\.html">使用說明與嘉中官網<\/a>/, "the footer links to the help page");
assert.match(index, /<footer class="foot">[\s\S]*非學校官方網站/, "every page says this is not the school's own site");
assert.doesNotMatch(index.slice(index.indexOf('<footer class="foot">')), /cy\.edu\.tw|ylc\.edu\.tw|cyc\.edu\.tw/, "no per-school links crowd the footer");
assert.match(app, /HIDDEN_SCHOOL_IDS\s*=\s*SCHOOL_REGISTRY && SCHOOL_REGISTRY\.hiddenIds/, "hidden schools come from the registry, not hardcoded ids");
assert.match(app, /HIDDEN_SCHOOL_NAMES\s*=\s*SCHOOL_REGISTRY && SCHOOL_REGISTRY\.hiddenNames/, "hidden display names come from the registry");
assert.match(app, /row\.date_status === "unverified" \|\| row\.date_source === "legacy_unverified"\) return false/, "unverified legacy dates are never shown");
assert.doesNotMatch(app, /fjsh: true|pksh: true/, "no hardcoded hidden-school list");
assert.match(app, /function cardHTML\(it, showDate\) \{[\s\S]*if \(!visibleSchool\(it\)\) return "";/, "card rendering fails closed for disabled sources");
assert.match(index, /<h1>校訊<\/h1>/, "the masthead uses the short service name");
assert.match(index, /<span class="mast-sub">嘉義高中公告，非學校官方網站<\/span>/, "the subtitle names 嘉義高中 and says this is not the official site");
assert.doesNotMatch(index, /嘉中・嘉女公告彙整/, "the retired two-school subtitle is gone");
assert.doesNotMatch(index, /嘉雲校訊|從三校公告中/, "retired cross-county and three-school copy is removed");
assert.match(index, /legal\.html\?v=20260925/, "the legal notice link bypasses stale installed-shell entries");

{
  const vm = require("vm");
  // 用一份假的登錄表（含一所隱藏學校）驗證篩選規則完全由登錄表決定
  const Registry = require("../docs/school-registry.js");
  const fakeRegistry = Object.assign({}, Registry, {
    hiddenIds: () => ({ xxsh: true }),
    hiddenNames: () => ["停用測試高中", "停用高中"],
  });
  const context = vm.createContext({ window: { CyNewsSchoolRegistry: fakeRegistry } });
  const start = app.indexOf("    // 停用或隱藏的學校");
  const end = app.indexOf("    var state = {", start);
  vm.runInContext(app.slice(start, end), context);
  assert.equal(context.visibleSchool({ id: "legacy-1", school: "unknown", school_name: "停用高中" }), false,
    "a malformed legacy row cannot bypass a hidden school through its display name");
  assert.equal(context.visibleSchool({ id: "xxsh-9", school: "unknown" }), false,
    "hidden-school ids are filtered even when the id appears before school");
  assert.equal(context.visibleSchool({ id: "pksh-1", school: "pksh", school_name: "北港高中" }), false,
    "a school that is not in the registry is never shown");
  assert.equal(context.visibleSchool({ id: "cysh-3", school: "cysh", date_status: "unverified" }), false,
    "the persisted public marker also hides the item");
  assert.equal(context.visibleSchool({ id: "cysh-4", school: "cysh", date_status: "verified" }), true,
    "confirmed legacy items are shown");
  assert.equal(context.visibleSchool({ id: "cysh-2", school: "cysh", date_source: "legacy_unverified" }), false,
    "unverified legacy dates stay hidden until the official article confirms them");
  assert.equal(context.visibleSchool({ id: "legacy-2", school: "cysh", school_name: "嘉義高中" }), true,
    "an active Chiayi school remains visible");
}
assert.match(style, /#btnRefresh\.is-refreshing svg/);
assert.match(style, /@media \(prefers-reduced-motion: reduce\)/, "motion preference remains respected");
assert.match(fs.readFileSync(path.join(root, "docs", "themes.css"), "utf8"), /@media \(prefers-color-scheme: dark\)/, "the dark variant follows the phone (contrast is checked in test_themes.js)");
assert.doesNotMatch(index, /fonts\.googleapis/, "no web font to wait for");
assert.match(index, /style\.css\?v=130/);
assert.match(index, /search-taxonomy\.js\?v=56/, "search taxonomy loads before the query parser");
assert.match(index, /search-query\.js\?v=64/, "semantic search terms load before the application");
assert.match(index, /search-query\.js\?v=64[\s\S]*announcement-validity-reviewed\.js\?v=52[\s\S]*announcement-validity\.js\?v=53[\s\S]*assistant-qa\.js\?v=118/, "reviewed validity loads before answers");
const appVersion = index.match(/src="app\.js\?v=(\d+)"/);
assert.ok(appVersion, "application script has a numeric cache version");
const serviceWorker = fs.readFileSync(path.join(root, "docs", "sw.js"), "utf8");
assert.match(serviceWorker, /\/legal\\\.html\$[\s\S]*fetch\(req\)/, "the legal notice is network-first with cache fallback");
assert.ok(serviceWorker.includes("./app.js?v=" + appVersion[1] + '"'),
  "the HTML and Service Worker cache refer to the same application version");
assert.match(index, /id="appLoading"[^>]*role="status"/, "initial data loading is announced accessibly");
assert.match(style, /\.app-loading/, "initial data loading has a dedicated view");
assert.doesNotMatch(style, /--calligraphy:/, "the interface does not mix a second display font into reading UI");
assert.match(app, /finishInitialLoading/, "the loading view closes after initial data work");
assert.doesNotMatch(index, /不會猜/, "assistant copy is direct rather than defensive");
assert.match(app, /資料說明/, "assistant keeps limitations available without interrupting the answer");
assert.match(app, /官方來源（/, "assistant answers use a source panel template");
assert.match(app, /為什麼這樣回答/, "assistant evidence is available without interrupting the answer");
assert.match(app, /searchTimer = setTimeout[\s\S]*200\);/, "full-corpus ranking is debounced while the user types");
/* 2026-12-23 改版：五個分頁一直都在畫面上（手機在下方、電腦在左邊），不用先打開選單 */
assert.doesNotMatch(index, /sideMenuToggle/);
assert.match(style, /\.function-dock \{ position: fixed;[^}]*bottom: 0;/, "the bar stays at the bottom of the phone screen");
assert.match(style, /--side: 232px/, "and becomes a sidebar on a computer");
assert.match(index, /<nav id="navMenu" class="tabbar" aria-label="主要功能">/, "primary navigation is one labelled tab bar");
{
  const nav = index.slice(index.indexOf('<nav id="navMenu"'), index.indexOf("</nav>"));
  assert.ok((nav.match(/class="tab"/g) || []).length <= 6, "the tab bar stays short: at most five visible destinations plus the timetable-only fallback");
  assert.doesNotMatch(nav, /id="tabAdmin"|id="tabToday"/, "admin and today live inside pages, not the tab bar");
}
assert.match(index, /id="tabAdmin"[^>]*hidden/, "administrator tab starts hidden");
assert.match(index, /id="viewSub"[\s\S]*id="tabAdmin"[\s\S]*id="viewAdmin"/, "administrator entry lives on the personal page");
assert.match(index, /id="tabCalendar"[\s\S]*id="tabTimetable"[\s\S]*<\/nav>/, "timetable-only accounts still reach the timetable from the tab bar");
assert.match(fs.readFileSync(path.join(root, "docs", "capability-layer.js"), "utf8"), /if \(map\.tabCalendar\) setHidden\(document\.getElementById\("tabTimetable"\), true\);/, "accounts with a calendar reach the timetable inside the calendar page");
assert.match(index, /id="viewCalendar"[\s\S]*data-view-switch="timetable"/, "the calendar page has a timetable switch");
assert.match(index, /id="viewTimetable"[\s\S]*data-view-switch="calendar"/, "the timetable page switches back to the calendar");
assert.match(style, /\.badge\[hidden\] \{ display: none; \}/, "an empty notification badge never shows 0");
assert.match(style, /\.tab\[hidden\]\s*\{\s*display:\s*none;/, "hidden navigation tabs must override the tab display layout");
assert.match(index, /id="brandHome"[^>]*aria-label="校訊，回到今天"/, "the masthead always exposes a route back home");
assert.match(app, /el\.brandHome\.addEventListener\("click", function \(\) \{[\s\S]{0,120}pickTab\("home"\)/, "the masthead returns to 今天");
assert.match(index, /id="viewHome"[^>]*aria-labelledby="homeTitle"/);
assert.match(index, /<h2 id="homeTitle"/, "今天 is headed by the date");
assert.match(index, /data-home-tab="calendar"/);
assert.match(index, /id="taskComposerToggle"[^>]*aria-expanded="false"/);
assert.match(index, /id="taskForm"[^>]*hidden/);
assert.match(index, /class="set-row"/);
assert.match(style, /\.task-composer\[hidden\]/);
assert.match(index, /id="nicknameSchool"[^>]*required/, "first-login onboarding asks for the preferred school");
assert.match(index, /id="profileSchool" required/, "account settings require an explicit school");
assert.match(index, /id="assistantScope"/, "school assistant exposes an explicit cross-school search scope");
assert.match(app, /mentionedSchool\(question\)/, "a school named in the question overrides the default scope");
assert.match(app, /applyPreferredSchool\(state\.profile\.school_id/, "the account school becomes the default data shard");
assert.match(style, /\.function-dock/, "the tab bar has a dedicated responsive layout");
assert.match(fs.readFileSync(path.join(root, "docs", "today-view.js"), "utf8"), /class="day-strip"/, "今天 shows the day's lessons");
assert.match(index, /我的班級（查看課表需要）/, "profile explains when a class is needed");
assert.match(app, /data\/class-timetables\.json/, "today view loads the generated public timetable data");
assert.match(app, /officialTimetableUrl/, "timetable source links are constrained to the official school origin");
assert.match(style, /\.timetable \{ width: 100%;[^}]*table-layout: fixed;/, "the weekly timetable fits the phone width");
assert.match(index, /免登入閱讀嘉中公告/, "anonymous visitors are told 嘉中 notices can be read without signing in");
assert.match(index, /嘉中公告的內文不用登入就能看/, "anonymous visitors are told 嘉中 content is open");
assert.match(index, /id="publicAccessTitle"/, "account state has a dedicated, accessible heading");
assert.match(app, /帳號已建立，正在等待核准/, "pending accounts receive a clear status and next step");
assert.match(index, /基本資料[\s\S]*讓內容更符合我/, "profile fields are progressively disclosed into essential and optional groups");
assert.match(app, /classList\.toggle\("btn-primary", signup \|\| reset\)/, "the current authentication action has clear visual priority");

console.log("Editorial UI and honest refresh status contract tests passed");

// 帳號狀態一變，畫面要馬上跟著變：訪客、確認中、等待核准、會員。
{
  const vm = require("vm");
  const card = { hidden: false, dataset: {} };
  const el = { publicAccountEntry: card };
  for (const key of ["publicAccountLogin", "publicAccountSignUp", "publicAccountLogout", "publicAccessTitle", "publicAccessLead", "publicAccessStatus", "tabAdmin", "tabTimetable", "accountSection", "accountReapply", "accountService"]) el[key] = {};
  const state = { accountUser: { id: "user-a" }, tab: "calendar" };
  const seen = [];
  const context = vm.createContext({ el, state, document: {}, refreshGuestNotice() {}, status(text) { seen.push(text); }, renderHome() { seen.push(state.who); }, renderSideAccount() {},
    switchTab(tab) { state.tab = tab; } });
  vm.runInContext(app.slice(app.indexOf("      function setWho("), app.indexOf("      function setAccountUser")), context);
  context.showAccountShell();
  assert.equal(card.hidden, true, "members see no sign-in card and no welcome screen to wait for");
  assert.equal(state.who, "member"); assert.equal(el.accountSection.hidden, false);
  context.showAnonymousShell("登入過期了，請重新登入。");
  assert.equal(card.hidden, false); assert.equal(el.publicAccountLogin.hidden, false); assert.equal(el.tabAdmin.hidden, true);
  assert.equal(el.publicAccessStatus.textContent, "登入過期了，請重新登入。");
  assert.equal(state.tab, "home", "a members-only page does not stay on screen after signing out");
  context.showCheckingShell();
  assert.equal(card.hidden, true, "someone who is probably signed in is not shown the guest card first");
  assert.equal(state.who, "checking");
  context.showPendingAccountShell("等待核准");
  assert.equal(card.hidden, false); assert.equal(card.dataset.state, "pending");
  assert.equal(el.publicAccountLogin.hidden, true); assert.equal(el.publicAccountLogout.hidden, false);
}

// 行事曆預設只看個人設定的學校；只有使用者主動改看別校或「所有學校」才記住（之後學校變多也不混亂）。
assert.match(app, /LS_CALENDAR_SCHOOL = "cyNews\.calendarSchool\.v2"/, "old 'all schools' defaults are not carried over");
assert.match(app, /state\.calendarSchool = choice && [\s\S]*?\? choice : preferred;/, "calendar falls back to the profile school");
assert.match(app, /state\.calendarSchoolChoice = value === preferredCalendarSchool\(\) \? "" : value;/, "choosing your own school again stops overriding");
assert.match(app, /officialEvents: state\.officialEvents\.filter\(function \(ev\) \{[\s\S]*?ev\.school_id === school/, "today only lists your own school's calendar");
assert.doesNotMatch(app, /row\.event_type \|\| row\.kind/, "internal event types are never shown as labels");
console.log("Calendar school preference contract passed");
