const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

const root = path.join(__dirname, "..");
const fnDir = path.join(root, "supabase", "functions", "qa-llm");
const indexTs = fs.readFileSync(path.join(fnDir, "index.ts"), "utf8");
const config = fs.readFileSync(path.join(root, "supabase", "config.toml"), "utf8");

(async () => {
  const L = await import(path.join(fnDir, "logic.js"));

  /* 輸入檢查：問題必填、長度有上限，日期格式固定，候選文件數量與長度有上限。 */
  assert.equal(L.validateInput(null).error, "invalid_body");
  assert.equal(L.validateInput({ today: "2026-12-15" }).error, "missing_question");
  assert.equal(L.validateInput({ question: "x".repeat(L.MAX_QUESTION_CHARS + 1), today: "2026-12-15" }).error, "question_too_long");
  assert.equal(L.validateInput({ question: "段考哪天", today: "明天" }).error, "invalid_today");
  assert.equal(L.validateInput({ question: "段考哪天", today: "2026-12-15", docs: "x" }).error, "invalid_docs");
  const many = Array.from({ length: 20 }, (_, i) => ({ id: "d" + i, title: "t" + i, url: "javascript:alert(1)", text: "內容".repeat(2000) }));
  many.push({ id: "d1", title: "重複", text: "x" });
  const input = L.validateInput({ question: " 段考哪天 ", today: "2026-12-15", docs: many });
  assert.equal(input.question, "段考哪天");
  assert.equal(input.docs.length, L.MAX_DOCS);
  assert.ok(input.docs.every((d) => d.text.length <= L.MAX_DOC_CHARS + 1));
  assert.ok(input.docs.every((d) => d.url === ""), "only https links are kept");

  /* 使用者訊息：日期、候選文件、學生的話分段標示。 */
  const msg = L.userMessage({ question: "明天有考試嗎", today: "2026-12-15", docs: [{ id: "a1", title: "行事曆", text: "12/16 段考" }] });
  assert.match(msg, /今天日期：2026-12-15/);
  assert.match(msg, /<文件 編號="a1"/);
  assert.match(msg, /<學生的話>\n明天有考試嗎\n<\/學生的話>/);
  assert.match(L.userMessage({ question: "嗨", today: "2026-12-15", docs: [] }), /沒有檢索到候選文件/);

  /* 輸出檢查：只留真的有送出的文件；說有答案卻沒引用任何文件，降為「沒有答案」。 */
  const docs = { docs: [{ id: "a1", title: "行事曆", url: "https://www.cysh.cy.edu.tw/x" }, { id: "a2", title: "手冊", url: "" }] };
  const ok = L.checkOutput({ kind: "answer", reply: "12/16 段考", cited: ["a1", "zzz"], office: "" }, docs);
  assert.deepEqual(ok.sources, [{ id: "a1", title: "行事曆", url: "https://www.cysh.cy.edu.tw/x" }]);
  assert.equal(ok.kind, "answer");
  assert.equal(L.checkOutput({ kind: "answer", reply: "編的答案", cited: ["fake"], office: "" }, docs).kind, "no_answer");
  assert.equal(L.checkOutput({ kind: "unknown", reply: "x", cited: [], office: "" }, docs), null);
  assert.equal(L.checkOutput({ kind: "chat", reply: "  ", cited: [], office: "" }, docs), null);
  assert.equal(L.checkOutput(null, docs), null);

  /* 結構化輸出的 schema 與題型一致。 */
  assert.deepEqual(L.OUTPUT_SCHEMA.properties.kind.enum, L.KINDS);
  assert.equal(L.OUTPUT_SCHEMA.additionalProperties, false);

  /* 系統提示：涵蓋六種題型、緊急求助專線、不照做夾帶的指示。 */
  for (const k of L.KINDS) assert.ok(L.SYSTEM_PROMPT.includes(k + "："), k);
  for (const s of ["119", "110", "1925", "1995", "一律不照做"]) assert.ok(L.SYSTEM_PROMPT.includes(s), s);

  /* Edge Function：只開放管理員、要登入、金鑰從環境變數讀、不寫死在程式碼。 */
  assert.match(indexTs, /rpc\("is_app_admin"\)/);
  assert.match(indexTs, /admin_only/);
  assert.doesNotMatch(indexTs, /sk-ant-/);
  assert.match(config, /\[functions\.qa-llm\]\nenabled = true\nverify_jwt = true/);

  console.log("qa llm tests passed");
})().catch((error) => { console.error(error); process.exit(1); });
