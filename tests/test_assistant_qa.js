const assert = require("node:assert/strict");
const QA = require("../docs/assistant-qa.js");
const Feedback = require("../docs/assistant-feedback.js");
const Schools = require("../docs/school-registry.js");
Schools.setAdminViewer(true); // the engine is tested with every school visible (co-admin view)

const items = [
  { id: "a1", title: "學生行動載具管理規定", school_name: "嘉中", summary: "手機由學生自行保管，上課依教師指示使用。", url: "https://school.example/a1", date: "2026-08-20" },
  { id: "a2", title: "獎助學金申請", summary: "請於九月十日前送件。", url: "https://school.example/a2" },
  { id: "a3", title: "教師年資提敘相關規定", summary: "教師可依待遇條例申請。", url: "https://school.example/a3" },
];
const details = { a1: { provenance: "official_article", blocks: [{ type: "paragraph", text: "學生攜帶之手機由學生自行保管；上課期間應依授課教師指示使用。" }], attachments: [] } };
assert(QA.tokens("手機要上繳嗎？").includes("行動載具"), "question synonyms expand deterministically");
assert.deepEqual(QA.intent("獎學金什麼時候截止"), ["date"]);
const result = QA.answer("手機需要上繳嗎？", items, details);
assert.equal(result.status, "answered");
assert(result.evidence.some(row => row.announcement_id === "a1"));
assert(result.answer_lines.some(row => row.includes("自行保管")), "direct answer stays grounded in the official sentence");
assert.equal(result.plan.yes_no, true);
assert.match(result.limitation, /官方|公告|附件/);
assert.match(result.summary, /^根據嘉中 8 月 20 日的公告「學生行動載具管理規定」，學生攜帶之手機由學生自行保管。$/, "answer reads naturally: who said it, when, then the fact");
assert(!result.summary.includes("整理出以下重點"), "answer lead should be natural instead of a generic result count");
assert.equal(QA.smoothEvidence("主旨：請於九月十日前送件。"), "請於九月十日前送件。");
assert.match(QA.composeSummary([{ text: "科學營於九月五日前報名。" }, { text: "寫作工作坊於九月十日前報名。" }], [{ id: "one" }, { id: "two" }], []), /不同的事項，日期和資格請分開確認/);
assert.equal(Schools.mentionedSchool("嘉義女中的獎學金有哪些？").id, "cygsh");
assert.equal(Schools.mentionedSchool("請查 CYSH 宿舍規定").id, "cysh");
assert.equal(Schools.mentionedSchool("北港高中模擬考公告了嗎").id, "pksh");
assert.equal(QA.questionPlan("目前最新的報名方式是什麼").wants_latest, true);
const split = QA.answerLines([
  { announcement_id: "one", text: "科學營於九月五日前報名。" },
  { announcement_id: "two", text: "寫作工作坊於九月十日前報名。" },
], [{ id: "one", title: "科學營" }, { id: "two", title: "寫作工作坊" }]);
assert.deepEqual(split, ["科學營：科學營於九月五日前報名。", "寫作工作坊：寫作工作坊於九月十日前報名。"]);
assert(!QA.rank("手機或行動載具有什麼規定？", items, details).some(row => row.item.id === "a3"), "generic words cannot pull an unrelated regulation into the answer");
assert.equal(QA.answer("火星社團在哪裡", items, {}).status, "insufficient", "unsupported questions are not guessed");
let feedback = Feedback.record({}, "announcement:a1", "add_task", "2026-08-27T00:00:00Z");
feedback = Feedback.record(feedback, "announcement:a1", "dismiss", "2026-08-27T01:00:00Z");
assert.equal(Feedback.score(feedback, "announcement:a1"), -6);
assert.equal(Feedback.score(Feedback.record({}, "bad key", "complete"), "bad key"), 0);
/* 空白申請表的欄位（獎學金申請表把「不及格」「小過」和姓名、學號欄黏成一句）不能被當成處分或辦法引用。 */
{
  const form = "國立嘉義高級中學 學年度「林正常校友運動績優獎學金」申請表姓名 申請日期 年 月 日班級 出生年月日學號 身分證字號電話 行動電話通訊住址前學期二科(含)以上不及格曾有小過(含)以上懲處運動表現(附成績證明文件影本) 申請人 簽章 家長 簽章 導師 簽章";
  const item = { id: "cysh-info-4313", kind: "school_info", title: "學務處 › 體育組 › 運動績優獎學金", school: "cysh", school_name: "嘉中", url: "https://www.cysh.cy.edu.tw/p/412-1008-4313.php", category: "校園資訊", keywords: ["獎學金", "不及格", "懲處"] };
  const detail = { announcement_id: item.id, provenance: "official_article", title: item.title, summary: { text: form, items: [{ text: form, provenance: "official_attachment" }] },
    attachments: [{ provenance: "official_attachment", parse_status: "parsed", embedded_text: form }] };
  const r = QA.answer("這學期國文如果不及格該怎麼辦", [item], { [item.id]: detail }, { scopeLabel: "嘉中", schoolId: "cysh", asOf: "2026-12-20" });
  const shown = JSON.stringify([r.reply, r.also, r.answer_lines]);
  assert(!/申請表姓名|身分證字號/.test(shown), "blank form fields are never quoted as a rule");
}
console.log("Assistant QA and feedback tests passed");
