"use strict";
/* 問校務 embedding benchmark: pure helpers (no network, no model).
   Chunking, max-passage document scores, reciprocal rank fusion, metrics, and the
   numbers-only log. Used by corpus.js / embed.js / baseline.js / aggregate.js and by
   tests/test_qa_bench.js (which runs with a fake embedder). */

const PASSAGE_CHARS = 300;
/* Attachment text kept per document. Handbook chapters and school pages are mostly PDF
   text, so they keep more; announcement attachments are often forms and timetables. */
const ATTACHMENT_CAP = { handbook: 20000, info: 12000, announcement: 3000 };
const TOP_N = 100;
const RRF_K = 60;
const KS = [1, 3, 5, 10];

function clean(value) { return String(value == null ? "" : value).replace(/[ 　\s]+/g, " ").trim(); }

function kindOf(id) {
  id = String(id || "");
  if (id.startsWith("cysh-handbook")) return "handbook";
  if (id.startsWith("cysh-info")) return "info";
  return "announcement";
}

function blockText(block) {
  if (!block || typeof block !== "object") return "";
  const parts = [];
  if (block.text) parts.push(clean(block.text));
  if (Array.isArray(block.items)) {
    for (const item of block.items) {
      const text = typeof item === "string" ? item : item && (item.text || "");
      if (clean(text)) parts.push(clean(text));
    }
  }
  return parts.join("\n");
}

/* The text blocks of one document, in reading order: summary, article blocks (or the
   index snippet when the article was condensed), then attachment paragraphs up to a cap. */
function documentBlocks({ id, detail, summary, snippet }) {
  const blocks = [];
  const sum = clean(summary || (detail && detail.summary && detail.summary.text) || "");
  if (sum) blocks.push(sum);
  const body = (detail && Array.isArray(detail.blocks) ? detail.blocks : []).map(blockText).filter(Boolean);
  if (body.length) blocks.push(...body);
  else if (clean(snippet)) blocks.push(clean(snippet));
  let budget = ATTACHMENT_CAP[kindOf(id)] || ATTACHMENT_CAP.announcement;
  for (const att of (detail && Array.isArray(detail.attachments) ? detail.attachments : [])) {
    const text = String(att && att.embedded_text || "");
    if (!text.trim() || budget <= 0) continue;
    for (const para of text.split(/\n+/)) {
      const p = clean(para);
      if (!p || budget <= 0) continue;
      const kept = p.slice(0, budget);
      budget -= kept.length;
      blocks.push(kept);
    }
  }
  return blocks;
}

/* Split one long block at sentence ends, packing sentences up to max; hard-cut anything longer. */
function splitLong(text, max) {
  const sentences = text.split(/(?<=[。！？!?；;])\s*/).filter(Boolean);
  const out = [];
  let buf = "";
  for (let s of sentences) {
    while (s.length > max) {
      if (buf) { out.push(buf); buf = ""; }
      out.push(s.slice(0, max));
      s = s.slice(max);
    }
    if (!s) continue;
    if (buf && buf.length + s.length > max) { out.push(buf); buf = ""; }
    buf += s;
  }
  if (buf) out.push(buf);
  return out;
}

/* Passages of ~max characters. The title is its own passage; whole blocks are packed
   together while they fit (block boundaries respected); a block longer than max is split
   at sentence ends. Duplicate passages within a document are dropped. */
function chunkDocument(title, blocks, max = PASSAGE_CHARS) {
  const passages = [];
  const t = clean(title);
  if (t) passages.push(t.slice(0, max));
  let buf = "";
  const flush = () => { if (buf) { passages.push(buf); buf = ""; } };
  for (const raw of blocks || []) {
    const block = clean(raw);
    if (!block) continue;
    if (block.length > max) { flush(); passages.push(...splitLong(block, max)); continue; }
    if (buf && buf.length + 1 + block.length > max) flush();
    buf = buf ? buf + "\n" + block : block;
  }
  flush();
  const seen = new Set();
  return passages.filter(p => p && !seen.has(p) && seen.add(p));
}

/* Assign documents to n shards, balancing passage counts (deterministic). */
function assignShards(docs, n) {
  const load = new Array(n).fill(0);
  const shardOf = {};
  const order = docs.slice().sort((a, b) => b.passages.length - a.passages.length || (a.id < b.id ? -1 : 1));
  for (const doc of order) {
    let best = 0;
    for (let s = 1; s < n; s++) if (load[s] < load[best]) best = s;
    shardOf[doc.id] = best;
    load[best] += doc.passages.length;
  }
  return shardOf;
}

function dot(a, ao, b, bo, dim) {
  let s = 0;
  for (let i = 0; i < dim; i++) s += a[ao + i] * b[bo + i];
  return s;
}

/* Document score = max passage score. passages: Float32Array (count × dim), passageDoc:
   document index of each passage. Returns [[docId, score], ...] best first, top n. */
function rankDocuments(queryVec, passages, passageDoc, docIds, dim, n = TOP_N) {
  const best = new Float64Array(docIds.length).fill(-Infinity);
  const count = passageDoc.length;
  for (let p = 0; p < count; p++) {
    const s = dot(queryVec, 0, passages, p * dim, dim);
    const d = passageDoc[p];
    if (s > best[d]) best[d] = s;
  }
  const rows = [];
  for (let d = 0; d < docIds.length; d++) if (best[d] > -Infinity) rows.push([docIds[d], best[d]]);
  rows.sort((a, b) => b[1] - a[1] || (a[0] < b[0] ? -1 : 1));
  return rows.slice(0, n);
}

/* Merge per-shard [[id, score]] lists (documents never span shards). */
function mergeShardRankings(lists, n = TOP_N) {
  const rows = [].concat(...lists);
  rows.sort((a, b) => b[1] - a[1] || (a[0] < b[0] ? -1 : 1));
  return rows.slice(0, n).map(r => r[0]);
}

/* Reciprocal rank fusion: score(d) = Σ 1 / (k + rank), rank from 1. */
function rrf(lists, k = RRF_K, n = TOP_N) {
  const score = new Map(), firstRank = new Map();
  for (const list of lists) {
    (list || []).forEach((id, i) => {
      score.set(id, (score.get(id) || 0) + 1 / (k + i + 1));
      firstRank.set(id, Math.min(firstRank.has(id) ? firstRank.get(id) : Infinity, i));
    });
  }
  return [...score.keys()].sort((a, b) => score.get(b) - score.get(a) || firstRank.get(a) - firstRank.get(b) || (a < b ? -1 : 1)).slice(0, n);
}

/* 1-based rank of the first gold id, or Infinity. */
function goldRank(ranked, gold) {
  const set = new Set(gold);
  const i = (ranked || []).findIndex(id => set.has(id));
  return i === -1 ? Infinity : i + 1;
}

function summarize(ranks) {
  const n = ranks.length;
  const out = { n };
  for (const k of KS) out["R@" + k] = n ? ranks.filter(r => r <= k).length / n : null;
  out["MRR@10"] = n ? ranks.reduce((s, r) => s + (r <= 10 ? 1 / r : 0), 0) / n : null;
  return out;
}

/* Metrics for one method: per split, overall and by style and by kind. */
function metricsFor(questions, rankings) {
  const out = {};
  for (const split of ["test", "dev"]) {
    const qs = questions.filter(q => q.split === split);
    const rankOf = q => goldRank(rankings[q.id] || [], q.gold);
    const groups = { all: summarize(qs.map(rankOf)) };
    for (const field of ["style", "kind"]) {
      for (const value of [...new Set(qs.map(q => q[field]))].sort()) {
        groups[field + ":" + value] = summarize(qs.filter(q => q[field] === value).map(rankOf));
      }
    }
    out[split] = groups;
  }
  return out;
}

function median(values) { return percentile(values, 50); }
function percentile(values, p) {
  const v = values.filter(Number.isFinite).slice().sort((a, b) => a - b);
  if (!v.length) return null;
  const idx = Math.min(v.length - 1, Math.max(0, Math.ceil(p / 100 * v.length) - 1));
  return v[idx];
}

/* int8 vectors + one float32 scale per passage. */
function int8IndexMB(passages, dim) { return passages * (dim + 4) / 1e6; }

/* ---------- questions ---------- */
const KINDS = ["handbook", "announcement", "info"], STYLES = ["paraphrase", "lexical"], SPLITS = ["dev", "test"];
function validateQuestions(data, corpusIds) {
  const errors = [];
  if (!data || data.version !== 1 || data.school !== "cysh" || !Array.isArray(data.questions)) return { ok: false, errors: ["format"], questions: [] };
  const seen = new Set();
  let missingGold = 0;
  data.questions.forEach((q, i) => {
    const at = "#" + (i + 1);
    if (!q || typeof q.id !== "string" || !q.id) errors.push(at + " id");
    else if (seen.has(q.id)) errors.push(at + " duplicate id"); else seen.add(q.id);
    if (!q || typeof q.q !== "string" || !q.q.trim()) errors.push(at + " q");
    if (!q || !Array.isArray(q.gold) || !q.gold.length || q.gold.some(g => typeof g !== "string" || !g.startsWith("cysh-"))) errors.push(at + " gold");
    if (!q || !KINDS.includes(q.kind)) errors.push(at + " kind");
    if (!q || !STYLES.includes(q.style)) errors.push(at + " style");
    if (!q || !SPLITS.includes(q.split)) errors.push(at + " split");
    if (corpusIds && q && Array.isArray(q.gold) && !q.gold.some(g => corpusIds.has(g))) missingGold++;
  });
  return { ok: errors.length === 0, errors, missingGold, questions: data.questions };
}

/* ---------- numbers-only log ---------- */
const METHOD_NAMES = ["baseline", "bge-zh", "bge-zh-s2t", "e5-small", "granite-r2", "qwen3-0.6b"];
const LOG_WORDS = new Set([
  ...METHOD_NAMES, ...METHOD_NAMES.filter(m => m !== "baseline").map(m => "hybrid-" + m),
  "method", "split", "group", "n", "R@1", "R@3", "R@5", "R@10", "MRR@10", "test", "dev", "all",
  ...STYLES.map(s => "style:" + s), ...KINDS.map(k => "kind:" + k), "style", "kind",
  "status", "ok", "unsupported", "incomplete", "error", "skipped", "smoke", "real", "bench", "cost", "vectors_cached",
  "model_MB", "passages", "dim", "index_int8_MB", "embed_s", "embed_s_wall", "query_ms_p50", "query_ms_p95", "shards", "runtime_s",
  "docs", "questions", "missing_gold", "invalid", "corpus", "details", "failures", "index_rows", "condensed", "shard", "done",
  "vectors", "written", "changed", "reused", "removed", "bytes", "built", "e2e", "current", "cited", "cited_or_related", "answered", "answered_cited", "first_source", "cfg", "first", "weight", "k", "limit", "pointer", "query_ms_p50", "query_ms_p95",
  ...Array.from({ length: 40 }, (_, i) => "cfg" + (i + 1)), "sources", "mix",
  "baseline_answer_ms_p50", "baseline_answer_ms_p95", "app_items", "gold_not_in_app", "vocab-vectors", "embedded", "[redacted]", "-", "—", "#", "##", "###", ":---", "---:", "|", "=",
]);
const NUMERIC = /^[-+]?(?:\d+(?:\.\d+)?|\.\d+)(?:e[-+]?\d+)?%?$|^[-—–:|=#.,/()]*$/;

function logViolations(line) {
  return String(line).split(/[\s|]+/).filter(tok => tok && !LOG_WORDS.has(tok) && !NUMERIC.test(tok));
}
function isLogSafe(line) { return logViolations(line).length === 0; }
/* Every line printed to the public Actions log goes through here: anything that is not a
   number or a fixed label is replaced, so question text, titles and ids can never appear. */
function safeLine(line) {
  return String(line).split("\n").map(row => row.split(/(\s+|\|)/).map(tok => (!tok || /^\s+$/.test(tok) || tok === "|" || LOG_WORDS.has(tok) || NUMERIC.test(tok)) ? tok : "[redacted]").join("")).join("\n");
}
function say(...parts) { console.log(safeLine(parts.join(" "))); }

function fmt(v, digits = 3) { return v == null || !Number.isFinite(v) ? "-" : Number(v).toFixed(digits); }

/* Markdown tables: only method names, fixed labels and numbers. */
function metricsTable(methods, results, split) {
  const lines = [`### ${split}`, "", "| method | group | n | R@1 | R@3 | R@5 | R@10 | MRR@10 |", "| :--- | :--- | ---: | ---: | ---: | ---: | ---: | ---: |"];
  for (const m of methods) {
    const r = results[m];
    if (!r || !r.metrics) { lines.push(`| ${m} | all | - | - | - | - | - | - |`); continue; }
    const groups = r.metrics[split] || {};
    for (const g of Object.keys(groups)) {
      const s = groups[g];
      lines.push(`| ${m} | ${g} | ${s.n} | ${fmt(s["R@1"])} | ${fmt(s["R@3"])} | ${fmt(s["R@5"])} | ${fmt(s["R@10"])} | ${fmt(s["MRR@10"])} |`);
    }
  }
  return lines.join("\n");
}
function costTable(methods, results) {
  const lines = ["### cost", "", "| method | status | model_MB | dim | passages | index_int8_MB | embed_s | embed_s_wall | query_ms_p50 | query_ms_p95 | shards | runtime_s |",
    "| :--- | :--- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |"];
  for (const m of methods) {
    const c = (results[m] && results[m].cost) || {};
    lines.push(`| ${m} | ${(results[m] && results[m].status) || "-"} | ${fmt(c.model_mb, 1)} | ${c.dim == null ? "-" : c.dim} | ${c.passages == null ? "-" : c.passages} | ${fmt(c.index_int8_mb, 1)} | ${fmt(c.embed_s, 1)} | ${fmt(c.embed_s_wall, 1)} | ${fmt(c.query_ms_p50, 1)} | ${fmt(c.query_ms_p95, 1)} | ${c.shards == null ? "-" : c.shards} | ${fmt(c.runtime_s, 0)} |`);
  }
  return lines.join("\n");
}

module.exports = {
  PASSAGE_CHARS, ATTACHMENT_CAP, TOP_N, RRF_K, KS, METHOD_NAMES,
  clean, kindOf, blockText, documentBlocks, splitLong, chunkDocument, assignShards,
  rankDocuments, mergeShardRankings, rrf, goldRank, summarize, metricsFor, median, percentile, int8IndexMB,
  validateQuestions, logViolations, isLogSafe, safeLine, say, fmt, metricsTable, costTable,
};
