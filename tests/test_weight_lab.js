"use strict";
/* Weight lab (tools/weight_lab, .github/workflows/weight-lab.yml, weight-lab-content Edge Function):
   member content is merged the way the app does it, never reaches the report, and the export path
   stays read-only, 嘉中-only and closed to the browser. */
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { spawnSync } = require("node:child_process");
const Lab = require("../tools/weight_lab/lab.js");

const ROOT = path.join(__dirname, "..");
const read = f => fs.readFileSync(path.join(ROOT, f), "utf8");

/* Merging: summary and snippet onto the notice, the article detail only when it is the official one for that id. */
{
  const items = [{ id: "cysh-1", title: "公告一" }, { id: "cysh-2", title: "公告二" }, { id: "cysh-3", title: "公告三" }];
  const records = [
    { announcement_id: "cysh-1", summary: "摘要一", snippet: "片段一", source_hash: "h1", detail: { provenance: "official_article", announcement_id: "cysh-1", blocks: [] } },
    { announcement_id: "cysh-2", summary: "摘要二", snippet: "", source_hash: "h2", detail: { provenance: "something_else", announcement_id: "cysh-2" } },
    { announcement_id: "cysh-9", summary: "不在清單", snippet: "", source_hash: "h9", detail: null }
  ];
  const merged = Lab.withMemberContent(items, records);
  assert.equal(merged.matched, 2);
  assert.equal(merged.items[0].summary, "摘要一");
  assert.equal(merged.items[0].detail_revision, "h1");
  assert.ok(merged.details["cysh-1"], "the official article is kept");
  assert.equal(merged.details["cysh-2"], undefined, "a detail of another provenance is dropped");
  assert.equal(items[0].summary, undefined, "the public items are not changed");
}

/* Leak guard: any 12-character piece of member text in the report is caught; public title text is not a leak. */
{
  const records = [{ announcement_id: "cysh-1", summary: "這是一段只有會員看得到的公告摘要內容，不可以出現在報告裡", snippet: "", detail: { blocks: [{ text: "內文段落：報名截止日期為十二月三十一日下午五點整" }] } }];
  const prints = Lab.fingerprints(records);
  assert.ok(prints.size > 0);
  assert.equal(Lab.leaks('{"q":"獎學金有哪些","ids":["cysh-1"]}', prints, ""), false);
  assert.equal(Lab.leaks("答案：這是一段只有會員看得到的公告摘要內容", prints, ""), true, "a summary piece is a leak");
  assert.equal(Lab.leaks("報名截止日期為十二月三十一日下午", prints, ""), true, "an article piece is a leak");
  assert.equal(Lab.leaks("這是一段只有會員看得到的", prints, "這是一段只有會員看得到的"), false, "text that is also in a public title is not");
}

/* A full run with member content: exit 0, both modes reported, no member text in the files. */
{
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "weight-lab-"));
  const corpus = JSON.parse(read("docs/data/announcements.json")).items.slice(0, 5);
  const secret = "會員限定測試字串甲乙丙丁戊己庚辛壬癸子丑寅卯辰巳午未申酉戌亥";
  const records = corpus.map((item, i) => ({ announcement_id: item.id, summary: secret + i, snippet: "", source_hash: "t" + i,
    detail: { provenance: "official_article", announcement_id: item.id, blocks: [{ type: "paragraph", text: secret + "內文" + i }] } }));
  records.push({ announcement_id: "cygsh-1", summary: "其他學校", snippet: "", detail: null });
  const memberFile = path.join(dir, "member.json");
  fs.writeFileSync(memberFile, JSON.stringify({ schema_version: 1, records }));
  const out = path.join(dir, "out");
  const run = spawnSync(process.execPath, [path.join(ROOT, "tools/weight_lab/lab.js"), "--member-content", memberFile, "--out", out, "--as-of", "2026-11-28"], { encoding: "utf8", maxBuffer: 64 * 1024 * 1024 });
  assert.equal(run.status, 0, run.stderr);
  const report = JSON.parse(fs.readFileSync(path.join(out, "report.json"), "utf8"));
  assert.equal(report.runs.length, 2, "guest and member runs");
  assert.equal(report.runs[1].member_records, corpus.length, "only 嘉中 records are used");
  assert.equal(report.runs[1].member_matched, corpus.length);
  for (const file of ["report.json", "report.md"]) assert.ok(!fs.readFileSync(path.join(out, file), "utf8").includes("會員限定測試字串"), file + " holds no member text");
  assert.ok(!run.stdout.includes("會員限定測試字串"), "the log holds no member text");
  const g = report.runs[0].gold;
  assert.equal(g.asked, g.other_layer + g.answerable + g.no_answer, "every asked question is judged or counted as not judged");
  assert.equal(report.runs[0].paraphrase.groups, 7);
  fs.rmSync(dir, { recursive: true, force: true });
}

/* The database function: read-only, 嘉中 only, service_role only. */
{
  const sql = read("supabase/migrations/20261129090000_weight_lab_member_content_export.sql");
  assert.match(sql, /like 'cysh-%'/, "嘉中 only");
  assert.match(sql, /revoke all on function public\.weight_lab_member_content\(integer, text\) from public, anon, authenticated;/);
  assert.match(sql, /grant execute on function public\.weight_lab_member_content\(integer, text\) to service_role;/);
  assert.doesNotMatch(sql, /grant execute[^;]*\b(anon|authenticated)\b/, "never granted to the browser roles");
  assert.doesNotMatch(sql.replace(/--.*$/gm, ""), /\b(insert|update|delete|truncate)\b/i, "read-only");
  assert.match(sql, /limit least\(greatest\(coalesce\(page_size, 200\), 1\), 200\)/, "pages of at most 200");
}

/* The Edge Function: GET only, its own token, no logging of content. */
{
  const ts = read("supabase/functions/weight-lab-content/index.ts");
  assert.match(ts, /req\.method !== "GET"/);
  assert.match(ts, /x-weight-lab-token/);
  assert.match(ts, /WEIGHT_LAB_TOKEN/);
  assert.match(ts, /configured\.length < 32/, "a short or missing token keeps the export off");
  assert.doesNotMatch(ts, /ANNOUNCEMENT_CONTENT_SYNC_TOKEN/, "the sync token does not open the export");
  assert.doesNotMatch(ts, /console\.(log|info|error)/, "nothing is logged");
  assert.match(ts, /rpc\("weight_lab_member_content"/);
  assert.match(read("supabase/config.toml"), /\[functions\.weight-lab-content\]/);
}

/* The workflow: manual only, read-only, member content deleted, never uploaded. */
{
  const yml = read(".github/workflows/weight-lab.yml");
  assert.match(yml, /workflow_dispatch:/);
  assert.doesNotMatch(yml, /^\s*schedule:/m, "no schedule: the crawl frequency is unchanged");
  assert.doesNotMatch(yml, /^\s*(push|pull_request):/m);
  assert.match(yml, /permissions:\s*\n\s*contents: read/);
  assert.match(yml, /if: always\(\)\s*\n\s*run: rm -rf "\$RUNNER_TEMP\/weight-lab"/, "member content is deleted even when a step fails");
  assert.match(yml, /path: weight-lab-report\//);
  assert.doesNotMatch(yml.split("upload-artifact")[1] || "", /RUNNER_TEMP/, "the artifact is the report only");
  assert.doesNotMatch(yml, /scrape\.py|detail_backfill/, "no school website is fetched");
}

/* The fetch script prints counts, never a response body. */
{
  const js = read("tools/weight_lab/fetch_member_content.js");
  assert.doesNotMatch(js, /console\.(log|error)\([^)]*(records\)|body\b|JSON\.stringify)/);
  assert.match(js, /WEIGHT_LAB_NOT_CONFIGURED/);
}

console.log("weight lab tests passed");
