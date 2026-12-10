"use strict";
/* Build the 嘉中 benchmark corpus from the public read RPCs (嘉中 content is public).
   node tools/qa-bench/corpus.js OUT_DIR
   Writes OUT_DIR/docs.json (id, kind, title, passages), details.json (detail records, for the
   baseline engine) and member-index.json (summary/snippet/source_hash, as the app merges them).
   Only cysh- ids are read or kept. The log prints counts only. */
const fs = require("node:fs");
const path = require("node:path");
const lib = require("./lib.js");

const ROOT = path.resolve(__dirname, "..", "..");
const PAGE_SIZE = 500, WORKERS = 3, SPACING_MS = 50;

function config() {
  const text = fs.readFileSync(path.join(ROOT, "docs", "account-config.js"), "utf8");
  const url = (text.match(/supabaseUrl:\s*"(https:\/\/[A-Za-z0-9.-]+)"/) || [])[1];
  const key = (text.match(/supabaseAnonKey:\s*"([A-Za-z0-9_.-]+)"/) || [])[1];
  if (!url || !key) throw new Error("CONFIG_NOT_FOUND");
  return { url, key };
}

const sleep = ms => new Promise(r => setTimeout(r, ms));

function client({ url, key }) {
  let failures = 0;
  async function call(name, body) {
    for (let attempt = 0; attempt < 4; attempt++) {
      try {
        const res = await fetch(url + "/rest/v1/rpc/" + name, {
          method: "POST", body: JSON.stringify(body),
          headers: { apikey: key, authorization: "Bearer " + key, "content-type": "application/json" },
        });
        if (res.ok) return await res.json();
      } catch (_) { /* counted below; messages may carry the URL */ }
      await sleep(1000 * (attempt + 1));
    }
    failures++;
    return null;
  }
  return { call, failures: () => failures };
}

/* Public titles as the app shows them (the school's own shard files and school-info). */
function publicTitles() {
  const titles = {};
  const read = f => { try { return JSON.parse(fs.readFileSync(path.join(ROOT, "docs", "data", f), "utf8")).items || []; } catch (_) { return []; } };
  for (const item of [...read("schools/cysh/archive.json"), ...read("schools/cysh/current.json"), ...read("school-info/cysh.json")]) {
    if (item && item.id && String(item.id).startsWith("cysh-")) titles[item.id] = String(item.title || "");
  }
  return titles;
}

function buildDocs(indexRows, details, titles) {
  return indexRows.map(row => {
    const id = row.announcement_id, detail = details[id] || null;
    const title = titles[id] || (detail && detail.title) || "";
    const blocks = lib.documentBlocks({ id, detail, summary: row.summary, snippet: row.snippet });
    return { id, kind: lib.kindOf(id), title, passages: lib.chunkDocument(title, blocks) };
  });
}

/* The 嘉中 rows of the member index (null when the service does not answer). */
async function fetchIndex(rpc) {
  let index = [];
  for (let offset = 0; ; offset += PAGE_SIZE) {
    const page = await rpc.call("member_announcement_index", { page_size: PAGE_SIZE, page_offset: offset });
    if (!Array.isArray(page)) return null;
    index = index.concat(page);
    if (page.length < PAGE_SIZE) break;
  }
  return index.filter(r => r && String(r.announcement_id || "").startsWith("cysh-"));
}

/* Detail records of the given 嘉中 ids: { details, condensed }. A missing record is simply absent. */
async function fetchDetails(rpc, ids) {
  const details = {};
  let next = 0, condensed = 0;
  async function worker() {
    while (next < ids.length) {
      const id = ids[next++];
      if (!String(id).startsWith("cysh-")) continue;
      await sleep(SPACING_MS);
      const rows = await rpc.call("member_announcement_detail", { target_announcement_id: id });
      const detail = Array.isArray(rows) && rows[0] && rows[0].detail;
      if (detail && typeof detail === "object" && String(detail.announcement_id || id) === id) {
        details[id] = detail;
        if (detail.condensed) condensed++;
      }
    }
  }
  await Promise.all(Array.from({ length: WORKERS }, worker));
  return { details, condensed };
}

async function main() {
  const out = process.argv[2];
  if (!out) { lib.say("error"); process.exit(2); }
  fs.mkdirSync(out, { recursive: true });
  const rpc = client(config());
  const indexRows = await fetchIndex(rpc);
  if (!indexRows) { lib.say("error", "index_rows", 0); process.exit(1); }
  const { details, condensed } = await fetchDetails(rpc, indexRows.map(r => r.announcement_id));
  const docs = buildDocs(indexRows, details, publicTitles());
  const memberIndex = {};
  for (const r of indexRows) memberIndex[r.announcement_id] = { summary: r.summary || "", snippet: r.snippet || "", source_hash: r.source_hash || "" };
  fs.writeFileSync(path.join(out, "docs.json"), JSON.stringify(docs));
  fs.writeFileSync(path.join(out, "details.json"), JSON.stringify(details));
  fs.writeFileSync(path.join(out, "member-index.json"), JSON.stringify(memberIndex));
  const kinds = {};
  docs.forEach(d => { kinds[d.kind] = (kinds[d.kind] || 0) + 1; });
  lib.say("corpus", "docs", docs.length, "kind:announcement", kinds.announcement || 0, "kind:info", kinds.info || 0, "kind:handbook", kinds.handbook || 0);
  lib.say("corpus", "details", Object.keys(details).length, "condensed", condensed, "failures", rpc.failures(), "passages", docs.reduce((s, d) => s + d.passages.length, 0));
  if (docs.length < 1000 || Object.keys(details).length < docs.length * 0.9) { lib.say("error", "corpus"); process.exit(1); }
}

if (require.main === module) main().catch(e => { lib.say("error"); process.exit(1); });
module.exports = { buildDocs, publicTitles, config, client, fetchIndex, fetchDetails };
