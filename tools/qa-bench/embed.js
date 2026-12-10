"use strict";
/* One shard of one embedding method.
   node tools/qa-bench/embed.js METHOD SHARD SHARDS CORPUS_DIR MODELS_DIR OUT_FILE
   Embeds this shard's passages and every question, then writes per question the shard's
   top documents (document score = max passage score). Log: numbers and method names only. */
const fs = require("node:fs");
const path = require("node:path");
const lib = require("./lib.js");
const { METHODS } = require("./methods.js");
const { loadQuestions, meta } = require("./questions.js");

function dirBytes(dir) {
  let total = 0;
  if (!fs.existsSync(dir)) return 0;
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, entry.name);
    total += entry.isDirectory() ? dirBytes(p) : fs.statSync(p).size;
  }
  return total;
}

/* Real embedder: transformers.js feature-extraction pipeline, normalized vectors. */
async function createEmbedder(spec, modelsDir) {
  const { pipeline, env } = await import("@huggingface/transformers");
  env.cacheDir = modelsDir;
  env.allowLocalModels = false;
  const extractor = await pipeline("feature-extraction", spec.model, { device: "cpu", ...spec.load });
  let convert = s => s;
  if (spec.simplified) {
    const OpenCC = require("opencc-js");
    convert = OpenCC.Converter({ from: "tw", to: "cn" });
  }
  return {
    modelBytes: () => dirBytes(path.join(modelsDir, spec.model)),
    async embed(texts, isQuery) {
      const prepared = texts.map(t => { const c = convert(t); return isQuery ? (spec.query ? spec.query(c) : c) : (spec.passage ? spec.passage(c) : c); });
      const out = await extractor(prepared, { pooling: spec.pooling, normalize: true });
      const dim = out.dims[out.dims.length - 1];
      const data = out.data;
      return texts.map((_, i) => Float32Array.from(data.subarray(i * dim, (i + 1) * dim)));
    },
  };
}

/* Shared by the real run and the unit tests (fake embedder). */
/* Passage vectors of one shard, cached between runs (Actions cache keyed by the corpus file
   hash, which covers the corpus and the chunking, plus method and shard layout). The file
   also records the passage texts' hash, so a mismatch is recomputed, never reused. */
function textsHash(texts) { return require("node:crypto").createHash("sha256").update(texts.join("\u0000")).digest("hex"); }
function loadVectors(file, hash) {
  try {
    const meta = JSON.parse(fs.readFileSync(file + ".json", "utf8"));
    if (meta.hash !== hash) return null;
    const buf = fs.readFileSync(file);
    return { dim: meta.dim, matrix: new Float32Array(buf.buffer, buf.byteOffset, buf.byteLength / 4).slice(), embed_ms: meta.embed_ms };
  } catch (_) { return null; }
}
function saveVectors(file, hash, dim, matrix, embedMs) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, Buffer.from(matrix.buffer, matrix.byteOffset, matrix.byteLength));
  fs.writeFileSync(file + ".json", JSON.stringify({ hash, dim, embed_ms: embedMs }));
}

async function runShard({ embedder, docs, questions, shard, shards, batch = 32, progress = () => {}, vectorFile = null }) {
  const shardOf = lib.assignShards(docs, shards);
  const mine = docs.filter(d => shardOf[d.id] === shard);
  const docIds = mine.map(d => d.id);
  const texts = [], passageDoc = [];
  mine.forEach((d, di) => d.passages.forEach(p => { texts.push(p); passageDoc.push(di); }));
  /* Warm up, then embed each question alone (latency as a phone would see it). */
  const warm = questions.slice(0, 3).map(q => q.q);
  if (warm.length) await embedder.embed(warm, true);
  const qVecs = [], latencies = [];
  for (const q of questions) {
    const t0 = performance.now();
    const [v] = await embedder.embed([q.q], true);
    latencies.push(performance.now() - t0);
    qVecs.push(v);
  }
  const dim = qVecs.length ? qVecs[0].length : 0;
  /* Passages longest-first in batches (less padding); vectors go back to their own slot. */
  const hash = textsHash(texts);
  const cached = vectorFile ? loadVectors(vectorFile, hash) : null;
  if (cached && cached.dim === dim && cached.matrix.length === texts.length * dim) {
    const rankings = {};
    questions.forEach((q, i) => { rankings[q.id] = lib.rankDocuments(qVecs[i], cached.matrix, passageDoc, docIds, dim).map(([id, sc]) => [id, Number(sc.toFixed(6))]); });
    return { dim, passages: texts.length, docs: mine.length, embed_ms: cached.embed_ms, vectors_cached: true, query_latencies_ms: latencies, rankings };
  }
  const order = texts.map((t, i) => i).sort((a, b) => texts[b].length - texts[a].length);
  const matrix = new Float32Array(texts.length * dim);
  const t0 = performance.now();
  for (let s = 0; s < order.length; s += batch) {
    const idx = order.slice(s, s + batch);
    const vecs = await embedder.embed(idx.map(i => texts[i]), false);
    idx.forEach((pi, j) => matrix.set(vecs[j], pi * dim));
    if (Math.floor(s / batch) % 50 === 0) progress(s + idx.length, order.length);
  }
  const embedMs = performance.now() - t0;
  if (vectorFile) saveVectors(vectorFile, hash, dim, matrix, embedMs);
  const rankings = {};
  questions.forEach((q, i) => { rankings[q.id] = lib.rankDocuments(qVecs[i], matrix, passageDoc, docIds, dim).map(([id, sc]) => [id, Number(sc.toFixed(6))]); });
  return { dim, passages: texts.length, docs: mine.length, embed_ms: embedMs, vectors_cached: false, query_latencies_ms: latencies, rankings };
}

async function main() {
  const started = Date.now();
  const [name, shardArg, shardsArg, corpusDir, modelsDir, outFile, vectorFile] = process.argv.slice(2);
  const spec = METHODS[name];
  const shard = Number(shardArg), shards = Number(shardsArg);
  const base = { method: name, shard, shards };
  const write = obj => { fs.mkdirSync(path.dirname(outFile), { recursive: true }); fs.writeFileSync(outFile, JSON.stringify({ ...base, ...obj, runtime_s: (Date.now() - started) / 1000 })); };
  if (!spec) { lib.say("error"); process.exit(2); }
  const docs = JSON.parse(fs.readFileSync(path.join(corpusDir, "docs.json"), "utf8"));
  const { questions, mode } = loadQuestions(docs);
  let embedder;
  try {
    embedder = await createEmbedder(spec, path.resolve(modelsDir));
    await embedder.embed(["測試"], true);
  } catch (e) {
    /* Not loadable by transformers.js: recorded as unsupported (the reason stays in the artifact). */
    write({ status: "unsupported", mode, reason: String(e && e.message || e).slice(0, 500) });
    lib.say(name, "shard", shard, "status", "unsupported");
    return;
  }
  const result = await runShard({ embedder, docs, questions, shard, shards, batch: spec.batch, vectorFile: vectorFile || null,
    progress: (done, total) => lib.say(name, "shard", shard, "passages", done, "/", total) });
  write({ status: "ok", mode, questions: questions.map(meta), model_bytes: embedder.modelBytes(), ...result });
  lib.say(name, "shard", shard, "status", "ok", "vectors_cached", result.vectors_cached ? 1 : 0, "passages", result.passages, "embed_s", (result.embed_ms / 1000).toFixed(1),
    "query_ms_p50", lib.median(result.query_latencies_ms).toFixed(1));
}

if (require.main === module) main().catch(e => {
  /* Details go to the artifact file only, never to the public log. */
  try { fs.writeFileSync(process.argv[7], JSON.stringify({ method: process.argv[2], shard: Number(process.argv[3]), status: "error", reason: String(e && e.stack || e).slice(0, 2000) })); } catch (_) { /* nothing to add */ }
  lib.say("error");
  process.exit(1);
});
module.exports = { runShard, createEmbedder, dirBytes };
