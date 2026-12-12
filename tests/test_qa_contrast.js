const assert = require("node:assert/strict");
const QA = require("../docs/assistant-qa.js");

/* 「有寒假輔導嗎」 was answered with 「暑輔停課通告」 because the two are close in meaning. A notice about the
   other one of a pair (寒假／暑假, 上學期／下學期, 第一次／第二次段考) is a different event. Invented school and wording. */

for (const [q, title, want] of [
  ["有寒假輔導嗎", "星月高中7/29暑輔停課通告", true],
  ["寒輔什麼時候", "115年暑期輔導實施計畫", true],
  ["有寒假輔導嗎", "115學年度寒假課業輔導實施計畫", false],
  ["暑輔什麼時候", "115年暑期輔導實施計畫", false],
  ["上學期補考名單", "下學期補考名單公告", true],
  ["第二次段考範圍", "第一次段考範圍公告", true],
  ["第二次段考範圍", "第一次、第二次段考範圍公告", false],
  ["輔導課有哪些", "115年暑期輔導實施計畫", false],
]) assert.equal(QA.contradicts(q, title), want, q + " vs " + title);

const summer = { id: "s1", kind: "announcement", title: "星月高中7/29暑輔停課通告", school: "alpha", school_name: "星月",
  category: "教務處", date: "2026-07-28", url: "https://school.example/s1", summary: "配合縣府宣布停止上課，本校暑輔停課一天。" };
const camp = { id: "c1", kind: "announcement", title: "轉知：某大學寒假醫學營隊", school: "alpha", school_name: "星月",
  category: "教務處", date: "2026-11-17", url: "https://school.example/c1", summary: "寒假醫學營隊招生。" };
const items = [summer, camp];
const options = (ids, scores) => ({ asOf: "2026-12-12", schoolId: "alpha", scopeLabel: "星月", calendarEvents: [],
  semantic: QA.semanticPlan(ids, { pointer: 0.5 }, scores) });

/* Semantic search puts the summer notice first: it must not be offered as the answer. */
let r = QA.answer("嘉義高中有寒假輔導嗎", items, {}, options(["s1"], [0.9]));
assert.notEqual(r.mode, "semantic_pointer", "winter question pointed at the summer notice: " + r.summary);
assert.doesNotMatch(r.summary, /暑輔/, r.summary);
assert.match(r.summary, /教務處/, "寒假輔導 is run by 教務處: " + r.summary);

/* The same notice still answers a summer question. */
r = QA.answer("暑輔停課嗎", [summer], {}, options(["s1"], [0.9]));
assert.match(r.summary, /暑輔停課/, r.summary);

console.log("PASS: 寒假 questions do not get 暑假 notices");
