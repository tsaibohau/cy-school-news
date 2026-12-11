const assert = require("node:assert/strict");
const QA = require("../docs/assistant-qa.js");

/* 「週輔」 is what students call 週末生活輔導. Questions about it must reach the chapter
   〈學生週末生活輔導實施要點〉 and quote the clause that answers, not the list of acts that earn it,
   and 「週末」 in its name is not this weekend. Invented school and wording. */

const text = [
  "星月高中 學生週末生活輔導實施要點",
  "壹、依據：本校學生獎懲要點辦理。",
  "參、實施方式：",
  "一、每月第三週週末由生輔組就當期有犯錯事實之學生，利用課後時間，留校 2 小時實施生活輔導。",
  "二、實施時間：週六上午 8 時起實施。",
  "三、當週無法參加，申請順延者，請假需於當週星期四下午 4 時前完成，且以一次為限。",
  "四、輔導內容：校園清潔、心得寫作。",
  "五、學生行為表現有下列情事者，教師得酌請生活輔導組給予生活輔導：",
  "(一)生活常規：",
  "1. 騎乘腳踏車雙載，逾期未改善者週輔 2 次。",
  "2. 逾時請假，情節輕微者。",
  "3. 騎乘機車未戴安全帽。",
  "(二)教學秩序：",
  "1. 未經任課教師同意上課飲食。",
  "(三)宿舍規定：",
  "1. 晚自習吵鬧。",
  "2. 晚自習玩撲克牌。",
  "肆、凡該期被登記週末生活輔導合計達 2 次者，完成參與 2 次生活輔導後，書寫 300 字心得。",
  "伍、週末生活輔導名單一經公布，未完成請假手續，無故不參加者一律處以警告乙次之處分。",
].join("\n");
const item = { id: "h16", kind: "school_handbook", title: "學生手冊 › 學生週末生活輔導實施要點", school: "alpha", school_name: "星月",
  category: "校園資訊", date: "2026-09-01", url: "https://school.example/handbook", page_range: [40, 41] };
const other = { id: "h2", kind: "school_handbook", title: "學生手冊 › 學生請假要點", school: "alpha", school_name: "星月",
  category: "校園資訊", date: "2026-09-01", url: "https://school.example/leave", page_range: [10, 11] };
const details = {
  h16: { provenance: "official_article", blocks: [], attachments: [{ embedded_text: text, parse_status: "parsed" }] },
  h2: { provenance: "official_article", blocks: [], attachments: [{ embedded_text: "星月高中 學生請假要點\n一、學生請假應於事前填寫假單，經導師核准。", parse_status: "parsed" }] },
};
const items = [item, other];
const options = { asOf: "2026-12-11", schoolId: "alpha", scopeLabel: "星月", calendarEvents: [] };
const ask = (q) => QA.answer(q, items, details, options);

for (const [q, want] of [
  ["被記週輔該怎麼辦", /書寫 300 字心得|無故不參加/],
  ["週輔要做什麼", /輔導內容：校園清潔、心得寫作/],
  ["週末輔導要做什麼", /輔導內容：校園清潔、心得寫作/],
  ["週輔幾點", /週六上午 8 時/],
  ["週輔可以請假嗎", /星期四下午 4 時前/],
  ["週輔沒去會怎樣", /無故不參加者一律處以警告/],
]) {
  const r = ask(q);
  assert.equal(r.status, "answered", q + " → " + r.status + " " + r.summary);
  assert.equal((r.sources || [])[0] && r.sources[0].id, "h16", q + " → " + JSON.stringify(r.sources));
  assert.match(r.summary, want, q + " → " + r.summary);
  assert.doesNotMatch(r.summary, /雙載/, q + " quoted an act that earns 週輔 instead of the answer: " + r.summary);
  assert.doesNotMatch(r.summary, /這個週末/, q + " was read as this weekend: " + r.summary);
}

/* 「老師可以因為什麼原因記週輔」 asks for the acts that earn it: every part of the list, not 「不可以」 and not part one alone. */
for (const q of ["老師可以因為什麼原因記學生週輔", "什麼情況會被記週輔"]) {
  const r = ask(q);
  assert.equal(r.status, "answered", q + " → " + r.summary);
  assert.match(r.summary, /下列情事/, q + " → " + r.summary);
  for (const part of ["生活常規（共 3 項）", "教學秩序（共 1 項）", "宿舍規定（共 2 項）"]) assert.ok(r.summary.includes(part), q + " missing " + part + ": " + r.summary);
  const lead = r.reply && r.reply.text || "";
  assert.doesNotMatch(lead, /^(?:不可以|這個不行|可以)/, q + " answered yes/no: " + lead);
}
/* 「週輔可以請假嗎」: there is a procedure (by Thursday 4 pm), so the verdict is not 「不可以」. */
{
  const lead = (ask("週輔可以請假嗎").reply || {}).text || "";
  assert.doesNotMatch(lead, /^(?:不可以|這個不行)/, "週輔可以請假嗎 → " + lead);
}

console.log("PASS: 週輔 questions answer from the weekend counseling rule");
