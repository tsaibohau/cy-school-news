"use strict";
/* Workflow plan: which methods, how many shards each, and the corpus cache day.
   Prints GITHUB_OUTPUT lines: matrix=<json>, methods=<csv>, day=<YYYY-MM-DD>. */
const lib = require("./lib.js");
const { METHODS, methodShards } = require("./methods.js");

function plan(input) {
  const asked = String(input || "").split(",").map(s => s.trim()).filter(Boolean);
  /* A push runs the browser-sized models only; Qwen3 (reference upper bound) is run on request. */
  const methods = (asked.length ? asked : lib.METHOD_NAMES.filter(m => m !== "qwen3-0.6b")).filter(m => lib.METHOD_NAMES.includes(m));
  const matrix = [];
  for (const method of methods) {
    const shards = methodShards(method);
    /* Methods that share a model share its cache. */
    const modelKey = method === "baseline" ? "none" : METHODS[method].model.replace(/[^A-Za-z0-9.-]+/g, "_");
    for (let shard = 0; shard < shards; shard++) matrix.push({ method, shard, shards, model_key: modelKey });
  }
  return { methods, matrix };
}

if (require.main === module) {
  const { methods, matrix } = plan(process.env.METHODS);
  if (!matrix.length) { console.error("no methods"); process.exit(1); }
  console.log("matrix=" + JSON.stringify(matrix));
  console.log("methods=" + methods.join(","));
  console.log("day=" + new Date().toISOString().slice(0, 10));
}
module.exports = { plan };
