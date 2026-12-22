"use strict";
/* 問校務照意圖卡回答（docs/qa-intent-answer.js，管理員並排試用）：開關、切閒聊前綴、只用已確認且沒過期的卡、
   語意門檻與差距、舊問法不算、字詞備案、組答案（處室、出處、非官方連結、時間題填日期）、畫面跳脫、
   問法向量建檔（假的 embedder）、語意控制器只在帶了 cardQuestion 時才下載卡片向量，以及頁面接線。
   測試句子都是改寫過的，不含題庫原文。 */
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const repo = path.resolve(__dirname, "..");
const read = (p) => fs.readFileSync(path.join(repo, p), "utf8");
const A = require(path.join(repo, "docs", "qa-intent-answer.js"));
const I = require(path.join(repo, "docs", "qa-intent-review.js"));
const Sem = require(path.join(repo, "docs", "qa-semantic.js"));
const B = require(path.join(repo, "tools", "qa-intents", "build_card_vectors.js"));
const deck = JSON.parse(read("docs/data/qa-intents/cysh.json"));

/* ---------- 開關 ---------- */
const cfgFile = JSON.parse(read("docs/data/qa-intents/config.json"));
assert.equal(cfgFile.students, false, "students keep the old answers in this version");
assert.equal(cfgFile.admin_trial, true);
assert.deepEqual(A.config(null), A.config({}));
assert.equal(A.config(null).students, false, "unreadable config never switches students on");
assert.equal(A.config({ students: "true" }).students, false, "only a real true switches students on");
assert.equal(A.config(cfgFile).threshold, 0.68);
assert.equal(A.config(cfgFile).margin, 0.02);

/* ---------- 切閒聊前綴 ---------- */
assert.equal(A.coreQuestion("今天好熱喔對了請問段考可以帶計算機嗎"), "請問段考可以帶計算機嗎");
assert.equal(A.coreQuestion("早上差點遲到，欸對了，冷氣卡去哪裡儲值"), "冷氣卡去哪裡儲值");
assert.equal(A.coreQuestion("請假要怎麼請"), "請假要怎麼請", "no pivot: the whole question");
assert.equal(A.coreQuestion("好累對了嗯"), "好累對了嗯", "a tail too short to stand alone keeps the whole question");

/* ---------- 只用已確認、沒改過、沒過期的卡 ---------- */
const mini = JSON.parse(JSON.stringify(deck));
const repair = mini.intents.find((c) => c.id === "fac_repair");
const phone = mini.intents.find((c) => c.id === "rule_phone");
const review = mini.intents.find((c) => c.id === "info_teacher_review");
const exams = mini.intents.find((c) => c.id === "exam_dates");
const timetable = mini.intents.find((c) => c.answer_kind === "timetable");
assert(repair && phone && review && exams && timetable, "fixture cards exist");
const row = (c) => ({ card_id: c.id, edits: {}, card_hash: I.cardHash(c, mini), reviewed_at: "2026-12-19T15:00:00Z" });
const rows = [row(repair), row(phone), row(review), row(exams), row(timetable)];
let live = A.liveCards(mini, rows, "2026-12-20");
assert.deepEqual(live.map((c) => c.id).sort(), [repair.id, phone.id, review.id, exams.id, timetable.id].sort());
assert.equal(A.liveCards(mini, [{ card_id: repair.id, edits: {}, card_hash: "0000000000000000" }], "2026-12-20").length, 0, "changed cards need re-confirmation");
assert.equal(A.liveCards(mini, rows, "2099-01-01").filter((c) => c.id === repair.id).length, 0, "expired cards go offline");
assert(A.liveCards(mini, rows, "2099-01-01").some((c) => c.id === exams.id), "cards without an expiry stay");
assert(I.flags(Object.assign({}, repair, { valid_until: "2000-01-01" })).some((f) => f.kind === "expired"), "the review page shows expired cards");

/* ---------- 對卡：語意門檻、差距、舊問法 ---------- */
const sem = (pairs) => pairs.map(([id, text, score]) => ({ id, text, score }));
let m = A.match("投影機壞了找誰", live, { semantic: sem([[repair.id, repair.questions[0], 0.83], [phone.id, phone.questions[0], 0.70]]) });
assert.equal(m.card && m.card.id, repair.id);
assert.equal(m.via, "semantic");
m = A.match("投影機壞了找誰", live, { semantic: sem([[repair.id, repair.questions[0], 0.66], [phone.id, phone.questions[0], 0.60]]) });
assert.equal(m.card, null); assert.equal(m.reason, "below_threshold");
m = A.match("投影機壞了找誰", live, { semantic: sem([[repair.id, repair.questions[0], 0.80], [phone.id, phone.questions[0], 0.79]]) });
assert.equal(m.card, null); assert.equal(m.reason, "too_close", "two cards equally close: do not pick");
m = A.match("投影機壞了找誰", live, { semantic: sem([[repair.id, "這句已經不在卡上了", 0.95], [phone.id, phone.questions[0], 0.75]]) });
assert.equal(m.card && m.card.id, phone.id, "a phrasing no longer on the card does not count");
m = A.match("投影機壞了找誰", live, { semantic: sem([["not_live", "隨便", 0.99], [repair.id, repair.questions[0], 0.80]]) });
assert.equal(m.card && m.card.id, repair.id, "unconfirmed cards never match");
/* 字詞備案（模型沒載好） */
m = A.match("教室投影機沒畫面要找誰修", live, { semantic: null });
assert.equal(m.via, "lexical");
assert.equal(m.card && m.card.id, repair.id);
m = A.match("今天天氣真好想出去玩", live, { semantic: null });
assert.equal(m.card, null);
assert.equal(A.match("隨便問", [], {}).reason, "no_cards");

/* ---------- 組答案 ---------- */
let a = A.composeAnswer(repair, mini, {});
assert.equal(a.mode, "intent_card");
assert.equal(a.lead, repair.answer);
assert(a.conditions.length <= 3);
assert.deepEqual(a.conditions.concat(a.more_conditions), repair.conditions);
assert(/分機|05-/.test(a.office), "office with its public phone or extension");
assert(a.sources.every((s) => /^https:\/\//.test(s.url)), "sources link only to https pages");
assert.equal(a.unofficial, false);
a = A.composeAnswer(review, mini, {});
assert(a.unofficial && a.links.length === 1 && a.links[0].unofficial, "the unofficial wiki link is marked");
assert.equal(A.composeAnswer(timetable, mini, {}), null, "timetable cards stay with the old engine in this version");
const evs = [
  { school_id: "cysh", title: "第二次期中考", start_date: "2026-12-29", end_date: "2026-12-30" },
  { school_id: "cysh", title: "期末考", start_date: "2027-01-20", end_date: "2027-01-22" },
  { school_id: "cysh", title: "期中考成績繳交", start_date: "2027-01-05" },
  { school_id: "cysh", title: "第一次期中考", start_date: "2026-10-01", end_date: "2026-10-02" },
  { school_id: "cygsh", title: "期末考", start_date: "2027-01-10" }
];
a = A.composeAnswer(exams, mini, { events: evs, asOf: "2026-12-20" });
assert(a && /12\/29（週二）～12\/30（週三）/.test(a.lead), a && a.lead);
assert(/1\/20/.test(a.lead) && !/成績繳交/.test(a.lead) && !/10\/1/.test(a.lead) && !/1\/10/.test(a.lead), "only upcoming 嘉中 exams, without the excluded titles");
assert(!/\{|依行事曆/.test(a.lead));
a = A.composeAnswer(exams, mini, { events: [], asOf: "2026-12-20" });
assert(a.calendar_missing && /查不到接下來的日期/.test(a.lead), "no upcoming dates: say so honestly");

const testGroup = mini.intents.find((c) => c.id === "act_test_group");
if (testGroup) {
  a = A.composeAnswer(testGroup, mini, { events: [], asOf: "2026-12-20" });
  assert(/註冊組/.test(a.lead) && /查不到接下來的日期/.test(a.lead) && !/\{/.test(a.lead), "keeps the sentences that need no date");
}
assert(!/\(\?<[=!]/.test(read("docs/qa-intent-answer.js")), "no lookbehind (older phone browsers cannot parse it)");

/* 一次做完 */
let r = A.answer("教室投影機沒畫面要找誰修", mini, rows, { asOf: "2026-12-20" });
assert.equal(r.answer && r.answer.card_id, repair.id);
r = A.answer("教室投影機沒畫面要找誰修", mini, [], { asOf: "2026-12-20" });
assert.equal(r.answer, null); assert.equal(r.live, 0);

/* ---------- 畫面（只有管理員看得到） ---------- */
const evil = Object.assign({}, repair, { answer: "<img src=x onerror=alert(1)>" });
const html = A.renderTrial({ answer: A.composeAnswer(evil, mini, {}), match: { ranked: [{ id: "x", title: "<b>", score: 0.8 }], via: "semantic" } });
assert(!/<img|<b>/.test(html), "everything is escaped");
assert(/照卡回答（試用中）/.test(html) && /只有管理員看得到/.test(html));
assert(/交給原本的引擎/.test(A.renderTrial({ answer: null, match: { reason: "too_close", ranked: [] } })));
assert(/正在比對/.test(A.renderTrial({ pending: true })));

/* 只有管理員、非危機、非閒聊、開關打開 */
assert.equal(A.shouldTry({ isAdmin: false, result: { mode: "rule" } }), false);
assert.equal(A.shouldTry({ isAdmin: true, result: { mode: "rule" } }), true);
assert.equal(A.shouldTry({ isAdmin: true, urgent: "suicide", result: {} }), false);
assert.equal(A.shouldTry({ isAdmin: true, result: { crisis: true } }), false);
assert.equal(A.shouldTry({ isAdmin: true, result: { mode: "chat" } }), true, "chat replies are compared with the reply cards");
assert.equal(A.shouldTry({ isAdmin: true, result: { crisis: "forge", mode: "crisis" } }), true, "refusals are compared with the reply cards");
assert.equal(A.shouldTry({ isAdmin: true, urgent: "cheat", result: {} }), true);
assert.equal(A.shouldTry({ isAdmin: true, result: { mode: "rule" }, config: { admin_trial: false } }), false);

/* ---------- 問法向量建檔（假的 embedder） ---------- */
const prow = B.phrasingRows(deck);
assert(prow.length >= deck.intents.length, "every card has at least its title");
assert(deck.intents.every((c) => prow.some((p) => p.id === c.id && p.text === c.title)));
const DIM = 8;
const fakeEmbed = (text) => { const v = new Float32Array(DIM); for (const ch of String(text)) v[ch.charCodeAt(0) % DIM] += 1; const n = Math.hypot(...v) || 1; return v.map((x) => x / n); };
(async () => {
  const sample = prow.filter((p) => p.id === repair.id || p.id === phone.id);
  const built = await B.encode(sample, async (texts) => texts.map(fakeEmbed), Sem);
  const parsed = Sem.parseFacts(built.meta, built.buffer, { model: Sem.MODEL_ID, dtype: Sem.DTYPE });
  assert.equal(parsed.ids.length, sample.length);
  const ranked = Sem.rankFacts(parsed, fakeEmbed(repair.questions[0]), 3);
  assert.equal(ranked[0].text, repair.questions[0], "a phrasing ranks itself first");
  assert.equal(built.meta.source_hash, B.sourceHash(sample, Sem.MODEL_ID));
  assert(A.semanticRanking(ranked, live)[0].id === repair.id);

  /* 語意控制器：沒帶 cardQuestion 不下載卡片向量；帶了才下載，並用切好的問題另算一次 */
  const files = { "v/manifest.json": null };
  const docBuilt = Sem.encodeShard([{ id: "d1", hash: "", quant: [Sem.quantize(fakeEmbed("報修"))] }], DIM);
  const fetched = [];
  const ctl = Sem.create({
    base: "v/", factsBase: "", cardsBase: "c/",
    fetchJson: async (u) => { fetched.push(u); if (u === "v/manifest.json") return { version: 1, model: Sem.MODEL_ID, dtype: Sem.DTYPE, dim: DIM, shards: [{ name: "s0" }] }; if (u === "v/s0.json") return docBuilt.meta; if (u === "c/cysh-vectors.json") return built.meta; throw new Error(u); },
    fetchBuffer: async (u) => { fetched.push(u); if (u === "v/s0.bin") return docBuilt.buffer; if (u === "c/cysh-vectors.bin") return built.buffer; throw new Error(u); },
    loadEmbedder: async () => ({ embed: async (t) => fakeEmbed(t) })
  });
  void files;
  assert.equal(await ctl.start(), true);
  const plain = await ctl.search("報修", 5);
  assert(!("cards" in plain) && !fetched.some((u) => /cysh-vectors/.test(u)), "students download nothing extra");
  const withCards = await ctl.search("好熱對了" + repair.questions[0], 5, repair.questions[0]);
  assert(fetched.some((u) => /cysh-vectors\.bin/.test(u)));
  assert.equal(withCards.cards[0].text, repair.questions[0], "cards are ranked by the cut question");

  /* ---------- 頁面接線 ---------- */
  const index = read("docs/index.html"), sw = read("docs/sw.js"), app = read("docs/app.js");
  assert(/data-lazy-src="qa-intent-answer\.js\?v=13"/.test(index), "loaded with the assistant scripts");
  assert(sw.includes('"./qa-intent-answer.js?v=13"'), "cached by the service worker");
  assert(/intentTrialLater\(question, result, turnIndex, target/.test(app), "trial card runs after the answer is shown");
  assert(/turn\.intentHtml\) intentTrialSlot/.test(app), "the trial card survives a re-render");
  assert(/rpc\/qa_intent_confirmed/.test(app), "confirmations come from the anon-readable gate");
  assert(!/students\s*[:=]\s*true/.test(app), "students are not switched on in code");
  const wf = read(".github/workflows/qa-intent-vectors.yml");
  assert(!/schedule:/.test(wf) && !/secrets\./.test(wf), "no schedule and no secrets");
  assert(/git add docs\/data\/qa-intents\/cysh-vectors\.json docs\/data\/qa-intents\/cysh-vectors\.bin/.test(wf), "commits only the vector files");
  /* 學期補考的日期從行事曆填（使用者實測：寒假出國會不會撞到補考） */
  const makeup = deck.intents.find((c) => c.id === "exam_term_makeup_date");
  const filled = A.composeAnswer(makeup, deck, { asOf: "2026-12-20", events: [{ title: "115-1學期補考", start: "2027-01-29", end: "2027-01-29" }] });
  assert(filled && /1\/29（週五）/.test(filled.lead) && /缺考視同自動放棄/.test(filled.lead), "the term make-up date comes from the calendar");
  const none = A.composeAnswer(makeup, deck, { asOf: "2027-02-01", events: [{ title: "115-1學期補考", start: "2027-01-29", end: "2027-01-29" }] });
  assert(none && none.calendar_missing && !/\{event\}/.test(none.lead), "no date: say so honestly");
  /* ---------- 學生照卡回答（開關 students） ---------- */
  assert.equal(A.config(cfgFile).students, false, "students stay off in this PR");
  assert.equal(A.studentsOn({ config: cfgFile, scope: "cysh" }), false, "off by default");
  const on = Object.assign({}, cfgFile, { students: true });
  assert.equal(A.studentsOn({ config: on, scope: "cysh" }), true);
  assert.equal(A.studentsOn({ config: on, scope: "cygh" }), false, "only 嘉中 has cards");
  assert.equal(A.studentsOn({ config: on, scope: "cysh", urgent: "self_harm" }), true, "crisis messages go through decide, which keeps the crisis reply");
  assert.equal(A.studentsOn({ config: on, scope: "cysh", urgent: "cheat" }), true, "refusals may use the harmful reply cards");
  const engineRes = { status: "insufficient", mode: "rule", query: "q", reply: { text: "引擎" } };
  assert.equal(A.toResult({ use: "engine", answer: null }, engineRes), engineRes, "no card: the engine answer stays");
  const shownCard = A.toResult({ use: "intent", answer: filled }, engineRes);
  assert.equal(shownCard.status, "answered"); assert.equal(shownCard.card_answer, true); assert.equal(shownCard.mode, "intent_card");
  assert.equal(shownCard.reply.text, filled.lead);
  assert(shownCard.reply.bullets.length >= 3 && /實研組/.test(shownCard.reply.tail), "conditions as points, gaps and office after");
  assert(/^資料來源：/.test(shownCard.reply.source) && shownCard.sources.every((x) => /^https:\/\//.test(x.url)), "sources keep their links");
  const wiki = A.toResult({ use: "intent", answer: { mode: "intent_card", card_id: "x", card_title: "x", lead: "a", conditions: [], more_conditions: [], gaps: [], office: "", links: [],
    sources: [{ title: "旭陵維基", url: "https://cysh.cywiki.win/x", unofficial: true, license: "CC BY-SA 3.0" }] } }, engineRes);
  assert(/非官方，CC BY-SA 3\.0/.test(wiki.reply.source), "open-licence sources say unofficial and the licence");
  assert(/function studentCardAnswer/.test(app) && /A\.studentsOn\(/.test(app), "the student path is wired");
  assert(/studentCardAnswer\(question, result, \{ urgent: urgent, found: found, scope: scope \}\)/.test(app), "it runs after the engine and knowledge layer");
  assert(/result && result\.card_answer\) return;/.test(app), "no duplicate trial card under a card answer");
  /* ---------- 危機訊息：危機回應照給，只補答夾帶的校務問題 ---------- */
  const QA = require("../docs/assistant-qa.js");
  assert.equal(A.crisisRest("我覺得活著好累，想從頂樓跳下去", QA.crisis, "self_harm"), "", "a crisis alone has no other question");
  assert.equal(A.crisisRest("昨天打球手指腫起來痛死了 對了如果段考考卷老師算錯分數要找誰", QA.crisis, "injury"), "如果段考考卷老師算錯分數要找誰");
  assert.equal(A.crisisRest("書包被倒廚餘 錄影發限動 笑我 好想死", QA.crisis, "self_harm"), "", "self-harm messages only get a second answer after 對了");
  assert.equal(A.crisisRest("有人在男廁裡面暈倒門又反鎖，敲門都沒有回應怎麼辦？", QA.crisis, "locked_in"), "", "an ordinary sentence is not cut into pieces");
  /* 「我快崩潰了」這類情緒用空白隔開、另一段在問校務：情緒回應照給，再補答（2026-12-21 第五批自出題）；想死照舊只在「對了」後補答 */
  assert.equal(A.crisisRest("聽說三支警告等於一支小過 是真的嗎 會不會影響繁星 我快崩潰了", QA.crisis, "distress"), "聽說三支警告等於一支小過 是真的嗎 會不會影響繁星");
  /* 只有情緒的短句（好崩潰、救命、回家一定被罵死）比對卡片前拿掉 */
  assert.equal(A.cardQuery("我的雨傘被拿走了 回家一定被罵死 學校失物招領在哪", QA.crisis, ""), "我的雨傘被拿走了 學校失物招領在哪");
  assert.equal(A.cardQuery("請假 好崩潰", QA.crisis, ""), "請假 好崩潰", "too short after dropping: keep the sentence");
  const crisisEngine = { status: "answered", crisis: "injury", mode: "crisis", reply: { text: "先找老師或健康中心", bullets: ["打 119"] }, also: [] };
  const both = A.toResult({ use: "crisis_plus", answer: filled }, crisisEngine);
  assert.equal(both.reply, crisisEngine.reply, "the crisis reply is kept as it is");
  assert.equal(both.crisis, "injury");
  assert(both.also.length === 1 && /^另外，你問的/.test(both.also[0].text) && both.also[0].text.indexOf(filled.lead) !== -1, "the school answer comes after it");
  const alone = A.decide("我覺得活著好累，想從頂樓跳下去", deck, rows, { engine: { crisis: "self_harm" }, crisis: QA.crisis, config: on });
  assert.equal(alone.use, "engine", "a crisis alone keeps only the engine's crisis reply");
  assert.equal(A.cardQuery("我覺得活著好累，想從頂樓跳下去", QA.crisis, "self_harm"), "", "nothing is ranked for a crisis alone");
  /* ---------- 處室或職位負責什麼（office_lookup） ---------- */
  const roleCard = deck.intents.find((c) => c.id === "info_staff_role");
  const officeAns = A.composeAnswer(roleCard, deck, { question: "教官室是在管什麼的？" });
  assert(officeAns && /教官室/.test(officeAns.lead) && /遺失物/.test(officeAns.lead) && /2769709/.test(officeAns.office), "office duties and phone come from the office data");
  const headAns = A.composeAnswer(roleCard, deck, { question: "教務主任教什麼的？" });
  assert(headAns && /^教務主任是教務處的主管/.test(headAns.lead));
  assert.equal(A.composeAnswer(roleCard, deck, { question: "這個人是誰" }), null, "an unknown office goes back to the engine");
  /* 問「誰」照官網公開的姓名回答（2026-12-19 使用者決定），官網沒寫姓名就說沒寫 */
  const principal = deck.staff_lists.find((l) => l.id === "roles_principal").people[0].name;
  const headWho = A.composeAnswer(roleCard, deck, { question: "校長是誰" });
  assert(headWho.lead.indexOf(principal) !== -1 && headWho.sources.some((x) => /412-1008-239/.test(x.url)), "the principal's name comes from the official page, with the page as source");
  assert(/學校官網沒寫/.test(A.composeAnswer(roleCard, deck, { question: "教務主任是誰" }).lead), "no name on the official pages: say so");
  assert(!/負責：[^。]*是[^。]*。/.test(A.composeAnswer(roleCard, deck, { question: "教官室是在管什麼的？" }).lead.split("負責")[0]), "a duties question gets no name");
  /* ---------- 長句、指代模糊：卡片對不到、引擎只會說沒找到時，追問或列出可能處室（2026-12-20） ---------- */
  const weak = { status: "insufficient", mode: "rule", reply: { text: "資料裡沒有找到" } };
  const vague = A.clarify("老師上次發的那張白色的單子要交給誰", deck, weak);
  assert(vague && vague.mode === "clarify" && /沒辦法確定是哪一個/.test(vague.lead), "a vague reference is asked back");
  assert(vague.conditions.some((l) => /^導師/.test(l)), "the homeroom teacher is always listed");
  const longQ = A.clarify("我上禮拜有一天早上身體不舒服所以晚到，後來去學務處說要消假，可是系統上還是顯示曠課怎麼辦", deck, weak);
  assert(longQ && longQ.conditions[0].indexOf(deck.offices.find((o) => o.id === "office_discipline").name) === 0, "a long question lists the office that handles it");
  assert.equal(A.clarify("請假要怎麼請", deck, weak), null, "a short clear question is not asked back");
  assert.equal(A.clarify("我昨天晚上看了一部電影結局超級感人然後今天早上起床發現眼睛腫起來好丟臉喔", deck, weak), null, "a long message with no school office to suggest stays with the engine");
  assert.equal(A.clarify("老師上次發的那張白色的單子要交給誰", deck, { status: "answered", reply: { text: "答案" } }), null, "an engine answer stays");
  assert.equal(A.clarify("我好想死那個東西好難", deck, { crisis: "self_harm" }), null, "never on a crisis");
  assert.equal(A.clarify("那個流程是什麼", deck, weak), null, "「那個流程」is a topic, not a vague reference");
  const lunch = A.clarify("今天中午的營養午餐裡面吃到一隻蟑螂，班上好幾個人都看到了，這種事情應該要去跟哪個單位反應比較好", deck, weak);
  assert(lunch && /衛生|健康/.test(lunch.conditions[0]), "food goes to the health office, not the cashier");
  const viaDecide = A.decide("老師上次發的那張白色的單子要交給誰", deck, rows, { engine: weak, config: on });
  assert.equal(viaDecide.use, "clarify");
  const shownClarify = A.toResult(viaDecide, weak);
  assert(shownClarify.mode === "clarify" && shownClarify.reply.bullets.length >= 1);
  assert.equal(A.decide("老師上次發的那張白色的單子要交給誰", deck, rows, { engine: weak, config: Object.assign({}, on, { clarify: false }) }).use, "engine", "clarify can be switched off");
  /* 錯字先改正再比對卡片（2026-12-21）；「那張／那份」就算勉強對到卡也先問清楚；罵系統的「這個」不是指代 */
  assert.equal(A.cardQuery("學生正掉了怎麼辦", QA.crisis, ""), "學生證掉了怎麼辦");
  assert.equal(A.cardQuery("冷器卡要去哪裡儲值", QA.crisis, ""), "冷氣卡要去哪裡儲值");
  assert.equal(A.cardQuery("忘記消假會不會變逛課", QA.crisis, ""), "忘記銷假會不會變曠課");
  assert.equal(A.cardQuery("身心條適假要家長同意嗎", QA.crisis, ""), "身心調適假要家長同意嗎");
  const pink = A.decide("那張粉紅色的單子要交給誰", deck, rows, { engine: { status: "answered", mode: "rule", reply: { text: "答案" } }, config: on });
  assert.equal(pink.use, "clarify", "a clearly vague reference is asked back even when the engine answered");
  assert.equal(A.clarify("你這個破AI什麼都不會", deck, weak), null, "an insult is not a vague reference");
  /* 「上次說要交的那個」也是指代不清，先問清楚（2026-12-21 第四批自出題） */
  assert.equal(A.decide("老師上次說要交的那個 是今天截止嗎", deck, rows, { engine: weak, config: on }).use, "clarify");
  /* 「上次說的」後面已經講出是什麼：拿掉指代再比對卡片；只講「上次說的」還是先問（2026-12-21 第六批開源模型出題） */
  assert.equal(A.cardQuery("那個上次說的成績比例是怎麼算啦？", QA.crisis, ""), "成績比例是怎麼算啦？");
  assert.equal(A.cardQuery("那個上次說的受傷要去哪啊？", QA.crisis, ""), "受傷要去哪啊？");
  assert.equal(A.cardQuery("那個流程是什麼", QA.crisis, ""), "流程是什麼");
  assert.notEqual(A.decide("那個上次說的成績比例是怎麼算啦？", deck, rows, { engine: weak, config: on }).reason, "vague", "a named topic is not forced into asking back");
  assert.equal(A.decide("那個上次說的 是什麼時候", deck, rows, { engine: weak, config: on }).reason, "vague", "a bare reference is still asked back");
  /* 抱怨後面接「請問」：比對「請問」後面的問題 */
  assert.equal(A.cardQuery("這週末又要補習又要比賽真的好煩，請問最近有獎學金嗎？", QA.crisis, ""), "最近有獎學金嗎？");
  /* 錯字：教窒 → 教室 */
  assert.equal(A.cardQuery("我在找教窒", QA.crisis, ""), "我在找教室");
  /* 沒有前文的「那個比賽／那個活動」：先問是哪一個（2026-12-22 Dot 開源模型出的開發題） */
  assert.equal(A.decide("那個比賽的成績，是不是保密的？", deck, rows, { engine: { status: "answered", mode: "document", reply: { text: "答案" } }, config: on }).use, "clarify");
  /* 「請問」前面不是抱怨時，不要把前半句丟掉（「我有事要去總務處，請問在哪棟樓」） */
  assert.equal(A.cardQuery("我有事要去總務處，請問在哪棟樓啊？", QA.crisis, ""), "我有事要去總務處，請問在哪棟樓啊？");
  console.log("test_qa_intent_answer: ok");
})().catch((e) => { console.error(e); process.exit(1); });
