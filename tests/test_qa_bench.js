"use strict";
/* tools/qa-bench (問校務 embedding benchmark): chunking, max-passage scoring, sharding, RRF,
   metrics and the numbers-only log, with a fake embedder and invented data. No model runs here. */
const assert = require("node:assert/strict");
const lib = require("../tools/qa-bench/lib.js");
const { runShard } = require("../tools/qa-bench/embed.js");
const { aggregate, markdown } = require("../tools/qa-bench/aggregate.js");
const { rankedIds } = require("../tools/qa-bench/baseline.js");
const { smokeQuestions, meta } = require("../tools/qa-bench/questions.js");

/* ---- chunking ---- */
const LONG = Array.from({ length: 700 }, (_, i) => String(i % 7)).join("");
{
  const passages = lib.chunkDocument("借書規則", ["第一段。", "第二段。", "x".repeat(295), LONG]);
  assert.equal(passages[0], "借書規則", "title is its own passage");
  assert.equal(passages[1], "第一段。\n第二段。", "short blocks are packed together");
  assert.equal(passages[2], "x".repeat(295), "a block that does not fit starts a new passage");
  assert.ok(passages.slice(3).every(p => p.length <= 300), "long blocks are split to at most 300 characters");
  assert.equal(passages.slice(3).join(""), LONG, "nothing is lost when splitting");
  const sentences = lib.chunkDocument("", ["甲".repeat(200) + "。" + "乙".repeat(200) + "。"]);
  assert.deepEqual(sentences, ["甲".repeat(200) + "。", "乙".repeat(200) + "。"], "long blocks split at sentence ends");
  assert.deepEqual(lib.chunkDocument("同", ["同"]), ["同"], "duplicate passages dropped");
  assert.ok(lib.chunkDocument("t", Array(50).fill("一二三四五六七八九十")).every(p => p.length <= 300));
}
/* ---- document text ---- */
{
  const blocks = lib.documentBlocks({ id: "cysh-1", detail: { blocks: [] }, summary: "摘要", snippet: "摘錄" });
  assert.deepEqual(blocks, ["摘要", "摘錄"], "condensed notice: summary and snippet");
  const full = lib.documentBlocks({ id: "cysh-2", detail: { blocks: [{ type: "p", text: "內文" }, { type: "list", items: ["一", { text: "二" }] }],
    attachments: [{ embedded_text: "附件\n" + "z".repeat(5000) }] }, summary: "" });
  assert.deepEqual(full.slice(0, 3), ["內文", "一\n二", "附件"]);
  assert.equal(full.slice(2).join("").length, lib.ATTACHMENT_CAP.announcement, "attachment text is truncated");
  const hb = lib.documentBlocks({ id: "cysh-handbook-1", detail: { attachments: [{ embedded_text: "w".repeat(30000) }] } });
  assert.equal(hb.join("").length, lib.ATTACHMENT_CAP.handbook);
  assert.equal(lib.kindOf("cysh-info-3"), "info");
  assert.equal(lib.kindOf("cysh-handbook-115-40"), "handbook");
  assert.equal(lib.kindOf("cysh-123"), "announcement");
}
/* ---- max-passage scoring ---- */
{
  const dim = 2;
  const passages = Float32Array.from([1, 0, 0, 1, 0.6, 0.8, 0.9, 0.1]);
  const passageDoc = [0, 0, 1, 2];
  const rows = lib.rankDocuments(Float32Array.from([0, 1]), passages, passageDoc, ["a", "b", "c"], dim);
  assert.deepEqual(rows.map(r => r[0]), ["a", "b", "c"], "document score is its best passage");
  assert.equal(rows[0][1], 1);
  assert.deepEqual(lib.mergeShardRankings([[["a", 0.5], ["c", 0.1]], [["b", 0.7]]]), ["b", "a", "c"]);
}
/* ---- sharded run with a fake embedder equals one shard ---- */
const fakeEmbedder = {
  async embed(texts) {
    return texts.map(t => {
      const v = new Float32Array(32);
      for (const ch of t) v[ch.codePointAt(0) % 32] += 1;
      const n = Math.hypot(...v) || 1;
      return v.map(x => x / n);
    });
  },
};
const docs = [
  { id: "cysh-handbook-1", kind: "handbook", title: "圖書館借還書規定", passages: ["圖書館借還書規定", "還書請於到期日前送回櫃台"] },
  { id: "cysh-info-1", kind: "info", title: "交通車", passages: ["交通車", "交通車路線與時刻"] },
  { id: "cysh-10", kind: "announcement", title: "段考時間表", passages: ["段考時間表", "第二次段考日程"] },
  { id: "cysh-11", kind: "announcement", title: "社團博覽會", passages: ["社團博覽會", "社團介紹與報名"] },
];
const questions = [
  { id: "q1", q: "書怎麼還", gold: ["cysh-handbook-1"], kind: "handbook", style: "paraphrase", split: "test" },
  { id: "q2", q: "段考時間", gold: ["cysh-10"], kind: "announcement", style: "lexical", split: "test" },
  { id: "q3", q: "交通車路線", gold: ["cysh-info-1"], kind: "info", style: "lexical", split: "dev" },
  { id: "q4", q: "完全無關", gold: ["cysh-99"], kind: "announcement", style: "paraphrase", split: "dev" },
];
(async () => {
  const one = await runShard({ embedder: fakeEmbedder, docs, questions, shard: 0, shards: 1, batch: 3 });
  assert.equal(one.passages, 8);
  assert.equal(one.docs, 4);
  assert.equal(one.query_latencies_ms.length, questions.length);
  const parts = [];
  for (let s = 0; s < 2; s++) parts.push(await runShard({ embedder: fakeEmbedder, docs, questions, shard: s, shards: 2, batch: 2 }));
  assert.equal(parts[0].docs + parts[1].docs, 4, "every document is in exactly one shard");
  for (const q of questions) {
    assert.deepEqual(lib.mergeShardRankings(parts.map(p => p.rankings[q.id])), one.rankings[q.id].map(r => r[0]), "shards merge to the single-shard ranking");
  }
  assert.equal(one.rankings.q2[0][0], "cysh-10");

  /* ---- passage vectors are cached and reused; a changed corpus is recomputed ---- */
  {
    const os = require("node:os"), fs = require("node:fs"), path = require("node:path");
    const file = path.join(fs.mkdtempSync(path.join(os.tmpdir(), "qa-bench-")), "v.bin");
    let passageCalls = 0;
    const counting = { async embed(texts, isQuery) { if (!isQuery) passageCalls++; return fakeEmbedder.embed(texts); } };
    const first = await runShard({ embedder: counting, docs, questions, shard: 0, shards: 1, batch: 3, vectorFile: file });
    const calls = passageCalls;
    const again = await runShard({ embedder: counting, docs, questions, shard: 0, shards: 1, batch: 3, vectorFile: file });
    assert.equal(passageCalls, calls, "second run embeds only the questions");
    assert.equal(again.vectors_cached, true);
    assert.deepEqual(again.rankings, first.rankings, "cached vectors give the same ranking");
    const changed = docs.map((d, i) => i ? d : { ...d, passages: d.passages.concat(["新段落"]) });
    const third = await runShard({ embedder: counting, docs: changed, questions, shard: 0, shards: 1, batch: 3, vectorFile: file });
    assert.equal(third.vectors_cached, false, "different passages are recomputed");
  }

  /* ---- RRF ---- */
  assert.deepEqual(lib.rrf([["a", "b", "c"], ["b", "a", "d"]]), ["a", "b", "c", "d"], "ties broken by best single rank");
  const fused = lib.rrf([["x", "y"], ["y"]]);
  assert.deepEqual(fused, ["y", "x"], "a document in both lists beats one in a single list");
  assert.ok(Math.abs(1 / 61 + 1 / 62 - (1 / (60 + 2) + 1 / (60 + 1))) < 1e-12);

  /* ---- metrics ---- */
  assert.equal(lib.goldRank(["a", "b", "c"], ["c", "z"]), 3);
  assert.equal(lib.goldRank(["a"], ["z"]), Infinity, "never returned = miss");
  const s = lib.summarize([1, 3, 7, Infinity]);
  assert.equal(s["R@1"], 0.25); assert.equal(s["R@3"], 0.5); assert.equal(s["R@5"], 0.5); assert.equal(s["R@10"], 0.75);
  assert.ok(Math.abs(s["MRR@10"] - (1 + 1 / 3 + 1 / 7) / 4) < 1e-12);
  const m = lib.metricsFor(questions, { q1: ["cysh-handbook-1"], q2: ["x", "cysh-10"], q3: [], q4: [] });
  assert.equal(m.test.all.n, 2); assert.equal(m.test.all["R@1"], 0.5); assert.equal(m.test.all["R@3"], 1);
  assert.equal(m.test["style:paraphrase"]["R@1"], 1); assert.equal(m.dev.all["R@10"], 0);
  assert.equal(lib.percentile([5, 1, 3, 2, 4], 50), 3);
  assert.equal(lib.percentile([1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16, 17, 18, 19, 20], 95), 19);
  assert.ok(Math.abs(lib.int8IndexMB(1000, 512) - 0.516) < 1e-9);

  /* ---- aggregate: merge, hybrids, unsupported, incomplete ---- */
  const qmeta = questions.map(meta);
  assert.ok(!("q" in qmeta[0]), "result files never keep the question text");
  const files = [
    { method: "baseline", shard: 0, shards: 1, status: "ok", mode: "real", questions: qmeta, answer_latencies_ms: [10, 20], rankings: { q1: [], q2: ["cysh-10"], q3: ["cysh-11", "cysh-info-1"], q4: [] } },
    ...parts.map((p, i) => ({ method: "bge-zh", shard: i, shards: 2, status: "ok", mode: "real", questions: qmeta, model_bytes: 24e6, ...p })),
    { method: "granite-r2", shard: 0, shards: 2, status: "unsupported", reason: "x" },
    { method: "e5-small", shard: 0, shards: 2, status: "ok", questions: qmeta, ...parts[0] },
  ];
  const report = aggregate(files, ["baseline", "bge-zh", "e5-small", "granite-r2"]);
  assert.equal(report.results["granite-r2"].status, "unsupported");
  assert.equal(report.results["e5-small"].status, "incomplete", "a missing shard is reported, not scored");
  assert.equal(report.results["hybrid-bge-zh"].status, "ok");
  assert.ok(!report.results["hybrid-e5-small"]);
  assert.equal(report.results["bge-zh"].cost.passages, 8);
  assert.equal(report.results["bge-zh"].cost.model_mb, 24);
  assert.equal(report.results.baseline.metrics.test["R@1"] === undefined, true);
  assert.equal(report.results.baseline.metrics.test.all["R@1"], 0.5);
  assert.equal(report.results.baseline.gold_rank.q1, null);

  /* ---- numbers-only log ---- */
  const md = markdown(report);
  for (const line of md.split("\n")) assert.ok(lib.isLogSafe(line), "table line must be numbers and labels only: " + lib.logViolations(line).join(","));
  for (const bad of ["書怎麼還", "cysh-handbook-1", "q001", "圖書館借還書規定", "Error: fetch https://x.supabase.co failed", "cysh-10 0.5"]) {
    assert.equal(lib.isLogSafe(bad), false, "must not be printed: " + bad);
    assert.ok(!lib.safeLine("bge-zh " + bad).includes(bad.split(" ")[0]), "redacted: " + bad);
  }
  assert.equal(lib.safeLine("bge-zh shard 1 passages 120 / 3400"), "bge-zh shard 1 passages 120 / 3400");
  const printed = [];
  const orig = console.log;
  console.log = x => printed.push(x);
  try { lib.say("baseline", "questions", 4, "書怎麼還"); } finally { console.log = orig; }
  assert.equal(printed[0], "baseline questions 4 [redacted]");

  /* ---- questions file ---- */
  const valid = { version: 1, school: "cysh", questions };
  const checked = lib.validateQuestions(valid, new Set(docs.map(d => d.id)));
  assert.ok(checked.ok); assert.equal(checked.missingGold, 1);
  assert.equal(lib.validateQuestions({ version: 1, school: "cysh", questions: [{ id: "a", q: "x", gold: ["other-1"], kind: "handbook", style: "lexical", split: "dev" }] }).ok, false, "gold ids must be cysh-");
  assert.equal(lib.validateQuestions({ version: 1, school: "cysh", questions: [questions[0], questions[0]] }).ok, false, "duplicate ids");
  assert.equal(lib.validateQuestions({ version: 2, school: "cysh", questions: [] }).ok, false);
  const smoke = smokeQuestions(docs);
  assert.ok(smoke.length >= 1 && smoke.every(q => q.gold.length === 1 && /^s\d{3}$/.test(q.id)));

  /* ---- baseline ranking order (stub engine) ---- */
  const QA = {
    browsePlan: () => null,
    readList: () => [{ id: "cysh-11" }, { id: "cysh-10" }],
    answer: (_q, _items, details) => ({ sources: [{ id: "cal-1" }, { id: "cysh-10" }], related: [{ id: "cysh-info-1" }], seen: Object.keys(details) }),
    rank: () => [{ item: { id: "cysh-10" } }, { item: { id: "cysh-handbook-1" } }],
  };
  const ids = rankedIds({ QA, question: "x", items: [], detailsAll: { "cysh-10": { provenance: "official_article" } }, corpusIds: new Set(docs.map(d => d.id)), asOf: "2026-12-11" });
  assert.deepEqual(ids, ["cysh-10", "cysh-info-1", "cysh-handbook-1", "cysh-11"], "sources, related, rank, then candidates; non-corpus rows dropped");

  console.log("qa-bench tests passed");
})().catch(e => { console.error(e); process.exit(1); });

/* ---- workflow plan ---- */
{
  const { plan } = require("../tools/qa-bench/plan.js");
  const p = plan("baseline, bge-zh-s2t,bogus");
  assert.deepEqual(p.methods, ["baseline", "bge-zh-s2t"], "unknown methods are dropped");
  assert.equal(p.matrix.filter(x => x.method === "bge-zh-s2t").length, 2);
  assert.equal(plan("").matrix.filter(x => x.method === "qwen3-0.6b").length, 0, "a push does not run the Qwen3 reference");
  assert.equal(plan("qwen3-0.6b").matrix.length, 6);
  assert.equal(p.matrix.find(x => x.method === "bge-zh-s2t").model_key, plan("bge-zh").matrix[0].model_key, "same model, same cache");
}
