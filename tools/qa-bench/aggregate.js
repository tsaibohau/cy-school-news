"use strict";
/* Merge shard results, add the RRF hybrids (baseline + each model), compute metrics.
   node tools/qa-bench/aggregate.js SHARDS_DIR OUT_DIR
   Writes OUT_DIR/results.json and OUT_DIR/results.md and prints the tables
   (method names, fixed labels and numbers only). */
const fs = require("node:fs");
const path = require("node:path");
const lib = require("./lib.js");

const EMBED_METHODS = lib.METHOD_NAMES.filter(m => m !== "baseline");

function readShardFiles(dir) {
  const out = [];
  const walk = d => {
    if (!fs.existsSync(d)) return;
    for (const e of fs.readdirSync(d, { withFileTypes: true })) {
      const p = path.join(d, e.name);
      if (e.isDirectory()) walk(p);
      else if (e.name.endsWith(".json")) { try { out.push(JSON.parse(fs.readFileSync(p, "utf8"))); } catch (_) { /* unreadable: counts as missing */ } }
    }
  };
  walk(dir);
  return out;
}

/* files: shard result objects. requested: method names that were run. */
function aggregate(files, requested) {
  const byMethod = {};
  for (const f of files) if (f && f.method) (byMethod[f.method] = byMethod[f.method] || []).push(f);
  const questions = (files.find(f => Array.isArray(f.questions)) || {}).questions || [];
  const mode = (files.find(f => f.mode) || {}).mode || "unknown";
  const results = {};
  const rankingsOf = {};
  for (const m of requested) {
    const shards = byMethod[m] || [];
    const expected = shards.length ? shards[0].shards || 1 : 0;
    if (shards.some(s => s.status === "unsupported")) {
      results[m] = { status: "unsupported", reason: (shards.find(s => s.status === "unsupported") || {}).reason || "" };
      continue;
    }
    const okShards = shards.filter(s => s.status === "ok");
    const distinct = new Set(okShards.map(s => s.shard));
    if (!expected || distinct.size !== expected) {
      results[m] = { status: "incomplete", shards_ok: distinct.size, shards_expected: expected, errors: shards.filter(s => s.status === "error").map(s => s.reason || "") };
      continue;
    }
    const rankings = {};
    if (m === "baseline") Object.assign(rankings, okShards[0].rankings);
    else for (const q of questions) rankings[q.id] = lib.mergeShardRankings(okShards.map(s => s.rankings[q.id] || []));
    rankingsOf[m] = rankings;
    const cost = { shards: expected, runtime_s: okShards.reduce((s, x) => s + (x.runtime_s || 0), 0) };
    if (m === "baseline") {
      cost.query_ms_p50 = lib.median(okShards[0].answer_latencies_ms || []);
      cost.query_ms_p95 = lib.percentile(okShards[0].answer_latencies_ms || [], 95);
    } else {
      const first = okShards.find(s => s.shard === 0) || okShards[0];
      cost.model_mb = (first.model_bytes || 0) / 1e6;
      cost.dim = first.dim;
      cost.passages = okShards.reduce((s, x) => s + x.passages, 0);
      cost.index_int8_mb = lib.int8IndexMB(cost.passages, cost.dim);
      cost.vectors_cached = okShards.every(x => x.vectors_cached);
      cost.embed_s = okShards.reduce((s, x) => s + x.embed_ms, 0) / 1000;
      cost.embed_s_wall = Math.max(...okShards.map(x => x.embed_ms)) / 1000;
      cost.query_ms_p50 = lib.median(first.query_latencies_ms || []);
      cost.query_ms_p95 = lib.percentile(first.query_latencies_ms || [], 95);
    }
    results[m] = { status: "ok", cost, extra: m === "baseline" ? { app_items: okShards[0].app_items, gold_not_in_app: okShards[0].gold_not_in_app, as_of: okShards[0].as_of } : undefined };
  }
  if (rankingsOf.baseline) {
    for (const m of EMBED_METHODS) {
      if (!rankingsOf[m]) continue;
      const h = "hybrid-" + m, rankings = {};
      for (const q of questions) rankings[q.id] = lib.rrf([rankingsOf.baseline[q.id] || [], rankingsOf[m][q.id] || []]);
      rankingsOf[h] = rankings;
      results[h] = { status: "ok", cost: {} };
    }
  }
  for (const m of Object.keys(rankingsOf)) {
    results[m].metrics = lib.metricsFor(questions, rankingsOf[m]);
    results[m].gold_rank = Object.fromEntries(questions.map(q => { const r = lib.goldRank(rankingsOf[m][q.id], q.gold); return [q.id, Number.isFinite(r) ? r : null]; }));
  }
  const order = [...requested, ...EMBED_METHODS.map(m => "hybrid-" + m).filter(h => results[h])];
  return { mode, questions: questions.length, order, results };
}

function markdown(report) {
  const methods = report.order;
  const fullTest = lib.metricsTable(methods, report.results, "test");
  const fullDev = lib.metricsTable(methods, report.results, "dev");
  return [`## bench ${report.mode}`, "", `questions ${report.questions}`, "", fullTest, "", fullDev, "", lib.costTable(methods.filter(m => !m.startsWith("hybrid-")), report.results), ""].join("\n");
}

function main() {
  const [shardsDir, outDir, methodsArg] = process.argv.slice(2);
  const requested = String(methodsArg || lib.METHOD_NAMES.join(",")).split(",").map(s => s.trim()).filter(m => lib.METHOD_NAMES.includes(m));
  const report = aggregate(readShardFiles(shardsDir), requested);
  report.generated_at = new Date().toISOString();
  fs.mkdirSync(outDir, { recursive: true });
  fs.writeFileSync(path.join(outDir, "results.json"), JSON.stringify(report, null, 1));
  const md = markdown(report);
  fs.writeFileSync(path.join(outDir, "results.md"), md);
  for (const line of md.split("\n")) lib.say(line);
  if (process.env.GITHUB_STEP_SUMMARY) fs.appendFileSync(process.env.GITHUB_STEP_SUMMARY, lib.safeLine(md) + "\n");
  if (requested.some(m => !report.results[m] || report.results[m].status === "incomplete")) process.exitCode = 1;
}

if (require.main === module) main();
module.exports = { aggregate, markdown, readShardFiles };
