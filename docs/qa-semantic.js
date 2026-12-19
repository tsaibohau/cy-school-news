/* 問校務的語意檢索（嘉中）：把問題變成向量，和預先算好的段落向量比對，回傳最相近的文件編號。
   向量檔在 docs/data/qa-vectors/（由 Actions 產生，只含嘉中公開內容）。模型在瀏覽器裡跑
   （transformers.js + onnxruntime-web 的 WASM，模型檔放在 docs/models/），只在第一次打開「問校務」時才開始載入。
   載入失敗、離線、舊瀏覽器、省流量模式：search() 回傳 null，問校務照舊只用關鍵字引擎。
   這個檔案同時給 Node 用（建向量、評估），所以不依賴瀏覽器。 */
(function (root, factory) {
  var api = factory(root);
  if (typeof module !== "undefined" && module.exports) module.exports = api;
  root.CyNewsSemantic = api;
})(typeof window !== "undefined" ? window : this, function (root) {
  "use strict";

  var MODEL_ID = "Xenova/bge-small-zh-v1.5";
  var DTYPE = "int8";
  var FORMAT_VERSION = 1;
  /* transformers.js 與 onnxruntime-web 都釘死版本（和 supabase-js 一樣由 jsDelivr 提供）。 */
  /* transformers.min.js，不是 transformers.web.min.js：web 版留著 "onnxruntime-web/webgpu" 這種給打包工具的匯入，瀏覽器直接載入會失敗。 */
  var TRANSFORMERS_URL = "https://cdn.jsdelivr.net/npm/@huggingface/transformers@4.3.2/dist/transformers.min.js";
  var ORT_BASE = "https://cdn.jsdelivr.net/npm/onnxruntime-web@1.31.0-dev.20260914-8d85527a0/dist/";
  var OPENCC_URL = "https://cdn.jsdelivr.net/npm/opencc-js@1.4.2/dist/umd/t2cn.js";

  /* ---------- 向量檔格式 ---------- */
  function fail(code) { var e = new Error(code); e.code = code; throw e; }

  function parseManifest(m, expect) {
    if (!m || typeof m !== "object" || m.version !== FORMAT_VERSION) fail("MANIFEST_VERSION");
    if (!Number.isInteger(m.dim) || m.dim < 8 || m.dim > 4096) fail("MANIFEST_DIM");
    if (!Array.isArray(m.shards) || !m.shards.length || m.shards.length > 256) fail("MANIFEST_SHARDS");
    if (expect && expect.model && m.model !== expect.model) fail("MANIFEST_MODEL");
    if (expect && expect.dtype && m.dtype !== expect.dtype) fail("MANIFEST_DTYPE");
    m.shards.forEach(function (s) { if (!s || !/^s\d{1,3}$/.test(String(s.name))) fail("MANIFEST_SHARD_NAME"); });
    return m;
  }

  /* 一個分片：meta = { ids, hashes, counts }（每份文件的段落數），buffer = [float32 縮放 × P][int8 向量 × P × dim]。 */
  function parseShard(meta, buffer, dim) {
    if (!meta || !Array.isArray(meta.ids) || !Array.isArray(meta.counts) || meta.ids.length !== meta.counts.length) fail("SHARD_META");
    var P = 0;
    meta.counts.forEach(function (c) { if (!Number.isInteger(c) || c < 1) fail("SHARD_COUNTS"); P += c; });
    if (!(buffer instanceof ArrayBuffer) || buffer.byteLength !== P * 4 + P * dim) fail("SHARD_SIZE");
    return { ids: meta.ids.map(String), counts: meta.counts, hashes: meta.hashes || [], passages: P,
      scales: new Float32Array(buffer, 0, P), vectors: new Int8Array(buffer, P * 4, P * dim) };
  }

  function indexFromShards(shards, dim) {
    var docIds = [], passages = 0, seen = {};
    var list = shards.map(function (sh) {
      var docOf = new Uint32Array(sh.passages), p = 0;
      sh.ids.forEach(function (id, i) {
        if (seen[id]) fail("DUPLICATE_DOC");
        seen[id] = true;
        var d = docIds.length;
        docIds.push(id);
        for (var c = 0; c < sh.counts[i]; c++) docOf[p++] = d;
      });
      passages += sh.passages;
      return { scales: sh.scales, vectors: sh.vectors, docOf: docOf, passages: sh.passages };
    });
    return { dim: dim, docIds: docIds, passages: passages, shards: list };
  }

  /* 文件分數 ＝ 它最像的那一段的分數。回傳 [{ id, score }]，由高到低。 */
  function rankDocuments(index, query, n) {
    var dim = index.dim, best = new Float32Array(index.docIds.length).fill(-Infinity);
    if (!query || query.length !== dim) fail("QUERY_DIM");
    index.shards.forEach(function (sh) {
      for (var p = 0; p < sh.passages; p++) {
        var off = p * dim, s = 0;
        for (var i = 0; i < dim; i++) s += query[i] * sh.vectors[off + i];
        s *= sh.scales[p];
        var d = sh.docOf[p];
        if (s > best[d]) best[d] = s;
      }
    });
    var rows = [];
    for (var d = 0; d < best.length; d++) if (best[d] > -Infinity) rows.push({ id: index.docIds[d], score: best[d] });
    rows.sort(function (a, b) { return b.score - a.score || (a.id < b.id ? -1 : 1); });
    return rows.slice(0, n || 20);
  }

  /* ---------- 資訊條（docs/data/qa-facts/）：一條事實一個向量，和段落向量同一顆模型、同一種 int8 格式 ---------- */
  /* meta = { version, model, dtype, dim, count, facts: [{ id, text }] }，buffer = [float32 縮放 × N][int8 向量 × N × dim]。 */
  function parseFacts(meta, buffer, expect) {
    if (!meta || meta.version !== FORMAT_VERSION || !Array.isArray(meta.facts)) fail("FACTS_META");
    if (expect && expect.model && meta.model !== expect.model) fail("FACTS_MODEL");
    if (expect && expect.dtype && meta.dtype !== expect.dtype) fail("FACTS_DTYPE");
    var dim = meta.dim, N = meta.facts.length;
    if (!Number.isInteger(dim) || dim < 8 || dim > 4096 || meta.count !== N) fail("FACTS_DIM");
    if (!(buffer instanceof ArrayBuffer) || buffer.byteLength !== N * 4 + N * dim) fail("FACTS_SIZE");
    meta.facts.forEach(function (f) { if (!f || !f.id || typeof f.text !== "string") fail("FACTS_ROW"); });
    return { dim: dim, ids: meta.facts.map(function (f) { return String(f.id); }), texts: meta.facts.map(function (f) { return f.text; }),
      scales: new Float32Array(buffer, 0, N), vectors: new Int8Array(buffer, N * 4, N * dim) };
  }
  /* 最接近問題的 n 條：[{ id, text, score }]，由高到低。 */
  function rankFacts(facts, query, n) {
    if (!facts) return [];
    var dim = facts.dim, rows = [];
    if (!query || query.length !== dim) fail("QUERY_DIM");
    for (var p = 0; p < facts.ids.length; p++) {
      var off = p * dim, s = 0;
      for (var i = 0; i < dim; i++) s += query[i] * facts.vectors[off + i];
      rows.push({ id: facts.ids[p], text: facts.texts[p], score: s * facts.scales[p] });
    }
    rows.sort(function (a, b) { return b.score - a.score; });
    return rows.slice(0, n || 12);
  }
  function readFactsDir(dir, name) {
    var fs = require("node:fs"), path = require("node:path"), b = fs.readFileSync(path.join(dir, (name || "cysh") + ".bin"));
    return parseFacts(JSON.parse(fs.readFileSync(path.join(dir, (name || "cysh") + ".json"), "utf8")), b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength));
  }

  /* 建檔用：單位向量 → int8 ＋ 一個縮放值。 */
  function quantize(vec) {
    var max = 0, i;
    for (i = 0; i < vec.length; i++) { var a = Math.abs(vec[i]); if (a > max) max = a; }
    var scale = max > 0 ? max / 127 : 1, q = new Int8Array(vec.length);
    for (i = 0; i < vec.length; i++) q[i] = Math.max(-127, Math.min(127, Math.round(vec[i] / scale)));
    return { scale: scale, q: q };
  }

  /* entries: [{ id, hash, quant: [{ scale, q: Int8Array }] × 段落數 }] → { meta, buffer(ArrayBuffer) } */
  function encodeShard(entries, dim) {
    var P = 0;
    entries.forEach(function (e) { P += e.quant.length; });
    var buf = new ArrayBuffer(P * 4 + P * dim), scales = new Float32Array(buf, 0, P), vecs = new Int8Array(buf, P * 4, P * dim), p = 0;
    entries.forEach(function (e) {
      e.quant.forEach(function (qz) { scales[p] = qz.scale; vecs.set(qz.q, p * dim); p++; });
    });
    return { meta: { ids: entries.map(function (e) { return e.id; }), hashes: entries.map(function (e) { return e.hash; }), counts: entries.map(function (e) { return e.quant.length; }) }, buffer: buf };
  }

  function shardOfId(id, shards) {
    var h = 2166136261;
    for (var i = 0; i < id.length; i++) { h ^= id.charCodeAt(i); h = Math.imul(h, 16777619) >>> 0; }
    return h % shards;
  }

  /* ---------- Node：讀寫向量資料夾 ---------- */
  function readVectorDir(dir) {
    var fs = require("node:fs"), path = require("node:path");
    var manifest = JSON.parse(fs.readFileSync(path.join(dir, "manifest.json"), "utf8"));
    var shards = manifest.shards.map(function (s) {
      var b = fs.readFileSync(path.join(dir, s.name + ".bin"));
      return { name: s.name, meta: JSON.parse(fs.readFileSync(path.join(dir, s.name + ".json"), "utf8")), buffer: b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength) };
    });
    return { manifest: manifest, shards: shards };
  }
  function indexFromFiles(files) {
    var m = parseManifest(files.manifest);
    return indexFromShards(files.shards.map(function (s) { return parseShard(s.meta, s.buffer, m.dim); }), m.dim);
  }

  /* ---------- 控制器（瀏覽器與測試共用，依賴都由外面傳入） ---------- */
  /* opts: base（向量檔網址前綴）、fetchJson(url)、fetchBuffer(url)、loadEmbedder() → { embed(text) → Float32Array, convert(text) }、
     model、dtype、onState(state)（只有狀態名稱，沒有任何內容）。 */
  /* opts.factsBase（可省略）：資訊條檔案的網址前綴；讀不到時照樣可以用段落向量，只是沒有資訊條。 */
  /* opts.cardsBase（可省略）：問校務意圖卡的問法向量（data/qa-intents/cysh-vectors.*，和資訊條同一種格式，id 是卡號）。
     讀不到時照樣可以用段落向量；search() 的 cards 就是 null，意圖卡改用字詞比對。只有 search() 帶了 cardQuestion 才下載。 */
  function create(opts) {
    var state = "idle", index = null, embedder = null, starting = null, facts = null;
    function set(next) { state = next; try { if (opts.onState) opts.onState(next); } catch (_) { /* ignore */ } }
    function loadVectors() {
      return opts.fetchJson(opts.base + "manifest.json").then(function (raw) {
        var m = parseManifest(raw, { model: opts.model || MODEL_ID, dtype: opts.dtype || DTYPE });
        return Promise.all(m.shards.map(function (s) {
          return Promise.all([opts.fetchJson(opts.base + s.name + ".json"), opts.fetchBuffer(opts.base + s.name + ".bin")]).then(function (pair) { return parseShard(pair[0], pair[1], m.dim); });
        })).then(function (shards) { return indexFromShards(shards, m.dim); });
      });
    }
    function loadFacts() {
      if (!opts.factsBase) return Promise.resolve(null);
      return Promise.all([opts.fetchJson(opts.factsBase + "cysh.json"), opts.fetchBuffer(opts.factsBase + "cysh.bin")])
        .then(function (pair) { return parseFacts(pair[0], pair[1], { model: opts.model || MODEL_ID, dtype: opts.dtype || DTYPE }); })
        .catch(function () { return null; });
    }
    /* 只有呼叫 search() 時帶了 cardQuestion（目前只有管理員試用）才下載，一般使用者不多下載任何東西。 */
    var cardsLoading = null;
    function loadCards() {
      if (cardsLoading) return cardsLoading;
      if (!opts.cardsBase) return (cardsLoading = Promise.resolve(null));
      cardsLoading = Promise.all([opts.fetchJson(opts.cardsBase + "cysh-vectors.json"), opts.fetchBuffer(opts.cardsBase + "cysh-vectors.bin")])
        .then(function (pair) { var c = parseFacts(pair[0], pair[1], { model: opts.model || MODEL_ID, dtype: opts.dtype || DTYPE }); return index && c.dim === index.dim ? c : null; })
        .catch(function () { return null; });
      return cardsLoading;
    }
    function start() {
      if (starting) return starting;
      set("loading");
      starting = Promise.all([opts.loadEmbedder(), loadVectors(), loadFacts()]).then(function (parts) {
        embedder = parts[0];
        index = parts[1];
        facts = parts[2] && parts[2].dim === index.dim ? parts[2] : null;
        if (!embedder || typeof embedder.embed !== "function") fail("EMBEDDER");
        set("ready");
        return true;
      }).catch(function () { index = null; embedder = null; set("failed"); return false; });
      return starting;
    }
    /* null：還沒準備好或失敗（呼叫端照舊用關鍵字引擎）。 */
    /* cardQuestion（可省略）：拿去比意圖卡的句子（切掉閒聊前綴後的問題）；和 question 不同時另外算一次向量。 */
    function search(question, n, cardQuestion) {
      if (state !== "ready") return Promise.resolve(null);
      var text = String(question || "").trim();
      if (!text) return Promise.resolve(null);
      var convert = function (t) { return embedder.convert ? embedder.convert(t) : t; };
      var cardText = String(cardQuestion || "").trim();
      return Promise.resolve(embedder.embed(convert(text))).then(function (vec) {
        var rows = rankDocuments(index, vec, n || 20);
        var out = { ids: rows.map(function (r) { return r.id; }), scores: rows.map(function (r) { return r.score; }), facts: rankFacts(facts, vec, 12) };
        if (cardQuestion == null) return out;
        out.cards = null;
        return loadCards().then(function (cards) {
          if (!cards) return out;
          if (!cardText || cardText === text) { out.cards = rankFacts(cards, vec, 40); return out; }
          return Promise.resolve(embedder.embed(convert(cardText))).then(function (cv) { out.cards = rankFacts(cards, cv, 40); return out; });
        }).catch(function () { return out; });
      }).catch(function () { return null; });
    }
    return { start: start, search: search, state: function () { return state; }, isReady: function () { return state === "ready"; }, stats: function () { return index ? { docs: index.docIds.length, passages: index.passages, dim: index.dim, facts: facts ? facts.ids.length : 0 } : null; }, };
  }

  /* ---------- 瀏覽器：模型載入 ---------- */
  var SIMD_PROBE = new Uint8Array([0, 97, 115, 109, 1, 0, 0, 0, 1, 5, 1, 96, 0, 1, 123, 3, 2, 1, 0, 10, 10, 1, 8, 0, 65, 0, 253, 15, 253, 98, 11]);
  /* 舊瀏覽器、省流量模式或很慢的網路：不下載約 40 MB，直接用關鍵字引擎。 */
  function browserCanRun(env) {
    env = env || root;
    try {
      if (typeof env.WebAssembly !== "object" || typeof env.WebAssembly.validate !== "function" || !env.WebAssembly.validate(SIMD_PROBE)) return false;
      var c = env.navigator && (env.navigator.connection || env.navigator.mozConnection);
      if (c && (c.saveData || /(^|-)2g$/.test(String(c.effectiveType || "")))) return false;
      return true;
    } catch (_) { return false; }
  }

  function loadScript(url, doc) {
    return new Promise(function (resolve, reject) {
      var s = doc.createElement("script");
      s.src = url; s.onload = function () { resolve(); }; s.onerror = function () { reject(new Error("SCRIPT")); };
      doc.head.appendChild(s);
    });
  }

  function browserLoader(cfg) {
    cfg = cfg || {};
    return function loadEmbedder() {
      if (!browserCanRun()) return Promise.reject(new Error("UNSUPPORTED"));
      var doc = cfg.document || root.document;
      /* 只給路徑（/cy-school-news/models/），不給完整網址：localModelPath 是 http(s) 網址時，transformers.js 4.3.2
         會跳過本地檔案的存在檢查，以為 tokenizer_config.json 不存在，於是沒有斷詞器，每次查詢都失敗。 */
      var modelBase = new URL(cfg.modelBase || "models/", root.location.href).pathname;
      var converting = root.OpenCC ? Promise.resolve() : loadScript(cfg.openccUrl || OPENCC_URL, doc);
      return converting.then(function () {
        var convert = root.OpenCC.Converter({ from: "tw", to: "cn" });
        return import(cfg.transformersUrl || TRANSFORMERS_URL).then(function (mod) {
          var env = mod.env;
          env.allowRemoteModels = false;
          env.allowLocalModels = true;
          env.localModelPath = modelBase;
          env.useBrowserCache = true;
          var wasm = env.backends.onnx.wasm;
          var ort = cfg.ortBase || ORT_BASE;
          /* 一般（非 asyncify）WASM 版本：約 14 MB，只要 CPU；單執行緒，手機記憶體較省。 */
          wasm.wasmPaths = { mjs: ort + "ort-wasm-simd-threaded.mjs", wasm: ort + "ort-wasm-simd-threaded.wasm" };
          wasm.numThreads = 1;
          return mod.pipeline("feature-extraction", cfg.model || MODEL_ID, { dtype: DTYPE, device: "wasm" }).then(function (extractor) {
            return {
              convert: convert,
              embed: function (text) {
                return extractor(text, { pooling: "cls", normalize: true }).then(function (out) { return Float32Array.from(out.data); });
              },
            };
          });
        });
      });
    };
  }

  function browserController(cfg) {
    cfg = cfg || {};
    function getJson(url) { return root.fetch(url).then(function (r) { if (!r.ok) throw new Error("HTTP"); return r.json(); }); }
    function getBuffer(url) { return root.fetch(url).then(function (r) { if (!r.ok) throw new Error("HTTP"); return r.arrayBuffer(); }); }
    return create({ base: cfg.base || "data/qa-vectors/", factsBase: cfg.factsBase === undefined ? "data/qa-facts/" : cfg.factsBase,
      cardsBase: cfg.cardsBase === undefined ? "data/qa-intents/" : cfg.cardsBase, fetchJson: getJson, fetchBuffer: getBuffer, loadEmbedder: browserLoader(cfg), onState: cfg.onState });
  }

  return {
    MODEL_ID: MODEL_ID, DTYPE: DTYPE, FORMAT_VERSION: FORMAT_VERSION, TRANSFORMERS_URL: TRANSFORMERS_URL, ORT_BASE: ORT_BASE, OPENCC_URL: OPENCC_URL,
    parseManifest: parseManifest, parseShard: parseShard, indexFromShards: indexFromShards, indexFromFiles: indexFromFiles, readVectorDir: readVectorDir,
    rankDocuments: rankDocuments, parseFacts: parseFacts, rankFacts: rankFacts, readFactsDir: readFactsDir, quantize: quantize, encodeShard: encodeShard, shardOfId: shardOfId,
    create: create, browserCanRun: browserCanRun, browserLoader: browserLoader, browserController: browserController,
  };
});
