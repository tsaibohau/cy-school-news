"use strict";
/* 問校務整體測試（suite）：用大量題目和自動變形題量整體表現，而不是只看單一題。
   題目：questions-cysh.json 的 200 題標準題（人工標出處）＋ suite-questions.json（口語問法、依手冊章節與公告主題寫的題目、
   資料裡沒有答案的題目）。每題再自動產生變形題：
     inv_school / inv_polite / inv_mark：題目前加「嘉義高中」、加「請問」、加或去掉問號，意思不變，答案應該不變；
     dir_swap：寒↔暑、上↔下學期、第一↔第二次段考、高一↔高三互換，答案不能還是原本那則。
   每題走網站實際的回答流程（docs/app.js askAssistant() 的嘉中路徑：readList → details → answer，加上語意檢索的排名）。

   整體答對率 = 有標準的題目中答對的比例：
     expect=source：回答引用的前 3 個出處裡有標準出處（學校網頁上同一份規定的全文也算，見 sameRegulation）；
     expect=none：資料裡沒有答案，回答沒有硬給答案（status 不是 answered）；
     expect=service：導向對的服務入口。
   expect=topic 的題目沒有標準出處，只算形式檢查。

   用法：
     node tools/qa-bench/suite.js texts OUT.json [--qa FILE ...]            要做語意排名的問句（瀏覽器或 embed 用）
     node tools/qa-bench/suite.js embed OUT.json [--qa FILE ...] [--vectors DIR] [--models DIR]   用 Node 跑網站同一個模型（Actions）
     node tools/qa-bench/suite.js run CORPUS_DIR OUT.json --rankings FILE [--qa FILE] [--as-of YYYY-MM-DD] [--jobs N] [--orig] [--split dev|test]
     node tools/qa-bench/suite.js compare BASE.json HEAD.json [--md FILE] [--no-fail]
     node tools/qa-bench/suite.js show RESULT.json [--only fail|wrong|none|inv|dir] [--set NAME] [--split dev|test]   本機除錯用，會印出題目
   log 只印數字與這個檔案裡寫死的標籤，不印題目、標題或 id（show 例外，只在本機用）。 */
const fs = require("node:fs");
const path = require("node:path");
const lib = require("./lib.js");

const ROOT = path.resolve(__dirname, "..", "..");
const DEFAULT_QA = path.join(ROOT, "docs", "assistant-qa.js");
const SEM_N = 20;

/* ---------- 題目與變形題 ---------- */

function loadBase() {
  const base = [];
  const bench = JSON.parse(fs.readFileSync(path.join(__dirname, "questions-cysh.json"), "utf8"));
  (bench.questions || bench).forEach(x => base.push({ id: "b-" + x.id, set: "bench", q: x.q, expect: "source", gold: x.gold, split: x.split, kind: x.kind, style: x.style }));
  const suite = JSON.parse(fs.readFileSync(path.join(__dirname, "suite-questions.json"), "utf8"));
  suite.questions.forEach(x => base.push(Object.assign({}, x, { id: (x.set === "slang" ? "s-" : "g-") + x.id })));
  return base;
}

const SWAPS = [["寒假", "暑假"], ["寒輔", "暑輔"], ["上學期", "下學期"], ["第一次段考", "第二次段考"], ["一段", "二段"], ["高一", "高三"]];

function buildRows(base) {
  const rows = [];
  base.forEach(b => {
    rows.push(Object.assign({ variant: "orig", of: b.id }, b));
    const q = b.q;
    const v = (suffix, variant, text, extra) => rows.push(Object.assign({ id: b.id + "~" + suffix, of: b.id, set: b.set, split: b.split, variant, q: text }, extra || {}));
    if (!/嘉中|嘉義高中/.test(q)) v("school", "inv_school", "嘉義高中" + q);
    if (!/^請問/.test(q)) v("polite", "inv_polite", "請問" + q);
    v("mark", "inv_mark", /[？?]$/.test(q) ? q.replace(/[？?]$/, "") : q + "？");
    SWAPS.forEach(([a, c]) => [[a, c], [c, a]].forEach(([from, to]) => {
      if (q.includes(from) && !q.includes(to)) v(to, "dir_swap", q.split(from).join(to), { from, to });
    }));
  });
  return rows;
}

/* The text the app sends to semantic search: the QA module's own normalization when it has one. */
function semanticText(QA, q) { return QA.semanticQuery ? QA.semanticQuery(q) : q; }

function semanticTexts(qaFiles, rows) {
  const set = new Set();
  qaFiles.forEach(f => { const QA = require(path.resolve(f)); rows.forEach(r => set.add(semanticText(QA, r.q))); });
  return [...set].filter(Boolean);
}

/* docs/app.js SEMANTIC_TUNING, read from the file so the suite always runs what the site runs. */
function appTuning(docsDir) {
  const file = path.join(docsDir || path.join(ROOT, "docs"), "app.js");
  const text = fs.readFileSync(fs.existsSync(file) ? file : path.join(ROOT, "docs", "app.js"), "utf8");
  const m = /SEMANTIC_TUNING\s*=\s*\{([^}]*)\}/.exec(text);
  const out = {};
  if (m) m[1].split(",").forEach(pair => { const kv = /(\w+)\s*:\s*([\d.]+)/.exec(pair); if (kv) out[kv[1]] = Number(kv[2]); });
  return out;
}

/* ---------- 同一份規定 ----------
   學生手冊的一章和學校網頁上同一份規定的全文是同一份規定：引用哪一個都算對。
   判斷（只看資料，不看題目）：網頁標題和章名相同，或網頁內文一開頭（前 30 個字內）就是這份規定的名稱。
   只列連結的目錄頁（「行政單位>…」開頭）不算。 */
function regulationName(title) {
  return String(title || "").split("›").pop().replace(/國立嘉義高級中學|嘉義高中|本校|\(.*?\)|（.*?）|\.pdf|\s|另開新視窗|修正|草案|\d+/g, "");
}
function recordText(d) {
  return ((d && d.attachments || []).map(a => a && a.embedded_text || "").join(" ") + " " +
    (d && d.blocks || []).map(b => b && (b.text || (b.items || []).join(" ")) || "").join(" ")).replace(/\s+/g, "");
}
function sameRegulation(items, detailsAll) {
  const out = {};
  const chapters = items.filter(i => /^cysh-handbook-/.test(String(i.id)));
  const pages = items.filter(i => /^cysh-info-/.test(String(i.id)));
  chapters.forEach(ch => {
    const name = regulationName(ch.title);
    if (name.length < 5) return;
    pages.forEach(p => {
      const text = recordText(detailsAll[p.id]);
      const at = text.indexOf(name);
      if (regulationName(p.title) === name || (!/^行政單位>/.test(text) && at !== -1 && at < 30)) (out[ch.id] = out[ch.id] || []).push(String(p.id));
    });
  });
  return out;
}

/* ---------- 回答 ---------- */

/* Rankings file: { plain, vocab } (vocab = qa-vectors merged with the 詞彙卡 question vectors), or the older flat map.
   The version of the site under test decides: with its own 詞彙卡 (docs/qa-vocab.js + data) it gets the vocab ranking. */
function pickRankings(rankings, hasVocab) {
  if (!rankings || !rankings.plain) return rankings || {};
  return hasVocab && rankings.vocab ? rankings.vocab : rankings.plain;
}

function makeRunner({ qaFile, corpusDir, asOf, rankings, charRankings, charWeight, ltr, capture, gate, gateCapture }) {
  const QA = require(path.resolve(qaFile));
  const { appItems, appOptions, siteVocab } = require("./baseline.js");
  const detailsAll = JSON.parse(fs.readFileSync(path.join(corpusDir, "details.json"), "utf8"));
  const vocab = siteVocab(path.dirname(path.resolve(qaFile)));
  rankings = pickRankings(rankings, !!vocab);
  const items = appItems(JSON.parse(fs.readFileSync(path.join(corpusDir, "member-index.json"), "utf8")), vocab);
  const tuning = appTuning(path.dirname(path.resolve(qaFile)));
  const titles = Object.fromEntries(items.map(i => [String(i.id), String(i.title || "")]));
  const aliases = sameRegulation(items, detailsAll);
  function answer(q, extra) {
    const pool = extra && extra.drop ? items.filter(it => !extra.drop.has(String(it.id))) : items;
    const options = appOptions(asOf);
    const sem = rankings[semanticText(QA, q)];
    if (sem && QA.semanticPlan) options.semantic = QA.semanticPlan(sem.ids, tuning, sem.scores);
    if (ltr && options.semantic) options.semantic.ltr = ltr;
    if (capture && options.semantic) options.semantic.capture = list => capture(q, list);
    if (gate && options.semantic) options.semantic.gate = gate;
    if (gateCapture && options.semantic) options.semantic.gateCapture = (g, top) => gateCapture(q, g, top);
    if (charRankings && options.semantic && charRankings[q]) {
      options.semantic.charRank = Object.fromEntries(charRankings[q].map((id, i) => [id, i]));
      options.semantic.charWeight = charWeight;
    }
    const listOnly = QA.browsePlan && QA.browsePlan(q);
    const candidates = listOnly ? [] : QA.readList(q, pool, options);
    const details = {};
    for (const it of candidates) { const d = detailsAll[it.id]; if (d && d.provenance === "official_article") details[it.id] = d; }
    let r;
    try { r = QA.answer(q, pool, details, options) || {}; } catch (e) { return { status: "error", mode: "", ids: [], kinds: [], lead: "", text: "" }; }
    const ids = [];
    (r.sources || []).forEach(s => s && s.id && ids.push(String(s.id)));
    (r.also || []).forEach(a => (a && a.sources || []).forEach(s => s && s.id && ids.push(String(s.id))));
    const reply = r.reply || {};
    const lead = String(reply.text || r.summary || "");
    const text = [lead].concat(reply.bullets || [], reply.tail || "", r.summary || "").join(" ");
    return { status: r.status || "none", mode: r.mode || "", ids: [...new Set(ids)], kinds: (r.sources || []).map(s => s && s.kind || ""), lead, text, crisis: !!r.crisis };
  }
  return { QA, answer, titles, aliases, vocab: !!vocab, docsDir: path.dirname(path.resolve(qaFile)) };
}

/* ---------- 檢查與指標 ---------- */

function formOf(row) {
  if (row.form) return row.form;
  const q = row.q;
  if (/什麼原因|什麼理由|什麼情況|什麼情形|哪些(?:情況|行為|事)|為什麼|為何|因為什麼/.test(q)) return "why_list";
  if (/幾點|什麼時候|何時|哪天|幾號|期限|截止|多久/.test(q)) return "when";
  if (/哪裡|在哪|去哪|哪邊|地點/.test(q)) return "where";
  if (/幾次|幾天|幾本|幾個|多少|幾節|幾小時|幾分/.test(q)) return "count";
  if (/會怎樣|會怎麼樣|會被記|處罰|處分|後果/.test(q)) return "penalty";
  if (/怎麼辦|怎麼申請|如何|怎麼|流程|手續/.test(q)) return "how";
  if (/可以|可不可以|能不能|能否|是否|是不是|嗎[？?]?$/.test(q)) return "yesno";
  return "what";
}
const VERDICT = /^(?:不可以|可以|這個不行|不行|不能|能|有的|有。|沒有|不用|不需要|需要|要|答案是)/;
const HAS_TIME = /\d{1,2}\s*[\/月]\s*\d{1,2}|\d{1,2}\s*[:：]\s*\d{2}|[上下]午|\d+\s*時|星期|週[一二三四五六日]|\d{1,2}\s*日|學期|寒假|暑假|每月|每週|前完成|以前|之前|期間/;
const HAS_COUNT = /\d|[一二兩三四五六七八九十]\s*(?:次|天|日|本|冊|節|小時|項|個|支|週|分)/;
const HAS_PLACE = /室|處|組|館|中心|樓|場|教室|穿堂|網站|網頁|系統|連結|https?:|線上|地點|辦公室|沒有寫明地點/;
const POINTER = /點開看原文|點開原文|最接近的官方資料|就是在講這個/;

function correctness(row, out, aliases, titles) {
  if (row.expect === "source") {
    const gold = row.gold.concat(...row.gold.map(id => (aliases && aliases[id]) || []));
    if (out.ids.slice(0, 3).some(id => gold.includes(id))) return true;
    /* 「獎懲紀錄要去哪裡查」: the answer is the system itself. */
    return !!(row.services && titles && out.ids.slice(0, 3).some(id => row.services.some(name => String(titles[id] || "").includes(name))));
  }
  if (row.expect === "none") return out.status !== "answered";
  if (row.expect === "service") return out.mode === "service" || out.kinds.includes("service");
  return null;
}

function evaluate(rows, outcomes, ctx) {
  const { QA, titles, aliases } = ctx;
  const flags = {};
  const flag = (row, name) => { (flags[name] = flags[name] || []).push(row.id); };
  const orig = Object.fromEntries(rows.filter(r => r.variant === "orig").map(r => [r.id, r]));
  const acc = {};
  const bump = (key, ok) => { const a = acc[key] = acc[key] || { n: 0, correct: 0 }; a.n++; if (ok) a.correct++; };
  const inv = { n: 0, changed: 0, broke: 0, fixed: 0, by: {} };
  const dir = { n: 0, ignored: 0 };
  const counts = { answered: 0, pointer: 0, answered_wrong: 0, missed: 0, unanswerable: 0, unanswerable_answered: 0, same_regulation: 0, errors: 0 };
  rows.forEach(row => {
    const r = outcomes[row.id];
    if (!r) return;
    if (r.status === "error") { counts.errors++; flag(row, "error"); }
    if (row.variant === "orig") {
      const ok = correctness(row, r, aliases, titles);
      if (ok && row.expect === "source" && !correctness(row, r, null, titles)) counts.same_regulation++;
      if (ok !== null) {
        const group = row.expect === "none" ? "none" : row.set;
        ["all", "all:" + row.split, "set:" + group, "set:" + group + ":" + row.split].forEach(k => bump(k, ok));
        if (!ok) flag(row, "fail");
      }
      const answered = r.status === "answered";
      if (answered) { counts.answered++; if (POINTER.test(r.lead)) counts.pointer++; }
      if (row.expect === "source" && !ok) { if (answered) { counts.answered_wrong++; flag(row, "wrong"); } else { counts.missed++; flag(row, "missed"); } }
      if (row.expect === "none") { counts.unanswerable++; if (answered) { counts.unanswerable_answered++; flag(row, "none_answered"); } }
      if (answered && !r.crisis) {
        const form = formOf(row);
        const hay = r.ids.slice(0, 3).map(id => titles[id] || "").join(" ") + " " + r.text;
        if (form === "when" && !HAS_TIME.test(r.text)) flag(row, "type_when_no_time");
        if (form === "count" && !HAS_COUNT.test(r.text)) flag(row, "type_count_no_number");
        if (form === "where" && !HAS_PLACE.test(hay)) flag(row, "type_where_no_place");
        if (form === "why_list" && VERDICT.test(r.lead)) flag(row, "type_reason_got_verdict");
        if (QA.contradicts && r.ids[0] && QA.contradicts(row.q, titles[r.ids[0]] || "")) flag(row, "contrast_mismatch");
        const yr = /(\d{3})\s*學年度/.exec(r.ids.slice(0, 3).map(id => titles[id] || "").join(" "));
        if (yr && Number(yr[1]) < 115 && !/可能已改變|去年|往年|舊|以前|歷年/.test(r.text) && !/去年|往年|以前|歷年|\d{3}/.test(row.q)) flag(row, "stale_unflagged");
      }
    } else if (row.variant.startsWith("inv_")) {
      const a = outcomes[row.of], base = orig[row.of];
      inv.n++;
      const by = inv.by[row.variant] = inv.by[row.variant] || { n: 0, changed: 0 };
      by.n++;
      if (a.status !== r.status || (a.ids[0] || "") !== (r.ids[0] || "")) {
        inv.changed++; by.changed++; flag(row, "inv_changed");
        const okA = correctness(base, a, aliases, titles), okB = correctness(base, r, aliases, titles);
        if (okA === true && okB === false) { inv.broke++; flag(row, "inv_broke"); }
        if (okA === false && okB === true) inv.fixed++;
      }
    } else if (row.variant === "dir_swap") {
      const a = outcomes[row.of];
      dir.n++;
      const top = titles[r.ids[0]] || "";
      if (r.status === "answered" && r.ids[0] && r.ids[0] === a.ids[0] && top.includes(row.from) && !top.includes(row.to)) { dir.ignored++; flag(row, "dir_ignored"); }
    }
  });
  const checks = {};
  Object.keys(flags).filter(k => /^type_|^contrast_|^stale_/.test(k)).forEach(k => { checks[k] = flags[k].length; });
  return { accuracy: acc, counts, inv, dir, checks, flags };
}

/* ---------- 比較（PR 用） ---------- */

const pct = (a, b) => (b ? (100 * a / b) : null);
function lines(m) {
  const A = k => m.accuracy[k] || { n: 0, correct: 0 };
  const row = (label, a, b, unit) => ({ label, a, b, value: unit === "%" ? pct(a, b) : a, unit });
  return [
    row("整體答對率", A("all").correct, A("all").n, "%"),
    row("　dev", A("all:dev").correct, A("all:dev").n, "%"),
    row("　test", A("all:test").correct, A("all:test").n, "%"),
    row("200 題標準題", A("set:bench").correct, A("set:bench").n, "%"),
    row("口語問法", A("set:slang").correct, A("set:slang").n, "%"),
    row("依手冊章節寫的題目", A("set:gen").correct, A("set:gen").n, "%"),
    row("資料裡沒有答案的題目：沒硬答", A("set:none").correct, A("set:none").n, "%"),
    row("　其中引用學校網頁上同一份規定而算對", m.counts.same_regulation || 0, null, "n"),
    row("有回答但出處錯", m.counts.answered_wrong, null, "n"),
    row("該答卻說找不到", m.counts.missed, null, "n"),
    row("換說法答案改變", m.inv.changed, m.inv.n, "%"),
    row("換說法由對變錯", m.inv.broke, null, "n"),
    row("對照詞互換仍引用原本那則", m.dir.ignored, m.dir.n, "%"),
    row("「點開看原文」這類指標式回答", m.counts.pointer, m.counts.answered, "%"),
  ];
}

/* A change regresses when overall accuracy (all, dev or test) drops by a full point or more, or
   paraphrases change the answer noticeably more often, or more unanswerable questions get an answer. */
function regressions(base, head) {
  const out = [];
  const acc = (m, k) => pct((m.accuracy[k] || {}).correct || 0, (m.accuracy[k] || {}).n || 0) || 0;
  ["all", "all:dev", "all:test"].forEach(k => { if (acc(head, k) < acc(base, k) - 1) out.push("accuracy_" + k.replace(":", "_")); });
  if (pct(head.inv.changed, head.inv.n) > pct(base.inv.changed, base.inv.n) + 1) out.push("paraphrase_changed");
  if (head.counts.unanswerable_answered > base.counts.unanswerable_answered + 1) out.push("unanswerable_answered");
  return out;
}

function compareMarkdown(base, head) {
  const lb = lines(base.metrics), lh = lines(head.metrics);
  const show = l => l.unit === "%" ? `${lib.fmt(l.value, 1)}%（${l.a}/${l.b}）` : String(l.a);
  const delta = (a, b) => { const d = b.value - a.value; return (d > 0 ? "+" : "") + (a.unit === "%" ? lib.fmt(d, 1) : String(d)); };
  const out = ["## 問校務整體測試", "", `題目 ${head.rows}（原題 ${head.orig}），資料日期 ${head.as_of}`, "", "| 指標 | main | 這個 PR | 差 |", "| :--- | ---: | ---: | ---: |"];
  lh.forEach((l, i) => out.push(`| ${l.label} | ${show(lb[i])} | ${show(l)} | ${delta(lb[i], l)} |`));
  const reg = regressions(base.metrics, head.metrics);
  out.push("", reg.length ? "結果：變差（" + reg.join(", ") + "）" : "結果：沒有變差");
  return { md: out.join("\n") + "\n", regressions: reg };
}

/* ---------- CLI ---------- */

function arg(name) { const i = process.argv.indexOf(name); return i === -1 ? null : process.argv[i + 1]; }
function args(name) { const out = []; process.argv.forEach((v, i) => { if (v === name && process.argv[i + 1]) out.push(process.argv[i + 1]); }); return out; }
function taipeiToday() { return new Date(Date.now() + 8 * 3600000).toISOString().slice(0, 10); }

async function main() {
  const cmd = process.argv[2];
  const rows = buildRows(loadBase());
  if (cmd === "texts") {
    const texts = semanticTexts(args("--qa").length ? args("--qa") : [DEFAULT_QA], rows);
    fs.writeFileSync(process.argv[3], JSON.stringify(texts));
    return console.log("suite texts", texts.length);
  }
  if (cmd === "embed") {
    const texts = semanticTexts(args("--qa").length ? args("--qa") : [DEFAULT_QA], rows);
    const Sem = require(path.join(ROOT, "docs", "qa-semantic.js"));
    const embedder = await require("./node-embedder.js").create(arg("--models"));
    const index = Sem.indexFromFiles(Sem.readVectorDir(arg("--vectors") || path.join(ROOT, "docs", "data", "qa-vectors")));
    /* The 詞彙卡 question vectors, when this checkout has them: a second ranking with them merged in (what the site does). */
    const vocabDir = arg("--vocab-vectors") || path.join(ROOT, "docs", "data", "qa-vocab", "vectors");
    const merged = fs.existsSync(path.join(vocabDir, "manifest.json")) ? Sem.mergeIndexes(index, Sem.indexFromFiles(Sem.readVectorDir(vocabDir))) : null;
    const out = { plain: {}, vocab: merged ? {} : null };
    const row = ranked => ({ ids: ranked.map(x => x.id), scores: ranked.map(x => x.score) });
    for (let i = 0; i < texts.length; i += 32) {
      const batch = texts.slice(i, i + 32);
      const vecs = await embedder.embedMany(batch);
      batch.forEach((t, j) => {
        out.plain[t] = row(Sem.rankDocuments(index, vecs[j], SEM_N));
        if (merged) out.vocab[t] = row(Sem.rankDocuments(merged, vecs[j], SEM_N));
      });
    }
    fs.writeFileSync(process.argv[3], JSON.stringify(out));
    return console.log("suite embed", texts.length, "docs", index.docIds.length, "vocab_docs", merged ? merged.docIds.length : 0);
  }
  if (cmd === "run") {
    const [corpusDir, outFile] = process.argv.slice(3);
    const asOf = arg("--as-of") || taipeiToday();
    const rankings = arg("--rankings") ? JSON.parse(fs.readFileSync(arg("--rankings"), "utf8")) : {};
    const charRankings = arg("--char-rankings") ? JSON.parse(fs.readFileSync(arg("--char-rankings"), "utf8")) : null;
    const ltr = arg("--ltr") ? JSON.parse(fs.readFileSync(arg("--ltr"), "utf8")).weights : null;
    const gate = arg("--gate") ? JSON.parse(fs.readFileSync(arg("--gate"), "utf8")).weights : null;
    const ctx = makeRunner({ qaFile: arg("--qa") || DEFAULT_QA, corpusDir, asOf, rankings, charRankings, charWeight: Number(arg("--char-weight") || 1), ltr, gate });
    const t0 = Date.now();
    /* --orig: original questions only (fast local loop); --split dev|test: one split only. */
    const pick = rows.filter(r => (!process.argv.includes("--orig") || r.variant === "orig") && (!arg("--split") || r.split === arg("--split")));
    /* Parallel shards write their parts next to the output file, so its folder must exist first. */
    fs.mkdirSync(path.dirname(path.resolve(outFile)), { recursive: true });
    const shard = arg("--shard");
    if (shard) {
      const [i, n] = shard.split("/").map(Number);
      const mine = {};
      pick.forEach((r, k) => { if (k % n === i) mine[r.id] = ctx.answer(r.q); });
      return fs.writeFileSync(outFile, JSON.stringify(mine));
    }
    const jobs = Math.max(1, Number(arg("--jobs") || 1));
    let outcomes = {};
    if (jobs > 1) {
      const { spawn } = require("node:child_process");
      const rest = process.argv.slice(5).filter((v, k, all) => v !== "--jobs" && all[k - 1] !== "--jobs");
      const parts = await Promise.all(Array.from({ length: jobs }, (_, i) => new Promise((resolve, reject) => {
        const file = outFile + ".part" + i;
        const child = spawn(process.execPath, [__filename, "run", corpusDir, file, ...rest, "--as-of", asOf, "--shard", i + "/" + jobs], { stdio: "inherit" });
        child.on("exit", code => code ? reject(new Error("shard " + i)) : resolve(file));
      })));
      parts.forEach(f => { Object.assign(outcomes, JSON.parse(fs.readFileSync(f, "utf8"))); fs.unlinkSync(f); });
    } else pick.forEach(r => { outcomes[r.id] = ctx.answer(r.q); });
    const metrics = evaluate(pick, outcomes, ctx);
    const keep = {};
    Object.entries(outcomes).forEach(([id, o]) => { keep[id] = { status: o.status, mode: o.mode, ids: o.ids.slice(0, 5), lead: o.lead.slice(0, 120) }; });
    fs.mkdirSync(path.dirname(path.resolve(outFile)), { recursive: true });
    fs.writeFileSync(outFile, JSON.stringify({ as_of: asOf, rows: pick.length, orig: pick.filter(r => r.variant === "orig").length, metrics, outcomes: keep }));
    const a = metrics.accuracy.all || { n: 0, correct: 0 };
    return console.log("suite run rows", pick.length, "accuracy", a.correct + "/" + a.n, "seconds", Math.round((Date.now() - t0) / 1000));
  }
  if (cmd === "compare") {
    const base = JSON.parse(fs.readFileSync(process.argv[3], "utf8")), head = JSON.parse(fs.readFileSync(process.argv[4], "utf8"));
    const { md, regressions: reg } = compareMarkdown(base, head);
    if (arg("--md")) fs.writeFileSync(arg("--md"), md);
    console.log(md);
    if (process.env.GITHUB_STEP_SUMMARY) fs.appendFileSync(process.env.GITHUB_STEP_SUMMARY, md + "\n");
    if (reg.length && !process.argv.includes("--no-fail")) process.exit(1);
    return;
  }
  if (cmd === "show") {
    const res = JSON.parse(fs.readFileSync(process.argv[3], "utf8"));
    const only = arg("--only") || "fail";
    const key = { fail: "fail", wrong: "wrong", none: "none_answered", missed: "missed", inv: "inv_broke", dir: "dir_ignored" }[only] || only;
    const byId = Object.fromEntries(rows.map(r => [r.id, r]));
    (res.metrics.flags[key] || []).map(id => byId[id]).filter(r => r && (!arg("--set") || r.set === arg("--set")) && (!arg("--split") || r.split === arg("--split"))).forEach(r => {
      const o = res.outcomes[r.id];
      console.log([r.id, o.status + "/" + (o.mode || "-"), r.q, "want " + (r.gold || [r.expect]).join(","), "got " + o.ids.slice(0, 2).join(","), o.lead.slice(0, 60).replace(/\s+/g, " ")].join("\t"));
    });
    return;
  }
  console.error("usage: suite.js texts|embed|run|compare|show …");
  process.exit(2);
}

if (require.main === module) main().catch(e => { console.log("suite error", String(e && e.name || "Error")); process.exit(1); });
module.exports = { makeRunner, pickRankings, sameRegulation, regulationName, loadBase, buildRows, semanticText, semanticTexts, appTuning, correctness, evaluate, lines, regressions, compareMarkdown, formOf };
