"use strict";
/* 開站先畫上次的畫面（2026-12-23）。最重要的事：這份只給同一個帳號看，
   登出、換帳號、登入過期、壞掉或太舊都要清掉，而且不存 Email、登入代碼、公告內文。 */
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const read = (name) => fs.readFileSync(path.join(__dirname, "..", "docs", name), "utf8");
globalThis.CyNewsTodayView = require("../docs/today-view.js");
const Session = require("../docs/session-shell.js");

const A = "11111111-1111-4111-8111-111111111111", B = "22222222-2222-4222-8222-222222222222";
const TOKEN = "sb-abcdefghijklmnop-auth-token";
function storage(seed) {
  const map = new Map(Object.entries(seed || {}));
  return { getItem: (k) => (map.has(k) ? map.get(k) : null), setItem: (k, v) => { map.set(k, String(v)); }, removeItem: (k) => { map.delete(k); },
    key: (i) => [...map.keys()][i] ?? null, get length() { return map.size; }, dump: () => JSON.stringify([...map]) };
}
const signedIn = (uid) => ({ [TOKEN]: JSON.stringify({ access_token: "SECRET-ACCESS", refresh_token: "SECRET-REFRESH", user: { id: uid, email: "someone@example.test" } }) });
const screen = (uid) => ({
  uid, nickname: "範例同學", grade: 2, class_name: "203", email: "someone@example.test",
  access: { status: "approved", is_admin: false, service_level: "full", email: "someone@example.test" },
  capabilities: { member_content: true, assistant: false, timetable: true, calendar: true, notifications: true },
  home: { deadlinesMine: true,
    news: [{ id: "cysh-1", title: "校慶停課一天", category: "一般", date: "2026-12-20", url: "https://www.cysh.cy.edu.tw/1", unread: true, summary: "內文不能存", snippet: "內文不能存" }],
    deadlines: [{ id: "cysh-2", title: "報名截止", category: "競賽", date: "2026-12-20", due: "2026-12-24", url: "https://www.cysh.cy.edu.tw/2" }],
    events: [{ title: "期末考", start_date: "2027-01-18", end_date: "2027-01-20", description: "不用存" }] },
  timetable: { academic_year: 115, semester: 1, slots: [{ weekday: "星期三", period: 3, start: "1000", end: "1050", subject: "英文", teacher: "不用存" }] },
  tasks: [{ id: "t1", title: "交國文報告", due_date: "2026-12-24", notes: "備註不用存" }],
});

/* 存得進去，也只留畫面要用的欄位 */
{
  const box = storage(signedIn(A));
  assert.equal(Session.save(box, screen(A)), true);
  const saved = box.getItem(Session.KEY);
  assert.doesNotMatch(saved, /example\.test|SECRET|內文不能存|不用存/, "no email, tokens, article text or notes");
  const back = Session.read(box);
  assert.equal(back.nickname, "範例同學"); assert.equal(back.class_name, "203");
  assert.equal(back.home.news[0].title, "校慶停課一天"); assert.equal(back.tasks[0].title, "交國文報告");
  assert.equal(back.timetable.slots[0].subject, "英文"); assert.equal(back.capabilities.calendar, true); assert.equal(back.capabilities.assistant, false);
  assert.equal(Session.start(box, "").who, "member");
}

/* 別人登入、沒有登入紀錄：不能用，而且順手丟掉 */
for (const [why, seed] of [["another account is signed in", signedIn(B)], ["nobody is signed in", {}], ["the login record is broken", { [TOKEN]: "{oops" }], ["the login record has no refresh token", { [TOKEN]: JSON.stringify({ user: { id: A } }) }]]) {
  const box = storage(signedIn(A));
  Session.save(box, screen(A));
  const next = storage(Object.assign({}, seed, { [Session.KEY]: box.getItem(Session.KEY) }));
  assert.equal(Session.read(next), null, why);
  assert.equal(next.getItem(Session.KEY), null, why + ": the old screen is removed");
  assert.doesNotMatch(next.dump(), /範例同學|交國文報告/, why + ": nothing personal is left");
}
/* 太舊、壞掉、時間在未來 */
for (const change of [(s) => { s.saved_at = Date.now() - 46 * 864e5; }, (s) => { s.saved_at = Date.now() + 3 * 864e5; }, (s) => { s.version = 99; }, (s) => { delete s.access; }]) {
  const box = storage(signedIn(A)); Session.save(box, screen(A));
  const saved = JSON.parse(box.getItem(Session.KEY)); change(saved); box.setItem(Session.KEY, JSON.stringify(saved));
  assert.equal(Session.read(box), null); assert.equal(box.getItem(Session.KEY), null);
}
/* 登出 */
{
  const box = storage(signedIn(A)); Session.save(box, screen(A)); Session.clear(box);
  assert.equal(box.getItem(Session.KEY), null);
}
/* 等待核准的帳號沒有自己的課表和待辦 */
{
  const box = storage(signedIn(A)), waiting = screen(A); waiting.access.status = "pending";
  Session.save(box, waiting);
  const back = Session.read(box);
  assert.equal(back.timetable, null); assert.deepEqual(back.tasks, []); assert.deepEqual(back.home.news, []);
  assert.equal(Session.start(box, "").who, "pending");
}
/* 訪客那份沒有個人資料 */
{
  const box = storage();
  Session.savePublic(box, Object.assign({ nickname: "範例同學", tasks: screen(A).tasks }, screen(A).home, { capabilities: { calendar: true } }));
  assert.doesNotMatch(box.dump(), /範例同學|交國文報告|內文不能存/);
  const back = Session.readPublic(box);
  assert.equal(back.news[0].unread, false); assert.equal(back.deadlinesMine, false); assert.equal(back.capabilities.calendar, true);
}
/* 有登入紀錄但還沒有上次的畫面、或剛從 Google 登入回來：說正在確認，不先畫成訪客 */
assert.equal(Session.start(storage(signedIn(A)), "").who, "checking");
assert.equal(Session.start(storage(), "https://x.test/?code=abc").who, "checking");
assert.equal(Session.start(storage(), "https://x.test/").who, "guest");
/* 瀏覽器不給存（無痕、關掉網站資料）也不能壞 */
{
  const blocked = { getItem() { throw new Error("blocked"); }, setItem() { throw new Error("full"); }, removeItem() { throw new Error("blocked"); }, key() { throw new Error("blocked"); }, length: 1 };
  assert.equal(Session.save(blocked, screen(A)), false); assert.equal(Session.read(blocked), null); assert.equal(Session.start(blocked, "").who, "guest"); Session.clear(blocked);
}

/* 主程式之前就把畫面畫好；標題裡的符號不會變成網頁程式 */
{
  const nodes = {}, attrs = {};
  const doc = { getElementById: (id) => nodes[id] || (nodes[id] = { hidden: true, innerHTML: "", textContent: "" }), documentElement: { setAttribute: (k, v) => { attrs[k] = v; } } };
  const box = storage(signedIn(A)), mine = screen(A); mine.tasks[0].title = "<img src=x onerror=alert(1)>";
  Session.save(box, mine);
  Session.paint(doc, box, "", new Date("2026-12-23T10:20:00+08:00"));
  assert.equal(attrs["data-who"], "member");
  assert.match(nodes.homeHero.innerHTML, /英文/); assert.match(nodes.homeNews.innerHTML, /校慶停課一天/);
  assert.equal(nodes.tasksBox.hidden, false); assert.equal(nodes.tabCalendar.hidden, false); assert.equal(nodes.tabAssistant.hidden, true);
  assert.equal(nodes.appLoading.hidden, true);
  assert.doesNotMatch(nodes.taskOpenList.innerHTML, /<img/); assert.match(nodes.taskOpenList.innerHTML, /&lt;img/);
}

/* 接線：主程式一定會清 */
{
  const app = read("app.js"), index = read("index.html"), sw = read("sw.js");
  assert.match(app, /function forgetLastScreen\(\) \{\s*if \(Session\) Session\.clear\(localStorage\);/);
  assert.match(app, /function clearAccountOwnedView\(\) \{\s*forgetLastScreen\(\);/, "every path that drops account data drops the saved screen");
  const restore = app.slice(app.indexOf("function restoreAnonymous(notice) {"));
  assert.match(restore.slice(0, 300), /forgetLastScreen\(\);/, "signing out drops the saved screen first");
  assert.match(restore.slice(0, 1300), /resetAssistantChat\(true\)/, "the next person does not see the last conversation");
  assert.match(app, /if \(loginRejected\(error\)\) \{\s*restoreAnonymous\("登入過期了，請重新登入。"\);/, "an expired login clears the screen");
  assert.match(app, /if \(!ready \|\| state\.provisional \|\| !state\.accountUser \|\| !state\.accountAccess\) return;/, "an unverified screen is never saved again");
  const paint = index.search(/CyNewsSession\.paint\(/), main = index.indexOf('src="app.js');
  assert.ok(paint > 0 && paint < main, "painted before the main program");
  assert.ok(index.indexOf('src="today-view.js') < index.indexOf('src="session-shell.js') && index.indexOf('src="session-shell.js') < paint);
  assert.match(sw, /"\.\/today-view\.js\?v=\d+", "\.\/session-shell\.js\?v=\d+"/, "cached with the app shell");
  assert.match(read("legal.html"), /上次的「今天」頁存一份在你這台裝置[\s\S]*登出、換帳號、刪除已同步資料或登入過期時會整份刪掉/, "the privacy page says so");
}
console.log("SESSION_SHELL_PASS");
