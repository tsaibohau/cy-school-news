const assert = require("node:assert/strict");
const QA = require("../docs/assistant-qa.js");

/* 「英文期末考考什麼」「圖書館怎麼查書」「自修室怎麼預約」: the answer is the school's own system page,
   even when the question does not use the system's own words. Invented data only. */

const service = (id, name, url, keywords, school) => ({ id, kind: "school_service", title: "網路服務 › " + name, school: school || "alpha",
  school_name: "星月", url, category: "校園資訊", date: "", purpose: "", login_required: null, keywords });
const items = [
  service("s1", "考試範圍公告", "https://exam.example/range", ["考試範圍", "段考範圍", "期中考範圍", "期末考範圍", "範圍"]),
  service("s2", "圖書館館藏查詢", "https://lib.example/opac", ["館藏", "查書", "續借", "預約書", "借閱紀錄", "館藏查詢"]),
  service("s3", "自修室預約系統", "https://seat.example/", ["自修室", "預約自修室", "自修室預約", "座位預約", "晚自習"]),
  service("t1", "考試範圍公告", "https://other.example/range", ["考試範圍"], "beta"),
  { id: "n1", kind: "announcement", title: "高三期末考", school: "alpha", school_name: "星月", category: "段考考試", date: "2026-12-01", url: "https://school.example/n1" },
];
const options = { asOf: "2026-12-11", schoolId: "alpha", scopeLabel: "星月", calendarEvents: [] };
const top = (q) => { const r = QA.answer(q, items, {}, options); return { r, first: (r.sources || [])[0] || {} }; };

for (const [q, url] of [
  ["英文期末考考什麼", "https://exam.example/range"],
  ["第二次期中考考哪幾課", "https://exam.example/range"],
  ["段考範圍公布了嗎", "https://exam.example/range"],
  ["考試範圍", "https://exam.example/range"],
  ["圖書館怎麼查書", "https://lib.example/opac"],
  ["書怎麼續借", "https://lib.example/opac"],
  ["自修室怎麼預約", "https://seat.example/"],
]) {
  const { r, first } = top(q);
  assert.equal(r.mode, "service", q + " → " + r.mode + " " + r.summary);
  assert.equal(first.url, url, q + " → " + JSON.stringify(first));
}

/* Not a question about where to look: dates, make-up exams, rules. */
for (const q of ["期末考什麼時候", "段考補考怎麼辦", "借書可以借多久"]) {
  const { r } = top(q);
  assert.notEqual(r.mode, "service", q + " should not be answered by a system link: " + r.summary);
}

/* Another school's system is never offered for an intent the asked school has no system for. */
{
  const r = QA.answer("英文期末考考什麼", items.filter((it) => it.id !== "s1"), {}, options);
  assert(!(r.sources || []).some((s) => s.url === "https://other.example/range"), JSON.stringify(r.sources));
}

console.log("PASS: where-to-find questions answer with the school's own system link");
