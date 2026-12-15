"use strict";
/* 資訊條（問校務）：把 tools/qa-facts/cysh/*.txt 一行一條的事實，用網站同一顆模型（bge-small-zh，int8，
   和瀏覽器一樣先 tw→cn）算成向量，寫到 docs/data/qa-facts/cysh.json（文字與出處）和 cysh.bin（向量）。

   來源檔格式：
     NN.txt      學生手冊第 NN 章（出處 cysh-handbook-115-NN）
     其他 .txt   以「@文件編號」那一行指定之後各行的出處（例如 @cysh-info-577）
   每一行是一條自己就看得懂的事實（不要用「同上」「該生」）。空行略過。

   用法（要先在 tools/qa-bench 裝好 transformers.js：npm ci）：
     node tools/qa-facts/build.js            重建
     node tools/qa-facts/build.js --check    只檢查來源與現有檔案是否一致（不跑模型）
   bin 格式和 docs/data/qa-vectors 的分片相同：[float32 縮放 × N][int8 向量 × N × dim]。 */
const fs = require("node:fs");
const path = require("node:path");
const crypto = require("node:crypto");

const ROOT = path.resolve(__dirname, "..", "..");
const SRC = path.join(__dirname, "cysh");
const OUT = path.join(ROOT, "docs", "data", "qa-facts");
const SCHOOL_INFO = path.join(ROOT, "docs", "data", "school-info", "cysh.json");
const FORMAT_VERSION = 1;

function readSources(dir = SRC) {
  const facts = [];
  const files = fs.readdirSync(dir).filter((f) => f.endsWith(".txt")).sort();
  for (const file of files) {
    let id = /^\d\d\.txt$/.test(file) ? "cysh-handbook-115-" + file.slice(0, 2) : "";
    fs.readFileSync(path.join(dir, file), "utf8").split(/\r?\n/).forEach((line, n) => {
      const text = line.trim();
      if (!text) return;
      if (text.startsWith("@")) { id = text.slice(1).trim(); return; }
      if (!id) throw new Error(`${file}:${n + 1} 沒有出處（檔名不是章號，前面也沒有 @文件編號）`);
      facts.push({ id, text, file, line: n + 1 });
    });
  }
  return facts;
}

function sourceHash(facts) {
  return crypto.createHash("sha256").update(facts.map((f) => f.id + "\t" + f.text).join("\n")).digest("hex");
}

/* 每條事實都要指向一份存在的學校頁面，不能太短或太長，不能重複。 */
function validate(facts, schoolInfo) {
  const items = schoolInfo.items || schoolInfo;
  const byId = new Map(items.map((i) => [String(i.id), i]));
  const problems = [], seen = new Set();
  for (const f of facts) {
    const where = `${f.file}:${f.line}`;
    if (!byId.has(f.id)) problems.push(`${where} 出處 ${f.id} 不在 school-info`);
    if (f.text.length < 12) problems.push(`${where} 太短`);
    if (f.text.length > 220) problems.push(`${where} 太長（${f.text.length} 字）`);
    if (seen.has(f.text)) problems.push(`${where} 重複`);
    seen.add(f.text);
  }
  return { problems, byId };
}

function readBuilt(dir = OUT) {
  const meta = JSON.parse(fs.readFileSync(path.join(dir, "cysh.json"), "utf8"));
  return meta;
}

async function build() {
  const Sem = require(path.join(ROOT, "docs", "qa-semantic.js"));
  const facts = readSources();
  const schoolInfo = JSON.parse(fs.readFileSync(SCHOOL_INFO, "utf8"));
  const { problems, byId } = validate(facts, schoolInfo);
  if (problems.length) { problems.forEach((p) => console.error(p)); process.exit(1); }
  const embedder = await require(path.join(ROOT, "tools", "qa-bench", "node-embedder.js")).create();
  const vectors = [];
  for (let i = 0; i < facts.length; i += 64) vectors.push(...await embedder.embedMany(facts.slice(i, i + 64).map((f) => f.text)));
  const dim = vectors[0].length, N = facts.length;
  const buf = new ArrayBuffer(N * 4 + N * dim), scales = new Float32Array(buf, 0, N), q = new Int8Array(buf, N * 4, N * dim);
  vectors.forEach((v, i) => { const z = Sem.quantize(v); scales[i] = z.scale; q.set(z.q, i * dim); });
  /* 寫事實時那份頁面的版本：學校改了頁面（新學年手冊），就看得出哪些資訊條要重寫。 */
  const revisions = {};
  for (const f of facts) revisions[f.id] = String(byId.get(f.id).detail_revision || "");
  const meta = { version: FORMAT_VERSION, model: Sem.MODEL_ID, dtype: Sem.DTYPE, dim, count: N, source_hash: sourceHash(facts),
    revisions, facts: facts.map((f) => ({ id: f.id, text: f.text })) };
  fs.mkdirSync(OUT, { recursive: true });
  fs.writeFileSync(path.join(OUT, "cysh.json"), JSON.stringify(meta, null, 1) + "\n");
  fs.writeFileSync(path.join(OUT, "cysh.bin"), Buffer.from(buf));
  console.log("facts", N, "docs", Object.keys(revisions).length, "bytes", buf.byteLength);
}

/* 來源改了卻沒重建、或學校頁面改版：印出來（後者只是提醒，不算失敗）。 */
function check() {
  const facts = readSources();
  const schoolInfo = JSON.parse(fs.readFileSync(SCHOOL_INFO, "utf8"));
  const { problems, byId } = validate(facts, schoolInfo);
  const meta = readBuilt();
  if (meta.source_hash !== sourceHash(facts)) problems.push("來源和 docs/data/qa-facts/cysh.json 不一致：請重跑 node tools/qa-facts/build.js");
  const stale = Object.entries(meta.revisions || {}).filter(([id, rev]) => byId.has(id) && rev && String(byId.get(id).detail_revision || "") !== rev).map(([id]) => id);
  return { problems, stale };
}

if (require.main === module) {
  if (process.argv.includes("--check")) {
    const { problems, stale } = check();
    stale.forEach((id) => console.log("頁面已改版，資訊條可能要更新：", id));
    problems.forEach((p) => console.error(p));
    process.exit(problems.length ? 1 : 0);
  } else build().catch((e) => { console.error(e && e.message || e); process.exit(1); });
}

module.exports = { readSources, sourceHash, validate, check, FORMAT_VERSION };
