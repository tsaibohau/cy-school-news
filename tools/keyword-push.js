"use strict";
/* 抓完公告後叫伺服器寄關鍵字推播（supabase/functions/keyword-push）。
   只送最近三天公告的編號、標題、分類；誰收得到、寄過沒有，都由伺服器判斷。
   網站設定檔的 vapidPublicKey 是空的就什麼都不做：那是整個功能的總開關。
   任何失敗都只留警告，不影響抓公告；下一次執行會補寄。 */
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");
const LOOKBACK_MS = 72 * 3600000;

function publicKey(source) {
  const window = {};
  vm.runInNewContext(source, { window });
  return String(window.CYNEWS_ACCOUNT_CONFIG && window.CYNEWS_ACCOUNT_CONFIG.vapidPublicKey || "").trim();
}
function functionUrl(contentSyncUrl) {
  const url = String(contentSyncUrl || "").trim();
  return /\/announcement-content-sync\/?$/.test(url) ? url.replace(/announcement-content-sync\/?$/, "keyword-push") : "";
}
function recentNotices(items, now) {
  return (items || []).filter((it) => it && it.school === "cysh" && it.link_status !== "gone" && now - Date.parse(it.first_seen) <= LOOKBACK_MS)
    .sort((a, b) => Date.parse(b.first_seen) - Date.parse(a.first_seen)).slice(0, 300)
    .map((it) => ({ id: it.id, title: it.title, category: it.category, categories: it.categories, first_seen: it.first_seen }));
}
/* 等網站換上這批公告再寄，點通知才打得開。最多等 4 分鐘。 */
async function waitForSite(siteUrl, id, options) {
  const { fetch: get = fetch, sleep = (ms) => new Promise((r) => setTimeout(r, ms)), tries = 16 } = options || {};
  for (let i = 0; i < tries; i += 1) {
    try {
      const res = await get(siteUrl + "data/announcements-latest.json?_=" + Date.now());
      if (res.ok && (await res.json()).items.some((it) => it.id === id)) return true;
    } catch (_) { /* 再試 */ }
    await sleep(15000);
  }
  return false;
}

async function main() {
  const docs = path.join(__dirname, "..", "docs");
  if (!publicKey(fs.readFileSync(path.join(docs, "account-config.js"), "utf8"))) return console.log("KEYWORD_PUSH_NOT_CONFIGURED");
  const url = functionUrl(process.env.ANNOUNCEMENT_CONTENT_SYNC_URL), token = process.env.ANNOUNCEMENT_CONTENT_SYNC_TOKEN;
  if (!url || !token) return console.log("KEYWORD_PUSH_NOT_CONFIGURED");
  const labels = require("../docs/category-labels.js");
  labels.setMap(JSON.parse(fs.readFileSync(path.join(docs, "data", "cysh-labels.json"), "utf8")));
  const items = labels.applyAll(JSON.parse(fs.readFileSync(path.join(docs, "data", "announcements.json"), "utf8")).items);
  const notices = recentNotices(items, Date.now());
  if (!notices.length) return console.log("keyword-push: no recent notices");
  await waitForSite("https://tsaibohau.github.io/cy-school-news/", notices[0].id);
  const res = await fetch(url, { method: "POST", body: JSON.stringify({ notices }), signal: AbortSignal.timeout(120000),
    headers: { "content-type": "application/json", apikey: process.env.SUPABASE_PUBLISHABLE_KEY || "", "x-announcement-content-sync-token": token } });
  console.log((res.ok ? "" : "::warning::") + "keyword-push status=" + res.status + " " + (await res.text()).slice(0, 300));
}
module.exports = { publicKey, functionUrl, recentNotices, waitForSite };
if (require.main === module) main().catch((error) => console.log("::warning::keyword-push failed: " + String(error && error.name || "error")));
