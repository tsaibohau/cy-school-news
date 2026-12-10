"use strict";
/* 2026-12-10 report (two screenshots):
   A. A suggested chip sent 「「2027長庚大學高中生寒…有什麼要注意？」: the cut-off label was sent as the
      question, the answer quoted it as 「「…」, listed every 寒假營隊 notice, and attached 財物請購注意事項,
      運動代表隊訓練注意事項 and 水域安全注意事項 only because they say 注意事項.
   B. 「我要怎麼還書」 quoted the 借期／續借 part of the library rules (it only shares the #library tag and a
      「做法」 label) instead of the part that says 還書.
   Notices here are made up in the shape of the real ones. */
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");
const QA = require("../docs/assistant-qa.js");
const Tokens = require("../docs/announcement-tokens.js");

/* ---------- A1: the chip question is the whole subject, never a cut-off 「…」 ---------- */
const app = fs.readFileSync(path.join(__dirname, "../docs/app.js"), "utf8");
const start = app.indexOf("function shortAnnouncementTitle");
const end = app.indexOf("/* 推薦問題依使用者而變", start);
assert.ok(start > 0 && end > start, "chip helpers not found in docs/app.js");
const sandbox = {};
vm.runInNewContext(app.slice(start, end) + "\nthis.chip = announcementChip;", sandbox);
const chip = sandbox.chip("轉知：「2027長庚大學高中生寒假營隊」活動資訊。");
assert.equal(chip.question, "2027長庚大學高中生寒假營隊有什麼要注意？");
assert.ok(!/…|「|」/.test(chip.question), chip.question);
assert.ok(chip.label.length <= 14 && !/^「/.test(chip.label), chip.label);
assert.equal(sandbox.chip("段考成績查詢").question, "段考成績查詢有什麼要注意？");

/* ---------- A2/A3: the answer names the one notice and attaches no 注意事項 file ---------- */
const asOf = "2026-12-10";
const notice = (id, title, date) => ({ id: "cysh-" + id, school: "cysh", school_name: "嘉中", title, date, url: "https://www.cysh.cy.edu.tw/p/" + id, category: "研習活動" });
const items = [
  notice(1, "轉知：「2027長庚大學高中生寒假營隊」活動資訊。", "2026-12-03"),
  notice(2, "轉知：慈濟舉辦2027年「慈青寒假志工體驗營」活動。", "2026-12-09"),
  notice(3, "轉知：宜蘭大學舉辦高中生寒假營隊「別有動天」。", "2026-12-05"),
  { id: "cysh-info-1", kind: "school_info", school: "cysh", school_name: "嘉中", title: "總務處 › 規章辦法", url: "https://www.cysh.cy.edu.tw/p/info",
    documents: [
      { name: "財物請購注意事項", url: "https://www.cysh.cy.edu.tw/a.pdf" },
      { name: "高級中等以下學校運動代表隊訓練注意事項.pdf", url: "https://www.cysh.cy.edu.tw/b.pdf" },
      { name: "各級學校推動學生水域安全注意事項.pdf", url: "https://www.cysh.cy.edu.tw/c.pdf" }] }
];
const opts = { asOf, schoolId: "cysh", scopeLabel: "嘉中", calendarEvents: [] };
for (const q of ["2027長庚大學高中生寒假營隊有什麼要注意？", "「2027長庚大學高中生寒…有什麼要注意？"]) {
  const r = QA.answer(q, items, {}, opts);
  const said = [r.summary, (r.reply && r.reply.text) || ""].join(" ");
  assert.ok(!/「「|…」|」」/.test(said), q + " → " + said);
  assert.ok(said.includes("長庚"), q + " → " + said);
  assert.equal((r.document_links || []).filter((d) => /注意事項/.test(d.name)).length, 0, q + " → " + JSON.stringify(r.document_links));
  if (!q.includes("…")) assert.deepEqual((r.sources || []).map((s) => s.id), ["cysh-1"], q + " → " + JSON.stringify(r.sources));
}
/* Asking about winter camps in general still lists them all. */
const camps = QA.answer("最近有什麼寒假營隊？", items, {}, opts);
assert.ok((camps.sources || []).length >= 2, JSON.stringify(camps.sources));

/* ---------- B: the segment that says 還書 wins over the bare #library + 做法 one ---------- */
const library = { v: 1, title: ["#library"], segments: [
  { s: 11, t: ["還書", "#library"], k: [] },
  { s: 15, t: ["借期", "借書", "續借", "#library"], k: ["deadline", "method", "allow"] },
  { s: 17, t: ["還書", "#library"], k: [] }
] };
const asked = Tokens.tokenizeQuestion("我要怎麼還書");
assert.ok(asked.topics.includes("還書"), JSON.stringify(asked));
const best = Tokens.match(library, asked);
assert.ok(best && [11, 17].includes(best.segment.s), JSON.stringify(best));
/* A question about the kind only (怎麼續借) still finds the 做法 segment. */
const renew = Tokens.match(library, Tokens.tokenizeQuestion("怎麼續借"));
assert.equal(renew.segment.s, 15, JSON.stringify(renew));

console.log("QA_CHIP_AND_DOCS_PASS");
