const assert = require("node:assert/strict");
const QA = require("../docs/assistant-qa.js");

/* An ended notice is kept as a condensed version with every date taken out (tools/condense-expired.js).
   「網路報名系統開放時間：115年9月2日起至9月11日止（自9月11日下午5時起關閉市賽報名系統）」 then reads
   「網路報名系統開放時間：（關閉市賽報名系統）」, a time label with nothing left, and the answer showed it.
   Invented data only. */

const options = { asOf: "2026-12-11", schoolId: "alpha", scopeLabel: "星月", calendarEvents: [] };
const article = (text) => ({ provenance: "official_article", blocks: [{ type: "paragraph", text }], attachments: [] });
const CONDENSED = "報名程序：請先至網路報名系統填寫報名表，完成網路報名後列印紙本報名表，經學校加蓋印信後送達承辦學校。" +
  "網路報名系統開放時間：（關閉市賽報名系統）。凡參加比賽之團體或個人，必須完成網路報名及書面報名，始取得參賽資格。";
const item = { id: "c1", kind: "announcement", title: "115學年度學生音樂比賽報名表送件說明", school: "alpha", school_name: "星月",
  category: "競賽", date: "2026-08-27", url: "https://school.example/c1", body_condensed: 2 };

const r = QA.answer("音樂比賽怎麼報名", [item], { c1: article(CONDENSED) }, options);
assert.equal(r.status, "answered", r.summary);
const reply = r.reply || {};
const lines = (reply.bullets || []).concat(...(reply.paragraphs || []).map((part) => part.bullets || []));
assert(!lines.some((line) => /開放時間[：:]\s*[（(]/.test(line)), "no empty time line: " + JSON.stringify(lines));
const first = (r.sources || [])[0] || {};
assert(first.condensed || first.body_condensed, "the source says it is a condensed (ended) notice");
assert.equal((r.sources || [])[0].url, "https://school.example/c1");

/* A time label that still has its date stays. */
const kept = QA.answer("音樂比賽怎麼報名", [Object.assign({}, item, { body_condensed: undefined })],
  { c1: article("報名程序：請先至網路報名系統填寫報名表。網路報名系統開放時間：12月20日起至12月28日止。") }, options);
const keptText = JSON.stringify(kept.reply || {}) + " " + (kept.answer_lines || []).join(" ");
assert(/12月20日/.test(keptText), "a dated time line is kept: " + keptText);
assert(!((kept.sources || [])[0].condensed || (kept.sources || [])[0].body_condensed));

console.log("PASS: condensed notices drop empty time lines; sources carry condensed + url");
