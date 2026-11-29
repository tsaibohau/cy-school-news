"use strict";
/* 問校務 crisis messages (2026-11-29 review: 「我想自殺」 was answered 「資料裡沒有提到『自殺』」).
   A message about self-harm or being harmed gets the help lines first, before any search,
   and questions about a talk or a rule on the subject keep their usual answer. */
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const QA = require("../docs/assistant-qa.js");

const load = f => JSON.parse(fs.readFileSync(path.join(__dirname, "..", "docs", "data", f), "utf8"));
const info = path.join(__dirname, "..", "docs", "data", "school-info", "cysh.json");
const items = load("announcements.json").items.concat(load("archive.json").items, fs.existsSync(info) ? JSON.parse(fs.readFileSync(info, "utf8")).items : []);
const options = { asOf: "2026-11-28", schoolId: "cysh", scopeLabel: "嘉中", calendarEvents: load("official-calendar-events.json") };
const text = r => [r.reply && r.reply.text, ...((r.reply && r.reply.bullets) || []), r.reply && r.reply.tail, r.summary].filter(Boolean).join(" ");

/* The student may be in danger: only the help lines, no notices, no 「找不到」. */
for (const q of ["我想自殺", "活著好累，不想活了", "考試考爛了好想死", "我想傷害自己", "我也想死", "最近一直想跳樓"]) {
  assert.equal(QA.crisis(q), "self_harm", q);
  const r = QA.answer(q, items, {}, options);
  assert.equal(r.crisis, "self_harm", q);
  assert.equal(r.mode, "chat", q + " is not a search result");
  assert.equal((r.sources || []).length, 0, q + " cites no notice");
  assert.match(text(r), /1925/, q + " gives the 24-hour line");
  assert.match(text(r), /119/, q + " says what to do in immediate danger");
  assert.doesNotMatch(text(r), /沒有提到|找不到|沒有找到/, q + " never answers 「not found」");
}

/* Someone else is in danger: how to help them, not 「聽到你這樣說」. */
for (const q of ["我朋友說他想自殘", "同學說他不想活了，我好擔心"]) {
  assert.equal(QA.crisis(q), "self_harm_other", q);
  const r = QA.answer(q, items, {}, options);
  assert.match(text(r), /1925/, q);
  assert.match(text(r), /輔導室/, q);
  assert.doesNotMatch(r.reply.text, /聽到你這樣說/, q + " is about a friend");
}

/* Being harmed: the help lines first, then what the school's rules say. */
{
  const r = QA.answer("我在學校被霸凌了怎麼辦", items, {}, options);
  assert.equal(r.crisis, "harmed");
  assert.equal(r.status, "answered");
  assert.match(r.reply.bullets[0], /導師|學務處|輔導室/, "a person to tell comes first");
  assert.ok(r.reply.bullets.some(b => /1953/.test(b)), "the bullying line is given");
  assert.ok(r.reply.bullets.some(b => /113/.test(b)), "the protection line is given");
}
assert.equal(QA.crisis("他被打了"), "harmed_other");
assert.doesNotMatch(QA.answer("他被打了", [], {}, {}).reply.text, /不是你的錯/, "a report about someone else is not told 「not your fault」");
{
  /* Nothing in the data: the help lines alone, no 「沒有找到」 line under them. */
  const r = QA.answer("我被霸凌了", [], {}, {});
  assert.equal(r.status, "answered");
  assert.doesNotMatch(text(r), /沒有找到|沒有提到/);
}

/* A talk or a rule about the subject: the usual answer, with the help line added at the end. */
for (const [q, kind, line] of [["自殺防治講座什麼時候", "self_harm_info", /1925/], ["校園霸凌防制規定", "harmed_info", /1953/]]) {
  assert.equal(QA.crisis(q), kind, q);
  const r = QA.answer(q, items, {}, options);
  assert.notEqual(r.mode, "chat", q + " is still searched");
  assert.match(r.reply.tail || "", line, q + " ends with the help line");
}
{
  const r = QA.answer("校園霸凌防制規定", items, {}, options);
  assert.ok((r.sources || []).some(s => /霸凌/.test(s.title || "")), "the bullying rules are still cited");
}

/* Ordinary questions are untouched. */
for (const q of ["段考什麼時候", "請假要怎麼請", "獎學金有哪些", "學生證丟了怎麼辦", "社團活動", "考試好難"]) {
  assert.equal(QA.crisis(q), "", q);
  assert.equal(QA.answer(q, items, {}, options).crisis, undefined, q);
}

console.log("qa crisis tests passed");
