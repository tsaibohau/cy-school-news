"use strict";
/* 問校務的資訊條：來源檔與建好的檔案一致、每條都有存在的出處、向量檔格式、瀏覽器控制器載不到資訊條時照常可用，
   以及引擎怎麼用資訊條（很像才直接當答案、普通像只列成「相關規定」、引擎已經答了別份文件時不輕易換掉、
   罵人的話不拿規定回）。不跑任何模型。 */
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const Sem = require("../docs/qa-semantic.js");
const QA = require("../docs/assistant-qa.js");
const Facts = require("../tools/qa-facts/build.js");

const ROOT = path.resolve(__dirname, "..");

(async () => {
  /* ---- 來源與建好的檔案 ---- */
  const { problems } = Facts.check();
  assert.deepEqual(problems, [], "tools/qa-facts/cysh 和 docs/data/qa-facts/cysh.json 一致，出處都存在");
  const sources = Facts.readSources();
  assert.ok(sources.length >= 300, "學生手冊與處室頁面的資訊條");
  assert.ok(!sources.some(f => /cysh-handbook-115-4[3-7]$/.test(f.id)), "不含進修部章節");
  assert.ok(sources.every(f => !/^(?:同上|該生|如上)/.test(f.text)), "每條自己看得懂");

  const facts = Sem.readFactsDir(path.join(ROOT, "docs", "data", "qa-facts"));
  const meta = JSON.parse(fs.readFileSync(path.join(ROOT, "docs", "data", "qa-facts", "cysh.json"), "utf8"));
  assert.equal(meta.model, Sem.MODEL_ID);
  assert.equal(meta.dtype, Sem.DTYPE);
  assert.equal(facts.ids.length, sources.length);
  assert.equal(facts.dim, JSON.parse(fs.readFileSync(path.join(ROOT, "docs", "data", "qa-vectors", "manifest.json"), "utf8")).dim, "和段落向量同一個維度");
  /* 一條事實自己的向量，最接近的就是它自己。 */
  const self = Float32Array.from(facts.vectors.subarray(5 * facts.dim, 6 * facts.dim), x => x * facts.scales[5]);
  const top = Sem.rankFacts(facts, self, 3);
  assert.equal(top[0].text, facts.texts[5]);
  assert.ok(top[0].score >= top[1].score);
  assert.throws(() => Sem.rankFacts(facts, new Float32Array(3), 3), /QUERY_DIM/);
  assert.deepEqual(Sem.rankFacts(null, self, 3), []);
  assert.throws(() => Sem.parseFacts(Object.assign({}, meta, { count: 1 }), new ArrayBuffer(8)), /FACTS_DIM/);

  /* ---- 控制器：資訊條讀不到，段落向量照常可用；讀得到時 search 也回傳資訊條 ---- */
  const DIM = facts.dim;
  const manifest = { version: 1, model: Sem.MODEL_ID, dtype: Sem.DTYPE, dim: DIM, shards: [{ name: "s0" }] };
  const shard = Sem.encodeShard([{ id: "cysh-handbook-115-12", hash: "h", quant: [Sem.quantize(self)] }], DIM);
  const factBuf = fs.readFileSync(path.join(ROOT, "docs", "data", "qa-facts", "cysh.bin"));
  function controller(withFacts) {
    const files = { "v/manifest.json": manifest, "v/s0.json": shard.meta, "f/cysh.json": meta };
    return Sem.create({ base: "v/", factsBase: "f/",
      fetchJson: async u => { if (!files[u] || (!withFacts && u.startsWith("f/"))) throw new Error("404"); return files[u]; },
      fetchBuffer: async u => { if (u === "v/s0.bin") return shard.buffer; if (withFacts && u === "f/cysh.bin") return factBuf.buffer.slice(factBuf.byteOffset, factBuf.byteOffset + factBuf.byteLength); throw new Error("404"); },
      loadEmbedder: async () => ({ embed: async () => self }) });
  }
  const without = controller(false);
  assert.equal(await without.start(), true, "沒有資訊條也能用");
  const r0 = await without.search("請假", 5);
  assert.deepEqual(r0.ids, ["cysh-handbook-115-12"]);
  assert.deepEqual(r0.facts, []);
  const withF = controller(true);
  await withF.start();
  const r1 = await withF.search("請假", 5);
  assert.equal(r1.facts[0].text, facts.texts[5]);
  assert.equal(withF.stats().facts, facts.ids.length);

  /* ---- 引擎怎麼用資訊條 ---- */
  const items = [
    { id: "cysh-handbook-115-12", kind: "school_handbook", title: "學生手冊 › 學生請假要點", url: "https://www.cysh.cy.edu.tw/p/a.php", school: "cysh", school_name: "嘉中" },
    { id: "cysh-handbook-115-40", kind: "school_handbook", title: "學生手冊 › 圖書館借書規定", url: "https://www.cysh.cy.edu.tw/p/b.php", school: "cysh", school_name: "嘉中" },
  ];
  const tuning = { pointer: 0.65, school: 0.55, fact: 0.66, factStrong: 0.77, factSpan: 0.03 };
  const leave = "身心調適假以半天或 1 天為單位，一學期最多 3 天。";
  const book = "借書逾期沒還會被停止借書權利；經兩次以上催還仍沒還書，記週末輔導一次。";
  const plan = rows => QA.semanticPlan(items.map(i => i.id), tuning, [0.7, 0.6], rows);
  const none = { status: "insufficient", query: "q", evidence: [], sources: [], related: [] };

  let out = QA.factAnswer("身心調適假一學期可以請幾天", items, { semantic: plan([{ id: items[0].id, text: leave, score: 0.84 }]) }, none);
  assert.equal(out.mode, "fact", "很像：直接當答案");
  assert.equal(out.status, "answered");
  assert.equal(out.reply.text, leave);
  assert.equal(out.sources[0].id, items[0].id);
  assert.match(out.reply.tail, /學生請假要點/);

  out = QA.factAnswer("身心調適假一學期可以請幾天", items, { semantic: plan([{ id: items[0].id, text: leave, score: 0.70 }, { id: items[1].id, text: book, score: 0.68 }]) }, none);
  assert.equal(out.mode, "fact_related", "普通像：列出相關規定");
  assert.ok(out.reply.bullets.includes(leave));
  assert.match(out.reply.tail, /不一定直接回答/);

  out = QA.factAnswer("身心調適假一學期可以請幾天", items, { semantic: plan([{ id: items[0].id, text: leave, score: 0.60 }]) }, none);
  assert.equal(out, none, "不夠像：原本的答案不動");

  const answered = { status: "answered", mode: "rule", query: "q", sources: [{ id: items[1].id }], evidence: [], related: [] };
  out = QA.factAnswer("身心調適假一學期可以請幾天", items, { semantic: plan([{ id: items[0].id, text: leave, score: 0.72 }]) }, answered);
  assert.equal(out, answered, "引擎已經答了：普通像的資訊條不換掉它");
  out = QA.factAnswer("身心調適假一學期可以請幾天", items, { semantic: plan([{ id: items[0].id, text: leave, score: 0.80 }]) }, answered);
  assert.equal(out, answered, "引擎已經答了別份文件：再像也不換掉");
  const same = { status: "answered", mode: "rule", query: "q", sources: [{ id: items[0].id }], evidence: [], related: [] };
  out = QA.factAnswer("身心調適假一學期可以請幾天", items, { semantic: plan([{ id: items[0].id, text: leave, score: 0.80 }]) }, same);
  assert.equal(out.mode, "fact", "引擎答的是同一份文件：用資訊條講得更直接");

  const pointer = { status: "answered", mode: "semantic_pointer", query: "q", sources: [{ id: items[1].id }], evidence: [], related: [] };
  assert.equal(QA.factAnswer("身心調適假一學期可以請幾天", items, { semantic: plan([{ id: items[0].id, text: leave, score: 0.72 }]) }, pointer), pointer, "相關規定只在找不到時出現，不蓋掉語意指標");
  assert.equal(QA.factAnswer("身心調適假一學期可以請幾天", items, { semantic: plan([{ id: items[0].id, text: leave, score: 0.80 }]) }, pointer).mode, "fact");
  const chat = { status: "answered", mode: "chat", query: "q", sources: [], evidence: [] };
  assert.equal(QA.factAnswer("身心調適假一學期可以請幾天", items, { semantic: plan([{ id: items[0].id, text: leave, score: 0.9 }]) }, chat), chat, "閒聊不插規定");
  assert.equal(QA.factAnswer("幹 身心調適假一學期才 3 天", items, { semantic: plan([{ id: items[0].id, text: leave, score: 0.9 }]) }, none), none, "罵人的話不拿規定回");
  assert.equal(QA.factAnswer("身心調適假一學期可以請幾天", items, { semantic: QA.semanticPlan(items.map(i => i.id), tuning, [0.7, 0.6]) }, none), none, "沒有資訊條：和以前一樣");
  assert.equal(QA.factAnswer("身心調適假一學期可以請幾天", items, { semantic: plan([{ id: "cysh-x", text: leave, score: 0.9 }]) }, none), none, "出處不在資料裡就不用");

  /* 網站把資訊條交給引擎，門檻寫在 app.js。 */
  const app = fs.readFileSync(path.join(ROOT, "docs", "app.js"), "utf8");
  assert.match(app, /SEMANTIC_TUNING = \{[^}]*fact: 0\.\d+, factStrong: 0\.\d+, factSpan: 0\.\d+ \}/);
  assert.match(fs.readFileSync(path.join(ROOT, "docs", "qa-semantic.js"), "utf8"), /factsBase === undefined \? "data\/qa-facts\/"/);

  console.log("test_qa_facts: ok");
})().catch(e => { console.error(e); process.exit(1); });
