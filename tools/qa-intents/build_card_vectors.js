"use strict";
/* 問校務意圖卡的問法向量：把 docs/data/qa-intents/cysh.json 每張卡的「標題＋常見問法」，用網站同一顆模型
   （bge-small-zh，int8，和瀏覽器一樣先 tw→cn）算成向量，寫到 docs/data/qa-intents/cysh-vectors.json（卡號與問法）
   和 cysh-vectors.bin（向量）。格式和資訊條（docs/data/qa-facts/cysh.*）相同，id 是卡號，一張卡有好幾列。

   所有卡都算（不只已確認的）：確認狀態在資料庫，網站執行時才過濾。卡片在管理員頁被改過問法時，
   網站只認現在卡上還有的問法（docs/qa-intent-answer.js semanticRanking），改過的問法改用字詞比對，直到重建。

   用法（要先在 tools/qa-bench 裝好 transformers.js：npm ci）：
     node tools/qa-intents/build_card_vectors.js            問法有變才重建
     node tools/qa-intents/build_card_vectors.js --check    只檢查向量檔和卡片問法是否一致（不跑模型）
   由 .github/workflows/qa-intent-vectors.yml 在卡片 JSON 改動時自動跑。log 只印數字。 */
const fs = require("node:fs");
const path = require("node:path");
const crypto = require("node:crypto");

const ROOT = path.resolve(__dirname, "..", "..");
const DECK = path.join(ROOT, "docs", "data", "qa-intents", "cysh.json");
/* 非校務回覆卡（閒聊、範圍外、不當請求、抱怨、問身分）的問法也放進同一份向量檔，id 不和意圖卡重複。 */
const REPLIES = path.join(ROOT, "docs", "data", "qa-replies", "cysh.json");
function readReplies() { try { return JSON.parse(fs.readFileSync(REPLIES, "utf8")); } catch (_) { return null; } }
const OUT = path.join(ROOT, "docs", "data", "qa-intents");
const NAME = "cysh-vectors";
const FORMAT_VERSION = 1;

/* 一列一個問法：[{ id: 卡號, text }]，標題在前、問法照卡上的順序，重複的去掉。 */
function phrasingRows(deck, replies) {
  const rows = [];
  for (const card of [].concat((deck && deck.intents) || [], (replies && replies.cards) || [])) {
    const seen = new Set();
    for (const text of [card.title].concat(card.questions || [])) {
      const t = String(text || "").trim();
      if (!t || seen.has(t)) continue;
      seen.add(t);
      rows.push({ id: card.id, text: t });
    }
  }
  return rows;
}
/* 換算法時改這個字，雜湊跟著變，Actions 就會重算。 */
const ENCODE_MODE = "single";
function sourceHash(rows, model) {
  return crypto.createHash("sha256").update(model + "\n" + ENCODE_MODE + "\n" + rows.map((r) => r.id + "\t" + r.text).join("\n")).digest("hex").slice(0, 32);
}

/* 純核心（測試用假的 embedder）：rows → { meta, buffer }。 */
async function encode(rows, embedMany, Sem) {
  const vectors = [];
  /* 一句一句算：整批算會補長度（padding），加一句說法就讓同批其他句的分數小幅跳動；
     學生的問題也是單句算，單句算卡片才和它同條件。 */
  for (let i = 0; i < rows.length; i++) vectors.push(...await embedMany([rows[i].text]));
  if (vectors.length !== rows.length || !vectors.length) throw new Error("EMBED_COUNT");
  const dim = vectors[0].length, N = rows.length;
  const buf = new ArrayBuffer(N * 4 + N * dim), scales = new Float32Array(buf, 0, N), q = new Int8Array(buf, N * 4, N * dim);
  vectors.forEach((v, i) => { if (v.length !== dim) throw new Error("DIM"); const z = Sem.quantize(v); scales[i] = z.scale; q.set(z.q, i * dim); });
  const meta = { version: FORMAT_VERSION, model: Sem.MODEL_ID, dtype: Sem.DTYPE, dim, count: N, s2t: "opencc-js@1.4.2 t2cn tw-cn",
    source_hash: sourceHash(rows, Sem.MODEL_ID), facts: rows };
  return { meta, buffer: buf };
}

function readBuilt(dir = OUT) {
  try { return JSON.parse(fs.readFileSync(path.join(dir, NAME + ".json"), "utf8")); } catch (_) { return null; }
}
function check(dir = OUT) {
  const Sem = require(path.join(ROOT, "docs", "qa-semantic.js"));
  const rows = phrasingRows(JSON.parse(fs.readFileSync(DECK, "utf8")), readReplies());
  const meta = readBuilt(dir);
  return { rows: rows.length, built: !!meta, current: !!meta && meta.source_hash === sourceHash(rows, Sem.MODEL_ID) };
}

async function build() {
  const Sem = require(path.join(ROOT, "docs", "qa-semantic.js"));
  const rows = phrasingRows(JSON.parse(fs.readFileSync(DECK, "utf8")), readReplies());
  const old = readBuilt();
  if (old && old.source_hash === sourceHash(rows, Sem.MODEL_ID) && fs.existsSync(path.join(OUT, NAME + ".bin"))) {
    console.log("問法沒有變動", rows.length);
    return;
  }
  const embedder = await require(path.join(ROOT, "tools", "qa-bench", "node-embedder.js")).create();
  const { meta, buffer } = await encode(rows, embedder.embedMany, Sem);
  fs.writeFileSync(path.join(OUT, NAME + ".json"), JSON.stringify(meta) + "\n");
  fs.writeFileSync(path.join(OUT, NAME + ".bin"), Buffer.from(buffer));
  console.log("phrasings", meta.count, "dim", meta.dim, "bytes", buffer.byteLength);
}

if (require.main === module) {
  if (process.argv.includes("--check")) {
    const r = check();
    console.log("phrasings", r.rows, "built", r.built, "current", r.current);
    process.exit(r.current ? 0 : 1);
  } else build().catch((e) => { console.error(e && e.message || e); process.exit(1); });
}

module.exports = { phrasingRows, sourceHash, encode, check, readReplies, NAME, FORMAT_VERSION };
