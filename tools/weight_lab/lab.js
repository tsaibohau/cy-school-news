#!/usr/bin/env node
/* Weight lab: measure 問校務 and search on the live 嘉中 corpus, as a guest (titles only) and,
   when member content is given, as a signed-in member (titles + summaries + article text).

   Usage: node tools/weight_lab/lab.js [--member-content FILE] [--out DIR] [--as-of YYYY-MM-DD]

   The report holds numbers, question texts written by us, announcement ids and pass/fail
   flags only: never an answer text, summary or quote, because answers quote member content
   and the repository's Actions logs and artifacts are public. Before anything is written the
   report is checked for pieces of the member content; a hit stops the run (exit 3). */
"use strict";
const fs = require("node:fs");
const path = require("node:path");

const ROOT = path.join(__dirname, "..", "..");
const QA = require(path.join(ROOT, "docs", "assistant-qa.js"));
const Search = require(path.join(ROOT, "docs", "search-query.js"));
const Validity = require(path.join(ROOT, "docs", "announcement-validity.js"));

function arg(name, fallback) {
  const at = process.argv.indexOf(name);
  return at !== -1 && process.argv[at + 1] ? process.argv[at + 1] : fallback;
}
const readJson = file => JSON.parse(fs.readFileSync(file, "utf8"));
const dataFile = name => path.join(ROOT, "docs", "data", name);
const clean = value => String(value == null ? "" : value).replace(/\s+/g, " ").trim();

/* ---- Corpus: what the app gives 問校務 for the 嘉中 scope ---- */
function publicCorpus() {
  const seen = new Set();
  const info = dataFile(path.join("school-info", "cysh.json"));
  return readJson(dataFile("announcements.json")).items
    .concat(readJson(dataFile("archive.json")).items, fs.existsSync(info) ? readJson(info).items : [])
    .filter(item => item && item.id && !seen.has(item.id) && seen.add(item.id))
    .map(item => Object.assign({}, item));
}
/* As docs/app.js applyMemberContent() and assistantDetail() do for a signed-in member. */
function withMemberContent(items, records) {
  const byId = new Map(records.map(row => [String(row.announcement_id), row]));
  const details = {};
  const merged = items.map(item => {
    const row = byId.get(String(item.id));
    if (!row) return item;
    const detail = row.detail && typeof row.detail === "object" && row.detail.provenance === "official_article" &&
      String(row.detail.announcement_id) === String(item.id) ? row.detail : null;
    if (detail) details[String(item.id)] = detail;
    return Object.assign({}, item, { summary: row.summary || "", snippet: row.snippet || "", detail_revision: row.source_hash || "" });
  });
  return { items: merged, details, matched: merged.filter(item => byId.has(String(item.id))).length };
}

/* ---- Benchmarks ---- */
function percentile(values, p) {
  if (!values.length) return 0;
  const sorted = values.slice().sort((a, b) => a - b);
  return sorted[Math.min(sorted.length - 1, Math.floor(p * sorted.length))];
}
function timed(fn, times) {
  const start = process.hrtime.bigint();
  const value = fn();
  times.push(Number(process.hrtime.bigint() - start) / 1e6);
  return value;
}
const ANNOUNCEMENT_ID = /^[a-z]+-\d+$/;
const sourceIds = result => (result.sources || []).map(s => String(s.id));
const shownIds = result => sourceIds(result).concat((result.related || []).map(s => String(s.id)));

/* Your 2026-10-26 labels (tests/fixtures/qa-gold-2026-10-26.json), asked against the live corpus.
   Questions whose labelled answers are all outside this corpus (other schools) are counted apart. */
function goldBenchmark(items, details, options, times) {
  const gold = readJson(path.join(ROOT, "tests", "fixtures", "qa-gold-2026-10-26.json"));
  const ids = new Set(items.map(item => String(item.id)));
  const rows = [];
  for (const row of gold.questions) {
    const inCorpus = (row.answer_ids || []).filter(id => ids.has(id));
    if (!row.no_answer && !inCorpus.length) { rows.push({ q: row.q, skipped: "answers_outside_corpus" }); continue; }
    const opts = Object.assign({}, options, { asOf: gold.as_of });
    const ranked = timed(() => QA.rank(row.q, items, details, opts), times);
    const result = timed(() => QA.answer(row.q, items, details, opts), times);
    const out = { q: row.q, status: result.status, mode: result.mode || "", source_ids: sourceIds(result).slice(0, 3) };
    /* The labels name announcements only. An answer from the calendar, the handbook, a school page, an
       official document or a system link is outside what was labelled: counted as not judged, never as wrong. */
    const top = sourceIds(result)[0] || "";
    out.other_layer = result.status === "answered" && !!top && !ANNOUNCEMENT_ID.test(top);
    if (out.other_layer) out.pass = null;
    else if (row.no_answer) out.pass = result.status !== "answered";
    else {
      out.top1 = !!(ranked[0] && inCorpus.includes(String(ranked[0].item.id)));
      out.top3 = ranked.slice(0, 3).some(r => inCorpus.includes(String(r.item.id)));
      out.shown = shownIds(result).some(id => inCorpus.includes(id));
      out.wrong = result.status === "answered" && !sourceIds(result).some(id => inCorpus.includes(id));
      out.pass = out.shown && !out.wrong;
    }
    rows.push(out);
  }
  const asked = rows.filter(r => !r.skipped), judged = asked.filter(r => !r.other_layer);
  const answerable = judged.filter(r => r.top1 !== undefined), none = judged.filter(r => r.top1 === undefined);
  return {
    questions: rows.length, asked: asked.length, skipped_outside_corpus: rows.length - asked.length,
    other_layer: asked.length - judged.length,
    top1: answerable.filter(r => r.top1).length, top3: answerable.filter(r => r.top3).length, shown: answerable.filter(r => r.shown).length,
    wrong: answerable.filter(r => r.wrong).length, answerable: answerable.length,
    no_answer_ok: none.filter(r => r.pass).length, no_answer: none.length, rows
  };
}
/* Same meaning, different wording: does every question in a group land on the same source? */
function paraphraseBenchmark(items, details, options, times) {
  const fixture = readJson(path.join(ROOT, "tests", "fixtures", "weight-lab", "paraphrase-groups.json"));
  const opts = Object.assign({}, options, { asOf: options.asOf || fixture.as_of });
  const groups = fixture.groups.map(group => {
    const rows = group.questions.map(q => {
      const result = timed(() => QA.answer(q, items, details, opts), times);
      return { q, status: result.status, mode: result.mode || "", top_source: result.status === "answered" ? (sourceIds(result)[0] || "") : "" };
    });
    const tops = new Set(rows.map(r => r.top_source || "(none)"));
    return { id: group.id, label: group.label, answered: rows.filter(r => r.status === "answered").length, total: rows.length, distinct_sources: tops.size, consistent: tops.size === 1, rows };
  });
  return { groups: groups.length, consistent: groups.filter(g => g.consistent).length,
    answered: groups.reduce((n, g) => n + g.answered, 0), total: groups.reduce((n, g) => n + g.total, 0), detail: groups };
}
/* tests/fixtures/search-ranking-cases.json, on the live corpus (cases whose expected notices are present). */
function searchBenchmark(items, options) {
  const cases = readJson(path.join(ROOT, "tests", "fixtures", "search-ranking-cases.json"));
  const ids = new Set(items.map(item => String(item.id)));
  const rows = [];
  for (const split of ["train", "validation"]) for (const test of cases[split] || []) {
    const expected = (test.expected_top_ids || []).filter(id => ids.has(id));
    if (test.expected_top_ids && !expected.length) { rows.push({ split, query: test.query, skipped: "expected_outside_corpus" }); continue; }
    const ranked = Search.select(items, test.query, { asOf: cases.as_of, validity: Validity });
    const rank = expected.length ? ranked.findIndex(r => expected.includes(String(r.item.id))) + 1 : 0;
    rows.push({ split, query: test.query, rank, top1: rank === 1, results: ranked.length });
  }
  const scored = rows.filter(r => !r.skipped);
  const mrr = scored.length ? scored.reduce((s, r) => s + (r.rank ? 1 / r.rank : 0), 0) / scored.length : 0;
  return { cases: rows.length, scored: scored.length, top1: scored.filter(r => r.top1).length, mrr: Math.round(mrr * 1000) / 1000, rows };
}

function run(label, items, details, asOf) {
  const options = { asOf, schoolId: "cysh", scopeLabel: "嘉中", timetableSchool: "cysh",
    calendarEvents: readJson(dataFile("official-calendar-events.json")).map(ev => Object.assign({}, ev, { school_name: "嘉中" })) };
  const times = [];
  const gold = goldBenchmark(items, details, options, times);
  const paraphrase = paraphraseBenchmark(items, details, options, times);
  const search = searchBenchmark(items, options);
  return { label, items: items.length, details: Object.keys(details).length, gold, paraphrase, search,
    latency_ms: { p50: Math.round(percentile(times, 0.5)), p95: Math.round(percentile(times, 0.95)), max: Math.round(percentile(times, 1)) } };
}

/* ---- Leak guard ---- */
function fingerprints(records) {
  const out = new Set();
  const add = text => {
    const t = clean(text).replace(/\s/g, "");
    /* 12-character pieces every 4 characters: any quote of 15 or more characters holds a whole piece. */
    for (let i = 0; i + 12 <= t.length; i += 4) out.add(t.slice(i, i + 12));
  };
  for (const row of records) {
    add(row.summary); add(row.snippet);
    const blocks = row.detail && Array.isArray(row.detail.blocks) ? row.detail.blocks : [];
    blocks.forEach(block => add(block && block.text));
    (row.detail && Array.isArray(row.detail.attachments) ? row.detail.attachments : []).forEach(a => add(a && a.embedded_text));
  }
  return out;
}
/* Public titles are not member content: a piece that also appears in a public title is not a leak. */
function leaks(reportText, prints, publicText) {
  const flat = reportText.replace(/\s/g, "");
  for (const piece of prints) if (flat.includes(piece) && !publicText.includes(piece)) return true;
  return false;
}

function markdown(report) {
  const lines = ["# 權重實驗室報告", "", `- 產生時間：${report.generated_at}`, `- 評估日期（as of）：${report.as_of}`, ""];
  lines.push("| 模式 | 公告數 | 內文數 | 標準題 首位命中 | 前三命中 | 有列出正解 | 答錯 | 該拒答的有拒答 | 其他來源回答（未評分） | 改寫一致 | 搜尋 MRR | p95 延遲 |");
  lines.push("|---|---|---|---|---|---|---|---|---|---|---|---|");
  for (const r of report.runs) {
    const g = r.gold, p = r.paraphrase;
    lines.push(`| ${r.label} | ${r.items} | ${r.details} | ${g.top1}/${g.answerable} | ${g.top3}/${g.answerable} | ${g.shown}/${g.answerable} | ${g.wrong} | ${g.no_answer_ok}/${g.no_answer} | ${g.other_layer}/${g.asked} | ${p.consistent}/${p.groups} | ${r.search.mrr} | ${r.latency_ms.p95}ms |`);
  }
  lines.push("", "標準題（2026-10-26 標註）只標了公告：正解在這份資料裡的題目才計算，其他學校的題目略過；",
    "答案來自行事曆、學生手冊、校網頁面、官方文件或系統入口的，標準題沒有涵蓋，列為「未評分」，不算答錯。",
    "改寫一致＝同一組問法都引用同一個來源。", "");
  for (const r of report.runs) {
    lines.push(`## ${r.label}：改寫題組`, "", "| 題組 | 有回答 | 不同來源數 |", "|---|---|---|");
    r.paraphrase.detail.forEach(g => lines.push(`| ${g.label} | ${g.answered}/${g.total} | ${g.distinct_sources}${g.consistent ? " ✅" : ""} |`));
    lines.push("");
  }
  return lines.join("\n") + "\n";
}

function main() {
  const outDir = arg("--out", path.join(ROOT, "weight-lab-report"));
  const asOf = arg("--as-of", new Date().toLocaleDateString("en-CA", { timeZone: "Asia/Taipei" }));
  const memberFile = arg("--member-content", "");
  const base = publicCorpus();
  const runs = [run("訪客（只有標題）", base, {}, asOf)];
  let records = [];
  if (memberFile && fs.existsSync(memberFile)) {
    records = (readJson(memberFile).records || []).filter(row => row && String(row.announcement_id || "").startsWith("cysh-"));
    const member = withMemberContent(base, records);
    const result = run("會員（含內文）", member.items, member.details, asOf);
    result.member_records = records.length;
    result.member_matched = member.matched;
    runs.push(result);
  }
  const report = { schema_version: 1, generated_at: new Date().toISOString(), as_of: asOf, runs };
  const json = JSON.stringify(report, null, 2), md = markdown(report);
  if (records.length) {
    const publicText = base.map(item => clean(item.title).replace(/\s/g, "")).join("\n");
    if (leaks(json + md, fingerprints(records), publicText)) { console.error("LEAK GUARD: the report contains member content; nothing was written."); process.exit(3); }
  }
  fs.mkdirSync(outDir, { recursive: true });
  fs.writeFileSync(path.join(outDir, "report.json"), json);
  fs.writeFileSync(path.join(outDir, "report.md"), md);
  console.log(md);
}

if (require.main === module) main();
module.exports = { withMemberContent, fingerprints, leaks, run, markdown };
