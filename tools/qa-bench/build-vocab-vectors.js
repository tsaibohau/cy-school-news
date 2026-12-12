"use strict";
/* 詞彙卡的語意向量：docs/data/qa-vocab/cysh.json 每份文件的問句（章名＋全部問句接成一段）與說法（章名＋說法一段），
   用網站同一個模型（docs/models，先繁轉簡）算成向量，寫到 docs/data/qa-vocab/vectors/（格式同 qa-vectors）。
   瀏覽器載入後和 qa-vectors 合併（qa-semantic.js mergeIndexes）：卡片是文件多出來的段落。
     node tools/qa-bench/build-vocab-vectors.js [CARDS_FILE] [OUT_DIR]
   增量：卡片內容沒變的文件沿用舊向量。不連網；log 只印數字。 */
const fs = require("node:fs");
const path = require("node:path");
const crypto = require("node:crypto");
const Sem = require("../../docs/qa-semantic.js");
const Vocab = require("../../docs/qa-vocab.js");
const vectors = require("./build-vectors.js");
const lib = require("./lib.js");

const ROOT = path.resolve(__dirname, "..", "..");
const DEFAULT_CARDS = path.join(ROOT, "docs", "data", "qa-vocab", "cysh.json");
const DEFAULT_OUT = path.join(ROOT, "docs", "data", "qa-vocab", "vectors");
const PASSAGES = "v2";   /* bump when cardPassages() changes */
const SHARDS = 1;

/* 一張卡 → 段落：章名＋全部問句接成一段；說法接在章名後面一段。
   問句不各自成段：短問句的向量幾乎只剩「…會被罰嗎／可以…嗎」的句型，會把同句型的問題拉到錯的章節
   （dev 實測：每題一段 +7 −5、每題加章名 +5 −2、接成一段 +4 −1）。 */
function cardPassages(card, title) {
  const name = String(title || "").split("›").pop().trim();
  const head = name ? name + "：" : "";
  const qs = card.questions || [];
  const out = qs.length ? [head + qs.join("")] : [];
  if (card.terms && card.terms.length) out.push(head + card.terms.join("、"));
  return out;
}

function cardHash(card, title) {
  return crypto.createHash("sha256").update(PASSAGES + "|" + String(title || "") + "|" + JSON.stringify([card.terms || [], card.questions || []])).digest("hex").slice(0, 16);
}

/* The pure core: cards { id: { terms, questions } }, titles { id: title }, existing Map id → { hash, quant }. */
async function buildEntries({ cards, titles, existing, embedMany, dim }) {
  const entries = [], texts = [], owner = [];
  let reused = 0;
  Object.keys(cards).sort().forEach(id => {
    const hash = cardHash(cards[id], titles[id]);
    const old = existing.get(id);
    if (old && old.hash === hash) { entries.push({ id, hash, quant: old.quant }); reused++; return; }
    const passages = cardPassages(cards[id], titles[id]).filter(Boolean);
    if (!passages.length) return;
    const entry = { id, hash, quant: [] };
    entries.push(entry);
    passages.forEach(p => { texts.push(p); owner.push(entry); });
  });
  const vecs = texts.length ? await vectors.embedAll(embedMany, texts) : [];
  vecs.forEach((v, i) => { if (v.length !== dim) throw new Error("DIM"); owner[i].quant.push(Sem.quantize(v)); });
  return { entries: entries.filter(e => e.quant.length), stats: { docs: entries.length, reused, passages_embedded: texts.length } };
}

function toFiles(entries, dim, vocabVersion) {
  const enc = Sem.encodeShard(entries.slice().sort((a, b) => (a.id < b.id ? -1 : 1)), dim);
  const passages = entries.reduce((s, e) => s + e.quant.length, 0);
  const manifest = { version: Sem.FORMAT_VERSION, model: Sem.MODEL_ID, dtype: Sem.DTYPE, dim, chunking: "vocab-" + PASSAGES, vocab: vocabVersion,
    s2t: "opencc-js@1.4.2 t2cn tw-cn", docs: entries.length, passages, shards: [{ name: "s0", docs: entries.length, passages, bytes: enc.buffer.byteLength }] };
  return { manifest, files: { "manifest.json": JSON.stringify(manifest, null, 1) + "\n", "s0.json": JSON.stringify(enc.meta), "s0.bin": Buffer.from(enc.buffer) } };
}

function loadExisting(dir, dim) {
  const out = new Map();
  try {
    const files = Sem.readVectorDir(dir);
    const m = files.manifest;
    if (m.model !== Sem.MODEL_ID || m.dtype !== Sem.DTYPE || m.chunking !== "vocab-" + PASSAGES || m.dim !== dim) return out;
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

/* 文件標題：公開資料裡的標題（卡片檔本身不存標題）。 */
function publicTitles() {
  const out = {};
  ["school-info/cysh.json", "schools/cysh/current.json", "schools/cysh/archive.json"].forEach(f => {
    try { (JSON.parse(fs.readFileSync(path.join(ROOT, "docs", "data", f), "utf8")).items || []).forEach(i => { if (i && i.id) out[i.id] = String(i.title || ""); }); } catch (_) { /* none */ }
  });
  return out;
}

async function main() {
  const cardsFile = process.argv[2] || DEFAULT_CARDS, out = process.argv[3] || DEFAULT_OUT;
  const doc = JSON.parse(fs.readFileSync(cardsFile, "utf8"));
  const cards = Vocab.setCards(doc);
  const embedder = await require("./node-embedder.js").create();
  const dim = (await embedder.embed("測試")).length;
  const result = await buildEntries({ cards, titles: publicTitles(), existing: loadExisting(out, dim), embedMany: embedder.embedMany, dim });
  const { files, manifest } = toFiles(result.entries, dim, String(doc.prompt_version || ""));
  const w = vectors.writeFiles(out, files);
  lib.say("vocab-vectors", "docs", manifest.docs, "reused", result.stats.reused, "passages", manifest.passages, "embedded", result.stats.passages_embedded, "bytes", w.bytes, "written", w.written);
}

if (require.main === module) main().catch(() => { lib.say("error"); process.exit(1); });
module.exports = { PASSAGES, cardPassages, cardHash, buildEntries, toFiles, loadExisting, publicTitles };
