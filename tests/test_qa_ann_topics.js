"use strict";
/* 問校務公告主題卡（answer_kind announcements，2026-12-21）：每個主題一張卡，答案帶出本學年、沒過期的最新幾則公告；
   學年開始以前的公告、效力判為過期的公告、別校公告都不用；查不到就老實說。 */
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const repo = path.resolve(__dirname, "..");
const read = (p) => fs.readFileSync(path.join(repo, p), "utf8");
const A = require(path.join(repo, "docs", "qa-intent-answer.js"));
const deck = JSON.parse(read("docs/data/qa-intents/cysh.json"));

const topics = deck.intents.filter((c) => c.answer_kind === "announcements");
assert(topics.length >= 9, "topic cards are in the deck");
for (const c of topics) {
  assert(c.announcement_topic && typeof c.announcement_topic.title_regex === "string", c.id);
  new RegExp(c.announcement_topic.title_regex);
  assert(c.offices.length >= 1, c.id + " names an office");
}
const card = deck.intents.find((c) => c.id === "ann_contests");
const U = (n) => "https://www.cysh.cy.edu.tw/p/406-1008-" + n + ",r12.php";
const items = [
  { id: "a1", school: "cysh", category: "競賽", date: "2026-12-10", title: "某大學全國高中小論文競賽", url: U(1) },
  { id: "a2", school: "cysh", category: "競賽", date: "2026-11-02", title: "數學奧林匹亞報名簡章", url: U(2) },
  { id: "a3", school: "cysh", category: "競賽", date: "2026-05-01", title: "去年的作文比賽", url: U(3) },
  { id: "a4", school: "cysh", category: "競賽", date: "2026-10-01", title: "已截止的徵文比賽", url: U(4), validity: { answer_policy: "exclude" } },
  { id: "a5", school: "other", category: "競賽", date: "2026-12-12", title: "別校的科展比賽", url: U(5) },
  { id: "a6", school: "cysh", category: "研習活動", date: "2026-12-11", title: "寒假科學營", url: U(6) },
  { id: "a7", school: "cysh", category: "競賽", date: "2026-12-01", title: "漫畫創作競賽", url: U(7) },
  { id: "a8", school: "cysh", category: "競賽", date: "2026-11-20", title: "英文演講比賽", url: U(8) }
];
let rows = A.announcementsFor(card, items, "2026-12-21").map((a) => a.id);
assert.deepEqual(rows, ["a1", "a7", "a8"], "newest three, this school year, not expired, this school, right category");

const out = A.composeAnswer(card, deck, { announcements: items, asOf: "2026-12-21" });
assert.equal(out.answer_kind, "announcements");
assert.equal(out.links.length, 3);
assert.match(out.links[0].label, /^2026-12-10 /);
const none = A.composeAnswer(card, deck, { announcements: [items[2], items[3]], asOf: "2026-12-21" });
assert.equal(none.links.length, 0);
assert.match(none.lead, /查不到這類還有效的公告/);
/* 一月還在同一學年；八月起換新學年 */
assert.equal(A.announcementsFor(card, items, "2027-01-15").length, 3);
assert.equal(A.announcementsFor(card, items, "2027-08-02").length, 0);

const r = A.toResult({ use: "intent", answer: out }, { mode: "search", query: "q" });
assert.equal(r.links.length, 3, "students see the announcement links");
assert(read("docs/app.js").includes("announcements: state.data && Array.isArray(state.data.items)"), "app passes the announcement list");
console.log("qa announcement topic cards ok");
