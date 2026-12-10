"use strict";

const fs = require("node:fs");
const path = require("node:path");

const DEFAULT_MAX_BATCH_RECORDS = 120;
const DEFAULT_MAX_BATCH_BYTES = 1_500_000;
const MAX_DETAIL_BYTES = 600_000;

function safeDetailPath(root, detailRef) {
  const docsRoot = path.resolve(root, "docs");
  const detailsRoot = path.resolve(docsRoot, "data", "details");
  const candidate = path.resolve(docsRoot, String(detailRef || ""));
  if (candidate !== detailsRoot && !candidate.startsWith(detailsRoot + path.sep)) return null;
  return candidate;
}

function loadProtectedDetail(root, item) {
  if (!item || !item.detail_ref) return null;
  const file = safeDetailPath(root, item.detail_ref);
  if (!file || !fs.existsSync(file)) return null;
  try {
    const detail = JSON.parse(fs.readFileSync(file, "utf8"));
    if (!detail || detail.provenance !== "official_article") return null;
    if (String(detail.announcement_id || "") !== String(item.id || "")) return null;
    if (item.detail_revision && String(detail.source_hash || "") !== String(item.detail_revision)) return null;
    const bytes = Buffer.byteLength(JSON.stringify(detail), "utf8");
    if (bytes > MAX_DETAIL_BYTES) return null;
    return detail;
  } catch (_error) {
    return null;
  }
}

function readCorpus(root) {
  const records = new Map();
  for (const name of ["archive.json", "announcements.json"]) {
    const file = path.join(root, "docs", "data", name);
    const corpus = JSON.parse(fs.readFileSync(file, "utf8"));
    for (const item of corpus.items || []) {
      const id = String(item.id || "");
      if (id) records.set(id, item);
    }
  }
  // School pages and handbook chapters (scraper/school_info.py) use the same protected path.
  const infoRoot = path.join(root, "docs", "data", "school-info");
  if (fs.existsSync(infoRoot)) {
    for (const name of fs.readdirSync(infoRoot).filter((file) => file.endsWith(".json")).sort()) {
      const index = JSON.parse(fs.readFileSync(path.join(infoRoot, name), "utf8"));
      for (const item of index.items || []) {
        const id = String(item.id || "");
        if (id && item.detail_ref) records.set(id, item);
      }
    }
  }
  return Array.from(records.values());
}

// Postgres text/jsonb rejects NUL and unpaired surrogates (error 22P05),
// which can appear in text pulled out of PDF attachments.
const UNSAFE_TEXT = /\u0000|[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/g;

function sanitizeForDatabase(value) {
  if (typeof value === "string") return value.replace(UNSAFE_TEXT, "");
  if (Array.isArray(value)) return value.map(sanitizeForDatabase);
  if (value && typeof value === "object") {
    const out = {};
    for (const [key, entry] of Object.entries(value)) out[sanitizeForDatabase(key)] = sanitizeForDatabase(entry);
    return out;
  }
  return value;
}

// The same limits supabase/functions/announcement-content-sync/index.ts enforces (validRecord):
// one record over a limit rejects its whole batch (invalid_manifest) and fails the run, so every
// record is brought inside them here. A page that lists more than 40 files keeps its first 40.
const SERVER_LIMITS = { id: 180, summary: 1200, snippet: 2000, hash: 160, attachments: 40, attachmentText: 120_000 };

function conformDetail(detail, announcementId, sourceHash) {
  if (!detail || typeof detail !== "object" || Array.isArray(detail)) return null;
  if (detail.provenance !== "official_article" || detail.announcement_id !== announcementId) return null;
  if (typeof detail.source_hash !== "string" || detail.source_hash.length > SERVER_LIMITS.hash) return null;
  if (sourceHash && detail.source_hash !== sourceHash) return null;
  const out = Object.assign({}, detail);
  if (out.attachments != null) {
    if (!Array.isArray(out.attachments)) return null;
    out.attachments = out.attachments
      .filter((row) => row && typeof row === "object" && !Array.isArray(row) && row.provenance === "official_attachment")
      .slice(0, SERVER_LIMITS.attachments)
      .map((row) => {
        if (row.embedded_text == null) return row;
        if (typeof row.embedded_text !== "string") return Object.assign({}, row, { embedded_text: null });
        return row.embedded_text.length > SERVER_LIMITS.attachmentText
          ? Object.assign({}, row, { embedded_text: row.embedded_text.slice(0, SERVER_LIMITS.attachmentText) })
          : row;
      });
  }
  if (Buffer.byteLength(JSON.stringify(out), "utf8") > MAX_DETAIL_BYTES) return null;
  return out;
}

function conformRow(row) {
  if (!row.announcement_id || row.announcement_id.length > SERVER_LIMITS.id) return null;
  const sourceHash = row.source_hash.length > SERVER_LIMITS.hash ? "" : row.source_hash;
  const detail = conformDetail(row.detail, row.announcement_id, sourceHash);
  return {
    announcement_id: row.announcement_id,
    summary: row.summary.slice(0, SERVER_LIMITS.summary),
    snippet: row.snippet.slice(0, SERVER_LIMITS.snippet),
    detail,
    source_hash: detail ? detail.source_hash : sourceHash,
  };
}

// Mirror of the server's validRecord, used by the tests and as a last check before writing batches.
function validRecord(row) {
  if (!row || typeof row.announcement_id !== "string" || row.announcement_id.length < 1 || row.announcement_id.length > SERVER_LIMITS.id) return false;
  if (typeof row.summary !== "string" || row.summary.length > SERVER_LIMITS.summary) return false;
  if (typeof row.snippet !== "string" || row.snippet.length > SERVER_LIMITS.snippet) return false;
  if (typeof row.source_hash !== "string" || row.source_hash.length > SERVER_LIMITS.hash) return false;
  return row.detail === null || conformDetail(row.detail, row.announcement_id, row.source_hash) !== null &&
    JSON.stringify(conformDetail(row.detail, row.announcement_id, row.source_hash)) === JSON.stringify(row.detail);
}

/* 2026-12-10：公開資料（public-metadata-projection）本來就不含摘要。以前每則公告都送出，沒讀到內文的
   就送空白摘要，而資料庫的 upsert 會直接覆蓋摘要（只有 detail 會保留舊的），結果嘉中 3,301 則的摘要
   全被清空，搜尋與問校務等於沒用內文。現在：摘要沒有就從這次讀到的內文補；摘要、摘錄、內文都沒有的
   公告這次不送，資料庫裡原本的內容保持不動。 */
function detailSummary(detail) {
  const summary = detail && detail.summary;
  return summary && typeof summary === "object" ? String(summary.text || "") : "";
}

function buildRows(root) {
  return readCorpus(root).map((item) => {
    const detail = loadProtectedDetail(root, item);
    const summary = String(item.summary || "") || detailSummary(detail);
    const snippet = String(item.snippet || "");
    if (!summary && !snippet && !detail) return null;
    return conformRow(sanitizeForDatabase({
      announcement_id: String(item.id || ""),
      summary,
      snippet,
      detail,
      source_hash: String((detail && detail.source_hash) || item.detail_revision || ""),
    }));
  }).filter((row) => row && validRecord(row));
}

function writeBatches(rows, output, options) {
  options = options || {};
  const maxRecords = Number(options.maxRecords || DEFAULT_MAX_BATCH_RECORDS);
  const maxBytes = Number(options.maxBytes || DEFAULT_MAX_BATCH_BYTES);
  fs.rmSync(output, { recursive: true, force: true });
  fs.mkdirSync(output, { recursive: true });

  let batches = [];
  let current = [];
  let currentBytes = Buffer.byteLength('{"schema_version":1,"records":[]}', "utf8");
  for (const row of rows) {
    const rowBytes = Buffer.byteLength(JSON.stringify(row), "utf8") + 1;
    if (current.length && (current.length >= maxRecords || currentBytes + rowBytes > maxBytes)) {
      batches.push(current);
      current = [];
      currentBytes = Buffer.byteLength('{"schema_version":1,"records":[]}', "utf8");
    }
    current.push(row);
    currentBytes += rowBytes;
  }
  if (current.length) batches.push(current);

  batches.forEach((records, index) => {
    const file = path.join(output, `batch-${String(index).padStart(3, "0")}.json`);
    fs.writeFileSync(file, JSON.stringify({ schema_version: 1, records }));
  });
  return batches.length;
}

function run(root, output) {
  if (output === root || !path.basename(output).startsWith(".member-content-sync")) {
    throw new Error("refusing unexpected member-content output path");
  }
  const rows = buildRows(root);
  const detailCount = rows.filter((row) => row.detail).length;
  const batchCount = writeBatches(rows, output);
  console.log(`Prepared ${rows.length} protected records (${detailCount} with official detail) in ${batchCount} batches`);
  return { rows: rows.length, detailCount, batchCount };
}

module.exports = { sanitizeForDatabase, safeDetailPath, loadProtectedDetail, readCorpus, conformRow, validRecord, SERVER_LIMITS, buildRows, writeBatches, run };

if (require.main === module) {
  const root = path.resolve(__dirname, "..");
  const output = path.resolve(process.argv[2] || path.join(root, ".member-content-sync"));
  run(root, output);
}
