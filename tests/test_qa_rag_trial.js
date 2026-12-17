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

  /* 3. 送出：帶管理員自己的登入，只送問題、資料與日期 */
  let seen = null;
  const okFetch = async (url, init) => { seen = { url, init }; return { ok: true, json: async () => ({ answer: "最多借五本。", sources: ["虛構圖書館借閱規則"], remaining: 49 }) }; };
  const ok = await R.ask("借幾本", mats, { fetch: okFetch, url: "https://example.supabase.co/", anonKey: "pk", accessToken: "jwt-x", now: Date.UTC(2026, 11, 16, 4) });
  assert.equal(seen.url, "https://example.supabase.co/functions/v1/qa-rag");
  assert.equal(seen.init.headers.authorization, "Bearer jwt-x");
  const sent = JSON.parse(seen.init.body);
  assert.deepEqual(Object.keys(sent).sort(), ["materials", "question", "today"]);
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
  assert.ok(read("docs/index.html").includes('data-lazy-src="qa-rag-trial.js?v=1"'));
  assert.ok(read("docs/sw.js").includes('"./qa-rag-trial.js?v=1"'));

  /* 7. 邊緣函式：金鑰只從環境變數讀、先扣額度再呼叫模型、只允許正式網站來源 */
  const fn = read("supabase/functions/qa-rag/index.ts");
  assert.match(fn, /required\("CF_AI_TOKEN"\)/);
  assert.ok(!/[0-9a-f]{32}/.test(fn), "函式裡不寫死帳號編號或金鑰");
  assert.ok(fn.indexOf("qa_rag_take_quota") < fn.indexOf("api.cloudflare.com"), "先扣額度");
  assert.match(fn, /const DAILY_LIMIT = 50/);
  assert.match(fn, /allowedOrigins = new Set\(\["https:\/\/tsaibohau\.github\.io"\]\)/);
  const sql = read("supabase/migrations/20261217120000_qa_rag_trial.sql");
  assert.match(sql, /enable row level security/);
  assert.match(sql, /not public\.is_app_admin\(\)/);
  assert.match(sql, /revoke all on function public\.qa_rag_take_quota\(integer\) from public, anon/);

  /* 8. 隱私說明 */
  assert.match(read("docs/legal.html"), /Cloudflare Workers AI/);
  console.log("qa rag trial tests passed");
})().catch((e) => { console.error(e); process.exit(1); });
