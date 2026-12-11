const assert = require("node:assert/strict");
const QA = require("../docs/assistant-qa.js");

/* 「音樂比賽」 answered by pasting last year's 得獎名單 (class, student names, ranks) as text, and
   「我不是要名單」 was not read as a correction (it hit the privacy guard on 名單 instead).
   Invented data only: every name below is made up. */

const options = { asOf: "2026-12-11", schoolId: "alpha", scopeLabel: "星月", calendarEvents: [] };
const article = (text) => ({ provenance: "official_article", blocks: [{ type: "paragraph", text }], attachments: [] });
const notice = (id, title, date) => ({ id, kind: "announcement", title, school: "alpha", school_name: "星月", category: "競賽", date, url: "https://school.example/" + id });
const ROSTER = "班級類別姓名樂器項目名次 201 高中A組王小明獨奏特優 202 高中A組李大華大提琴獨奏優等 星月高中全體師生同賀。";
const answerText = (r) => [r.summary, r.reply && r.reply.text].concat(r.answer_lines || []).filter(Boolean).join(" ");

/* 1. A bare topic does not lead with a result list when a notice about the event itself exists. */
{
  const items = [notice("r1", "114學年度全國學生音樂比賽得獎名單", "2026-11-20"), notice("i1", "115學年度學生音樂比賽報名表送件時程說明", "2026-08-27")];
  const details = { r1: article(ROSTER), i1: article("凡參加音樂比賽之團體或個人，必須於規定期限內完成網路報名及書面報名，始取得參賽資格。") };
  const r = QA.answer("音樂比賽", items, details, options);
  assert.equal(r.status, "answered", r.summary);
  assert.equal((r.sources || [])[0].id, "i1", "the sign-up notice comes first: " + JSON.stringify(r.sources));
  assert(!/王小明|李大華/.test(answerText(r)), "no student names: " + answerText(r));
}

/* 2. Only the list matches: point to it, never quote it. */
{
  const items = [notice("r1", "114學年度全國學生音樂比賽得獎名單", "2026-11-20")];
  const r = QA.answer("音樂比賽", items, { r1: article(ROSTER) }, options);
  assert.equal(r.privacy_limited, true, r.summary);
  assert(/名單/.test(r.summary) && /點開官方公告/.test(r.summary), r.summary);
  assert(!/王小明|李大華/.test(answerText(r)), "no student names: " + answerText(r));
  assert(!/這個問題可能涉及/.test(r.summary), "the question itself did not ask for anyone's data: " + r.summary);
}

/* 3. A question about a detail (where, when, how) is still answered from the notice. */
{
  const items = [notice("r2", "台灣手語課程錄取名單及上課地點", "2026-09-01")];
  const r = QA.answer("台灣手語上課地點", items, { r2: article("上課地點：本校圖書館三樓會議室。錄取名單：王小明、李大華。") }, options);
  assert(!r.privacy_limited || !/這是一份名單/.test(r.summary), "a place question is not turned into a list pointer: " + r.summary);
}

/* 4. 「我不是要名單」 and its variants re-ask the previous question without result lists. */
{
  const previous = { query: "音樂比賽", result: { sources: [{ id: "r1" }] } };
  for (const q of ["我不是要名單", "不是要這個", "我要的不是得獎名單", "不要名單", "可是我不是要名單"]) {
    const fix = QA.correction(q, previous);
    assert(fix, q + " is a correction");
    assert.equal(fix.query, "音樂比賽", q);
    assert.equal(fix.dropResults, true, q);
    assert(fix.exclude.includes("r1"), q);
  }
  for (const q of ["段考不是要考英文嗎", "社團不是要繳費嗎"]) assert.equal(QA.correction(q, previous), null, q + " is a new question");
}

console.log("test_qa_roster_topic: ok");
