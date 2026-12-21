"use strict";
/* 問校務缺漏盤點補的 10 張意圖卡（2026-12-21）：卡片在、欄位完整、出處和處室找得到；
   對到卡時照卡回答，危機和不當請求仍交給原本的引擎。句子都是改寫過的，不是題庫原文。 */
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const repo = path.resolve(__dirname, "..");
const read = (p) => fs.readFileSync(path.join(repo, p), "utf8");
const A = require(path.join(repo, "docs", "qa-intent-answer.js"));
const I = require(path.join(repo, "docs", "qa-intent-review.js"));
const deck = JSON.parse(read("docs/data/qa-intents/cysh.json"));
const replies = JSON.parse(read("docs/data/qa-replies/cysh.json"));
const cfg = Object.assign({}, JSON.parse(read("docs/data/qa-intents/config.json")), { students: true });

const NEW = ["health_injury", "campus_find_room", "grad_requirements", "disc_appeal", "care_counsel_book",
  "safety_stranger", "admin_fee_waiver", "exam_grade_calc", "univ_admission", "course_track_choose"];
const byId = Object.fromEntries(deck.intents.map((c) => [c.id, c]));
const factIds = new Set(deck.facts.map((f) => f.id)), officeIds = new Set(deck.offices.map((o) => o.id));
for (const id of NEW) {
  const c = byId[id];
  assert(c, id + " exists");
  assert(c.questions.length >= 5, id + " has phrasings");
  assert(c.fact_refs.length >= 1 && c.fact_refs.every((r) => factIds.has(r)), id + " cites facts");
  assert(c.offices.length >= 1 && c.offices.every((o) => officeIds.has(o)), id + " names an office");
  assert.equal(c.batch, "gap-2026-12-21", id);
  assert(!("_gap" in c), id + " has no planning field");
}
assert.equal(deck.meta.counts.intent, deck.intents.length, "meta count matches");

const rows = deck.intents.map((c) => ({ card_id: c.id, status: "confirmed", edits: {}, card_hash: I.cardHash(c, deck) }));
const sem = (pairs) => pairs.map(([id, text, score]) => ({ id, text, score }));
const ask = (q, id, score, engine) => A.decide(q, deck, rows, { semantic: sem([[id, byId[id].questions[0], score], ["fac_repair", "教室設備壞了怎麼報修", 0.5]]),
  config: cfg, replies, asOf: "2026-12-21", engine: engine || {} });

let d = ask("想問畢業總共要修到幾個學分", "grad_requirements", 0.9);
assert.equal(d.use, "intent");
assert.equal(d.match.card.id, "grad_requirements");
assert.match(d.answer.lead, /180 學分/);

d = ask("被記警告覺得不公平要去哪申訴", "disc_appeal", 0.88);
assert.equal(d.use, "intent");
assert.match(d.answer.lead, /陳述意見/);

/* 受傷、陌生人闖入這類危機訊息：引擎的危機回應照給，不換成卡 */
d = ask("同學跌倒撞到頭叫不醒", "health_injury", 0.85, { crisis: "injury", mode: "crisis" });
assert.notEqual(d.use, "intent");
d = ask("有陌生人拿刀在走廊", "safety_stranger", 0.85, { crisis: "intruder", mode: "crisis" });
assert.notEqual(d.use, "intent");

console.log("qa intent gap cards ok");
