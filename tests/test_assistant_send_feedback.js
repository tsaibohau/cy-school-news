"use strict";
/* 按下傳送要立刻有反應，回答中不能再送：用真正的 sendAssistant／startAssistantTurn 跑在簡單的假 DOM 上。 */
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const app = fs.readFileSync(path.join(__dirname, "..", "docs", "app.js"), "utf8");
const grab = (name) => { const r = app.match(new RegExp("    function " + name + "\\([^)]*\\) \\{[\\s\\S]*?\\n    \\}\\n")); assert.ok(r, name); return r[0]; };

/* 按鈕、Enter、建議問題三個入口都走 sendAssistant */
assert.match(app, /e\.preventDefault\(\); sendAssistant\(el\.assistantQuestion\.value\);\n    \}\);/, "send button");
assert.match(app, /e\.key === "Enter"[^\n]*sendAssistant\(el\.assistantQuestion\.value\)/, "Enter key");
assert.match(app, /if \(example\) \{ sendAssistant\(example\.dataset\.assistantExample\); return; \}/, "example chips");
assert.doesNotMatch(app.replace(grab("sendAssistant"), ""), /[^.\w]askAssistant\(el\.|askAssistant\(example/, "no entry point bypasses the guard");

function classList(node) {
  return {
    add: (c) => { const s = new Set(node.className.split(/\s+/).filter(Boolean)); s.add(c); node.className = [...s].join(" "); },
    remove: (c) => { node.className = node.className.split(/\s+/).filter((x) => x && x !== c).join(" "); },
    contains: (c) => node.className.split(/\s+/).includes(c),
  };
}
function element(tag) {
  const node = { tagName: tag, className: "", innerHTML: "", parentNode: null, children: [] };
  node.classList = classList(node);
  node.appendChild = (child) => { child.parentNode = node; node.children.push(child); return child; };
  node.removeChild = (child) => { node.children = node.children.filter((c) => c !== child); child.parentNode = null; };
  node.querySelector = (sel) => {
    if (sel === ".chat-turn.is-pending") return node.children.find((c) => c.classList.contains("chat-turn") && c.classList.contains("is-pending")) || null;
    if (sel === ".chat-reply") return { reply: true };
    return null;
  };
  return node;
}
const thread = element("div");
const document = { createElement: element, getElementById: (id) => (id === "assistantThread" ? thread : null) };
const view = element("section");
const el = {
  assistantAsk: { disabled: false },
  assistantStatus: { textContent: "" },
  assistantQuestion: { value: "" },
  viewAssistant: view,
  assistantAnswer: null,
};
const state = { assistantTurns: [] };
let askImpl = null;
const sandbox = {};
const src = "var assistantSending = null;\n" + grab("showPendingAssistantTurn") + grab("sendAssistant") + grab("startAssistantTurn") +
  "return { sendAssistant: sendAssistant, startAssistantTurn: startAssistantTurn, busy: function () { return !!assistantSending; } };";
const api = new Function("document", "el", "state", "esc", "resizeAssistantInput", "syncAssistantNewChat", "askAssistant", src)(
  document, el, state, (s) => String(s), () => {}, () => {}, (q) => askImpl(q));

(async () => {
  /* 1. 引擎／資料還在下載：當下就有一則對話＋載入動畫，輸入框清空，按鈕鎖住 */
  let release;
  askImpl = (q) => new Promise((resolve) => { release = () => { api.startAssistantTurn(q, ""); resolve({ status: "answered" }); }; });
  el.assistantQuestion.value = "段考是哪幾天";
  const first = api.sendAssistant(el.assistantQuestion.value);
  assert.equal(thread.children.length, 1, "a turn appears immediately");
  assert.ok(thread.children[0].classList.contains("is-pending"));
  assert.match(thread.children[0].innerHTML, /段考是哪幾天/);
  assert.match(thread.children[0].innerHTML, /assistant-loading/, "shows the loading dots right away");
  assert.equal(el.assistantQuestion.value, "", "input clears at once");
  assert.equal(el.assistantAsk.disabled, true);
  assert.ok(view.classList.contains("has-turns"));

  /* 2. 回答中又按送出：不送、不清掉正在打的字、告訴同學稍等 */
  el.assistantQuestion.value = "第二題";
  api.sendAssistant(el.assistantQuestion.value);
  api.sendAssistant(el.assistantQuestion.value);
  assert.equal(thread.children.length, 1, "no second turn while answering");
  assert.equal(el.assistantQuestion.value, "第二題", "the next question stays in the input");
  assert.match(el.assistantStatus.textContent, /還在回答中/);

  /* 3. 真正開始回答時沿用同一則，不會多長一則 */
  release();
  await first;
  assert.equal(thread.children.length, 1, "pending turn is reused");
  assert.equal(thread.children[0].className, "chat-turn");
  assert.equal(state.assistantTurns.length, 1);
  assert.equal(el.assistantAsk.disabled, false, "button unlocks after the answer");
  assert.equal(api.busy(), false);

  /* 4. 回答完可以送下一題 */
  askImpl = (q) => { api.startAssistantTurn(q, ""); return Promise.resolve({}); };
  await api.sendAssistant("第二題");
  assert.equal(thread.children.length, 2);

  /* 5. 沒能開始回答（引擎載入失敗）：收回那一則，問題放回輸入框 */
  el.assistantQuestion.value = "";
  askImpl = () => Promise.resolve(null);
  await api.sendAssistant("圖書館幾點開");
  assert.equal(thread.children.length, 2, "failed send leaves no empty turn");
  assert.equal(el.assistantQuestion.value, "圖書館幾點開", "question goes back into the input");
  assert.equal(el.assistantAsk.disabled, false);
  askImpl = () => { throw new Error("boom"); };
  el.assistantQuestion.value = "";
  await api.sendAssistant("再一次");
  assert.equal(thread.children.length, 2);
  assert.equal(api.busy(), false, "a thrown error does not lock the input forever");

  /* 6. 空白不送 */
  await api.sendAssistant("   ");
  assert.equal(thread.children.length, 2);
  console.log("assistant send feedback tests passed");
})().catch((e) => { console.error(e); process.exit(1); });
