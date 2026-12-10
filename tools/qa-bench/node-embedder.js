"use strict";
/* The shipped model (docs/models/…, the exact files the browser downloads) run by transformers.js
   in Node, with the same Traditional→Simplified conversion docs/qa-semantic.js uses in the browser
   (opencc-js t2cn, tw → cn). Used by the vector build and the end-to-end evaluation (Actions only). */
const path = require("node:path");

const ROOT = path.resolve(__dirname, "..", "..");
const MODEL_ID = "Xenova/bge-small-zh-v1.5";

async function create(modelsDir) {
  const { pipeline, env } = await import("@huggingface/transformers");
  env.allowRemoteModels = false;
  env.allowLocalModels = true;
  env.localModelPath = path.resolve(modelsDir || path.join(ROOT, "docs", "models")) + path.sep;
  const extractor = await pipeline("feature-extraction", MODEL_ID, { device: "cpu", dtype: "int8" });
  const OpenCC = require("opencc-js/t2cn");
  const convert = OpenCC.Converter({ from: "tw", to: "cn" });
  async function embedMany(texts) {
    const out = await extractor(texts.map(convert), { pooling: "cls", normalize: true });
    const dim = out.dims[out.dims.length - 1];
    return texts.map((_, i) => Float32Array.from(out.data.subarray(i * dim, (i + 1) * dim)));
  }
  return { convert, embedMany, async embed(text) { return (await embedMany([text]))[0]; } };
}

module.exports = { create, MODEL_ID };
