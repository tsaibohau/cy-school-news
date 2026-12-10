"use strict";
/* Build the public 嘉中 passage vectors for 問校務 semantic search (docs/data/qa-vectors/).
     node tools/qa-bench/build-vectors.js OUT_DIR
   Reads only cysh- documents (public by the owner's decision) through the anonymous member_announcement_*
   RPCs, chunks them exactly like the benchmark (lib.chunkDocument), and embeds with the shipped model
   (docs/models, Traditional→Simplified first). Incremental: OUT_DIR's existing vectors are reused for every
   document whose hash (source_hash + chunking version + public title) did not change; only the others are
   fetched and embedded. Writes manifest.json, s0..s7 .json/.bin. The log prints numbers only. */
const fs = require("node:fs");
const path = require("node:path");
const crypto = require("node:crypto");
const lib = require("./lib.js");
const corpus = require("./corpus.js");
const Sem = require("../../docs/qa-semantic.js");

const CHUNKING = "c1";          /* bump when lib.chunkDocument / documentBlocks change (tests pin a fingerprint) */
const SHARDS = 8;
const BATCH = 32;

const sha = text => crypto.createHash("sha256").update(text).digest("hex");

/* A document's version: changes when its source, its public title or the chunking changes. "" source_hash = always rebuilt. */
function docHash(row, title) {
  const source = String(row.source_hash || "");
  return source ? sha(source + "|" + CHUNKING + "|" + title).slice(0, 16) : "";
}

function corpusHash(entries, model) {
  return sha(model + "|" + CHUNKING + "|" + entries.map(e => e.id + ":" + e.hash).sort().join("\n")).slice(0, 32);
}

/* Existing vectors → Map id → { hash, quant } (empty when the model, dimension or chunking differ). */
function loadExisting(dir, dim) {
  const out = new Map();
  try {
    const files = Sem.readVectorDir(dir);
    const m = files.manifest;
    if (m.model !== Sem.MODEL_ID || m.dtype !== Sem.DTYPE || m.chunking !== CHUNKING || m.dim !== dim) return out;
    for (const sh of files.shards) {
      const parsed = Sem.parseShard(sh.meta, sh.buffer, m.dim);
      let p = 0;
      parsed.ids.forEach((id, i) => {
        const quant = [];
        for (let c = 0; c < parsed.counts[i]; c++, p++) quant.push({ scale: parsed.scales[p], q: parsed.vectors.slice(p * m.dim, (p + 1) * m.dim) });
        out.set(id, { hash: parsed.hashes[i] || "", quant });
      });
    }
  } catch (_) { /* nothing usable: rebuild everything */ }
  return out;
}

/* Embed passages (longest first, in batches) → Float32Array vectors in the original order. */
async function embedAll(embedMany, texts, progress = () => {}) {
  const order = texts.map((t, i) => i).sort((a, b) => texts[b].length - texts[a].length);
  const out = new Array(texts.length);
  for (let s = 0; s < order.length; s += BATCH) {
    const idx = order.slice(s, s + BATCH);
    const vecs = await embedMany(idx.map(i => texts[i]));
    idx.forEach((pi, j) => { out[pi] = vecs[j]; });
    if (Math.floor(s / BATCH) % 50 === 0) progress(s + idx.length, order.length);
  }
  return out;
}

/* The pure core: rows (index rows), titles, existing (Map), fetchDetails(ids) → { details },
   embedMany(texts) → vectors, dim. Returns { entries, stats } or throws on a bad fetch. */
async function buildEntries({ rows, titles, existing, fetchDetails, embedMany, dim, progress }) {
  const wanted = rows.map(row => ({ row, title: titles[row.announcement_id] || "", hash: "" }));
  wanted.forEach(w => { w.hash = docHash(w.row, w.title); });
  const reuse = [], rebuild = [];
  for (const w of wanted) {
    const old = existing.get(w.row.announcement_id);
    if (old && w.hash && old.hash === w.hash) reuse.push(w); else rebuild.push(w);
  }
  const { details } = rebuild.length ? await fetchDetails(rebuild.map(w => w.row.announcement_id)) : { details: {} };
  const built = [], texts = [], owner = [];
  let failed = 0, kept = 0, empty = 0;
  for (const w of rebuild) {
    const id = w.row.announcement_id, detail = details[id] || null;
    if (!detail) {
      failed++;
      /* No record this time: keep the old vectors if there are any. */
      const old = existing.get(id);
      if (old) { built.push({ id, hash: old.hash, quant: old.quant }); kept++; continue; }
    }
    const blocks = lib.documentBlocks({ id, detail, summary: w.row.summary, snippet: w.row.snippet });
    const passages = lib.chunkDocument(w.title || (detail && detail.title) || "", blocks);
    /* A document with no title and no text has nothing to find: it is simply not indexed. */
    if (!passages.length) { empty++; continue; }
    const entry = { id, hash: w.hash, passages };
    built.push(entry);
    passages.forEach(p => { texts.push(p); owner.push(entry); });
  }
  if (rebuild.length && failed > Math.max(20, rebuild.length * 0.1)) throw new Error("TOO_MANY_MISSING");
  const t0 = performance.now();
  const vectors = texts.length ? await embedAll(embedMany, texts, progress) : [];
  vectors.forEach((v, i) => { if (v.length !== dim) throw new Error("DIM"); (owner[i].quant = owner[i].quant || []).push(Sem.quantize(v)); });
  const entries = [...reuse.map(w => ({ id: w.row.announcement_id, hash: w.hash, quant: existing.get(w.row.announcement_id).quant })), ...built.filter(e => e.quant)];
  return { entries, stats: { docs: entries.length, reused: reuse.length, changed: rebuild.length - empty - kept, failed, empty, kept, passages_embedded: texts.length, embed_s: (performance.now() - t0) / 1000 } };
}

/* Entries → files { name: Buffer|string } (deterministic: documents sorted by id inside a shard). */
function toFiles(entries, dim, model = Sem.MODEL_ID) {
  const groups = Array.from({ length: SHARDS }, () => []);
  entries.slice().sort((a, b) => (a.id < b.id ? -1 : 1)).forEach(e => groups[Sem.shardOfId(e.id, SHARDS)].push(e));
  const files = {}, shardInfo = [];
  groups.forEach((group, i) => {
    const name = "s" + i, enc = Sem.encodeShard(group, dim);
    files[name + ".json"] = JSON.stringify(enc.meta);
    files[name + ".bin"] = Buffer.from(enc.buffer);
    shardInfo.push({ name, docs: group.length, passages: group.reduce((s, e) => s + e.quant.length, 0), bytes: enc.buffer.byteLength });
  });
  const manifest = { version: Sem.FORMAT_VERSION, model: model, dtype: Sem.DTYPE, dim, chunking: CHUNKING, s2t: "opencc-js@1.4.2 t2cn tw-cn",
    docs: entries.length, passages: shardInfo.reduce((s, x) => s + x.passages, 0), corpus_hash: corpusHash(entries, model), shards: shardInfo };
  files["manifest.json"] = JSON.stringify(manifest, null, 1) + "\n";
  return { files, manifest };
}

function writeFiles(dir, files) {
  fs.mkdirSync(dir, { recursive: true });
  let written = 0, bytes = 0;
  for (const [name, content] of Object.entries(files)) {
    const file = path.join(dir, name), buf = Buffer.isBuffer(content) ? content : Buffer.from(content);
    bytes += buf.length;
    if (fs.existsSync(file) && Buffer.compare(fs.readFileSync(file), buf) === 0) continue;
    fs.writeFileSync(file, buf);
    written++;
  }
  return { written, bytes };
}

async function main() {
  const out = process.argv[2];
  if (!out) { lib.say("error"); process.exit(2); }
  const started = Date.now();
  const rpc = corpus.client(corpus.config());
  const rows = await corpus.fetchIndex(rpc);
  if (!rows || rows.length < 1000) { lib.say("error", "index_rows", rows ? rows.length : 0); process.exit(1); }
  const nodeEmbedder = require("./node-embedder.js");
  const embedder = await nodeEmbedder.create();
  const dim = (await embedder.embed("測試")).length;
  const existing = loadExisting(out, dim);
  const result = await buildEntries({
    rows, titles: corpus.publicTitles(), existing, dim,
    fetchDetails: ids => corpus.fetchDetails(rpc, ids), embedMany: embedder.embedMany,
    progress: (done, total) => lib.say("vectors", "passages", done, "/", total),
  });
  const { files, manifest } = toFiles(result.entries, dim);
  /* Documents without any text are not indexed, so the count can be below the row count; a big drop against the last build is a bad run. */
  if (manifest.docs < 1000 || (existing.size && manifest.docs < existing.size * 0.8)) { lib.say("error", "docs", manifest.docs); process.exit(1); }
  const w = writeFiles(out, files);
  const s = result.stats;
  lib.say("vectors", "docs", s.docs, "reused", s.reused, "changed", s.changed, "removed", Math.max(0, existing.size - s.reused - s.changed - s.kept - s.empty),
    "passages", manifest.passages, "embed_s", s.embed_s.toFixed(1), "bytes", w.bytes, "written", w.written, "runtime_s", ((Date.now() - started) / 1000).toFixed(0));
}

/* The reason goes to a file the workflow uploads (stack text only: no question, title or id is ever in an error here), never to the log. */
if (require.main === module) main().catch(e => {
  try { fs.writeFileSync(process.env.QA_VECTORS_ERROR_FILE || "qa-vectors-error.txt", String(e && e.stack || e).slice(0, 4000)); } catch (_) { /* nothing to add */ }
  lib.say("error");
  process.exit(1);
});
module.exports = { CHUNKING, SHARDS, docHash, corpusHash, loadExisting, embedAll, buildEntries, toFiles, writeFiles };
