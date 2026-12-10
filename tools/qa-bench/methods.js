"use strict";
/* The embedding models compared. Each uses the exact ONNX file a browser would load with
   transformers.js (int8 / quantized). Qwen3 is a reference upper bound only (613 MB). */
const QWEN_TASK = "Given a high-school student's question about their school, retrieve the school announcement, rule or web page that answers it";

const METHODS = {
  "bge-zh": { model: "Xenova/bge-small-zh-v1.5", load: { dtype: "int8" }, pooling: "cls", batch: 32, shards: 2 },
  "bge-zh-s2t": { model: "Xenova/bge-small-zh-v1.5", load: { dtype: "int8" }, pooling: "cls", batch: 32, shards: 2, simplified: true },
  "e5-small": { model: "Xenova/multilingual-e5-small", load: { dtype: "int8" }, pooling: "mean", batch: 32, shards: 2,
    query: q => "query: " + q, passage: p => "passage: " + p },
  /* The repo ships onnx/model_quint8_avx2.onnx; fp32 adds no suffix, so this loads that file. */
  "granite-r2": { model: "ibm-granite/granite-embedding-97m-multilingual-r2", load: { dtype: "fp32", model_file_name: "model_quint8_avx2" }, pooling: "cls", batch: 32, shards: 2 },
  "qwen3-0.6b": { model: "onnx-community/Qwen3-Embedding-0.6B-ONNX", load: { dtype: "q8" }, pooling: "last_token", batch: 8, shards: 16,
    query: q => "Instruct: " + QWEN_TASK + "\nQuery:" + q },
};
const BASELINE = { shards: 1 };

function methodShards(name) { return name === "baseline" ? 1 : (METHODS[name] && METHODS[name].shards) || 1; }

module.exports = { METHODS, BASELINE, QWEN_TASK, methodShards };
