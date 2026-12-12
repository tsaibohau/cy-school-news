"use strict";
/* tools/qa-bench/suite.js（問校務整體測試）：題目載入、變形題、答對的定義、指標、PR 比較的變差判斷。
   用假的回答結果，不跑模型也不讀資料。 */
const assert = require("node:assert/strict");
const S = require("../tools/qa-bench/suite.js");

/* ---- 題目 ---- */
{
  const base = S.loadBase();
  const ids = new Set(base.map(b => b.id));
  assert.equal(ids.size, base.length, "ids are unique across sets");
  assert.equal(base.filter(b => b.set === "bench").length, 200);
  assert.ok(base.every(b => ["dev", "test"].includes(b.split)), "every question has a split");
  assert.ok(base.every(b => ["source", "none", "service", "topic"].includes(b.expect)), "every question has an expectation");
  assert.ok(base.filter(b => b.expect === "source").every(b => Array.isArray(b.gold) && b.gold.length), "source questions have gold ids");
  assert.ok(base.filter(b => b.expect === "none").length >= 20, "there are unanswerable questions");
}

/* ---- 變形題 ---- */
{
  const rows = S.buildRows([
    { id: "x1", set: "bench", q: "寒假有輔導嗎", expect: "source", gold: ["a"], split: "dev" },
    { id: "x2", set: "gen", q: "請問嘉中幾點放學？", expect: "none", split: "test" },
  ]);
  const of1 = rows.filter(r => r.of === "x1").map(r => r.variant + ":" + r.q);
  assert.deepEqual(of1, ["orig:寒假有輔導嗎", "inv_school:嘉義高中寒假有輔導嗎", "inv_polite:請問寒假有輔導嗎", "inv_mark:寒假有輔導嗎？", "dir_swap:暑假有輔導嗎"]);
  const of2 = rows.filter(r => r.of === "x2").map(r => r.variant + ":" + r.q);
  assert.deepEqual(of2, ["orig:請問嘉中幾點放學？", "inv_mark:請問嘉中幾點放學"], "no school prefix when the school is named, no 請問 twice");
  assert.ok(rows.every(r => r.split), "variants keep the split");
  assert.equal(S.semanticText({}, "請問x"), "請問x", "without semanticQuery the raw question is embedded");
  assert.equal(S.semanticText({ semanticQuery: q => q.replace(/^請問/, "") }, "請問x"), "x");
}

/* ---- 答對的定義 ---- */
{
  const out = (status, ids, mode) => ({ status, ids, mode: mode || "", kinds: [] });
  assert.equal(S.correctness({ expect: "source", gold: ["g"] }, out("answered", ["a", "b", "g"])), true, "gold in the first three sources");
  assert.equal(S.correctness({ expect: "source", gold: ["g"] }, out("answered", ["a", "b", "c", "g"])), false, "gold fourth is a miss");
  assert.equal(S.correctness({ expect: "none" }, out("insufficient", [])), true, "saying not found is right when there is no answer");
  assert.equal(S.correctness({ expect: "none" }, out("answered", ["a"])), false);
  assert.equal(S.correctness({ expect: "service" }, out("answered", [], "service")), true);
  assert.equal(S.correctness({ expect: "topic" }, out("answered", ["a"])), null, "topic questions are not scored");
}

/* ---- 指標 ---- */
{
  const rows = S.buildRows([
    { id: "a", set: "bench", q: "寒假有輔導嗎", expect: "source", gold: ["g1"], split: "dev" },
    { id: "b", set: "gen", q: "校慶哪天", expect: "none", split: "test" },
  ]);
  const outcomes = {};
  rows.forEach(r => { outcomes[r.id] = { status: "answered", mode: "", ids: ["g1"], kinds: [], lead: "x", text: "x" }; });
  outcomes["a~school"] = { status: "answered", mode: "", ids: ["z"], kinds: [], lead: "x", text: "x" };
  const titles = { g1: "寒假輔導", z: "其他" };
  const m = S.evaluate(rows, outcomes, { QA: {}, titles });
  assert.deepEqual(m.accuracy.all, { n: 2, correct: 1 }, "a right, b answered although unanswerable");
  assert.deepEqual(m.accuracy["set:none"], { n: 1, correct: 0 });
  assert.equal(m.counts.unanswerable_answered, 1);
  assert.equal(m.inv.changed, 1);
  assert.equal(m.inv.broke, 1, "the school prefix turned a right answer wrong");
  assert.equal(m.dir.n, 1);
  assert.equal(m.dir.ignored, 1, "暑假 still cites the 寒假 source");
  const l = S.lines(m);
  assert.equal(l[0].label, "整體答對率");
  assert.equal(l[0].value, 50);

  const better = JSON.parse(JSON.stringify(m));
  better.accuracy.all = { n: 2, correct: 2 };
  assert.deepEqual(S.regressions(m, better), [], "better is not a regression");
  assert.deepEqual(S.regressions(better, m), ["accuracy_all"], "losing a point of accuracy is");
  const md = S.compareMarkdown({ metrics: m, rows: 9, orig: 2, as_of: "2026-12-12" }, { metrics: better, rows: 9, orig: 2, as_of: "2026-12-12" });
  assert.match(md.md, /\| 整體答對率 \| 50\.0%（1\/2） \| 100\.0%（2\/2） \| \+50\.0 \|/);
  assert.match(md.md, /沒有變差/);
}

/* ---- 網站的語意設定 ---- */
{
  const t = S.appTuning();
  assert.ok(t.weight > 0 && t.k > 0 && t.limit > 0, "SEMANTIC_TUNING is read from docs/app.js");
}

console.log("test_qa_suite ok");

/* ---- 同一份規定：手冊章節和學校網頁上的全文 ---- */
{
  const items = [
    { id: "cysh-handbook-115-39", title: "學生手冊 › 學生申訴實施要點" },
    { id: "cysh-info-1", title: "學生申訴評議委員會" },
    { id: "cysh-info-2", title: "相關法規" },
    { id: "cysh-info-3", title: "年度計畫" },
    { id: "cysh-info-4", title: "學生申訴實施要點" },
  ];
  const details = {
    "cysh-info-1": { blocks: [{ text: "國立嘉義高級中學學生申訴實施要點 91年第1次校務會議通過" }] },
    "cysh-info-2": { blocks: [{ text: "行政單位>學務處>相關法規 2026-01-01 國立嘉義高級中學學生申訴實施要點" }] },
    "cysh-info-3": { blocks: [{ text: "國立嘉義高中115學年度輔導工作計畫一、依據：（一）性別平等教育法。（二）學生申訴實施要點。" }] },
  };
  assert.deepEqual(S.sameRegulation(items, details), { "cysh-handbook-115-39": ["cysh-info-1", "cysh-info-4"] },
    "the page that opens with the regulation and the page with the same title count; a link list and a passing mention do not");
  const out = { status: "answered", ids: ["cysh-info-1"], mode: "", kinds: [] };
  assert.equal(S.correctness({ expect: "source", gold: ["cysh-handbook-115-39"] }, out, { "cysh-handbook-115-39": ["cysh-info-1"] }), true);
  assert.equal(S.correctness({ expect: "source", gold: ["cysh-handbook-115-39"] }, out), false);
  console.log("test_qa_suite sameRegulation ok");
}

/* ---- 語意檢索用的問句：換說法不改變 ---- */
{
  const QA = require("../docs/assistant-qa.js");
  const same = ["嘉義高中寒假有輔導嗎", "請問寒假有輔導嗎？", "寒假有輔導嗎", "寒假有輔導嗎?"].map(QA.semanticQuery);
  assert.ok(same.every(q => q === "寒假有輔導嗎"), "school name, 請問 and the question mark do not change the semantic query");
  assert.equal(QA.semanticQuery("請問"), "請問", "a question that is only an asking word stays as typed");
  console.log("test_qa_suite semanticQuery ok");
}
