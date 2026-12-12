"use strict";
/* 問校務詞彙卡：卡片載入與套用（qa-vocab.js）、關鍵字比對看得到學生的說法、詞彙卡問句向量與主索引合併
   （qa-semantic.js mergeIndexes）、讀不到詞彙卡向量時照舊、問句向量增量建檔、整體測試依受測版本選排名。
   全部是虛構資料與假的 embedder，沒有跑任何模型。 */
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const Vocab = require("../docs/qa-vocab.js");
const Sem = require("../docs/qa-semantic.js");
const SearchQuery = require("../docs/search-query.js");
const QA = require("../docs/assistant-qa.js");
const vocabVectors = require("../tools/qa-bench/build-vocab-vectors.js");
const suite = require("../tools/qa-bench/suite.js");

const ROOT = path.resolve(__dirname, "..");
const read = f => fs.readFileSync(path.join(ROOT, f), "utf8");
const DIM = 8;
const AXES = ["讀書", "請假", "制服", "社團"];
function fakeVec(text) {
  const v = new Float32Array(DIM);
  AXES.forEach((w, i) => { if (String(text).includes(w)) v[i] += 1; });
  v[DIM - 1] = 0.05;
  const n = Math.hypot(...v);
  return v.map(x => x / n);
}
const fakeEmbedMany = async texts => texts.map(fakeVec);

function indexOf(entries) {
  const enc = Sem.encodeShard(entries, DIM);
  return Sem.indexFromShards([Sem.parseShard(enc.meta, enc.buffer, DIM)], DIM);
}
const entry = (id, texts) => ({ id, hash: id, quant: texts.map(t => Sem.quantize(fakeVec(t))) });

(async () => {
  /* ---- 卡片載入：只收嘉中、長度與數量有上限、格式不對就是空的 ---- */
  const cards = Vocab.setCards({ version: 1, cards: {
    "cysh-handbook-9": { terms: ["假日讀書", "x", "一二三四五六七八九", "週末自習"], questions: ["假日可以來讀書嗎？"] },
    "cygsh-handbook-1": { terms: ["別校"], questions: ["別校的問題？"] },
    "cysh-info-1": { terms: [], questions: [] },
  } });
  assert.deepEqual(Object.keys(cards), ["cysh-handbook-9"], "only 嘉中 cards with content are kept");
  assert.deepEqual(cards["cysh-handbook-9"].terms, ["假日讀書", "週末自習"], "too short / too long terms are dropped");
  assert.deepEqual(Vocab.setCards({ version: 2, cards: { "cysh-1": { terms: ["一二"] } } }), {}, "unknown version: no cards");
  assert.deepEqual(Vocab.setCards(null), {});

  /* ---- 套用：只給有卡的文件，不改原本的欄位 ---- */
  Vocab.setCards({ version: 1, cards: { "cysh-handbook-9": { terms: ["假日讀書"], questions: ["假日可以來讀書嗎？"] } } });
  const chapter = { id: "cysh-handbook-9", kind: "school_handbook", title: "學生手冊 › 教學資料中心自修室管理規定", keywords: ["自修室"] };
  const other = { id: "cysh-handbook-8", kind: "school_handbook", title: "學生手冊 › 學生服儀規定事項", keywords: ["制服"] };
  Vocab.applyAll([chapter, other]);
  assert.deepEqual(chapter.vocab, ["假日讀書"]);
  assert.equal(other.vocab, undefined);
  assert.deepEqual(chapter.keywords, ["自修室"], "keywords are not touched");
  assert.equal(Vocab.card("cysh-handbook-9").questions[0], "假日可以來讀書嗎？");

  /* ---- 關鍵字比對：學生的說法只在詞彙卡裡，有卡才找得到 ---- */
  const plain = { id: "cysh-handbook-9", kind: "school_handbook", title: "學生手冊 › 教學資料中心自修室管理規定", keywords: ["自修室"] };
  const withCard = Object.assign({}, plain, { vocab: ["假日讀書"] });
  assert.equal(SearchQuery.announcementScore(plain, "假日讀書"), 0, "without the card the student's words are not on the page");
  assert.ok(SearchQuery.announcementScore(withCard, "假日讀書") > 0, "the card's words count like index words");
  /* the per-item field cache sees a card that arrives later */
  const late = Object.assign({}, plain);
  assert.equal(SearchQuery.announcementScore(late, "假日讀書"), 0);
  late.vocab = ["假日讀書"];
  assert.ok(SearchQuery.announcementScore(late, "假日讀書") > 0, "a card applied after the first search is used");
  const ranked = QA.rank("假日讀書", [withCard, other], {}, { asOf: "2026-12-12" });
  assert.equal(ranked[0] && ranked[0].item.id, "cysh-handbook-9", "問校務 ranks the chapter by the student's words");
  assert.equal(QA.rank("假日讀書", [plain, other], {}, { asOf: "2026-12-12" }).length, 0, "and finds nothing without the card");

  /* ---- 兩份索引合併：文件分數取兩邊最像的一段；只在詞彙卡裡的文件也加進來 ---- */
  const main = indexOf([entry("cysh-handbook-9", ["自修室管理規定"]), entry("cysh-handbook-8", ["制服"])]);
  const extra = indexOf([entry("cysh-handbook-9", ["假日可以來讀書嗎"]), entry("cysh-info-7", ["社團"])]);
  const merged = Sem.mergeIndexes(main, extra);
  assert.equal(merged.docIds.length, 3);
  assert.equal(merged.passages, main.passages + extra.passages);
  assert.equal(Sem.rankDocuments(merged, fakeVec("讀書"), 1)[0].id, "cysh-handbook-9", "the card's question finds the chapter");
  assert.notEqual(Sem.rankDocuments(main, fakeVec("讀書"), 1)[0].score > 0.9, true, "the chapter text alone does not");
  assert.equal(Sem.rankDocuments(merged, fakeVec("社團"), 1)[0].id, "cysh-info-7");
  assert.equal(Sem.rankDocuments(merged, fakeVec("制服"), 1)[0].id, "cysh-handbook-8", "main passages still count");
  assert.equal(Sem.mergeIndexes(main, null), main);
  assert.throws(() => Sem.mergeIndexes(main, { dim: DIM + 1, docIds: [], passages: 0, shards: [] }), /MERGE_DIM/);

  /* ---- 控制器：詞彙卡向量讀得到就合併，讀不到就只用主索引 ---- */
  const files = {};
  function publish(base, entries) {
    const enc = Sem.encodeShard(entries, DIM);
    files[base + "manifest.json"] = { version: Sem.FORMAT_VERSION, model: Sem.MODEL_ID, dtype: Sem.DTYPE, dim: DIM, shards: [{ name: "s0" }] };
    files[base + "s0.json"] = enc.meta;
    files[base + "s0.bin"] = enc.buffer;
  }
  publish("v/", [entry("cysh-handbook-9", ["自修室管理規定"])]);
  publish("x/", [entry("cysh-handbook-9", ["假日可以來讀書嗎"])]);
  const fetchJson = async url => { if (!(url in files)) throw new Error("HTTP"); return files[url]; };
  const fetchBuffer = async url => { if (!(url in files)) throw new Error("HTTP"); return files[url]; };
  const loadEmbedder = async () => ({ embed: async t => fakeVec(t) });
  const both = Sem.create({ base: "v/", extraBase: "x/", fetchJson, fetchBuffer, loadEmbedder });
  assert.equal(await both.start(), true);
  assert.equal(both.stats().passages, 2, "the card vectors are merged in");
  const missing = Sem.create({ base: "v/", extraBase: "nothing/", fetchJson, fetchBuffer, loadEmbedder });
  assert.equal(await missing.start(), true, "no card vectors: still ready");
  assert.equal(missing.stats().passages, 1);
  const noMain = Sem.create({ base: "nothing/", extraBase: "x/", fetchJson, fetchBuffer, loadEmbedder });
  assert.equal(await noMain.start(), false, "the main vectors are still required");
  assert.match(read("docs/qa-semantic.js"), /extraBase: cfg\.extraBase === undefined \? "data\/qa-vocab\/vectors\/"/);

  /* ---- 問句向量建檔：章名＋問句接成一段、章名＋說法一段；卡片沒變就沿用 ---- */
  assert.deepEqual(vocabVectors.cardPassages({ terms: ["假日讀書", "週末自習"], questions: ["假日可以來讀書嗎？", "自修要登記嗎？"] }, "學生手冊 › 自修室管理規定"),
    ["自修室管理規定：假日可以來讀書嗎？自修要登記嗎？", "自修室管理規定：假日讀書、週末自習"]);
  assert.deepEqual(vocabVectors.cardPassages({ terms: [], questions: ["假日可以來讀書嗎？"] }, ""), ["假日可以來讀書嗎？"], "no title, no terms");
  const cardSet = { "cysh-handbook-9": { terms: ["假日讀書"], questions: ["假日可以來讀書嗎？", "請假要找誰？"] } };
  const titles = { "cysh-handbook-9": "學生手冊 › 自修室管理規定" };
  let embedded = 0;
  const counting = async texts => { embedded += texts.length; return texts.map(fakeVec); };
  const first = await vocabVectors.buildEntries({ cards: cardSet, titles, existing: new Map(), embedMany: counting, dim: DIM });
  assert.equal(first.stats.passages_embedded, 2);
  const built = vocabVectors.toFiles(first.entries, DIM, "p1");
  assert.equal(built.manifest.passages, 2);
  assert.equal(built.manifest.chunking, "vocab-v2");
  const existing = new Map(first.entries.map(e => [e.id, { hash: e.hash, quant: e.quant }]));
  embedded = 0;
  const again = await vocabVectors.buildEntries({ cards: cardSet, titles, existing, embedMany: counting, dim: DIM });
  assert.equal(embedded, 0, "unchanged cards are not embedded again");
  assert.equal(again.stats.reused, 1);
  const changed = await vocabVectors.buildEntries({ cards: { "cysh-handbook-9": { terms: ["假日讀書"], questions: ["假日可以來讀書嗎？"] } }, titles, existing, embedMany: counting, dim: DIM });
  assert.equal(changed.stats.passages_embedded, 2, "a changed card is embedded again");

  /* ---- 整體測試：有詞彙卡的版本用合併後的語意排名，沒有的用原本的 ---- */
  const rankings = { plain: { q: { ids: ["a"] } }, vocab: { q: { ids: ["b"] } } };
  assert.equal(suite.pickRankings(rankings, true).q.ids[0], "b");
  assert.equal(suite.pickRankings(rankings, false).q.ids[0], "a");
  assert.equal(suite.pickRankings({ plain: { q: { ids: ["a"] } }, vocab: null }, true).q.ids[0], "a", "no card vectors built: plain");
  assert.equal(suite.pickRankings({ q: { ids: ["old"] } }, true).q.ids[0], "old", "older flat rankings files still work");

  /* ---- 網站接線：問校務才載入，只在範圍含嘉中時讀卡片；向量不進 Service Worker 快取 ---- */
  const index = read("docs/index.html"), app = read("docs/app.js"), sw = read("docs/sw.js");
  assert.match(index, /<script type="text\/lazy-assistant" data-lazy-src="qa-vocab\.js\?v=\d+"><\/script>/, "loaded with the other 問校務 modules");
  assert.doesNotMatch(index, /<script src="qa-vocab\.js/, "not on the first page load");
  assert.match(app, /function loadQaVocab\(scopeId\)/);
  assert.match(app, /members\.indexOf\("cysh"\) === -1/);
  assert.match(sw, /\/data\/qa-vocab\/vectors\//);

  console.log("QA_VOCAB_PASS");
})().catch(e => { console.error(e); process.exit(1); });
