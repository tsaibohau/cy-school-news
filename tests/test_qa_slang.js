const assert = require("node:assert/strict");
const QA = require("../docs/assistant-qa.js");
const Synonyms = require("../docs/qa-synonyms.js");

/* How students say it vs. how the handbook says it (愛校 → 愛校服務, 消掉 → 銷過, 被當 → 不及格,
   兩支小過 → 2 次, 要幹嘛 → 要做什麼). Invented school and wording. */

for (const [spoken, formal] of [["愛校", "愛校服務"], ["消掉", "銷過"], ["被當", "不及格"], ["收走", "保管"], ["叫外送", "外送"],
  ["個申", "申請入學"], ["加廣", "加深加廣"], ["課成", "課程學習成果"], ["多表", "多元表現"], ["生輔", "生輔組"], ["留察", "留校察看"]]) {
  assert.ok(Synonyms.variants(spoken).map((s) => String(s).toLowerCase()).includes(formal.toLowerCase()), spoken + " should mean " + formal);
}
/* 週輔 is rewritten by assistant-qa.js, not a synonym: as one it made every chapter that mentions 週輔 look like the 週輔 chapter. */
assert.ok(!Synonyms.variants("週輔").includes("週末生活輔導"));

/* Spoken phrasings rewritten before anything else reads the question. */
for (const [spoken, rewritten] of [
  ["被記週輔該怎麼辦", "被記週末生活輔導該怎麼辦"], ["週末輔導要做什麼", "週末生活輔導要做什麼"], ["被記愛校要幹嘛", "被記愛校要做什麼"],
  ["被當要重修嗎", "不及格要重修嗎"], ["數學當掉了", "數學不及格了"], ["被記兩支警告", "被記兩次警告"], ["大過三支會怎樣", "大過三次會怎樣"],
  ["二段考範圍", "第二次段考範圍"], ["一段成績", "第一次段考成績"], ["曠一節會怎樣", "曠課一節會怎樣"], ["警告可以銷嗎", "警告可以銷過嗎"],
  ["曠課三節", "曠課三節"], ["銷假", "銷假"], ["第一段考", "第一段考"], ["被當成笑話", "被當成笑話"],
]) assert.equal(QA.normalizeVariants(spoken), rewritten, spoken);

const chapter = (id, title, text) => ({ id, kind: "school_handbook", title: "學生手冊 › " + title, school: "alpha", school_name: "星月",
  category: "校園資訊", date: "2026-09-01", url: "https://school.example/" + id, page_range: [1, 2], text });
const docs = [
  chapter("clear", "學生改過銷過實施要點", "星月高中 學生改過銷過實施要點\n一、目的：鼓勵學生改過遷善。\n二、凡受警告、小過處分之學生，於處分一個月後，可至生活輔導組申請銷過。\n三、申請銷過者，須完成愛校服務 4 小時。"),
  chapter("grade", "學生學習評量補充規定", "星月高中 學生學習評量補充規定\n一、學期成績以六十分為及格。\n二、學年成績不及格之科目，得申請重修，由教務處辦理。"),
];
const items = docs.map(({ text, ...item }) => item);
const details = Object.fromEntries(docs.map((d) => [d.id, { provenance: "official_article", blocks: [], attachments: [{ embedded_text: d.text, parse_status: "parsed" }] }]));
const options = { asOf: "2026-12-11", schoolId: "alpha", scopeLabel: "星月", calendarEvents: [] };

for (const [q, id, want] of [
  ["小過可以消掉嗎", "clear", /銷過/],
  ["被記兩支警告可以銷嗎", "clear", /銷過/],
]) {
  const r = QA.answer(q, items, details, options);
  assert.equal(r.status, "answered", q + " → " + r.summary);
  assert.equal((r.sources || [])[0] && r.sources[0].id, id, q + " → " + JSON.stringify(r.sources));
  assert.match(r.summary, want, q + " → " + r.summary);
}

console.log("PASS: spoken forms reach the handbook's wording");
