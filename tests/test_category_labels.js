"use strict";
/* 嘉中主＋次分類（預覽）：套用、篩選、搜尋都要看得到次分類；資料檔只含分類名稱。 */
const assert = require("node:assert");
const fs = require("node:fs");
const path = require("node:path");
const Labels = require("../docs/category-labels.js");
const Search = require("../docs/search-query.js");

Labels.setMap({ items: { "cysh-1": ["榮譽榜", "生活學務"], "cysh-2": ["教職員"], "cysh-3": ["亂寫", "競賽"], "cysh-4": ["競賽", "競賽"] } });
const a = { id: "cysh-1", title: "整潔秩序比賽第一名班級", category: "競賽" };
Labels.apply(a);
assert.equal(a.category, "榮譽榜");
assert.deepEqual(a.categories, ["榮譽榜", "生活學務"]);
assert.equal(a.rule_category, "競賽", "keeps the rule category");
Labels.apply(a);
assert.equal(a.rule_category, "競賽", "applying twice changes nothing");
assert.ok(Labels.inCategory(a, "生活學務") && Labels.inCategory(a, "榮譽榜") && !Labels.inCategory(a, "競賽"));
const b = { id: "cysh-3", title: "x", category: "一般" };
Labels.apply(b);
assert.deepEqual(b.categories, ["競賽"], "unknown names are dropped");
const c = { id: "cysh-4", title: "x", category: "一般" };
Labels.apply(c);
assert.equal(c.category, "一般", "a broken row is ignored");
const other = { id: "pksh-1", title: "x", category: "一般" };
Labels.apply(other);
assert.equal(other.categories, undefined, "only labelled notices change");

// 搜尋：次分類進入主要欄位
const plain = { id: "cysh-9", title: "某某通知", category: "榮譽榜", categories: ["榮譽榜", "生活學務"] };
const without = { id: "cysh-8", title: "某某通知", category: "榮譽榜" };
const hits = Search.select([plain, without], "生活學務", { asOf: "2026-12-10" }).map((r) => r.item.id);
assert.deepEqual(hits, ["cysh-9"], "secondary category is searchable");

// 資料檔：只有嘉中、只有分類名稱
const doc = JSON.parse(fs.readFileSync(path.join(__dirname, "..", "docs", "data", "cysh-labels.json"), "utf8"));
const ids = Object.keys(doc.items);
assert.ok(ids.length > 1000);
for (const id of ids) {
  assert.ok(/^cysh-\d+$/.test(id), id);
  const row = doc.items[id];
  assert.ok(Array.isArray(row) && row.length >= 1 && row.length <= 2, id);
  row.forEach((name) => assert.ok(Labels.CATEGORIES.includes(name), id + " " + name));
}
console.log("CATEGORY_LABELS_PASS");
