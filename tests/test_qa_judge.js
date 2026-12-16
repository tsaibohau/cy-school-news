/* 問校務答案裁判：網頁端 qa-judge.js（Gradio API、逾時、不丟錯）與 factVerdict（分數怎麼更正答案）。題目都是改寫過的例句。 */
const assert = require("assert");
const fs = require("fs");
const path = require("path");
const ROOT = path.join(__dirname, "..");
const QA = require(path.join(ROOT, "docs", "assistant-qa.js"));
const J = require(path.join(ROOT, "docs", "qa-judge.js"));

(async () => {
  /* ---- 讀 Gradio 的串流回覆 ---- */
  assert.deepStrictEqual(J.parseStream('event: generating\ndata: null\n\nevent: complete\ndata: [{"scores": [12.5, -30]}]\n\n'), [12.5, -30]);
  assert.strictEqual(J.parseStream('event: error\ndata: {"error": "ZeroGPU quota exceeded"}\n\n'), null, "額度用完：沒有分數");
  assert.strictEqual(J.parseStream("garbage"), null);

  /* ---- judge()：兩段請求、送出的內容、失敗一律回 null ---- */
  const calls = [];
  const ok = (url, init) => {
    calls.push({ url, init });
    if (url.endsWith("/gradio_api/call/judge")) return Promise.resolve({ ok: true, json: () => Promise.resolve({ event_id: "e1" }) });
    return Promise.resolve({ ok: true, text: () => Promise.resolve('event: complete\ndata: [{"scores": [25, -12]}]\n\n') });
  };
  assert.deepStrictEqual(await J.judge("借書逾期會怎樣", ["借書逾期停權。", "身心調適假一學期三天。"], { fetch: ok }), [25, -12]);
  assert.strictEqual(calls.length, 2);
  assert.ok(calls[0].url.startsWith(J.BASE) && calls[1].url.endsWith("/gradio_api/call/judge/e1"));
  const sent = JSON.parse(calls[0].init.body);
  assert.deepStrictEqual(sent.data, ["借書逾期會怎樣", "借書逾期停權。\n身心調適假一學期三天。"], "只送問題和資訊條");
  assert.ok(!/token|user|email/i.test(calls[0].init.body));
  assert.strictEqual(await J.judge("q", ["f"], { fetch: () => Promise.reject(new Error("offline")) }), null, "離線：不丟錯");
  assert.strictEqual(await J.judge("q", ["f"], { fetch: () => Promise.resolve({ ok: false, status: 503 }) }), null, "Space 在睡覺");
  assert.strictEqual(await J.judge("q", ["f", "g"], { fetch: (u) => u.endsWith("judge") ? Promise.resolve({ ok: true, json: () => Promise.resolve({ event_id: "x" }) }) : Promise.resolve({ ok: true, text: () => Promise.resolve('event: complete\ndata: [{"scores": [1]}]\n\n') }) }), null, "分數數目不對就不用");
  const slow = (u, init) => new Promise((resolve, reject) => { init.signal.addEventListener("abort", () => reject(new Error("abort"))); });
  assert.strictEqual(await J.judge("q", ["f"], { fetch: slow, timeout: 50 }), null, "逾時：照原本的答案");
  assert.strictEqual(await J.judge("", ["f"], { fetch: ok }), null);

  /* ---- factVerdict：分數怎麼更正 ---- */
  const items = [
    { id: "cysh-handbook-115-12", kind: "school_handbook", title: "學生手冊 › 學生請假要點", url: "https://www.cysh.cy.edu.tw/p/a.php", school: "cysh", school_name: "嘉中" },
    { id: "cysh-handbook-115-40", kind: "school_handbook", title: "學生手冊 › 圖書館借書規定", url: "https://www.cysh.cy.edu.tw/p/b.php", school: "cysh", school_name: "嘉中" },
  ];
  const tuning = { pointer: 0.65, school: 0.55, fact: 0.66, factStrong: 0.77, factSpan: 0.03 };
  const leave = "身心調適假以半天或 1 天為單位，一學期最多 3 天。";
  const book = "借書逾期沒還會被停止借書權利；經兩次以上催還仍沒還書，記週末輔導一次。";
  const plan = rows => QA.semanticPlan(items.map(i => i.id), tuning, [0.7, 0.6], rows);
  const none = { status: "insufficient", query: "q", evidence: [], sources: [], related: [], reply: { text: "沒有找到。" } };
  const q = "身心調適假一學期可以請幾天";

  const strong = QA.factAnswer(q, items, { semantic: plan([{ id: items[0].id, text: leave, score: 0.84 }]) }, none);
  assert.strictEqual(strong.mode, "fact");
  assert.deepStrictEqual(strong.judge.facts.map(f => f.text), [leave], "送去裁判的是講出來的那條");
  assert.strictEqual(strong.judge.before, none);
  assert.strictEqual(QA.factVerdict(strong, [3]), strong, "中間分數：不動");
  assert.strictEqual(QA.factVerdict(strong, [24]), strong, "有答到：不動");
  let out = QA.factVerdict(strong, [-15]);
  assert.strictEqual(out.status, "insufficient", "很確定沒答到、也沒別條：回到引擎原本的答案");
  assert.strictEqual(out.reply.text, "沒有找到。");
  assert.ok(out.judged && !out.judge);
  assert.strictEqual(QA.factVerdict(strong, null), strong, "裁判沒回來");
  assert.strictEqual(QA.factVerdict(strong, [NaN]), strong);

  const proof = "身心調適假要附家長同意證明，段考期間不能請。";
  const related = QA.factAnswer(q, items, { semantic: plan([{ id: items[0].id, text: leave, score: 0.71 }, { id: items[0].id, text: proof, score: 0.70 }]) }, none);
  assert.strictEqual(related.mode, "fact_related");
  assert.strictEqual(related.judge.facts.length, 2);
  out = QA.factVerdict(related, [26, -20]);
  assert.strictEqual(out.mode, "fact", "相關規定裡有一條答到：直接用它回答");
  assert.strictEqual(out.reply.text, leave);
  assert.match(out.reply.tail, /整理自/);
  out = QA.factVerdict(related, [5, -20]);
  assert.strictEqual(out.mode, "fact_related");
  assert.deepStrictEqual(out.reply.bullets, [leave], "沒答到的那條拿掉");
  out = QA.factVerdict(related, [-14, -20]);
  assert.strictEqual(out.reply.text, "沒有找到。", "全沒答到：回到原本的答案");
  assert.strictEqual(QA.factVerdict(related, [5, 0]), related, "都在中間：不動");

  /* 危機回覆不給裁判改。 */
  assert.strictEqual(QA.factVerdict(Object.assign({}, strong, { crisis: true }), [-30]).crisis, true);
  assert.strictEqual(QA.factVerdict(none, [-30]), none, "不是資訊條給的答案：不動");

  /* ---- 網站接線 ---- */
  const app = fs.readFileSync(path.join(ROOT, "docs", "app.js"), "utf8");
  assert.match(app, /judgeLater\(result, turnIndex, target\)/, "先回答、再更正");
  assert.match(app, /CyNewsJudge\.wake\(\)/, "打開問校務先叫醒 Space");
  const index = fs.readFileSync(path.join(ROOT, "docs", "index.html"), "utf8");
  assert.match(index, /assistant-qa\.js\?v=\d+"><\/script>\n<script type="text\/lazy-assistant" data-lazy-src="qa-judge\.js\?v=\d+">/);
  assert.match(fs.readFileSync(path.join(ROOT, "docs", "sw.js"), "utf8"), /\.\/qa-judge\.js\?v=\d+/);
  console.log("test_qa_judge: ok");
})().catch(e => { console.error(e); process.exit(1); });
