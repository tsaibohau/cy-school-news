"use strict";
/* 問校務的學科與法律題（docs/qa-knowledge.js）：課綱與法規索引由 tools/build_knowledge_index.py 產生。
   題目都是改寫句，不用題庫原文。 */
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

const root = path.join(__dirname, "..");
const K = require(path.join(root, "docs/qa-knowledge.js"));
const Syn = require(path.join(root, "docs/qa-synonyms.js"));
const read = name => JSON.parse(fs.readFileSync(path.join(root, "docs/data/knowledge", name), "utf8"));

const syllabus = read("syllabus.json"), laws = read("laws.json"), manifest = read("manifest.json");
let started = Date.now();
const index = K.build(syllabus, laws);
assert.ok(Date.now() - started < 5000, "index builds within a few seconds");
const words = K.schoolWords(Syn, [{ keywords: ["班聯會"], tokens: { title: ["獎學金"], segments: [{ t: ["留校察看"] }] } }]);
const ask = (q, opts) => K.answer(q, index, Object.assign({ schoolWords: words }, opts || {}));

/* 資料檔：課綱只收國中（4）、高中（5）；法規逐項一列；出處都可連 */
assert.equal(manifest.syllabus.rows, syllabus.rows.length);
assert.equal(manifest.laws.rows, laws.rows.length);
assert.ok(syllabus.rows.length > 4000 && laws.rows.length > 4000);
assert.ok(syllabus.rows.every(r => (r[1] === 4 || r[1] === 5) && typeof r[0] === "string" && syllabus.sources[r[4]]));
assert.ok(syllabus.sources.every(s => /^https:\/\/www\.naer\.edu\.tw\//.test(s.url)));
assert.ok(Object.keys(syllabus.ask).length > 20);
assert.ok(laws.rows.every(r => r.length === 4 && laws.pcodes[r[0]] && /^第[\d-]+條$/.test(r[1])));
for (const law of ["中華民國刑法", "民法", "道路交通管理處罰條例", "菸害防制法", "個人資料保護法", "著作權法"]) assert.ok(laws.pcodes[law], law);

/* 學科題：指出科目與單元、引課綱，最後一定請學生問老師 */
for (const [q, subjects] of [
  ["洋流是什麼", ["地理", "地球科學"]],
  ["什麼是矩陣", ["數學"]],
  ["莫耳是什麼", ["化學"]],
  ["光合作用是什麼", ["生物", "自然科學"]],
  ["板塊運動是什麼", ["地球科學", "自然科學"]],
]) {
  const r = ask(q);
  assert.ok(r, q);
  assert.equal(r.mode, "knowledge");
  assert.equal(r.knowledge, "syllabus", q);
  assert.ok(subjects.includes(r.subject), q + " → " + r.subject);
  assert.ok(r.reply.bullets.length >= 1, q);
  assert.match(r.reply.tail, /請問.*老師/, q);
  assert.match(r.document_links[0].url, /^https:\/\/www\.naer\.edu\.tw\//);
  /* 高度吻合的在主引擎回答前就能用 */
  assert.ok(ask(q, { strongOnly: true }), q + " strong");
}
assert.match(ask("洋流是什麼").reply.text, /^這是高中/, "high-school units come first at Chiayi Senior High");

/* 法律題：引法條原文（長條文只引相關的那一項），請學生問導師或教官 */
const helmet = ask("騎機車沒戴安全帽罰多少");
assert.equal(helmet.knowledge, "law");
assert.equal(helmet.law, "道路交通管理處罰條例");
assert.match(helmet.reply.bullets[0], /^第31條第6項：機車駕駛人或附載座人未依規定戴安全帽者，處駕駛人新臺幣五百元罰鍰/);
assert.equal(helmet.document_links[0].url, "https://law.moj.gov.tw/LawClass/LawSingle.aspx?pcode=" + laws.pcodes["道路交通管理處罰條例"] + "&flno=31");
assert.match(helmet.reply.tail, /導師或教官/);
/* 法規會修：回答標出資料日期，並請學生以全國法規資料庫的最新版本為準 */
assert.match(laws.data, /^\d{4}-\d{2}-\d{2}$/);
assert.match(helmet.limitation, new RegExp("資料日期 " + laws.data + "；最新版本以連結為準"));
assert.equal(laws.amended["道路交通管理處罰條例"].length, 8);
assert.equal(ask("偷東西會判刑嗎").law, "中華民國刑法");
assert.match(ask("偷東西會判刑嗎").reply.bullets[0], /^第320條/);
assert.equal(ask("滿幾歲要當兵").law, "兵役法");
assert.equal(ask("下載盜版音樂犯法嗎").law, "著作權法");
/* 提到學校、但明確問法律效果的，照樣查法規 */
assert.equal(ask("在學校抽菸違法嗎").law, "菸害防制法");

/* 課綱與法規都沒有、但一看就是學科問法：誠實說查不到，請學生問任課老師；不是只說「找不到」 */
const clouds = ask("積雨雲跟卷積雲差在哪裡");
assert.equal(clouds.knowledge, "general");
assert.match(clouds.reply.text, /學科/);
assert.match(clouds.reply.tail, /任課老師/);
assert.equal(ask("積雨雲跟卷積雲差在哪裡", { strongOnly: true }).knowledge, "general");

/* 校務題、閒聊：交回原本的校務資料，不搶答 */
for (const q of [
  "段考什麼時候", "請假要怎麼請", "福利社在哪裡", "圖書館幾點關", "獎學金怎麼申請", "上課可以用手機嗎",
  "幾點放學", "要怎麼申訴", "哪些行為算霸凌", "學生代表選舉在哪投票", "高三選修要怎麼選",
  "留校察看是什麼", "班聯會是什麼", "1+1等於多少", "你好", "我好無聊", "明天會下雨嗎", "謝謝你",
]) assert.equal(ask(q), null, q);
/* 主引擎回答前只收高度吻合的：只有部分吻合的等主引擎找不到才用 */
for (const q of ["騎腳踏車要戴安全帽嗎"]) assert.equal(K.answer(q, index, { strongOnly: true }), null, q);
/* 只對到一部分的條文：明說是「最接近的」，不說成「就是這樣規定」 */
assert.match(K.answer("騎腳踏車要戴安全帽嗎", index).reply.text, /^我找到最接近的是《/);
/* 「腳踏車」是學校用詞（車棚、停車）：有學校用詞又沒問違法，交回校務資料 */
assert.equal(ask("騎腳踏車要戴安全帽嗎"), null);
assert.match(ask("網購可以退貨嗎", { strongOnly: true }).reply.text, /^《消費者保護法》第19條第1項/);
assert.equal(ask("電子煙合法嗎").law, "菸害防制法");
/* 數學課綱寫「排列與組合」；化學的「原子重新排列組合」不能搶走 */
assert.equal(ask("排列組合怎麼算").subject, "數學");
/* 「差在哪裡」的「哪裡」不是在問地點 */
assert.equal(ask("積雨雲跟卷積雲差在哪裡").knowledge, "general");
/* 沒有法律線索的不查法規：「圖書館」不能答成著作權法 */
assert.equal(ask("圖書館的書可以影印嗎"), null);

/* 校務詞彙表：同義詞庫與公告詞彙，2～8 個中文字 */
const full = K.schoolWords(Syn, []);
assert.ok(full.includes("段考") && full.includes("大過"));
assert.ok(full.every(w => /^[一-鿿]{2,8}$/.test(w)));
assert.ok(words.includes("留校察看") && words.includes("班聯會") && words.includes("獎學金"));

/* 網站接線：主引擎之後才用知識層（閒聊、危機照用），索引和校務資料一起載入 */
const app = fs.readFileSync(path.join(root, "docs/app.js"), "utf8");
const html = fs.readFileSync(path.join(root, "docs/index.html"), "utf8");
const sw = fs.readFileSync(path.join(root, "docs/sw.js"), "utf8");
assert.match(app, /function withKnowledge\(question, result, items\)/);
assert.match(app, /result\.crisis \|\| result\.mode === "chat"\) return Promise\.resolve\(result\)/);
assert.match(app, /data\/knowledge\/syllabus\.json/);
assert.match(app, /if \(!urgent\) loadKnowledge\(\);/);
assert.ok(html.indexOf('src="qa-knowledge.js?v=2"') !== -1 && html.indexOf("qa-knowledge.js") < html.indexOf('src="app.js?v='), "qa-knowledge.js loads before app.js");
assert.ok(sw.includes('"./qa-knowledge.js?v=2"'), "qa-knowledge.js is in the offline shell");

console.log("qa knowledge tests passed");
