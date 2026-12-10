"use strict";
/* Load the benchmark questions. Without the real file (tools/qa-bench/questions-cysh.json)
   the run is a smoke test: 30 documents' own titles are used as queries, so the whole pipeline
   (corpus, models, sharding, fusion, metrics) can be checked before the questions exist.
   Smoke numbers say nothing about model quality. */
const fs = require("node:fs");
const path = require("node:path");
const lib = require("./lib.js");

const DEFAULT_FILE = path.join(__dirname, "questions-cysh.json");

function smokeQuestions(docs) {
  const pool = docs.filter(d => lib.clean(d.title).length >= 6).sort((a, b) => (a.id < b.id ? -1 : 1));
  const step = Math.max(1, Math.floor(pool.length / 30));
  return pool.filter((_, i) => i % step === 0).slice(0, 30).map((d, i) => ({
    id: "s" + String(i + 1).padStart(3, "0"), q: d.title, gold: [d.id], kind: d.kind, style: "lexical", split: i % 2 ? "dev" : "test",
  }));
}

function loadQuestions(docs, file = DEFAULT_FILE) {
  if (!fs.existsSync(file)) return { mode: "smoke", questions: smokeQuestions(docs), missingGold: 0 };
  const checked = lib.validateQuestions(JSON.parse(fs.readFileSync(file, "utf8")), new Set(docs.map(d => d.id)));
  if (!checked.ok) {
    lib.say("questions", "invalid", checked.errors.length);
    throw new Error("QUESTIONS_INVALID");
  }
  return { mode: "real", questions: checked.questions, missingGold: checked.missingGold };
}

/* What the result files keep about a question: never its text. */
function meta(q) { return { id: q.id, gold: q.gold, kind: q.kind, style: q.style, split: q.split }; }

module.exports = { meta, loadQuestions, smokeQuestions, DEFAULT_FILE };
