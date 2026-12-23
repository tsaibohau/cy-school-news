#!/usr/bin/env node
/* 用網站自己的公告有效性模組（docs/announcement-validity.js）算每則公告的狀態，給 08 的時效檢查用（2026-12-23.17）。
 * 用法：node announcement_status.js <repo> <輸出.json> [YYYY-MM-DD]
 * 只讀 repo 裡的公告資料，不連網、不改任何檔案；輸出只有公告 id 和狀態。 */
"use strict";
const fs = require("fs");
const path = require("path");
const [repo, out, asOf] = process.argv.slice(2);
if (!repo || !out) { console.error("用法：node announcement_status.js <repo> <輸出.json> [YYYY-MM-DD]"); process.exit(2); }
const V = require(path.resolve(repo, "docs/announcement-validity.js"));
const data = JSON.parse(fs.readFileSync(path.resolve(repo, "docs/data/announcements.json"), "utf8"));
const status = {};
for (const item of data.items || []) {
  try { status[item.id] = V.analyze(item, null, asOf ? { asOf } : {}).status; } catch (e) { status[item.id] = "ERROR"; }
}
fs.writeFileSync(out, JSON.stringify({ as_of: asOf || null, status }, null, 0));
const counts = {};
for (const s of Object.values(status)) counts[s] = (counts[s] || 0) + 1;
console.log(`公告狀態：${Object.keys(status).length} 則`, JSON.stringify(counts));
