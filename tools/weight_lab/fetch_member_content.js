#!/usr/bin/env node
/* Weight lab: download 嘉中 member content from the weight-lab-content Edge Function into one
   file outside the repository (the runner's temp directory), for tools/weight_lab/lab.js.

   Usage: node tools/weight_lab/fetch_member_content.js OUT_FILE
   Env:   WEIGHT_LAB_URL, WEIGHT_LAB_TOKEN, SUPABASE_PUBLISHABLE_KEY

   Prints counts only: the repository is public and so are its Actions logs, so no text of
   the content, no response body and no token is ever written to the log. Exit 0 with
   WEIGHT_LAB_NOT_CONFIGURED when the variables are missing (the lab then runs on public data). */
"use strict";
const fs = require("node:fs");
const path = require("node:path");

async function main() {
  const out = process.argv[2];
  if (!out) { console.error("usage: fetch_member_content.js OUT_FILE"); process.exit(2); }
  const url = process.env.WEIGHT_LAB_URL, token = process.env.WEIGHT_LAB_TOKEN, key = process.env.SUPABASE_PUBLISHABLE_KEY;
  if (!url || !token || !key) { console.log("WEIGHT_LAB_NOT_CONFIGURED"); return; }
  const records = [];
  let after = "";
  for (let page = 0; page < 200; page++) {
    const target = new URL(url);
    target.searchParams.set("limit", "200");
    if (after) target.searchParams.set("after", after);
    const response = await fetch(target, { headers: { apikey: key, authorization: "Bearer " + key, "x-weight-lab-token": token } });
    if (!response.ok) {
      let code = "";
      try { code = String((await response.json()).error || ""); } catch (_) {}
      console.error("weight-lab-content failed: status=" + response.status + (/^[a-z_]{1,40}$/.test(code) ? " error=" + code : ""));
      process.exit(1);
    }
    const body = await response.json();
    for (const row of body.records || []) if (row && typeof row.announcement_id === "string" && row.announcement_id.startsWith("cysh-")) records.push(row);
    if (!body.next_after) break;
    after = body.next_after;
  }
  fs.mkdirSync(path.dirname(path.resolve(out)), { recursive: true });
  fs.writeFileSync(out, JSON.stringify({ schema_version: 1, records }), { mode: 0o600 });
  const withDetail = records.filter(r => r.detail && typeof r.detail === "object").length;
  console.log("member content: " + records.length + " records, " + withDetail + " with article detail");
}
main().catch(() => { console.error("weight-lab-content failed: network or parse error"); process.exit(1); });
