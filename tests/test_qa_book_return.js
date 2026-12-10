const assert = require("node:assert/strict");
const SearchQuery = require("../docs/search-query.js");
const QA = require("../docs/assistant-qa.js");

/* 「書怎麼還」 was read as the non-word 「書還」 (question word stripped, object and verb glued),
   so 問校務 answered 「沒有找到跟「書還」有關的內容」. Invented data only. */

/* 1. Verb-object words turned around in a question are put back (還書, 借書, 請假, 繳費). */
{
  const cases = {
    "書怎麼還": "怎麼還書",
    "書要怎麼還": "怎麼還書",
    "請問書要怎麼還": "請問怎麼還書",
    "我的書怎麼還": "怎麼還書",
    "書可以借多久": "借書可以借多久",
    "書可以還嗎": "還書可以嗎",
    "假怎麼請": "怎麼請假",
    "費要如何繳": "如何繳費",
  };
  for (const [asked, read] of Object.entries(cases)) assert.equal(SearchQuery.rephrase(asked), read, asked);
  /* Left alone: already in order, not a known word, or 還 meaning "still". */
  for (const same of ["怎麼還書", "借書要帶什麼", "書還沒還", "書包可以帶嗎", "手機可以帶嗎", "圖書館幾點開", "表要交去哪"]) {
    assert.equal(SearchQuery.rephrase(same), same, same);
  }
  const terms = SearchQuery.terms("書怎麼還");
  assert(terms.includes("還書") && terms.includes("圖書館"), "書怎麼還 searches 還書 and the library: " + terms.join(","));
  assert(!terms.includes("書還"), "no glued non-word: " + terms.join(","));
}

/* 2. Nothing in the data: the reply names what was searched (還書) and the library, not 「書還」. */
{
  const options = { asOf: "2026-11-07", schoolId: "alpha", scopeLabel: "星月", calendarEvents: [] };
  for (const q of ["書怎麼還", "書要怎麼還", "怎麼還書"]) {
    const r = QA.answer(q, [], {}, options);
    const text = [r.summary, r.reply && r.reply.text].filter(Boolean).join(" ");
    assert.notEqual(r.status, "answered", q);
    assert(!/書還/.test(text), q + " does not quote the glued term: " + text);
    assert(/還書/.test(text), q + " says what it searched: " + text);
    assert(/圖書館/.test(text), q + " points to the library: " + text);
  }
}

/* 3. The library rules are in the handbook: the clause labelled 還書 answers, not the overdue penalty. */
{
  const rules = [
    "星月高中圖書館借書規定",
    "一、借閱對象：本館藏書專供本校教職員工及學生參考之用。",
    "二、證  件：學生憑學生證，教職員工憑員工證，校外讀者憑借書證借閱。",
    "三、學生借書：每節下課及午休時間。",
    "四、還  書：開館時間內，讀者皆可至流通櫃檯還書。",
    "五、借閱期限：借期三週，期滿如無他人預約得續借一次，並請自行登入系統辦理續借。逾期未歸還者，停止借書權利。學生經二次催還仍未還書者，記警告一次。",
    "六、損壞賠償：圖書有損壞或遺失，須賠償原書。",
  ].join("\n");
  const detail = { provenance: "official_article", blocks: [], attachments: [{ embedded_text: rules, extension: "pdf", provenance: "official_attachment" }] };
  const doc = (id, title) => ({ id, kind: "school_handbook", title, school: "alpha", school_name: "星月", category: "校園資訊", date: "2026-09-01", url: "https://school.example/" + id });
  const filler = [
    "星月高中午休實施要點",
    "一、午休時間：12:30 至 13:00，學生應在教室午休，不得任意走動。",
  ].join("\n");
  const items = [doc("a-library", "學生手冊 › 圖書館借書規定"), doc("a-noon", "學生手冊 › 午休實施要點")];
  const details = { "a-library": detail, "a-noon": Object.assign({}, detail, { attachments: [{ embedded_text: filler, extension: "pdf", provenance: "official_attachment" }] }) };
  const options = { asOf: "2026-11-07", schoolId: "alpha", scopeLabel: "星月", calendarEvents: [] };
  const answerText = (r) => [r.summary, r.reply && r.reply.text].concat((r.answer_lines || [])).filter(Boolean).join(" ");

  for (const q of ["書怎麼還", "書要怎麼還", "怎麼還書"]) {
    const read = QA.readList(q, items, options).map((item) => item.id);
    assert.equal(read[0], "a-library", q + " reads the library rules first: " + read.join(","));
    const r = QA.answer(q, items, details, options);
    assert.equal(r.status, "answered", q + ": " + r.summary);
    assert.equal((r.sources || [])[0].id, "a-library", q);
    assert(/開館時間/.test(answerText(r)) && /流通櫃檯/.test(answerText(r)), q + " quotes the 還書 clause: " + answerText(r));
    assert(!/^逾期|記警告/.test(r.reply ? r.reply.text : r.summary), q + " does not lead with the overdue penalty");
  }
  {
    const r = QA.answer("書可以借多久", items, details, options);
    assert.equal(r.status, "answered", r.summary);
    assert(/三週/.test(answerText(r)), "借多久 gives the loan period: " + answerText(r));
  }
  {
    const r = QA.answer("借書要帶什麼", items, details, options);
    assert.equal(r.status, "answered", r.summary);
    assert(/學生證/.test(r.reply ? r.reply.text : r.summary), "借書要帶什麼 says the student ID: " + answerText(r));
  }
}

console.log("test_qa_book_return: ok");
