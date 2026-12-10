"use strict";
/* End to end: the share of questions whose final answer cites a gold source, for the current
   keyword engine and for the engine with semantic retrieval (docs/assistant-qa.js, the same
   candidate -> details -> answer path docs/app.js askAssistant() runs for the 嘉中 scope).
     node tools/qa-bench/e2e.js CORPUS_DIR OUT_FILE --rankings FILE      semantic ids from a bench result (tuning without a model)
     node tools/qa-bench/e2e.js CORPUS_DIR OUT_FILE --vectors DIR --models DIR   real model + the shipped vector files
   Options: --configs '[{"first":0,"weight":1,"k":60}, ...]' (default: a small grid), --pick-split dev
   "cites a gold source" = a gold id is among the answer's sources (sources, 另見 also[].sources).
   Log: numbers and fixed labels only (never question text, titles or ids). */
const fs = require("node:fs");
const path = require("node:path");
const lib = require("./lib.js");
const { appItems, appOptions } = require("./baseline.js");
const { loadQuestions, meta } = require("./questions.js");

const ROOT = path.resolve(__dirname, "..", "..");
const SEM_N = 20;

/* One question through the app's path. semanticIds: ordered document ids from the embedder, or null (current engine). */
function answerOnce({ QA, question, items, detailsAll, asOf, semantic, tuning }) {
  const options = appOptions(asOf);
  if (semantic && QA.semanticPlan) options.semantic = QA.semanticPlan(semantic.ids, tuning, semantic.scores);
  const listOnly = QA.browsePlan && QA.browsePlan(question);
  const candidates = listOnly ? [] : QA.readList(question, items, options);
  const details = {};
  for (const item of candidates) {
    const d = detailsAll[item.id];
    if (d && d.provenance === "official_article") details[item.id] = d;
  }
  const result = QA.answer(question, items, details, options) || {};
  const sources = [], seen = new Set();
  const add = s => { const id = String(s && s.id || ""); if (id && !seen.has(id)) { seen.add(id); sources.push(id); } };
  (result.sources || []).forEach(add);
  (result.also || []).forEach(row => (row && row.sources || []).forEach(add));
  const related = (result.related || []).map(s => String(s && s.id || "")).filter(Boolean);
  return { status: result.status || "none", mode: result.mode || "", sources, related, candidates: candidates.length };
}

function share(rows, pick) { return rows.length ? rows.filter(pick).length / rows.length : null; }

/* Per split and group: n, cited share, answered share, and how often an answered question cites gold. */
function summarizeCited(questions, outcomes) {
  const out = {};
  for (const split of ["test", "dev"]) {
    const qs = questions.filter(q => q.split === split);
    const groups = { all: qs };
    for (const field of ["style", "kind"]) for (const v of [...new Set(qs.map(q => q[field]))].sort()) groups[field + ":" + v] = qs.filter(q => q[field] === v);
    out[split] = {};
    for (const [name, list] of Object.entries(groups)) {
      const rows = list.map(q => ({ q, o: outcomes[q.id] || { sources: [], related: [], status: "none" } }));
      const cites = r => r.o.sources.some(id => r.q.gold.includes(id));
      const answered = rows.filter(r => r.o.status === "answered");
      out[split][name] = {
        n: rows.length,
        cited: share(rows, cites),
        cited_or_related: share(rows, r => cites(r) || r.o.related.some(id => r.q.gold.includes(id))),
        answered: share(rows, r => r.o.status === "answered"),
        answered_cited: answered.length ? answered.filter(cites).length / answered.length : null,
        first_source: share(rows, r => r.q.gold.includes(r.o.sources[0])),
      };
    }
  }
  return out;
}

/* Grid for the combination rule: RRF weight, how many semantic documents go first, and the pointer answer's minimum similarity. Picked on dev only. */
const DEFAULT_CONFIGS = [];
for (const pointer of [0, 0.55, 0.65]) for (const [first, weight] of [[0, 1], [0, 2], [1, 2], [2, 4]]) DEFAULT_CONFIGS.push({ name: "cfg" + (DEFAULT_CONFIGS.length + 1), first, weight, k: 60, pointer });

function runAll({ QA, questions, items, detailsAll, asOf, semanticFor, configs }) {
  const runs = { current: {} };
  for (const q of questions) runs.current[q.id] = safeAnswer({ QA, question: q.q, items, detailsAll, asOf, semantic: null });
  for (const cfg of configs) {
    runs[cfg.name] = {};
    for (const q of questions) runs[cfg.name][q.id] = safeAnswer({ QA, question: q.q, items, detailsAll, asOf, semantic: semanticFor(q), tuning: cfg });
  }
  return runs;
}
function safeAnswer(args) {
  try { return answerOnce(args); } catch (_) { return { status: "error", mode: "", sources: [], related: [], candidates: 0 }; }
}

/* Semantic ids per question. */
function rankingsSource(file, questions) {
  const data = JSON.parse(fs.readFileSync(file, "utf8"));
  const files = Array.isArray(data) ? data : [data];
  const out = {};
  for (const q of questions) {
    const rows = [].concat(...files.map(f => (f.rankings || {})[q.id] || [])).sort((a, b) => b[1] - a[1] || (a[0] < b[0] ? -1 : 1)).slice(0, SEM_N);
    out[q.id] = { ids: rows.map(r => r[0]), scores: rows.map(r => r[1]) };
  }
  return out;
}

async function realSource({ vectorsDir, modelsDir, questions }) {
  const Sem = require(path.join(ROOT, "docs", "qa-semantic.js"));
  const nodeEmbedder = require("./node-embedder.js");
  const embedder = await nodeEmbedder.create(modelsDir);
  const index = Sem.indexFromFiles(Sem.readVectorDir(vectorsDir));
  const out = {}, latencies = [];
  for (const q of questions) {
    const t0 = performance.now();
    const vec = await embedder.embed(q.q);
    const rows = Sem.rankDocuments(index, vec, SEM_N);
    latencies.push(performance.now() - t0);
    out[q.id] = { ids: rows.map(r => r.id), scores: rows.map(r => r.score) };
  }
  return { ids: out, latencies, passages: index.passages, docs: index.docIds.length };
}

function argValue(name) { const i = process.argv.indexOf(name); return i === -1 ? null : process.argv[i + 1]; }

async function main() {
  const started = Date.now();
  const [corpusDir, outFile] = process.argv.slice(2);
  const QA = require(path.join(ROOT, "docs", "assistant-qa.js"));
  const docs = JSON.parse(fs.readFileSync(path.join(corpusDir, "docs.json"), "utf8"));
  const detailsAll = JSON.parse(fs.readFileSync(path.join(corpusDir, "details.json"), "utf8"));
  const memberIndex = JSON.parse(fs.readFileSync(path.join(corpusDir, "member-index.json"), "utf8"));
  const loaded = loadQuestions(docs), mode = loaded.mode;
  const onlySplit = argValue("--split");
  const questions = onlySplit ? loaded.questions.filter(q => q.split === onlySplit) : loaded.questions;
  const items = appItems(memberIndex);
  const asOf = new Date(Date.now() + 8 * 3600000).toISOString().slice(0, 10);
  const configs = argValue("--configs") ? JSON.parse(argValue("--configs")) : DEFAULT_CONFIGS;
  let semantic, extra = {};
  if (argValue("--rankings")) semantic = rankingsSource(argValue("--rankings"), questions);
  else {
    const real = await realSource({ vectorsDir: argValue("--vectors"), modelsDir: argValue("--models"), questions });
    semantic = real.ids;
    extra = { query_ms_p50: lib.median(real.latencies), query_ms_p95: lib.percentile(real.latencies, 95), passages: real.passages, index_docs: real.docs };
  }
  const t0 = performance.now();
  const runs = runAll({ QA, questions, items, detailsAll, asOf, semanticFor: q => semantic[q.id] || { ids: [], scores: [] }, configs });
  const summaries = {};
  for (const name of Object.keys(runs)) summaries[name] = summarizeCited(questions, runs[name]);
  fs.mkdirSync(path.dirname(outFile), { recursive: true });
  fs.writeFileSync(outFile, JSON.stringify({ mode, as_of: asOf, questions: questions.map(meta), configs, summaries, ...extra, runtime_s: (Date.now() - started) / 1000,
    outcomes: Object.fromEntries(Object.entries(runs).map(([n, r]) => [n, Object.fromEntries(Object.entries(r).map(([id, o]) => [id, { status: o.status, sources: o.sources, related: o.related }]))])) }, null, 1));
  const md = markdown({ mode, configs, summaries, extra });
  fs.writeFileSync(outFile.replace(/\.json$/, ".md"), md);
  for (const line of md.split("\n")) lib.say(line);
  if (process.env.GITHUB_STEP_SUMMARY) fs.appendFileSync(process.env.GITHUB_STEP_SUMMARY, lib.safeLine(md) + "\n");
  lib.say("e2e", "questions", questions.length, "runtime_s", ((performance.now() - t0) / 1000).toFixed(0));
}

function markdown({ mode, configs, summaries, extra }) {
  const f = v => lib.fmt(v);
  const out = [`## e2e ${mode}`, ""];
  out.push("| cfg | first | weight | k | pointer |", "| :--- | ---: | ---: | ---: | ---: |");
  configs.forEach(c => out.push(`| ${c.name} | ${c.first} | ${c.weight} | ${c.k} | ${c.pointer || 0} |`));
  for (const split of ["test", "dev"]) {
    out.push("", `### ${split}`, "", "| method | group | n | cited | cited_or_related | answered | answered_cited | first_source |", "| :--- | :--- | ---: | ---: | ---: | ---: | ---: | ---: |");
    for (const name of Object.keys(summaries)) {
      for (const [g, s] of Object.entries(summaries[name][split])) out.push(`| ${name} | ${g} | ${s.n} | ${f(s.cited)} | ${f(s.cited_or_related)} | ${f(s.answered)} | ${f(s.answered_cited)} | ${f(s.first_source)} |`);
    }
  }
  if (extra && extra.query_ms_p50 != null) out.push("", `query_ms_p50 ${f(extra.query_ms_p50)} query_ms_p95 ${f(extra.query_ms_p95)} passages ${extra.passages} docs ${extra.index_docs}`);
  return out.join("\n") + "\n";
}

if (require.main === module) main().catch(e => {
  try { fs.writeFileSync(process.argv[3], JSON.stringify({ status: "error", reason: String(e && e.stack || e).slice(0, 2000) })); } catch (_) { /* nothing to add */ }
  lib.say("error");
  process.exit(1);
});
module.exports = { answerOnce, summarizeCited, runAll, DEFAULT_CONFIGS, rankingsSource, markdown };
