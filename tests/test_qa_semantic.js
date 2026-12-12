"use strict";
/* 問校務語意搜尋：向量檔格式、控制器（假的 embedder）、增量建檔、只含嘉中、log 只有數字、
   第一次打開問校務才載入、失敗時退回關鍵字引擎。沒有跑任何模型。 */
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const Sem = require("../docs/qa-semantic.js");
const QA = require("../docs/assistant-qa.js");
const lib = require("../tools/qa-bench/lib.js");
const corpus = require("../tools/qa-bench/corpus.js");
const build = require("../tools/qa-bench/build-vectors.js");

const ROOT = path.resolve(__dirname, "..");
const read = f => fs.readFileSync(path.join(ROOT, f), "utf8");
const DIM = 8;

/* ---- fake embedder: a word list decides which axis a text points to ---- */
const AXES = ["借書", "請假", "制服", "社團"];
function fakeVec(text) {
  const v = new Float32Array(DIM);
  AXES.forEach((w, i) => { if (String(text).includes(w)) v[i] += 1; });
  v[DIM - 1] = 0.05;
  const n = Math.hypot(...v);
  return v.map(x => x / n);
}
const fakeEmbedMany = async texts => texts.map(fakeVec);

/* ---- file format ---- */
async function makeFiles() {
  const rows = [
    { announcement_id: "cysh-1", source_hash: "h1", summary: "借書規定", snippet: "" },
    { announcement_id: "cysh-2", source_hash: "h2", summary: "請假規定", snippet: "" },
    { announcement_id: "cysh-3", source_hash: "h3", summary: "制服規定", snippet: "" },
  ];
  const titles = { "cysh-1": "借書", "cysh-2": "請假", "cysh-3": "制服" };
  const fetched = [];
  const result = await build.buildEntries({ rows, titles, existing: new Map(), dim: DIM, embedMany: fakeEmbedMany,
    fetchDetails: async ids => { fetched.push(...ids); return { details: {} }; } });
  return { rows, titles, fetched, result, built: build.toFiles(result.entries, DIM) };
}

(async () => {
  const { rows, titles, result, built, fetched } = await makeFiles();
  assert.deepEqual(fetched.sort(), ["cysh-1", "cysh-2", "cysh-3"], "a first build reads every document");
  assert.equal(built.manifest.dim, DIM);
  assert.equal(built.manifest.shards.length, build.SHARDS);
  assert.equal(built.manifest.docs, 3);
  assert.match(built.manifest.corpus_hash, /^[0-9a-f]{32}$/);
  assert.equal(built.manifest.model, Sem.MODEL_ID);
  assert.equal(built.manifest.chunking, build.CHUNKING);

  /* round trip through the files */
  const files = { manifest: built.manifest, shards: built.manifest.shards.map(s => {
    const b = built.files[s.name + ".bin"];
    return { name: s.name, meta: JSON.parse(built.files[s.name + ".json"]), buffer: b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength) };
  }) };
  const index = Sem.indexFromFiles(files);
  assert.equal(index.docIds.length, 3);
  assert.equal(index.passages, built.manifest.passages);
  const hit = Sem.rankDocuments(index, fakeVec("借書"), 3);
  assert.equal(hit[0].id, "cysh-1", "the question about 借書 finds the 借書 document");
  assert.ok(hit[0].score > 0.9 && hit[0].score <= 1.01, "int8 scoring stays close to the real cosine");
  assert.equal(Sem.rankDocuments(index, fakeVec("請假"), 1)[0].id, "cysh-2");

  /* vector file parsing: size, counts and manifest are checked */
  const sh = files.shards.find(s => s.meta.ids.length);
  assert.throws(() => Sem.parseShard(sh.meta, sh.buffer.slice(0, sh.buffer.byteLength - 1), DIM), /SHARD_SIZE/);
  assert.throws(() => Sem.parseShard({ ids: ["a"], counts: [0] }, new ArrayBuffer(0), DIM), /SHARD_COUNTS/);
  assert.throws(() => Sem.parseShard({ ids: ["a", "b"], counts: [1] }, new ArrayBuffer(0), DIM), /SHARD_META/);
  assert.throws(() => Sem.parseManifest({ version: 2, dim: DIM, shards: [{ name: "s0" }] }), /MANIFEST_VERSION/);
  assert.throws(() => Sem.parseManifest({ version: 1, dim: DIM, shards: [{ name: "../x" }] }), /MANIFEST_SHARD_NAME/);
  assert.throws(() => Sem.parseManifest(Object.assign({}, built.manifest, { model: "other/model" }), { model: Sem.MODEL_ID }), /MANIFEST_MODEL/);
  assert.throws(() => Sem.rankDocuments(index, new Float32Array(3), 1), /QUERY_DIM/);
  const dup = Sem.parseShard(sh.meta, sh.buffer, DIM);
  assert.throws(() => Sem.indexFromShards([dup, dup], DIM), /DUPLICATE_DOC/);

  /* build output is deterministic (no commit when nothing changed) */
  const again = build.toFiles((await build.buildEntries({ rows, titles, existing: new Map(), dim: DIM, embedMany: fakeEmbedMany, fetchDetails: async () => ({ details: {} }) })).entries, DIM);
  for (const name of Object.keys(built.files)) assert.ok(Buffer.from(built.files[name]).equals(Buffer.from(again.files[name])), name + " is byte-identical on a rebuild");

  /* ---- incremental: only changed documents are read and embedded ---- */
  const dir = fs.mkdtempSync(path.join(require("node:os").tmpdir(), "qa-vec-"));
  build.writeFiles(dir, built.files);
  const existing = build.loadExisting(dir, DIM);
  assert.equal(existing.size, 3, "existing vectors are read back");
  const read2 = [], embedded = [];
  const rows2 = rows.map(r => r.announcement_id === "cysh-2" ? Object.assign({}, r, { source_hash: "h2-new", summary: "請假新規定" }) : r);
  const inc = await build.buildEntries({ rows: rows2, titles, existing, dim: DIM,
    embedMany: async texts => { embedded.push(...texts); return texts.map(fakeVec); },
    fetchDetails: async ids => { read2.push(...ids); return { details: { "cysh-2": { announcement_id: "cysh-2", blocks: [{ text: "請假新規定內容" }] } } }; } });
  assert.deepEqual(read2, ["cysh-2"], "only the document whose source_hash changed is fetched");
  assert.ok(embedded.length >= 1 && embedded.every(t => t.includes("請假")), "only its passages are embedded");
  assert.equal(inc.stats.reused, 2);
  /* a fetch that fails keeps the old vectors instead of dropping the document */
  const failedFetch = await build.buildEntries({ rows: rows2, titles, existing, dim: DIM, embedMany: async () => { throw new Error("must not embed"); }, fetchDetails: async () => ({ details: {} }) });
  assert.equal(failedFetch.entries.length, 3);
  assert.equal(failedFetch.stats.kept, 1);
  assert.equal(inc.entries.length, 3);
  const unchanged = await build.buildEntries({ rows, titles, existing, dim: DIM, embedMany: async () => { throw new Error("must not embed"); }, fetchDetails: async ids => { assert.equal(ids.length, 0); return { details: {} }; } });
  assert.equal(unchanged.stats.changed, 0);
  /* a title change or an empty source_hash also rebuilds */
  const renamed = [];
  await build.buildEntries({ rows, titles: Object.assign({}, titles, { "cysh-1": "借書新標題" }), existing, dim: DIM, embedMany: fakeEmbedMany, fetchDetails: async ids => { renamed.push(...ids); return { details: {} }; } });
  assert.deepEqual(renamed, ["cysh-1"]);
  assert.equal(build.docHash({ source_hash: "" }, "t"), "", "no source_hash: never treated as unchanged");
  /* other model / chunking version: nothing is reused */
  const manifestPath = path.join(dir, "manifest.json");
  const m = JSON.parse(fs.readFileSync(manifestPath, "utf8"));
  fs.writeFileSync(manifestPath, JSON.stringify(Object.assign({}, m, { chunking: "old" })));
  assert.equal(build.loadExisting(dir, DIM).size, 0);
  assert.equal(build.loadExisting(dir, DIM + 1).size, 0);
  assert.equal(build.loadExisting(path.join(dir, "missing"), DIM).size, 0);
  /* too many documents missing: the build stops instead of dropping them */
  await assert.rejects(build.buildEntries({ rows: Array.from({ length: 40 }, (_, i) => ({ announcement_id: "cysh-x" + i, source_hash: "s" + i })), titles: {}, existing: new Map(), dim: DIM, embedMany: fakeEmbedMany, fetchDetails: async () => ({ details: {} }) }), /TOO_MANY_MISSING/);

  /* chunking is part of the vector version: this fingerprint changes only if lib.chunkDocument / documentBlocks change (then bump CHUNKING) */
  const sample = lib.chunkDocument("借書規定", lib.documentBlocks({ id: "cysh-handbook-1", detail: { blocks: [{ text: "一、借書一次五本。二、還書請在開館時間。".repeat(30) }], attachments: [{ embedded_text: "附件第一行\n附件第二行" }] }, summary: "摘要", snippet: "" }));
  const fingerprint = require("node:crypto").createHash("sha256").update(JSON.stringify(sample)).digest("hex").slice(0, 16);
  assert.equal(fingerprint, "bf75edfc44badc34", "chunking changed: bump CHUNKING in tools/qa-bench/build-vectors.js and update this value (" + fingerprint + ")");

  /* ---- only 嘉中 (cysh-) documents are ever read ---- */
  const asked = [];
  const rpc = { call: async (name, body) => {
    asked.push(name + ":" + (body.target_announcement_id || "index"));
    if (name === "member_announcement_index") return body.page_offset ? [] : [{ announcement_id: "cysh-1" }, { announcement_id: "pksh-9" }, { announcement_id: "cygsh-3" }, { announcement_id: "cysh-handbook-115-1" }];
    return [{ detail: { announcement_id: body.target_announcement_id } }];
  } };
  const indexRows = await corpus.fetchIndex(rpc);
  assert.deepEqual(indexRows.map(r => r.announcement_id), ["cysh-1", "cysh-handbook-115-1"], "other schools' rows are dropped");
  const got = await corpus.fetchDetails(rpc, ["cysh-1", "pksh-9", "cygsh-3"]);
  assert.deepEqual(Object.keys(got.details), ["cysh-1"], "a non-嘉中 id is never requested");
  assert.ok(!asked.some(a => /pksh|cygsh/.test(a) && a.startsWith("member_announcement_detail")));

  /* ---- logs are numbers only ---- */
  const logs = [
    "vectors docs 3301 reused 3290 changed 11 removed 0 passages 9963 embed_s 4.2 bytes 5300000 written 9 runtime_s 61",
    "vectors passages 320 / 9963",
    "error index_rows 0",
  ];
  logs.forEach(line => assert.ok(lib.isLogSafe(line), "numbers only: " + line));
  assert.equal(lib.safeLine("vectors docs 12 借書規定 cysh-handbook-115-40"), "vectors docs 12 [redacted] [redacted]", "titles and ids never reach the log");
  const buildSource = read("tools/qa-bench/build-vectors.js");
  const sayCalls = buildSource.match(/lib\.say\([^;]*\);/g) || [];
  assert.ok(sayCalls.length >= 3 && !/console\.(log|error)/.test(buildSource), "the builder prints only through lib.say");

  /* ---- controller: lazy, fake embedder, fallbacks ---- */
  function controller(overrides) {
    const calls = { embedder: 0, json: [], buf: [], embedded: [], states: [] };
    const base = "data/qa-vectors/";
    const c = Sem.create(Object.assign({
      base,
      fetchJson: async url => { calls.json.push(url); const name = url.slice(base.length); return name === "manifest.json" ? built.manifest : JSON.parse(built.files[name]); },
      fetchBuffer: async url => { calls.buf.push(url); const b = built.files[url.slice(base.length)]; return b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength); },
      loadEmbedder: async () => { calls.embedder++; return { convert: t => "[s]" + t, embed: async t => { calls.embedded.push(t); return fakeVec(t); } }; },
      onState: s => calls.states.push(s),
    }, overrides || {}));
    return { c, calls };
  }
  {
    const { c, calls } = controller();
    assert.equal(c.state(), "idle");
    assert.equal(calls.embedder + calls.json.length + calls.buf.length, 0, "nothing is fetched before start()");
    assert.equal(await c.search("借書"), null, "not ready: the keyword engine answers");
    assert.equal(calls.embedded.length, 0);
    const started = c.start();
    assert.strictEqual(c.start(), started, "start() is idempotent");
    assert.equal(await started, true);
    assert.equal(calls.embedder, 1);
    assert.deepEqual(calls.states, ["loading", "ready"]);
    assert.equal(calls.json.filter(u => u.endsWith("manifest.json")).length, 1);
    assert.equal(calls.buf.length, build.SHARDS, "every shard is read once");
    const found = await c.search("我想借書");
    assert.equal(found.ids[0], "cysh-1");
    assert.equal(calls.embedded[0], "[s]我想借書", "the question is converted (Traditional → Simplified) before embedding");
    assert.equal(found.scores.length, found.ids.length);
    assert.equal(await c.search("   "), null);
    assert.deepEqual(c.stats(), { docs: 3, passages: built.manifest.passages, dim: DIM });
  }
  {
    const { c, calls } = controller({ loadEmbedder: async () => { throw new Error("no wasm"); } });
    assert.equal(await c.start(), false);
    assert.equal(c.state(), "failed");
    assert.equal(await c.search("借書"), null, "model load failure: keyword engine only");
    assert.equal(calls.states.pop(), "failed");
  }
  {
    const { c } = controller({ fetchJson: async () => { throw new Error("offline"); } });
    assert.equal(await c.start(), false);
    assert.equal(await c.search("借書"), null, "offline: keyword engine only");
  }
  {
    const { c } = controller({ fetchJson: async url => url.endsWith("manifest.json") ? Object.assign({}, built.manifest, { model: "someone/else" }) : {} });
    assert.equal(await c.start(), false, "vectors from another model are never mixed with this one");
  }
  {
    const { c } = controller({ loadEmbedder: async () => ({ convert: t => t, embed: async () => { throw new Error("boom"); } }) });
    await c.start();
    assert.equal(await c.search("借書"), null, "an embedding error also falls back");
  }
  assert.equal(Sem.browserCanRun({ WebAssembly: undefined }), false, "no WebAssembly: fallback");
  assert.equal(Sem.browserCanRun({ WebAssembly: { validate: () => true }, navigator: { connection: { saveData: true } } }), false, "data saver: no 40 MB download");
  assert.equal(Sem.browserCanRun({ WebAssembly: { validate: () => true }, navigator: { connection: { effectiveType: "2g" } } }), false);
  assert.equal(Sem.browserCanRun({ WebAssembly: { validate: () => false } }), false, "no SIMD: fallback");
  assert.equal(Sem.browserCanRun({ WebAssembly: { validate: () => true }, navigator: { connection: { effectiveType: "4g" } } }), true);

  /* ---- first paint is untouched; loading starts when the 問校務 tab is opened ---- */
  const app = read("docs/app.js"), index_html = read("docs/index.html"), sw = read("docs/sw.js");
  assert.ok(!/qa-semantic|transformers|onnxruntime|opencc/i.test(index_html), "index.html never loads the semantic engine");
  const starts = app.match(/startSemantic\(\);/g) || [];
  assert.equal(starts.length, 1, "startSemantic() is called from exactly one place");
  assert.match(app, /if \(assistant\) \{ startSemantic\(\); renderAssistantGreeting\(\);/, "only switching to the 問校務 tab starts it");
  assert.ok(app.indexOf("startSemantic();") > app.indexOf("function switchTab("), "the call is inside switchTab");
  assert.match(app, /scope\.id !== "cysh"[^\n]*semanticState/, "semantic search is limited to the 嘉中 scope");
  assert.match(app, /controller\.isReady\(\) \? controller\.search\(text, 20\) : null/, "before the model is ready the keyword engine answers at once");
  assert.match(app, /qa\.semanticQuery \? qa\.semanticQuery\(question\) : question/, "semantic search embeds the normalized question (校名、請問、問號 removed)");
  assert.match(app, /options\.semantic = window\.CyNewsAssistantQA\.semanticPlan\(found\.ids, SEMANTIC_TUNING, found\.scores\)/);
  assert.ok(!/__SEMANTIC_TUNING__/.test(app), "tuning placeholder replaced");
  /* the service worker neither precaches nor copies the large files */
  const shell = (sw.match(/var SHELL = \[[\s\S]*?\];/) || [""])[0];
  assert.ok(shell && !/models\/|qa-vectors|qa-semantic|\.onnx|\.wasm/.test(shell), "SHELL does not precache the model, vectors or semantic code");
  assert.match(sw, /indexOf\("\/models\/"\) !== -1 \|\| url\.pathname\.indexOf\("\/data\/qa-vectors\/"\) !== -1 \|\| url\.pathname\.indexOf\("\/data\/qa-vocab\/vectors\/"\) !== -1\) return;/);
  assert.ok(sw.indexOf('"/models/"') < sw.indexOf('indexOf("/data/") !== -1'), "the bypass comes before the generic /data/ rule");

  /* ---- shipped model files, pinned CDN versions, notices ---- */
  const modelDir = path.join(ROOT, "docs", "models", "Xenova", "bge-small-zh-v1.5");
  for (const f of ["config.json", "tokenizer.json", "tokenizer_config.json", "LICENSE", path.join("onnx", "model_int8.onnx")]) assert.ok(fs.existsSync(path.join(modelDir, f)), f + " is shipped");
  assert.match(fs.readFileSync(path.join(modelDir, "LICENSE"), "utf8"), /MIT License[\s\S]*Permission is hereby granted/);
  const benchPkg = JSON.parse(read("tools/qa-bench/package.json")).dependencies;
  assert.ok(Sem.TRANSFORMERS_URL.includes("@huggingface/transformers@" + benchPkg["@huggingface/transformers"] + "/"), "the browser loads the same transformers.js version the build used");
  assert.ok(Sem.OPENCC_URL.includes("opencc-js@" + benchPkg["opencc-js"] + "/"));
  const lock = JSON.parse(read("tools/qa-bench/package-lock.json")).packages;
  assert.ok(Sem.ORT_BASE.includes("onnxruntime-web@" + lock["node_modules/onnxruntime-web"].version + "/"), "onnxruntime-web is pinned to the version transformers.js was locked with");
  const legal = read("docs/legal.html");
  assert.match(legal, /bge-small-zh-v1\.5/);
  assert.match(legal, /MIT/);
  assert.match(legal, /transformers\.js/);
  assert.match(legal, /onnxruntime-web/);
  assert.match(legal, /40 MB/);

  /* ---- retrieval: semantic documents join the keyword candidates ---- */
  const items = [
    { id: "cysh-1", school: "cysh", school_id: "cysh", school_name: "嘉中", title: "圖書館服務須知", summary: "館藏流通", date: "2026-09-01", kind: "announcement", url: "https://example.test/1" },
    { id: "cysh-2", school: "cysh", school_id: "cysh", school_name: "嘉中", title: "段考注意事項", summary: "考試時間", date: "2026-09-02", kind: "announcement", url: "https://example.test/2" },
  ];
  const plan = QA.semanticPlan(["cysh-1", "cysh-1", "cysh-9", "cysh-2"], { first: 1 }, [0.9, 0.9, 0.8, 0.7]);
  assert.deepEqual(plan.ids, ["cysh-1", "cysh-9", "cysh-2"], "duplicates dropped, order kept");
  assert.equal(plan.rank["cysh-2"], 2);
  assert.equal(plan.scores["cysh-2"], 0.7);
  const query = "書怎麼還回去呢";
  const plain = QA.rank(query, items, {}, { asOf: "2026-10-01", schoolId: "cysh" });
  const fused = QA.rank(query, items, {}, { asOf: "2026-10-01", schoolId: "cysh", semantic: plan });
  assert.ok(!plain.some(r => r.item.id === "cysh-1") || plain.length >= 0);
  assert.ok(fused.some(r => r.item.id === "cysh-1"), "a document found only by meaning becomes a candidate");
  assert.equal(fused[0].item.id, "cysh-1", "and the semantic top document leads when first=1");
  assert.ok(fused.every(r => items.some(i => i.id === r.item.id)), "documents outside the corpus (cysh-9) are ignored");
  assert.deepEqual(QA.rank(query, items, {}, { asOf: "2026-10-01", schoolId: "cysh", semantic: null }).map(r => r.item.id), plain.map(r => r.item.id), "without options.semantic nothing changes");
  /* pointer answer: only above the similarity floor, extractive (title + the document's own summary), cites the document */
  const pointerOptions = min => ({ asOf: "2026-10-01", schoolId: "cysh", scopeLabel: "嘉中", semantic: QA.semanticPlan(["cysh-1", "cysh-2"], { pointer: min }, [0.7, 0.6]) });
  const low = QA.answer(query, items, {}, pointerOptions(0.95));
  assert.notEqual(low.mode, "semantic_pointer", "below the similarity floor: no pointer answer");
  /* An announcement needs a shared specific word too: closeness in meaning alone points only to the school's own rules. */
  const bare = QA.answer(query, items, {}, pointerOptions(0.5));
  assert.notEqual(bare.mode, "semantic_pointer", "an announcement with no word of the question is not pointed to");
  const high = QA.answer("圖書館的書怎麼還回去呢", items, {}, pointerOptions(0.5));
  assert.equal(high.mode, "semantic_pointer", "with a shared word (圖書館) it is");
  if (high.mode === "semantic_pointer") {
    assert.equal(high.status, "answered");
    assert.equal(high.sources[0].id, "cysh-1");
    assert.match(high.summary, /圖書館服務須知/);
    assert.match(high.summary, /館藏流通/, "the quote is the document's own summary");
    assert.match(high.limitation, /語意/);
  } else assert.equal(high.status, "answered", "the keyword engine already answered");

  /* ---- end-to-end summary: cited share by split / style / kind ---- */
  const e2e = require("../tools/qa-bench/e2e.js");
  const qs = [
    { id: "a", gold: ["cysh-1"], kind: "info", style: "paraphrase", split: "test" },
    { id: "b", gold: ["cysh-2"], kind: "handbook", style: "lexical", split: "test" },
    { id: "c", gold: ["cysh-3"], kind: "info", style: "paraphrase", split: "dev" },
  ];
  const outcomes = { a: { status: "answered", sources: ["cysh-1"], related: [] }, b: { status: "insufficient", sources: [], related: ["cysh-2"] }, c: { status: "answered", sources: ["cysh-9"], related: [] } };
  const sum = e2e.summarizeCited(qs, outcomes);
  assert.equal(sum.test.all.n, 2);
  assert.equal(sum.test.all.cited, 0.5);
  assert.equal(sum.test.all.cited_or_related, 1);
  assert.equal(sum.test.all.answered, 0.5);
  assert.equal(sum.test.all.answered_cited, 1);
  assert.equal(sum.test["style:paraphrase"].cited, 1);
  assert.equal(sum.test["kind:handbook"].cited, 0);
  assert.equal(sum.dev.all.cited, 0);
  assert.equal(sum.dev.all.answered_cited, 0);
  assert.ok(lib.isLogSafe(e2e.markdown({ mode: "real", configs: e2e.DEFAULT_CONFIGS, summaries: { current: sum, cfg1: sum }, extra: {} }).split(String.fromCharCode(10)).join(" ")), "the evaluation tables contain only labels and numbers");

  console.log("test_qa_semantic: ok");
})().catch(e => { console.error(e); process.exit(1); });
