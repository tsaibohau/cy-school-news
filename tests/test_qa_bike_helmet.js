"use strict";
/* 「騎腳踏車要戴安全帽嗎」（2026-12-24 Bohau 問的）：
   1. 「安全帽」不是「安全」：以前被拆成「安全」，學生被帶去看「校園安全檢查規定」（查違禁品的規定）。
   2. 腳踏車卡、機車卡的處理方式要和手冊第 16 章一樣：老師「得酌請」週末輔導，不寫成一定會被登記。
   3. 資訊條有腳踏車安全帽，語意夠近時直接用它回答。
   向量用假的分數，不跑模型；條文是編的。 */
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const repo = path.resolve(__dirname, "..");
const read = (p) => JSON.parse(fs.readFileSync(path.join(repo, p), "utf8"));
const SQ = require("../docs/search-query.js");
const QA = require("../docs/assistant-qa.js");
const A = require("../docs/qa-intent-answer.js");

/* ---------- 1. 安全帽 ≠ 安全 ---------- */
for (const q of ["騎腳踏車要戴安全帽嗎", "腳踏車沒戴安全帽會怎樣", "安全帽不見了怎麼辦"]) {
  const plan = SQ.queryPlan(q);
  assert(!plan.topics.includes("safety"), q + " is not about 校園安全／停課");
  assert(plan.remainder.includes("安全帽"), q + " keeps the word 安全帽 whole: " + plan.remainder);
}
for (const q of ["校園安全檢查會查什麼", "颱風停課怎麼通知", "戴安全帽跟校園安全有關嗎"]) assert(SQ.queryPlan(q).topics.includes("safety"), q + " is still about 校園安全");
/* 同一個表裡原本的例子，問句也照樣適用 */
assert(!SQ.queryPlan("愛校服務怎麼做").terms.includes("校服"));

const doc = (id, chapter, pages) => ({ id, kind: "school_handbook", title: "學生手冊 › " + chapter, school: "alpha", school_name: "星月", category: "校園資訊", date: "2026-09-01", url: "https://school.example/" + id, page_range: pages });
const items = [doc("h21", "校園安全檢查規定", [73, 79]), doc("h16", "學生週末生活輔導實施要點", [45, 47])];
const options = { asOf: "2026-12-24", schoolId: "alpha", scopeLabel: "星月", calendarEvents: [] };
for (const q of ["騎腳踏車要戴安全帽嗎", "腳踏車沒戴安全帽會怎樣"]) {
  const r = QA.answer(q, items, {}, options);
  assert(!(r.sources || []).some((s) => s.id === "h21"), q + " must not point to 校園安全檢查規定: " + r.summary);
}

/* ---------- 2. 資訊條 ---------- */
const facts = read("docs/data/qa-facts/cysh.json").facts.filter((f) => f.id === "cysh-handbook-115-16" && /腳踏車.*安全帽/.test(f.text) && f.text.length < 60);
assert.equal(facts.length, 2, "one line for 要不要戴, one for 沒戴會怎樣");
facts.forEach((f) => { assert.match(f.text, /老師可以看情況安排週末輔導/); });
const TUNE = { first: 0, weight: 0.5, k: 60, limit: 20, pointer: 0.65, school: 0.55, fact: 0.70, factStrong: 0.77, factSpan: 0.03 };
{
  const semantic = QA.semanticPlan(["h16"], TUNE, [0.7], [{ id: "h16", text: facts[0].text, score: 0.8 }]);
  const r = QA.answer("騎腳踏車要戴安全帽嗎", items, {}, Object.assign({ semantic }, options));
  assert.equal(r.mode, "fact");
  assert.equal(r.reply.text, facts[0].text);
  assert.equal(r.sources[0].id, "h16");
}

/* ---------- 3. 卡片 ---------- */
const deck = read("docs/data/qa-intents/cysh.json");
const card = (id) => deck.intents.find((c) => c.id === id);
const bike = card("trans_bike"), motor = card("trans_motor");
assert.match(bike.answer, /^騎腳踏車要戴安全帽/, "the conclusion comes first");
for (const c of [bike, motor]) {
  const text = [c.answer].concat(c.conditions).join("");
  assert.match(text, /安全帽/);
  assert.match(text, /老師可以看情況請生輔組安排週末輔導，不是一定會被罰/, c.id);
  assert.doesNotMatch(text, /都?會被登記/, c.id + " must not say it always happens");
}
/* 腳踏車的題不給機車卡，機車的題不給腳踏車卡（字詞備案；語意分數見 PR 的實測） */
const live = [bike, motor];
assert.equal(A.match("騎腳踏車要戴安全帽嗎", live, { semantic: null }).card.id, "trans_bike");
assert.equal(A.match("騎機車沒戴安全帽會怎樣", live, { semantic: null }).card.id, "trans_motor");
assert.equal(A.match("騎機車上學要戴安全帽嗎", live, { semantic: null }).card.id, "trans_motor");
/* 卡片引用的資訊條都在 */
for (const c of live) for (const ref of c.fact_refs) assert(deck.facts.some((f) => f.id === ref), c.id + " " + ref);
assert.equal(deck.meta.counts.fact, deck.facts.length);

console.log("PASS: 腳踏車安全帽");
