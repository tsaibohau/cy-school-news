/* 網站只有嘉中（2026-12-23 起名單也只剩嘉中）；資料庫仍依學校擋下其他學校的內文。 */
const assert = require("assert");
const fs = require("fs");
const path = require("path");

const repo = path.join(__dirname, "..");
delete require.cache[require.resolve("../docs/school-registry.js")];
const Registry = require("../docs/school-registry.js");

// 一般訪客（預設、確認身分前）：只看得到嘉中
Registry.setAdminViewer(false);
assert.deepStrictEqual(Registry.schools().map((s) => s.id), ["cysh"]);
assert.strictEqual(Registry.find("cygsh"), null, "嘉女 is not found for guests");
assert.strictEqual(Registry.find("pksh"), null);
assert.strictEqual(Registry.mentionedSchool("嘉女有收男生嗎"), null, "a restricted school is never resolved for guests");
for (const name of ["嘉女", "嘉義女中", "輔仁高中", "北港高中"]) assert.ok(Registry.hiddenNames().indexOf(name) !== -1, name + ": known by name, so 問校務 says it is not open");
for (const name of ["嘉中", "嘉義高中", "國立嘉義高級中學"]) assert.ok(Registry.hiddenNames().indexOf(name) === -1, name);
assert.strictEqual(Registry.find("cysh").short, "嘉中");

// 管理員身分也叫不出其他學校
assert.strictEqual(Registry.setAdminViewer(true), true, "reports a change");
assert.deepStrictEqual(Registry.schools().map((s) => s.id), ["cysh"]);
assert.strictEqual(Registry.find("cygsh"), null);
assert.strictEqual(Registry.setAdminViewer(true), false, "no change, no reload");
Registry.setAdminViewer(false);

// app.js：身分改變時重載；看不到的學校的行事曆、課表、跨校比對不出現；問到時照實說沒開放
const app = fs.readFileSync(path.join(repo, "docs", "app.js"), "utf8");
assert.match(app, /if \(syncAdminSchoolView\(access\.status === "approved" && !!access\.is_admin\)\) return;/);
assert.match(app, /if \(syncAdminSchoolView\(false\)\) return;/, "signing out returns to the guest view");
assert.match(app, /return ev && visibleSchool\(ev\) && \(ev\.start_date/, "calendar events of hidden schools are dropped");
assert.match(app, /data\.timetables\.filter\(visibleSchool\)/, "timetables of hidden schools are dropped");
assert.doesNotMatch(app, /tabCross|renderCrossSchool/, "the cross-school page is gone: there is only one school");
assert.match(app, /的內容目前沒有開放。問校務現在可以問/);

// 頁面說明只寫嘉義高中
const index = fs.readFileSync(path.join(repo, "docs", "index.html"), "utf8");
assert.match(index, /<span class="mast-sub">嘉義高中公告，非學校官方網站<\/span>/);
assert.match(app, /var OTHER_SCHOOLS_UI = false;/, "2026-12-23: only 嘉中 in the interface, for administrators too; the shared code stays");
assert.doesNotMatch(index, /嘉義女中官網/);
const manifest = fs.readFileSync(path.join(repo, "docs", "manifest.webmanifest"), "utf8");
assert.doesNotMatch(manifest, /嘉義女中/);

// 資料庫：會員內文依學校擋下
const sql = fs.readFileSync(path.join(repo, "supabase", "migrations", "20261108190000_restricted_schools_admin_only.sql"), "utf8");
assert.match(sql, /like 'cysh-%'[\s\S]*is_active_app_admin/);
assert.match(sql, /function public\.member_announcement_detail[\s\S]*can_view_school_content\(target_announcement_id\)/);
assert.match(sql, /function public\.member_announcement_index[\s\S]*\(admin_view or c\.announcement_id like 'cysh-%'\)/);
assert.match(sql, /function public\.member_historical_reference_index[\s\S]*school_filter <> 'cysh' and not public\.is_active_app_admin/);

// 電子報只寄嘉中
const digest = fs.readFileSync(path.join(repo, "supabase", "functions", "announcement-email-digest", "digest.js"), "utf8");
assert.match(digest, /schools: \["cysh"\]/);

// 網頁是白名單：不在名單上的學校一律不顯示；以前存過別校的裝置退回「全部」，設定不刪
const vm = require("vm");
const block = app.slice(app.indexOf("    var HIDDEN_SCHOOL_IDS ="), app.indexOf("    function linkGone(item)")) +
  app.slice(app.indexOf("    function visibleSchool(row)"), app.indexOf("    var state = {\n      data: null,"));
const box = vm.runInNewContext("(function (SCHOOL_REGISTRY) {" + block + "return { visibleSchool, knownSchool }; })", {})(Registry);
const visible = (row) => box.visibleSchool(row);
assert.ok(visible({ id: "cysh-1", school: "cysh", school_name: "嘉中" }));
assert.ok(visible({ id: "official-calendar:cysh:115-1:x", school_id: "cysh", school: "嘉中", title: "段考" }));
assert.ok(visible({ id: "cysh", name: "國立嘉義高級中學", short: "嘉中" }), "school list row");
assert.ok(visible({ id: "u1", title: "我的事件" }), "personal events carry no school");
for (const row of [
  { id: "cygsh-1", school: "cygsh", school_name: "嘉女" },
  { id: "x-1", school_id: "neverlisted" },
  { id: "official-calendar:cygsh:115-1:x", school_id: "cygsh", school: "嘉女" },
  { id: "neverlisted-1", school: "neverlisted", school_name: "沒聽過的學校" },
  { id: "cygsh", name: "國立嘉義女子高級中學", short: "嘉女" },
  { id: "neverlisted", name: "沒聽過的學校", short: "沒聽過" },
]) assert.ok(!visible(row), JSON.stringify(row));
assert.strictEqual(box.knownSchool("cysh"), "cysh");
for (const value of ["cygsh", "pksh", "", null, undefined, "all"]) assert.strictEqual(box.knownSchool(value), "all", String(value));
assert.match(app, /school: knownSchool\(loadSchool\(\)\)/);
assert.match(app, /state\.school = knownSchool\(state\.profile\.school_id\);/);
assert.match(app, /state\.school = knownSchool\(loadVisitorContext\(\)\.school_id\);/);

console.log("✓ 只有嘉中公開，不認識的學校一律不顯示");
