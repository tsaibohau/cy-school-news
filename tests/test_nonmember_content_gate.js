"use strict";

/* 公告內文給誰看（2026-12-10 擁有者決定）：
   - 嘉中公告的摘要與內文開放給訪客（主要管理員的公開「會員摘要」開關打開時）。
   - 其他學校的內文只給管理員：由資料庫 can_view_school_content／member_announcement_index 擋，前端不能繞過。
   - 公開資料檔仍然不放內文。 */
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

const root = path.resolve(__dirname, "..");
const app = fs.readFileSync(path.join(root, "docs", "app.js"), "utf8");
const index = fs.readFileSync(path.join(root, "docs", "index.html"), "utf8");
const legal = fs.readFileSync(path.join(root, "docs", "legal.html"), "utf8");
const projection = fs.readFileSync(path.join(root, "tools", "public-metadata-projection.js"), "utf8");
const migration = fs.readFileSync(path.join(root, "supabase", "migrations", "20261108190000_restricted_schools_admin_only.sql"), "utf8");

// 前端：內文跟著 canReadContent（核准會員，或公開開關），不再寫死要登入
assert.match(app, /function canReadContent\(\) \{\s*if \(hasSignedInAccount\(\)\) return true;[\s\S]{0,200}capabilities\.has\("member_content"\)/);
assert.match(app, /function displaySnippet\(it\) \{\s*if \(!canReadContent\(\)\) return "";/, "snippets follow the content switch");
assert.match(app, /function searchableItem\(it\) \{\s*if \(canReadContent\(\)\) return it;/, "search reads body text only with content access");
assert.match(app, /function applyMemberContent\(it\) \{\s*if \(!it \|\| !canReadContent\(\)\) return it;/);
assert.match(app, /if \(!canReadContent\(\)\) \{[\s\S]{0,300}公告內文目前未開放/, "detail fails closed when the switch is off");
assert.doesNotMatch(app, /if \(!hasSignedInAccount\(\)\) return "";/, "no hard sign-in gate left on snippets");
assert.match(app, /前往校網原文/, "the official source link stays");
assert.match(app, /return canReadContent\(\) \? '<button type="button" class="' \+ cls \+ '" data-detail-id="/, "guests open the notice here when content is open");
assert.match(app, /: '<a class="' \+ cls \+ '" href="' \+ esc\(it\.url\) \+ '" target="_blank" rel="noopener noreferrer"/, "when it is closed the row goes to the school's own page");
assert.match(app, /function loadGuestContent\(\) \{[\s\S]{0,400}deferredMemberIndex\(auth\)/, "guests load the 嘉中 summaries");
assert.match(app, /showAnonymousShell\(\);\s*loadGuestContent\(\);/, "first visit loads guest content too, not only after logging out");

// 資料庫：訪客只拿得到嘉中的內文
assert.match(migration, /select coalesce\(p_announcement_id, ''\) like 'cysh-%'\s*or public\.is_active_app_admin/);
assert.match(migration, /if not public\.can_view_school_content\(target_announcement_id\) then return; end if;/);
assert.match(migration, /where \(admin_view or c\.announcement_id like 'cysh-%'\)/);

// 說明文字
assert.match(index, /免登入閱讀嘉中公告/);
assert.match(legal, /嘉義高中（嘉中）公告的摘要與內文開放所有人閱讀/);
assert.match(legal, /其他學校的摘要與內文不對外公開/);
assert.match(legal, /本站沒有取得各校的授權/);

// 公開資料檔仍然不放內文
assert.match(projection, /PUBLIC_ITEM_FIELDS/);
assert.match(projection, /fs\.rmSync\(detailsRoot/, "downloadable detail files are removed from the public build");
console.log("Nonmember announcement-content gate tests passed");
