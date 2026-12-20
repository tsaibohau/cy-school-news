"use strict";
/* 問校務意圖卡確認（qa-intent-review.js、admin-qa-intent-ui.js）：排序與待確認標記、改過的欄位、內容雜湊、
   上線閘門（只放行按過「對」且內容沒變的卡）、卡片 JSON 的完整性、migration 權限契約、頁面與 PWA 接線，
   以及在假 DOM 上實際按「對／改／先不要／收回」。資料庫行為另見 tests/pg/qa_intent_reviews.sql（需要本機 Postgres）。 */
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const repo = path.resolve(__dirname, "..");
const read = (p) => fs.readFileSync(path.join(repo, p), "utf8");
const I = require(path.join(repo, "docs", "qa-intent-review.js"));
const S = require(path.join(repo, "docs", "admin-shell.js"));
const deck = JSON.parse(read("docs/data/qa-intents/cysh.json"));

/* 卡片 JSON：105 張卡都是草稿、卡號合法不重複、處室和出處都找得到、連結只有學校官網 https、不含題庫原文欄位 */
assert.equal(deck.meta.school, "cysh");
assert(deck.intents.length >= 105, "at least the 105 drafted cards");
const N = deck.intents.length;
const ids = deck.intents.map((c) => c.id);
assert.equal(new Set(ids).size, ids.length, "card ids are unique");
for (const c of deck.intents) {
  assert.match(c.id, /^[a-z][a-z0-9_]{1,63}$/, c.id);
  assert.equal(c.status, "draft", c.id + " ships as draft");
  assert(c.answer && c.title && Array.isArray(c.questions), c.id);
}
const factIds = new Set(deck.facts.map((f) => f.id)), officeIds = new Set(deck.offices.map((o) => o.id));
assert(deck.intents.every((c) => c.fact_refs.every((r) => factIds.has(r))), "every fact ref resolves");
assert(deck.intents.every((c) => c.offices.every((o) => officeIds.has(o))), "every office ref resolves");
assert(deck.facts.every((f) => !f.url || /^https:\/\/www\.cysh\.cy\.edu\.tw\//.test(f.url) ||
  (f.source_unofficial && /^https:\/\/(cysh\.cywiki\.win|zh\.wikipedia\.org)\//.test(f.url) && /^https:\/\/creativecommons\.org\//.test(f.source_unofficial.license_url))),
  "only the school's own https pages, or open-licensed pages marked unofficial with a license link");
/* 開放來源的資訊條：出處標非官方並帶授權 */
const openFact = deck.facts.find((f) => f.source_unofficial);
if (openFact) {
  const card = deck.intents.find((c) => c.fact_refs.includes(openFact.id)) || { fact_refs: [openFact.id] };
  const s = I.sources(card, deck).find((x) => x.id === openFact.id);
  assert(s.unofficial && /^CC BY-SA/.test(s.license) && /^https:\/\/creativecommons\.org\//.test(s.license_url), "open sources carry license");
}
assert(!/"bank_question"|"question_text"|"raw_question"/.test(read("docs/data/qa-intents/cysh.json")), "no question-bank text fields");

/* 老師卡：評價卡只連旭陵維基固定的分類頁（非官方、網址不帶問句）；認識老師卡的連結只連學校官網 */
const review = deck.intents.find((c) => c.id === "info_teacher_review");
if (review) {
  const l = I.links(review);
  assert.equal(l.length, 1);
  assert(l[0].unofficial && /^https:\/\/cysh\.cywiki\.win\/index\.php\/分類:嘉義高中老師$/.test(l[0].url), "only the fixed category page");
  assert(I.flags(review).some((f) => f.label === "非官方連結"));
}
const tfacts = deck.intents.find((c) => c.id === "info_teacher_facts");
if (tfacts) assert(I.links(tfacts).length > 0 && I.links(tfacts).every((l) => !l.unofficial && /^https:\/\/www\.cysh\.cy\.edu\.tw\//.test(l.url)));
assert.notEqual(I.cardHash({ id: "x", link: { url: "https://a" } }), I.cardHash({ id: "x", link: { url: "https://b" } }), "changing a link needs a new confirmation");
assert.deepEqual(I.links({ link: { url: "javascript:alert(1)" }, source_links: [{ url: "http://x" }] }), []);

/* 名單題：名單只來自學校官網 https 頁面；名單算進雜湊，改一個名字就要重新確認；不是名單題的卡不受影響 */
if (tfacts && tfacts.answer_kind === "staff_lookup") {
  const lists = I.staffLists(tfacts, deck);
  const unofficial = deck.staff_lists_unofficial || [];
  assert(lists.length === deck.staff_lists.length + unofficial.length && lists.length > 0);
  assert(lists.filter((l) => !l.unofficial).every((l) => /^https:\/\/www\.cysh\.cy\.edu\.tw\//.test(l.url) && l.people.length > 0), "official lists come from the school site");
  const wiki = lists.filter((l) => l.unofficial);
  assert.equal(wiki.length, unofficial.length);
  assert(wiki.every((l) => /^https:\/\/cysh\.cywiki\.win\//.test(l.url) && l.license === "CC BY-SA 3.0" && l.license_url === "https://creativecommons.org/licenses/by-sa/3.0/"), "wiki lists carry the source and license");
  assert(unofficial.every((l) => l.people.every((p) => Object.keys(p).every((k) => k === "name" || k === "role"))), "wiki lists keep only names and roles, no descriptions");
  assert(deck.staff_lists.concat(unofficial).every((l) => l.people.every((p) => !/評價|兇|好不好|很爛|推薦/.test(JSON.stringify(p)))), "no opinions in staff lists");
  assert(I.flags(tfacts).some((f) => f.label === "名單題"));
  const changed = JSON.parse(JSON.stringify(deck)); changed.staff_lists[0].people[0].name += "甲";
  assert.notEqual(I.cardHash(tfacts, deck), I.cardHash(tfacts, changed), "a changed name needs a new confirmation");
  assert.equal(I.cardHash(deck.intents[0], deck), I.cardHash(deck.intents[0], changed), "other cards are not affected");
  const r = [{ card_id: tfacts.id, status: "confirmed", edits: {}, card_hash: I.cardHash(tfacts, deck) }];
  assert.equal(I.confirmedDeck(deck, r).length, 1);
  assert.equal(I.confirmedDeck(changed, r).length, 0, "the gate holds back a staff card whose list changed");
  assert.equal(I.cardState(tfacts, r[0], changed), "stale");
}
assert.deepEqual(I.staffLists(deck.intents[0], deck), [], "only staff cards show lists");

/* CLAUDE.md：老師姓名只可取自學校官網，不寫評價、不收旭陵維基老師頁內文 */
const rules = read("CLAUDE.md");
assert.match(rules, /可寫官網公開的老師姓名與任教科別、處室頁公開的職務與姓名/);
assert.match(rules, /不寫任何對老師的評價/);
assert.match(rules, /旭陵維基.*CC BY-SA 3\.0/);

/* 待確認標記：矛盾、推論、推定處室、查不到卡、時間題 */
/* 2026-12-20 起正式卡片已經沒有矛盾標記（性平分機改成兩個都寫），用假的卡驗證 */
const conflictCard = { id: "x_conflict", conflicts: ["手冊寫分機 222，電話表寫 221，請確認。"] };
assert(I.flags(conflictCard).some((f) => f.kind === "conflict" && /221/.test(f.text)), "the extension conflict is flagged");
assert(I.needsJudgement(conflictCard));
assert(!I.flags(deck.intents.find((c) => c.id === "care_sex_harass")).some((f) => f.kind === "conflict"), "the harassment card no longer has an open conflict");
const inferred = deck.intents.filter((c) => c.office_inferred);
assert(inferred.length >= 1);
assert(inferred.every((c) => I.flags(c).some((f) => f.label === "處室是推定的")));
/* 合作社卡 2026-12-20 補了旭陵維基的資料，不再是查不到卡；改用任一張 answer_kind none 的卡驗證 */
assert(I.flags(deck.intents.find((c) => c.answer_kind === "none")).some((f) => f.label === "查不到卡"));
assert(I.flags(deck.intents.find((c) => c.id === "act_events")).some((f) => f.label === "時間題"));

/* 排序：要人判斷的卡排前面，其餘依題數多到少 */
const ordered = I.order(deck.intents);
const firstPlain = ordered.findIndex((c) => !I.needsJudgement(c));
assert(firstPlain > 0 && ordered.slice(firstPlain).every((c) => !I.needsJudgement(c)), "judgement cards come first");
const rest = ordered.slice(firstPlain).map((c) => c.bank_count.total);
assert.deepEqual(rest, rest.slice().sort((a, b) => b - a), "then by bank count");

/* 內容雜湊：同內容同雜湊、改任何一個會被學生看到的字就不同；不看 status、confirmed_by 這類欄位 */
const card = deck.intents.find((c) => c.id === "fac_repair");
assert.match(I.cardHash(card), /^[0-9a-f]{16}$/);
assert.equal(I.cardHash(card), I.cardHash(JSON.parse(JSON.stringify(card))));
assert.notEqual(I.cardHash(card), I.cardHash(Object.assign({}, card, { answer: card.answer + "。" })));
assert.notEqual(I.cardHash(card), I.cardHash(Object.assign({}, card, { offices: card.offices.slice(1) })));
assert.equal(I.cardHash(card), I.cardHash(Object.assign({}, card, { status: "confirmed", confirmed_by: "x", bank_count: { total: 1 } })));

/* 改過的欄位：只留真的改了的，清單一行一條，檢查長度、處室和日期 */
const known = Object.fromEntries(deck.offices.map((o) => [o.id, true]));
let d = I.diffEdits(card, { title: card.title, answer: "  新的短答案  ", conditions: card.conditions.join("\n"), questions: card.questions.join("\n") + "\n\n電扇壞了找誰", offices: card.offices, valid_until: card.valid_until }, known);
assert.deepEqual(d.errors, []);
assert.deepEqual(Object.keys(d.edits).sort(), ["answer", "questions"]);
assert.equal(d.edits.answer, "新的短答案");
assert.equal(d.edits.questions[d.edits.questions.length - 1], "電扇壞了找誰");
d = I.diffEdits(card, { answer: "", offices: ["office_nope"], valid_until: "明年", conditions: "x".repeat(301) }, known);
assert.equal(d.errors.length, 4);
d = I.diffEdits(card, { valid_until: "" }, known);
assert.deepEqual(d.edits, { valid_until: null }, "clearing the date means no expiry");
assert.deepEqual(I.merge(card, { answer: "甲", status: "confirmed", fact_refs: [] }).fact_refs, card.fact_refs, "only editable fields merge");
assert.equal(I.merge(card, { answer: "甲" }).answer, "甲");

/* 狀態與上線閘門 */
const h = (c) => I.cardHash(c);
const coop = deck.intents.find((c) => c.id === "food_coop"), dress = deck.intents.find((c) => c.id === "rule_dress");
const reviews = [
  { card_id: "fac_repair", status: "confirmed", edits: { answer: "改過的答案" }, card_hash: h(card), reviewed_at: "2026-12-19T10:00:00Z" },
  { card_id: "food_coop", status: "held", edits: {}, card_hash: h(coop), note: "等合作社回覆" },
  { card_id: "rule_dress", status: "confirmed", edits: {}, card_hash: "0123456789abcdef" },
];
assert.equal(I.cardState(card, reviews[0]), "confirmed");
assert.equal(I.cardState(coop, reviews[1]), "held");
assert.equal(I.cardState(dress, reviews[2]), "stale", "a card changed after confirmation needs a new look");
assert.equal(I.cardState(deck.intents.find((c) => c.id === "care_sex_harass"), null), "todo");
assert.deepEqual(I.summary(deck.intents, reviews), { total: N, todo: N - 3, confirmed: 1, held: 1, stale: 1 });
assert.equal(I.filter(deck.intents, reviews, "todo").length, N - 2, "todo includes stale cards");
assert.deepEqual(I.filter(deck.intents, reviews, "held").map((c) => c.id), ["food_coop"]);
assert.equal(I.filter(deck.intents, reviews, "all").length, N);
const live = I.confirmedDeck(deck, reviews);
assert.deepEqual(live.map((c) => c.id), ["fac_repair"], "only confirmed cards with a matching hash go live");
assert.equal(live[0].answer, "改過的答案", "edits are applied");
assert.equal(live[0].status, "confirmed");
assert.deepEqual(I.confirmedDeck(deck, []), [], "nothing goes live without a review");
assert.deepEqual(I.confirmedDeck(deck, [{ card_id: "fac_repair", edits: {}, card_hash: "" }]), [], "a missing hash never goes live");
assert.deepEqual(I.confirmedDeck(null, reviews), []);

/* 出處與處室 */
const src = I.sources(card, deck);
assert.equal(src.length, card.fact_refs.length);
assert(src.every((s) => s.text && (!s.url || s.url.startsWith("https://"))));
assert.equal(I.sources({ fact_refs: ["missing-1"] }, deck)[0].title, "missing-1");

/* 法規條文（law_refs）：每個引用都找得到條文，條文只來自全國法規資料庫或教育部主管法規查詢系統；
   法條算進雜湊，沒有法條的卡雜湊不受影響（已確認的卡不會因為加了 laws 欄位而失效） */
const lawIds = new Set((deck.laws || []).map((l) => l.id));
assert(deck.intents.every((c) => (c.law_refs || []).every((r) => lawIds.has(r))), "every law ref resolves");
assert((deck.laws || []).every((l) => l.type === "law" && l.text && /^https:\/\/(law\.moj\.gov\.tw|edu\.law\.moe\.gov\.tw)\//.test(l.url)), "laws come from the two official databases");
assert((deck.laws || []).every((l) => /^lw-[A-Z]{1,2}\d{6,7}-\d+(-\d+)?$/.test(l.id)));
const proposal = deck.intents.find((c) => c.id === "care_proposal");
if (proposal && (proposal.law_refs || []).length) {
  const ls = I.sources(proposal, deck).filter((s) => s.law);
  assert.equal(ls.length, proposal.law_refs.length);
  assert(ls.every((s) => s.text && s.url && /第.+[條點]/.test(s.title)));
  assert.notEqual(I.cardHash(proposal), I.cardHash(Object.assign({}, proposal, { law_refs: [] })), "adding a law citation needs a new confirmation");
}
assert.equal(I.cardHash({ id: "x", answer: "a" }), I.cardHash({ id: "x", answer: "a", law_refs: [] }), "no citation, same hash as before");
assert.deepEqual(I.sources({ law_refs: ["lw-H0000000-1"] }, deck)[0].text, "");
assert.equal(I.sources({ law_refs: ["x"] }, { laws: [{ id: "x", law: "甲", article: "第1條", text: "t", url: "https://evil.example/" }] })[0].url, "", "only official law sites are linked");
assert(I.offices(card, deck)[0].name.length > 0);

/* 錯誤訊息 */
assert.match(I.friendly({ message: "reviewer_only" }), /沒有審核權/);
assert.match(I.friendly({ code: "PGRST202" }), /migration 20261219140000/);
assert.match(I.friendly({ message: "invalid_edits" }), /格式/);

/* 管理員分頁：意圖卡歸在「問校務」 */
assert.equal(S.tabFor({ nodeType: 1, id: "qintentPanel", className: "qbank-panel qintent-panel" }), "qa");

/* migration：兩張表在 private、開 RLS、全部收回；審核員函式先檢查身分；覆寫前留備份；公開函式只給 confirmed */
const sql = read("supabase/migrations/20261219140000_qa_intent_reviews.sql");
for (const t of ["qa_intent_reviews", "qa_intent_review_log"]) {
  assert.match(sql, new RegExp("create table if not exists private\\." + t + " \\("));
  assert.match(sql, new RegExp("alter table private\\." + t + " enable row level security"));
}
assert.match(sql, /revoke all on table private\.qa_intent_reviews, private\.qa_intent_review_log from public, anon, authenticated/);
for (const fn of ["qa_intent_list_reviews", "qa_intent_mark"]) {
  const body = sql.split("create or replace function public." + fn + "(")[1].split("$function$;")[0];
  assert.match(body, /if not public\.is_qa_reviewer\(\) then\s+raise exception 'reviewer_only'/, fn + " checks reviewer");
}
const mark = sql.split("create or replace function public.qa_intent_mark(")[1].split("$function$;")[0];
assert(mark.indexOf("insert into private.qa_intent_review_log") < mark.indexOf("delete from private.qa_intent_reviews"), "backup before withdraw");
assert(mark.indexOf("insert into private.qa_intent_review_log") < mark.indexOf("on conflict (school, card_id) do update"), "backup before overwrite");
const pub = sql.split("create or replace function public.qa_intent_confirmed(")[1].split("$function$;")[0];
assert.match(pub, /r\.status = 'confirmed'/);
assert.doesNotMatch(pub, /reviewed_by|note|username/, "the public gate does not reveal who reviewed or the notes");
assert.match(sql, /grant execute on function public\.qa_intent_confirmed\(text\) to anon, authenticated;/);
assert.match(sql, /revoke all on function public\.qa_intent_mark\(text, text, text, jsonb, text, text, text\) from public, anon;/);
assert.equal((sql.match(/to anon/g) || []).length, 1, "only the confirmed-cards gate is open to anon");
for (const f of I.EDITABLE) assert(sql.includes("'" + f + "'"), f + " is allowed by the database too");

/* 頁面、離線殼層、隱私說明 */
const index = read("docs/index.html"), sw = read("docs/sw.js"), legal = read("docs/legal.html");
for (const f of ["qa-intent-review.js?v=4", "admin-qa-intent-ui.js?v=4", "admin-shell.js?v=3"]) {
  assert(index.includes('<script src="' + f + '" defer></script>'), f + " in index.html");
  assert(sw.includes('"./' + f + '"'), f + " in sw.js SHELL");
}
assert(index.indexOf("admin-qa-intent-ui.js") < index.indexOf("admin-shell.js"), "shell loads after the intent panel");
assert(index.indexOf("qa-intent-review.js") < index.indexOf("admin-qa-intent-ui.js"));
assert.match(legal, /意圖卡/);
const rls = read(".github/workflows/rls-local.yml");
assert.match(rls, /qa_intent_reviews\.test\.sql/);

/* 畫面：在極簡假 DOM 上載入 admin-qa-intent-ui.js，模擬審核員按對、改、先不要、收回 */
function fakeDom() {
  const byId = {};
  class El {
    constructor(tag) { this.tagName = String(tag).toUpperCase(); this.children = []; this.attrs = {}; this.listeners = {}; this.style = {}; this.hidden = false; this._text = ""; this.className = ""; this.value = ""; this.checked = false; this.disabled = false; }
    set id(v) { this._id = v; byId[v] = this; } get id() { return this._id || ""; }
    set textContent(v) { this._text = String(v); this.children = []; } get textContent() { return this._text + this.children.map((c) => c.textContent).join(""); }
    set innerHTML(html) { this._html = html; this.children = []; for (const m of html.matchAll(/<(\w+)[^>]*\bid="([^"]+)"[^>]*>/g)) { const e = new El(m[1]); e.id = m[2]; if (/\bhidden\b/.test(m[0])) e.hidden = true; this.children.push(e); } }
    appendChild(c) { this.children.push(c); return c; }
    insertAdjacentElement(_, e) { this.after = e; return e; }
    setAttribute(k, v) { this.attrs[k] = String(v); } getAttribute(k) { return this.attrs[k] ?? null; }
    addEventListener(k, f) { (this.listeners[k] = this.listeners[k] || []).push(f); }
    fire(k) { (this.listeners[k] || []).forEach((f) => f({ target: this, preventDefault() {} })); }
    all() { return [this].concat(...this.children.map((c) => (c.all ? c.all() : []))); }
  }
  const document = {
    head: new El("head"),
    createElement: (t) => new El(t),
    createTextNode: (x) => ({ textContent: String(x), all: () => [] }),
    getElementById: (id) => byId[id] || null,
    querySelector: (q) => (q === "#viewAdmin > .section-heading" ? new El("div") : null),
  };
  return { document, byId };
}

(async () => {
  const { document, byId } = fakeDom();
  const saved = [];
  const store = [];
  const client = {
    rpc(name, args) {
      if (name === "qa_intent_mark") {
        saved.push(args);
        const i = store.findIndex((r) => r.card_id === args.p_card_id);
        if (i >= 0) store.splice(i, 1);
        if (args.p_status) store.push({ card_id: args.p_card_id, status: args.p_status, edits: args.p_edits, note: args.p_note, card_hash: args.p_card_hash });
      }
      const data = { is_qa_reviewer: true, qa_intent_list_reviews: store.slice(), qa_intent_mark: "2026-12-19T12:00:00Z" }[name];
      return Promise.resolve({ data, error: null });
    },
  };
  const controller = {
    getClient: () => Promise.resolve(client),
    getVerifiedSession: () => Promise.resolve({ user: { id: "u1" }, access_token: "real" }),
    getAccountAccess: () => Promise.resolve({ status: "approved", is_admin: true, admin_role: "owner" }),
    onAuthStateChange: () => Promise.resolve(),
  };
  global.window = { CyNewsQaIntentReview: I, CyNewsAccountAuth: { createController: () => controller } };
  global.document = document;
  global.fetch = (url) => { assert.match(url, /^data\/qa-intents\/cysh\.json\?v=4$/); return Promise.resolve({ ok: true, json: () => Promise.resolve(JSON.parse(JSON.stringify(deck))) }); };
  require(path.join(repo, "docs", "admin-qa-intent-ui.js"));
  const tick = async () => { for (let i = 0; i < 12; i++) await new Promise((r) => setTimeout(r, 0)); };
  await tick();

  assert.equal(byId.qintentPanel.hidden, false, "reviewer sees the panel");
  assert.match(byId.qintentPanel._html, /只有按過「對」的卡才會被問校務使用/);
  assert.match(byId.qintentCounts.textContent, new RegExp("已確認 0.*還沒看 " + N + ".*共 " + N + " 張"));
  assert.match(byId.qintentPos.textContent, new RegExp("第 1 / " + N + " 張"));
  const view = () => byId.qintentView.all();
  const btn = (a) => view().find((e) => e.tagName === "BUTTON" && e.getAttribute("data-a") === a);
  const first = I.order(deck.intents)[0];
  assert(I.needsJudgement(first));
  assert.match(byId.qintentView.textContent, new RegExp(first.title.replace(/[()（）]/g, ".")));
  assert.match(byId.qintentView.textContent, /短答案/);
  assert.match(byId.qintentView.textContent, /出處原文/);

  btn("confirmed").fire("click"); // 對
  await tick();
  assert.deepEqual(Object.keys(saved[0]).sort(), ["p_card_hash", "p_card_id", "p_deck_version", "p_edits", "p_note", "p_school", "p_status"]);
  assert.equal(saved[0].p_card_id, first.id);
  assert.equal(saved[0].p_status, "confirmed");
  assert.equal(saved[0].p_card_hash, I.cardHash(first));
  assert.equal(saved[0].p_deck_version, deck.meta.version);
  assert.match(byId.qintentStatus.textContent, /已記為「對」/);
  assert.match(byId.qintentPos.textContent, new RegExp("第 1 / " + (N - 1) + " 張"), "the confirmed card leaves the todo list");

  const second = I.order(deck.intents)[1];
  btn("edit").fire("click"); // 改
  await tick();
  const answer = byId.qintentEdit_answer;
  assert.equal(answer.value, second.answer);
  answer.value = "改寫後的短答案";
  btn("confirmed").fire("click"); // 改好了，用這版（對）
  await tick();
  assert.equal(saved[1].p_card_id, second.id);
  assert.deepEqual(saved[1].p_edits, { answer: "改寫後的短答案" });
  assert.match(byId.qintentStatus.textContent, /（含修改）/);

  const third = I.order(deck.intents)[2];
  const note = view().find((e) => e.tagName === "INPUT" && e.className === "qintent-note");
  note.value = "等學務處回覆";
  btn("held").fire("click"); // 先不要
  await tick();
  assert.equal(saved[2].p_card_id, third.id);
  assert.equal(saved[2].p_status, "held");
  assert.equal(saved[2].p_note, "等學務處回覆");
  assert.match(byId.qintentCounts.textContent, new RegExp("已確認 2.*先不要 1.*還沒看 " + (N - 3)));

  // 去「已確認」篩選，把第一張收回
  byId.qintentFilters.all().find((e) => e.tagName === "BUTTON" && /^已確認/.test(e.textContent)).fire("click");
  await tick();
  assert.match(byId.qintentPos.textContent, /第 1 \/ 2 張/);
  view().find((e) => e.tagName === "BUTTON" && /^收回/.test(e.textContent)).fire("click");
  await tick();
  assert.equal(saved[3].p_status, null);
  assert.match(byId.qintentStatus.textContent, /已收回/);
  assert.match(byId.qintentCounts.textContent, /已確認 1/);

  // 上線閘門：用存下來的紀錄算，只剩改過的那一張
  const liveNow = I.confirmedDeck(deck, store);
  assert.equal(liveNow.length, 1);
  assert.equal(liveNow[0].answer, "改寫後的短答案");

  console.log("test_qa_intent_review: all passed");
})().catch((e) => { console.error(e); process.exit(1); });
