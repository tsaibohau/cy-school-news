"use strict";
/* 「今天」頁的判斷：現在第幾節、放假、考試、寒暑假、換學期；看不出來就照實說。日期都是固定的範例。 */
const assert = require("node:assert/strict");
const V = require("../docs/today-view.js");

const slot = (weekday, period, start, end, subject) => ({ weekday, period, start, end, subject });
const table = { academic_year: 115, semester: 1, slots: [
  slot("星期三", 1, "0800", "0850", "國文"), slot("星期三", 2, "0900", "0950", "英文"), slot("星期三", 5, "1320", "1410", "體育"), slot("星期四", 1, "0800", "0850", "數學"),
] };
const at = (time, extra) => V.lesson(Object.assign({ day: "2026-12-23", time, timetable: table, events: [], hasClass: true, grade: 2 }, extra));

/* 台灣時間：不管手機在哪個時區 */
assert.deepEqual(V.clock(new Date("2026-12-22T23:30:00Z")), { day: "2026-12-23", time: "07:30" });
assert.equal(V.dateTitle("2026-12-23"), "12 月 23 日 星期三");

/* 上課、下課、午休、放學、上學前 */
assert.equal(at("07:40").state, "before");
let now = at("09:10"); assert.equal(now.state, "class"); assert.match(now.big, /英文/); assert.match(now.line, /第 2 節/);
assert.equal(at("09:00").state, "class", "a lesson starts on its first minute");
assert.notEqual(at("08:50").state, "class", "and is over when the bell rings");
assert.equal(at("12:30").state, "before"); assert.match(at("12:30").big + at("12:30").line, /體育/, "between lessons it says what comes next");
assert.equal(at("17:00").state, "after");
assert.equal(at("10:00", { day: "2026-12-26" }).state, "free", "no lessons on Saturday");

/* 放假和考試蓋過課表 */
const day = (title, start, end) => ({ title, start_date: start, end_date: end || start });
assert.equal(at("09:10", { day: "2026-12-25", events: [day("行憲紀念日放假一天", "2026-12-25")] }).state, "off");
assert.equal(at("09:10", { events: [day("高一高二期末考", "2026-12-23", "2026-12-24")] }).state, "exam");
assert.equal(at("09:10", { grade: 2, events: [day("高三期末考", "2026-12-23")] }).state, "class", "another grade's exam does not hide my lessons");
assert.equal(at("09:10", { grade: 3, events: [day("高三期末考", "2026-12-23")] }).state, "exam");

/* 寒假：結業式之後、開學之前 */
const winter = [day("第一學期結業式(休業式)", "2027-01-20"), day("第二學期開學日，正式上課", "2027-02-17")];
assert.equal(at("09:10", { day: "2027-02-03", events: winter }).state, "vacation");
assert.match(at("09:10", { day: "2027-02-03", events: winter }).line, /2\/17 開學，還有 14 天/);
assert.notEqual(at("09:10", { events: winter }).state, "vacation", "still in term before the closing ceremony");

/* 換學期了，學校還沒公布新課表：不拿舊的騙人 */
assert.equal(at("09:10", { day: "2027-03-03" }).state, "old");

/* 沒課表的原因要說對 */
assert.match(at("09:10", { timetable: null, hasClass: false }).line, /填好班級/);
assert.match(at("09:10", { timetable: null }).line, /學校沒有公布/);
assert.match(at("09:10", { timetable: null, tableState: "loading" }).line, /正在讀/);
assert.match(at("09:10", { timetable: null, tableState: "failed" }).line, /讀不到/);

/* 下一次大考只算自己年級的 */
const exams = [day("高三期末考", "2026-12-28", "2026-12-29"), day("高一高二期末考", "2027-01-18", "2027-01-20")];
assert.equal(V.eventStart(V.nextExam(exams, "2026-12-23", 3)), "2026-12-28");
assert.equal(V.eventStart(V.nextExam(exams, "2026-12-23", 2)), "2027-01-18");
assert.ok(!V.nextExam([], "2026-12-23", 2));

/* 標題來自學校網站：一律當文字 */
const evil = '<img src=x onerror="alert(1)">';
const news = [{ id: 'a"><script>', title: evil, category: evil, date: "2026-12-23", due: "2026-12-24", url: "javascript:alert(1)", unread: true }];
for (const html of [V.newsHTML(news, true), V.newsHTML(news, false), V.deadlinesHTML(news, "2026-12-23", true), V.deadlinesHTML(news, "2026-12-23", false), V.nextHTML([day(evil, "2026-12-24")], "2026-12-23"), V.examHTML(day(evil, "2026-12-24"), "2026-12-23"),
  V.taskRows([{ title: evil, due_date: "2026-12-24" }], "2026-12-23"), V.heroHTML({ who: "member", day: "2026-12-23", time: "09:10", showLesson: true, hasClass: true, grade: 2, events: [], greeting: evil, timetable: { academic_year: 115, semester: 1, slots: [slot("星期三", 2, "0900", "0950", evil)] } })]) {
  assert.doesNotMatch(html, /<img|<script/); assert.doesNotMatch(html, /href="javascript:/i);
}
console.log("TODAY_VIEW_PASS");
