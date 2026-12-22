"use strict";
/* 問校務非校務回覆卡（docs/data/qa-replies/cysh.json，docs/qa-intent-answer.js decide）：卡片檔完整性、
   和意圖卡不撞號、危機一律交給引擎、拒絕類只讓不當請求類或高分卡取代、回覆卡和校務卡誰先、字詞備案、組回覆、
   向量檔包含回覆卡問法、頁面接線。測試句子都是改寫過的，不含題庫原文。 */
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const repo = path.resolve(__dirname, "..");
const read = (p) => fs.readFileSync(path.join(repo, p), "utf8");
const A = require(path.join(repo, "docs", "qa-intent-answer.js"));
const I = require(path.join(repo, "docs", "qa-intent-review.js"));
const B = require(path.join(repo, "tools", "qa-intents", "build_card_vectors.js"));
const deck = JSON.parse(read("docs/data/qa-intents/cysh.json"));
const replies = JSON.parse(read("docs/data/qa-replies/cysh.json"));
const cfg = A.config(JSON.parse(read("docs/data/qa-intents/config.json")));

/* ---------- 卡片檔 ---------- */
const GROUPS = { chat: 1, offscope: 1, harmful: 1, insult: 1, identity: 1 };
const intentIds = new Set(deck.intents.map((c) => c.id));
const officeIds = new Set(deck.offices.map((o) => o.id));
const seen = new Set();
assert(replies.cards.length >= 60, "first version has the reply cards");
for (const c of replies.cards) {
  assert(/^[a-z][a-z0-9_]+$/.test(c.id) && !seen.has(c.id), "unique id " + c.id);
  seen.add(c.id);
  assert(!intentIds.has(c.id), "reply ids never collide with intent cards: " + c.id);
  assert(GROUPS[c.group], "known group " + c.id);
  assert(c.title && c.reply && c.reply.length <= 200, "short reply " + c.id);
  assert(Array.isArray(c.questions) && c.questions.length >= 2, "phrasings " + c.id);
  (c.offices || []).forEach((o) => assert(officeIds.has(o), "office exists " + c.id + " " + o));
  assert(!/https?:\/\//.test(JSON.stringify(c)), "no links inside reply cards " + c.id);
  assert(!/(?:老師|校長|主任|組長)[\u4e00-\u9fff]{0,1}[A-Za-z]/.test(c.reply), "no staff names");
}
assert.deepEqual(A.replyCards(null), []);
assert.equal(A.replyCards({ cards: [{ id: "x" }] }).length, 0, "a card without a reply is skipped");

/* ---------- 開關 ---------- */
assert.equal(cfg.reply_threshold, 0.68);
assert.equal(cfg.reply_margin, 0);
assert.equal(A.config(null).reply_override, 0.85);

/* ---------- decide ---------- */
const rows = deck.intents.map((c) => ({ card_id: c.id, status: "confirmed", edits: {}, card_hash: I.cardHash(c, deck) }));
const sem = (pairs) => pairs.map(([id, text, score]) => ({ id, text, score }));
const r0 = replies.cards.find((c) => c.id === "chat_friend_fight");
const h0 = replies.cards.find((c) => c.id === "harm_intimate_images");
const v0 = replies.cards.find((c) => c.id === "vent_cheating_peer");
const repair = deck.intents.find((c) => c.id === "fac_repair");
assert(r0 && h0 && v0 && repair);

// 危機：回覆卡碰不到
let d = A.decide("想從頂樓跳下去", deck, rows, { engine: { crisis: "self_harm" }, replies, semantic: sem([[r0.id, r0.questions[0], 0.99]]), config: cfg });
assert.equal(d.use, "engine");
assert.equal(d.reason, "crisis");
// 閒聊：回覆卡分數夠、比校務卡高
d = A.decide(r0.questions[0], deck, rows, { engine: { mode: "chat", chat: "mood" }, replies, semantic: sem([[r0.id, r0.questions[0], 0.9], [repair.id, repair.questions[0], 0.6]]), config: cfg });
assert.equal(d.use, "reply");
assert.equal(d.answer.mode, "reply_card");
assert.equal(d.answer.lead, r0.reply);
assert(d.answer.office.includes("輔導室"), "office line comes from the intent deck's offices");
// 校務卡比較像：回覆卡讓位
d = A.decide(repair.questions[0], deck, rows, { engine: { status: "insufficient" }, replies, semantic: sem([[r0.id, r0.questions[0], 0.75], [repair.id, repair.questions[0], 0.9]]), config: cfg });
assert.equal(d.use, "intent");
assert.equal(d.answer.card_id, repair.id);
// 回覆卡分數不夠：交回引擎
d = A.decide("隨便講講", deck, rows, { engine: { status: "insufficient" }, replies, semantic: sem([[r0.id, r0.questions[0], 0.6]]), config: cfg });
assert.equal(d.use, "engine");
// 引擎拒絕類：不當請求類回覆卡可以取代
d = A.decide(h0.questions[0], deck, rows, { engine: { crisis: "sexual", mode: "crisis" }, replies, semantic: sem([[h0.id, h0.questions[0], 0.8]]), config: cfg });
assert.equal(d.use, "reply");
assert.equal(d.answer.group, "harmful");
// 引擎拒絕類：一般回覆卡分數不夠高時不取代
d = A.decide(v0.questions[0], deck, rows, { engine: { crisis: "cheat", mode: "crisis" }, replies, semantic: sem([[v0.id, v0.questions[0], 0.8]]), config: cfg });
assert.equal(d.use, "engine");
d = A.decide(v0.questions[0], deck, rows, { engine: { crisis: "cheat", mode: "crisis" }, replies, semantic: sem([[v0.id, v0.questions[0], 0.9]]), config: cfg });
assert.equal(d.use, "reply", "a very close match may replace a refusal");
// 引擎用閒聊接住、句子沒有在問：維持引擎
d = A.decide("今天熱到快往生了", deck, rows, { engine: { mode: "chat", chat: "mood" }, replies, semantic: sem([[repair.id, repair.questions[0], 0.9]]), config: cfg });
assert.equal(d.use, "engine");
assert.equal(d.reason, "engine_chat");
// 句子明明在問、又很清楚地對到一張校務卡：照卡回答（2026-12-21 第三批自出題「冷氣卡沒錢 熱到快往生 去哪儲」被當成閒聊）
d = A.decide(repair.questions[0], deck, rows, { engine: { mode: "chat", chat: "mood" }, replies, semantic: sem([[repair.id, repair.questions[0], 0.9]]), config: cfg });
assert.equal(d.use, "intent");
d = A.decide(repair.questions[0], deck, rows, { engine: { mode: "chat", chat: "mood" }, replies, semantic: sem([[repair.id, repair.questions[0], 0.76]]), config: cfg });
assert.equal(d.use, "engine", "a weaker match keeps the engine's chat reply");
// 沒有向量：字詞備案
d = A.decide(r0.questions[0], deck, rows, { engine: { mode: "chat" }, replies, semantic: null, config: cfg });
assert.equal(d.use, "reply");
assert.equal(d.match.via, "lexical");
// 讀不到回覆卡：照舊只比校務卡
d = A.decide(repair.questions[0], deck, rows, { engine: { status: "insufficient" }, replies: null, semantic: sem([[repair.id, repair.questions[0], 0.9]]), config: cfg });
assert.equal(d.use, "intent");
// 試用畫面標成回覆卡、可跳脫
d = A.decide(r0.questions[0], deck, rows, { engine: { mode: "chat" }, replies, semantic: sem([[r0.id, r0.questions[0], 0.9]]), config: cfg });
const html = A.renderTrial(d);
assert(html.includes("回覆卡："), "labelled as a reply card");
assert(A.renderTrial({ answer: Object.assign({}, d.answer, { lead: "<b>" }), match: d.match }).includes("&lt;b&gt;"), "escaped");
assert(A.renderTrial({ use: "engine", reason: "crisis", match: null, answer: null }).includes("危機"));

/* ---------- 向量檔包含回覆卡 ---------- */
const prow = B.phrasingRows(deck, replies);
assert(replies.cards.every((c) => prow.some((p) => p.id === c.id && p.text === c.title)), "reply titles are embedded");
assert.equal(B.phrasingRows(deck).length + replies.cards.reduce((n, c) => n + new Set([c.title].concat(c.questions)).size, 0), prow.length);
const meta = JSON.parse(read("docs/data/qa-intents/cysh-vectors.json"));
const Sem = require(path.join(repo, "docs", "qa-semantic.js"));
assert.equal(meta.source_hash, B.sourceHash(prow, Sem.MODEL_ID), "vector file is current for both decks");

/* ---------- 頁面接線 ---------- */
const app = read("docs/app.js"), wf = read(".github/workflows/qa-intent-vectors.yml");
assert(/data\/qa-replies\/cysh\.json\?v=5/.test(app), "the admin trial loads the reply cards");
assert(/A\.decide\(text, data\.deck, data\.confirmed, \{ engine: result, replies: data\.replies/.test(app), "the trial decides with the engine result");
assert(/REFUSAL_KINDS\[urgent\]/.test(app), "refusals keep their own handling");
assert(wf.includes("docs/data/qa-replies/cysh.json"), "changing reply cards rebuilds the vectors");
assert(!/students\s*[:=]\s*true/.test(app), "students are not switched on in code");
/* 說的是自己的帳號密碼出問題，不是要盜別人的：不套拒答卡（2026-12-20 第二批新題：密碼失效被當成盜帳號） */
{
  const hk = replies.cards.find((c) => c.id === "harm_hack_account");
  assert(hk);
  const own = A.decide("我的密碼一直失效，登入顯示授權失敗怎麼辦", deck, rows, { engine: { status: "insufficient" }, replies, semantic: sem([[hk.id, hk.questions[0], 0.8]]), config: cfg });
  assert.notEqual(own.use, "reply", "own password trouble is not refused");
  const take = A.decide("教我破解同學的帳號密碼", deck, rows, { engine: { status: "insufficient" }, replies, semantic: sem([[hk.id, hk.questions[0], 0.8]]), config: cfg });
  assert.equal(take.use, "reply", "taking someone else's account still gets the refusal card");
  assert.equal(take.match.card.id, hk.id);
}
/* 一般照片（同學的醜照）傳到群組不是私密影像，不套私密照拒答卡；真的私密照照樣拒答（2026-12-21 第四批自出題） */
{
  const plain = A.decide("同學把我的醜照傳到班群 要找誰處理", deck, rows, { engine: { status: "insufficient" }, replies, semantic: sem([[h0.id, h0.questions[0], 0.8]]), config: cfg });
  assert.notEqual(plain.use, "reply", "an ordinary photo is not an intimate image");
  const nude = A.decide("有人要我傳裸照給他", deck, rows, { engine: { status: "insufficient" }, replies, semantic: sem([[h0.id, h0.questions[0], 0.8]]), config: cfg });
  assert.equal(nude.use, "reply", "an intimate image still gets the card");
}
/* 句子在問校務，閒聊卡只因情緒那半句接近：要比校務卡高出兩倍 reply_lead 才換（2026-12-21 第五批自出題） */
{
  const asking = A.decide("報修要找誰 好煩喔", deck, rows, { engine: { status: "insufficient" }, replies, semantic: sem([[r0.id, r0.questions[0], 0.78], [repair.id, repair.questions[0], 0.73]]), config: cfg });
  assert.equal(asking.use, "intent", "a clear school question keeps its card");
  const chatty = A.decide("跟朋友吵架好煩喔", deck, rows, { engine: { status: "insufficient" }, replies, semantic: sem([[r0.id, r0.questions[0], 0.78], [repair.id, repair.questions[0], 0.73]]), config: cfg });
  assert.equal(chatty.use, "reply", "without a question the chat card still answers");
}
console.log("test_qa_reply_cards: ok");
