/* 問校務 AI 試寫版（管理員試用）：只有管理員、危機訊息不送、出錯只留原答案、額度與金鑰在伺服器端。全部是虛構資料。 */
"use strict";
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const R = require("../docs/qa-rag-trial.js");
const root = path.join(__dirname, "..");
const read = (p) => fs.readFileSync(path.join(root, p), "utf8");

(async () => {
  /* 1. 誰會送出 */
  assert.equal(R.shouldAsk({ isAdmin: true, urgent: "", question: "借書可以借幾本" }), true);
  assert.equal(R.shouldAsk({ isAdmin: false, urgent: "", question: "借書可以借幾本" }), false, "一般會員不送");
  assert.equal(R.shouldAsk({ isAdmin: true, urgent: "self_harm", question: "某句危機訊息" }), false, "危機訊息不送");
  assert.equal(R.shouldAsk({ isAdmin: true, urgent: "", question: "  " }), false);

  /* 2. 資料打包：資訊條門檻、文件取最像的段落、系統初步答案放最後 */
  const items = { a1: { id: "a1", title: "虛構圖書館借閱規則" }, a2: { id: "a2", title: "虛構社團公告", summary: "社團博覽會在活動中心舉行。" } };
  const details = { a1: { announcement_id: "a1", blocks: [{ text: "開放時間為平日早上。" }, { items: ["每人最多借五本書", "借期兩週"] }, { text: "遺失要照價賠償。" }] } };
  const mats = R.buildMaterials("圖書館一次可以借幾本書", {
    facts: [{ text: "虛構：圖書館每人最多借五本。", score: 0.7 }, { text: "低分不該出現", score: 0.2 }],
    docIds: ["a1", "zz"], candidateIds: ["a2", "a1"], items, details,
    engine: { mode: "answer", reply: { text: "每人最多借五本。", bullets: ["借期兩週"] }, sources: [{ title: "虛構圖書館借閱規則" }] },
  });
  assert.deepEqual(mats.map((m) => m.title), ["資訊條", "虛構圖書館借閱規則", "虛構社團公告", "系統初步答案（可能不正確）"]);
  assert.ok(!mats[0].text.includes("低分"), "低分資訊條不送");
  assert.ok(mats[1].text.includes("最多借五本書"), "送最相關的段落");
  assert.ok(mats[1].text.split("\n").length <= 2, "每份文件最多兩段");
  assert.ok(mats[3].text.includes("借期兩週") && mats[3].text.includes("出處：虛構圖書館借閱規則"));
  const chatOnly = R.buildMaterials("你好", { engine: { mode: "chat", summary: "嗨" } });
  assert.equal(chatOnly.length, 0, "閒聊答案不當成資料");
  const big = R.buildMaterials("規定", { docIds: ["b1", "b2", "b3", "b4", "b5", "b6"], items: Object.fromEntries(["b1", "b2", "b3", "b4", "b5", "b6"].map((id) => [id, { id, title: "長文件" + id, summary: "規定".repeat(400) }])) });
  assert.ok(big.length <= 5 && big.reduce((n, m) => n + m.text.length, 0) <= 3500 + 500, "最多 5 份、總長有上限");

  /* 2b. 不送雜訊與進修部規定；公告標日期 */
  assert.equal(R.relevantDoc("早退要怎麼處理", "轉知：某大學冬令營", {}), false, "校外活動轉知不送");
  assert.equal(R.relevantDoc("寒假有什麼營隊可以參加", "轉知：某大學冬令營", {}), true, "問到營隊就送");
  assert.equal(R.relevantDoc("電扇壞了", "員工健康檢查特約專案", { category: "教職員" }), false, "教職員公告不送");
  assert.equal(R.relevantDoc("請假要找誰", "學生手冊 › 進修部學生出缺席管理暨請假規定", {}), false, "沒提進修部就不送進修部規定");
  assert.equal(R.relevantDoc("進修部請假要找誰", "學生手冊 › 進修部學生出缺席管理暨請假規定", {}), true);
  assert.equal(R.labelTitle("虛構行事曆", { date: "2026-09-02" }), "虛構行事曆（2026-09-02 公告）");
  assert.equal(R.labelTitle("學生手冊 › 虛構規定", { date: "2026-09-01", kind: "school_handbook" }), "學生手冊 › 虛構規定");
  const filtered = R.buildMaterials("請假要找誰", {
    docIds: ["n1", "d1", "x1"],
    items: { n1: { id: "n1", title: "學生手冊 › 進修部虛構請假規定", kind: "school_handbook" }, d1: { id: "d1", title: "虛構請假公告", date: "2026-10-01", summary: "請假找導師。" }, x1: { id: "x1", title: "虛構員工補助", category: "教職員", summary: "請假補助。" } },
    details: { n1: { announcement_id: "n1", blocks: [{ text: "進修部請假找夜間教官。" }] } },
  });
  assert.deepEqual(filtered.map((m) => m.title), ["虛構請假公告（2026-10-01 公告）"]);

  /* 2c. 口語 → 正式用語（qa-synonyms.js RETRIEVAL） */
  assert.deepEqual(R.retrievalTerms("早退要怎麼處理"), ["臨時外出", "外出單", "提早離校"]);
  assert.ok(R.retrievalTerms("雨傘不見了去哪找").includes("遺失物"));
  assert.deepEqual(R.retrievalTerms("可以訂外送嗎"), [], "問題已有的正式用語不重複");
  assert.deepEqual(R.retrievalTerms("可以訂外送嗎", true), ["外送"], "全文比對時照樣回傳");
  assert.deepEqual(R.retrievalTerms("今天天氣好好"), []);
  assert.deepEqual(R.mergeIds(["a", "b"], ["c", "a", "d"]), ["a", "c", "b", "d"]);
  const Syn = require("../docs/qa-synonyms.js");
  Syn.RETRIEVAL.forEach((pair) => assert.ok(Array.isArray(pair[0]) && pair[0].length && Array.isArray(pair[1]) && pair[1].length, "每組都有口語與正式用語"));

  /* 3. 送出：帶管理員自己的登入，只送問題、資料與日期 */
  let seen = null;
  const okFetch = async (url, init) => { seen = { url, init }; return { ok: true, json: async () => ({ answer: "最多借五本。", sources: ["虛構圖書館借閱規則"], remaining: 49 }) }; };
  const ok = await R.ask("借幾本", mats, { fetch: okFetch, url: "https://example.supabase.co/", anonKey: "pk", accessToken: "jwt-x", now: Date.UTC(2026, 11, 16, 4) });
  assert.equal(seen.url, "https://example.supabase.co/functions/v1/qa-rag");
  assert.equal(seen.init.headers.authorization, "Bearer jwt-x");
  const sent = JSON.parse(seen.init.body);
  assert.deepEqual(Object.keys(sent).sort(), ["materials", "question", "terms", "today"]);
  assert.deepEqual(sent.terms, [], "沒有口語對照就不送詞");
  await R.ask("早退要怎麼處理", [], { fetch: okFetch, url: "u", accessToken: "t" });
  assert.deepEqual(JSON.parse(seen.init.body).terms, ["早退", "臨時外出", "外出單", "提早離校"], "送出對應的正式用語");
  assert.equal(sent.today, "2026 年 12 月 16 日（週三）");
  assert.deepEqual(ok, { answer: "最多借五本。", sources: ["虛構圖書館借閱規則"], remaining: 49 });

  /* 4. 出錯、額度用完、沒登入：回 error，不丟例外 */
  assert.deepEqual(await R.ask("q", [], { fetch: async () => ({ ok: false, json: async () => ({ error: "quota_exceeded" }) }), url: "u", accessToken: "t" }), { error: "quota_exceeded" });
  assert.deepEqual(await R.ask("q", [], { fetch: async () => ({ ok: false, json: async () => ({ error: "admin_only" }) }), url: "u", accessToken: "t" }), { error: "admin_only" });
  assert.deepEqual(await R.ask("q", [], { fetch: async () => { throw new Error("offline"); }, url: "u", accessToken: "t" }), { error: "unavailable" });
  assert.deepEqual(await R.ask("q", [], { fetch: okFetch, url: "u", accessToken: "" }), { error: "unavailable" }, "沒登入不送");

  /* 5. 卡片：標明測試中、跳脫 HTML、出錯只一行說明 */
  const card = R.renderCard({ answer: "第一行<script>\n第二行", sources: ["A<b>"], remaining: 3 });
  assert.ok(card.includes("AI 試寫版（測試中）") && card.includes("&lt;script&gt;") && !card.includes("<script>") && card.includes("A&lt;b&gt;") && card.includes("還可以試 3 次"));
  assert.ok(R.renderCard({ error: "quota_exceeded" }).includes("用完了"));
  assert.ok(R.renderCard({ error: "weird" }).includes("正式答案"));

  /* 6. 網站接線：只在管理員、非危機時呼叫；卡片在答案重畫後放回去 */
  const app = read("docs/app.js");
  assert.match(app, /R\.shouldAsk\(\{ isAdmin: isAdminAccount\(\), urgent: ctx\.urgent \|\| \(result && result\.crisis\)/);
  assert.match(app, /ragTrialLater\(question, result, turnIndex, target, \{ urgent: urgent,/);
  assert.match(app, /if \(turn && turn\.ragHtml\) ragTrialSlot\(el\.assistantAnswer, turn\.ragHtml\);/);
  assert.ok(read("docs/index.html").includes('data-lazy-src="qa-rag-trial.js?v=3"'));
  assert.ok(read("docs/sw.js").includes('"./qa-rag-trial.js?v=3"'));

  /* 7. 邊緣函式：金鑰只從環境變數讀、先扣額度再呼叫模型、只允許正式網站來源 */
  const fn = read("supabase/functions/qa-rag/index.ts");
  assert.match(fn, /required\("CF_AI_TOKEN"\)/);
  assert.ok(!/[0-9a-f]{32}/.test(fn), "函式裡不寫死帳號編號或金鑰");
  assert.ok(fn.indexOf("qa_rag_take_quota") < fn.indexOf("api.cloudflare.com"), "先扣額度");
  assert.match(fn, /const DAILY_LIMIT = 50/);
  assert.match(fn, /進修部的規定不能套用/, "提示詞說明日間部／進修部");
  assert.match(fn, /allowedOrigins = new Set\(\["https:\/\/tsaibohau\.github\.io"\]\)/);
  assert.ok(fn.indexOf("qa_rag_take_quota") < fn.indexOf("qa_rag_term_passages"), "先扣額度再查全文");
  assert.match(fn, /不要寫出教職員的姓名/);
  /* 提示詞：用字不同但同一件事要用；先讀完資料、真的找不到才說沒寫；仍不准補細節或套別的情境 */
  assert.match(fn, /學生的說法跟標題用字不同沒關係/);
  assert.match(fn, /資料裡真的找不到同一件事，才說「學校的公告和規定裡沒有寫到這點」/);
  assert.match(fn, /不要補資料沒寫的細節，也不要把別的情境的規定拿來套用/);
  assert.ok(!/寧可說沒寫/.test(fn), "不再鼓勵說沒寫");
  const termSql = read("supabase/migrations/20261218120000_qa_rag_term_passages.sql");
  assert.match(termSql, /not public\.is_app_admin\(\)/);
  assert.match(termSql, /like 'cysh-%'/);
  assert.match(termSql, /not like '%進修部%'/);
  assert.match(termSql, /action = 'archive'/);
  assert.match(termSql, /revoke all on function public\.qa_rag_term_passages\(text\[\]\) from public, anon/);
  const sql = read("supabase/migrations/20261217120000_qa_rag_trial.sql");
  assert.match(sql, /enable row level security/);
  assert.match(sql, /not public\.is_app_admin\(\)/);
  assert.match(sql, /revoke all on function public\.qa_rag_take_quota\(integer\) from public, anon/);

  /* 8. 隱私說明 */
  assert.match(read("docs/legal.html"), /Cloudflare Workers AI/);
  console.log("qa rag trial tests passed");
})().catch((e) => { console.error(e); process.exit(1); });
