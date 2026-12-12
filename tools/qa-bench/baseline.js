"use strict";
/* Baseline: today's 問校務 engine (docs/assistant-qa.js and the modules it loads), run in Node
   the way docs/app.js askAssistant() runs it for the 嘉中 scope:
     items  = data/schools/cysh/current.json + archive.json + data/school-info/cysh.json
              (link_status "gone" dropped, deduplicated), with summary/snippet/detail_revision
              merged from member_announcement_index (applyMemberContent);
     candidates = browsePlan ? [] : readList(question, items, options);
     details = the candidates' detail records (assistantDetail: official_article only);
     result  = answer(question, items, details, options).
   Ranked list per question (the engine's full candidate ranking), deduplicated:
     result.sources → result.also[].sources → result.related → rank(question, items, details)
     → remaining readList candidates.
   Only ids in the 3,301-document corpus are kept (calendar and service rows are dropped);
   ids the engine never returns are misses.
   node tools/qa-bench/baseline.js CORPUS_DIR OUT_FILE */
const fs = require("node:fs");
const path = require("node:path");
const lib = require("./lib.js");
const { loadQuestions, meta } = require("./questions.js");

const ROOT = path.resolve(__dirname, "..", "..");
const readItems = f => { try { return JSON.parse(fs.readFileSync(path.join(ROOT, "docs", "data", f), "utf8")).items || []; } catch (_) { return []; } };

function taipeiToday() { return new Date(Date.now() + 8 * 3600000).toISOString().slice(0, 10); }

/* vocab: the 詞彙卡 module and data of the site being run (docs/qa-vocab.js + data/qa-vocab/cysh.json in the same
   docs folder as the assistant-qa.js under test), or null when that version of the site has none. */
function siteVocab(docsDir) {
  const dir = docsDir || path.join(ROOT, "docs");
  const mod = path.join(dir, "qa-vocab.js"), data = path.join(dir, "data", "qa-vocab", "cysh.json");
  if (!fs.existsSync(mod) || !fs.existsSync(data)) return null;
  const Vocab = require(path.resolve(mod));
  Vocab.setCards(JSON.parse(fs.readFileSync(data, "utf8")));
  return Vocab;
}

function appItems(memberIndex, vocab) {
  const seen = new Set();
  const raw = readItems("schools/cysh/current.json").concat(readItems("schools/cysh/archive.json"), readItems("school-info/cysh.json"));
  return raw.filter(item => item && item.id && String(item.school || "cysh") === "cysh" && item.link_status !== "gone" && !seen.has(item.id) && seen.add(item.id))
    .map(item => {
      const copy = Object.assign({}, item);
      const member = memberIndex[item.id];
      if (member) { copy.summary = member.summary || ""; copy.snippet = member.snippet || ""; copy.detail_revision = member.source_hash || ""; }
      return vocab ? vocab.apply(copy) : copy;
    });
}

function appOptions(asOf) {
  let calendar = [], timetables = [];
  try { calendar = JSON.parse(fs.readFileSync(path.join(ROOT, "docs", "data", "calendar-events.json"), "utf8")); } catch (_) { /* none */ }
  try { timetables = JSON.parse(fs.readFileSync(path.join(ROOT, "docs", "data", "class-timetables.json"), "utf8")).timetables || []; } catch (_) { /* none */ }
  const calendarEvents = (Array.isArray(calendar) ? calendar : []).filter(ev => ev && ev.school_id === "cysh" && (ev.start_date || ev.date) && ev.title && ev.provenance)
    .map(ev => Object.assign({}, ev, { school_name: "嘉中" }));
  return {
    scopeLabel: "嘉中", schoolId: "cysh", timetables: timetables.filter(t => t && t.school_id === "cysh"), timetableSchool: "cysh", className: "",
    calendarEvents, relevance: () => null, deep: false, asOf, hour: 12, lastQuestion: "", previousTurn: null, doubt: false,
  };
}

function rankedIds({ QA, question, items, detailsAll, corpusIds, asOf }) {
  const options = appOptions(asOf);
  const listOnly = QA.browsePlan && QA.browsePlan(question);
  const candidates = listOnly ? [] : QA.readList(question, items, options);
  const details = {};
  for (const item of candidates) {
    const d = detailsAll[item.id];
    if (d && d.provenance === "official_article") details[item.id] = d;
  }
  const result = QA.answer(question, items, details, options) || {};
  const out = [], seen = new Set();
  const add = id => { id = String(id || ""); if (id && corpusIds.has(id) && !seen.has(id)) { seen.add(id); out.push(id); } };
  (result.sources || []).forEach(s => add(s && s.id));
  (result.also || []).forEach(row => (row && row.sources || []).forEach(s => add(s && s.id)));
  (result.related || []).forEach(s => add(s && s.id));
  (QA.rank(question, items, details, options) || []).forEach(row => add(row && row.item && row.item.id));
  candidates.forEach(item => add(item && item.id));
  return out.slice(0, lib.TOP_N);
}

async function main() {
  const started = Date.now();
  const [corpusDir, outFile] = process.argv.slice(2);
  const QA = require(path.join(ROOT, "docs", "assistant-qa.js"));
  const docs = JSON.parse(fs.readFileSync(path.join(corpusDir, "docs.json"), "utf8"));
  const detailsAll = JSON.parse(fs.readFileSync(path.join(corpusDir, "details.json"), "utf8"));
  const memberIndex = JSON.parse(fs.readFileSync(path.join(corpusDir, "member-index.json"), "utf8"));
  const corpusIds = new Set(docs.map(d => d.id));
  const { questions, mode } = loadQuestions(docs);
  const items = appItems(memberIndex);
  const itemIds = new Set(items.map(i => i.id));
  const goldNotInApp = questions.filter(q => !q.gold.some(g => itemIds.has(g))).length;
  const asOf = taipeiToday();
  const rankings = {}, latencies = [];
  for (const q of questions) {
    const t0 = performance.now();
    try { rankings[q.id] = rankedIds({ QA, question: q.q, items, detailsAll, corpusIds, asOf }); } catch (_) { rankings[q.id] = []; }
    latencies.push(performance.now() - t0);
  }
  fs.mkdirSync(path.dirname(outFile), { recursive: true });
  fs.writeFileSync(outFile, JSON.stringify({ method: "baseline", shard: 0, shards: 1, status: "ok", mode, questions: questions.map(meta), as_of: asOf, app_items: items.length,
    gold_not_in_app: goldNotInApp, answer_latencies_ms: latencies, rankings, runtime_s: (Date.now() - started) / 1000 }));
  lib.say("baseline", "status", "ok", "questions", questions.length, "app_items", items.length, "gold_not_in_app", goldNotInApp,
    "baseline_answer_ms_p50", lib.median(latencies).toFixed(0), "baseline_answer_ms_p95", lib.percentile(latencies, 95).toFixed(0));
}

if (require.main === module) main().catch(e => {
  try { fs.writeFileSync(process.argv[3], JSON.stringify({ method: "baseline", status: "error", reason: String(e && e.stack || e).slice(0, 2000) })); } catch (_) { /* nothing to add */ }
  lib.say("error");
  process.exit(1);
});
module.exports = { siteVocab, appItems, appOptions, rankedIds };
