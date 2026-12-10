"use strict";

const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const Exporter = require("../tools/export-member-content.js");

const root = fs.mkdtempSync(path.join(os.tmpdir(), "cy-member-export-"));
try {
  const dataRoot = path.join(root, "docs", "data");
  const detailRoot = path.join(dataRoot, "details", "cysh");
  fs.mkdirSync(detailRoot, { recursive: true });
  const item = {
    id: "cysh-music", title: "學生音樂比賽報名表", summary: "", snippet: "",
    detail_ref: "data/details/cysh/cysh-music.json", detail_revision: "rev-attachment",
  };
  fs.writeFileSync(path.join(dataRoot, "archive.json"), JSON.stringify({ items: [] }));
  fs.writeFileSync(path.join(dataRoot, "announcements.json"), JSON.stringify({ items: [item] }));
  fs.writeFileSync(path.join(detailRoot, "cysh-music.json"), JSON.stringify({
    announcement_id: "cysh-music", provenance: "official_article", source_hash: "rev-attachment",
    blocks: [], attachments: [{
      provenance: "official_attachment", parse_status: "parsed", filename: "報名表.pdf",
      embedded_text: "報名表請送交學務處訓育組。",
    }],
  }));

  /* 公開資料沒有摘要也沒有內文的公告不送（送了會把資料庫裡的摘要覆蓋成空白）；
     有內文的，摘要從內文補。 */
  const projected = { id: "cysh-old", title: "舊公告", category: "競賽" };
  const withDetailSummary = { id: "cysh-sum", title: "有摘要的內文", detail_ref: "data/details/cysh/cysh-sum.json", detail_revision: "rev-sum" };
  fs.writeFileSync(path.join(dataRoot, "archive.json"), JSON.stringify({ items: [projected, withDetailSummary] }));
  fs.writeFileSync(path.join(detailRoot, "cysh-sum.json"), JSON.stringify({
    announcement_id: "cysh-sum", provenance: "official_article", source_hash: "rev-sum", blocks: [], attachments: [],
    summary: { text: "營隊一月底舉行，請向輔導室報名。", status: "ok", version: 4 },
  }));
  const mixed = Exporter.buildRows(root);
  assert.deepEqual(mixed.map((row) => row.announcement_id).sort(), ["cysh-music", "cysh-sum"], "a notice with nothing to send is skipped");
  assert.equal(mixed.find((row) => row.announcement_id === "cysh-sum").summary, "營隊一月底舉行，請向輔導室報名。");
  fs.writeFileSync(path.join(dataRoot, "archive.json"), JSON.stringify({ items: [] }));

  const rows = Exporter.buildRows(root);
  assert.equal(rows.length, 1);
  assert.equal(rows[0].source_hash, "rev-attachment");
  assert.equal(rows[0].detail.attachments[0].embedded_text, "報名表請送交學務處訓育組。");

  const output = path.join(root, ".member-content-sync-test");
  const count = Exporter.writeBatches(rows, output, { maxRecords: 1, maxBytes: 100000 });
  assert.equal(count, 1);
  const batch = JSON.parse(fs.readFileSync(path.join(output, "batch-000.json"), "utf8"));
  assert.equal(batch.schema_version, 1);
  assert.equal(batch.records[0].detail.provenance, "official_article");

  assert.equal(Exporter.safeDetailPath(root, "../secrets.txt"), null, "detail_ref must remain inside protected detail staging path");

  const dirty = Exporter.sanitizeForDatabase({
    text: "報名\u0000表", list: ["a\uD800b", "😀"], nested: { lone: "x\uDC00y" }, count: 3, empty: null,
  });
  assert.deepEqual(dirty, { text: "報名表", list: ["ab", "😀"], nested: { lone: "xy" }, count: 3, empty: null },
    "NUL and unpaired surrogates must be removed before the Postgres upsert (22P05)");
  const mismatch = Object.assign({}, item, { detail_revision: "wrong" });
  assert.equal(Exporter.loadProtectedDetail(root, mismatch), null, "revision mismatch must fail closed");

  const migration = fs.readFileSync(path.resolve(__dirname, "../supabase/migrations/20260911004500_preserve_member_detail_during_summary_sync.sql"), "utf8");
  assert.match(migration, /detail = coalesce\(excluded\.detail, existing\.detail\)/);
  assert.match(migration, /then existing\.source_hash/);
  /* 2026-12-10: one page listing more than 40 files made the server reject its whole batch
     (invalid_manifest) and failed the token run. Every record now fits the server's own limits. */
  const server = fs.readFileSync(path.resolve(__dirname, "../supabase/functions/announcement-content-sync/index.ts"), "utf8");
  const limit = (name) => Number(server.match(new RegExp("const " + name + " = ([\\d_]+)"))[1].replace(/_/g, ""));
  assert.equal(Exporter.SERVER_LIMITS.attachments, limit("MAX_ATTACHMENTS"));
  assert.equal(Exporter.SERVER_LIMITS.attachmentText, limit("MAX_ATTACHMENT_TEXT"));
  assert.match(server, /row\.summary\.length > 1200/);
  assert.match(server, /row\.snippet\.length > 2000/);
  assert.match(server, /row\.announcement_id\.length > 180/);
  const many = Array.from({ length: 45 }, (_, i) => ({ provenance: "official_attachment", filename: "f" + i + ".pdf" }));
  many[0].embedded_text = "字".repeat(130000);
  const big = Exporter.conformRow({
    announcement_id: "x-1", summary: "摘".repeat(1300), snippet: "片".repeat(2100), source_hash: "h1",
    detail: { announcement_id: "x-1", provenance: "official_article", source_hash: "h1", blocks: [], attachments: many },
  });
  assert.equal(big.detail.attachments.length, 40);
  assert.equal(big.detail.attachments[0].embedded_text.length, 120000);
  assert.equal(big.summary.length, 1200);
  assert.equal(big.snippet.length, 2000);
  assert.ok(Exporter.validRecord(big), "a conformed record passes the server's rules");
  assert.equal(Exporter.validRecord(Object.assign({}, big, { detail: Object.assign({}, big.detail, { attachments: many }) })), false);
  const wrongDetail = Exporter.conformRow({ announcement_id: "x-2", summary: "", snippet: "", source_hash: "h2",
    detail: { announcement_id: "other", provenance: "official_article", source_hash: "h2" } });
  assert.equal(wrongDetail.detail, null, "a detail that cannot be fixed is dropped, the record still syncs");
  assert.equal(Exporter.conformRow({ announcement_id: "y".repeat(181), summary: "", snippet: "", source_hash: "", detail: null }), null);

  console.log("Protected member detail export tests passed");
} finally {
  fs.rmSync(root, { recursive: true, force: true });
}
