"use strict";
/* Print what the run will measure: question count and how many have no gold id in the corpus.
   node tools/qa-bench/check.js CORPUS_DIR  (numbers only) */
const fs = require("node:fs");
const path = require("node:path");
const lib = require("./lib.js");
const { loadQuestions } = require("./questions.js");

const docs = JSON.parse(fs.readFileSync(path.join(process.argv[2], "docs.json"), "utf8"));
try {
  const { mode, questions, missingGold } = loadQuestions(docs);
  const n = s => questions.filter(q => q.split === s).length;
  lib.say("bench", mode, "questions", questions.length, "test", n("test"), "dev", n("dev"), "missing_gold", missingGold, "docs", docs.length);
} catch (_) {
  lib.say("questions", "invalid");
  process.exit(1);
}
