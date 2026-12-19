"use strict";
/* 問校務人工抽檢（qa-review.js、admin-qa-review-ui.js）：通過門檻與連續紀錄、畫面在假 DOM 上實際按答對／答錯、
   migration 的權限契約、頁面與 PWA 接線。資料庫行為另見 tests/pg/qa_review_rounds.sql（需要本機 Postgres）。 */
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const repo = path.resolve(__dirname, "..");
const read = (p) => fs.readFileSync(path.join(repo, p), "utf8");
const R = require(path.join(repo, "docs", "qa-review.js"));
const S = require(path.join(repo, "docs", "admin-shell.js"));

/* 門檻：20 題要 14 題；10 題要 7 題；15 題要 11 題（70% 無條件進位） */
assert.equal(R.PASS_RATE, 0.70);
assert.equal(R.passMark(20), 14);
assert.equal(R.passMark(10), 7);
assert.equal(R.passMark(15), 11);
assert.equal(R.passMark(0), 0);
assert.equal(R.roundState({ total: 20, reviewed: 20, correct: 14 }), "pass");
assert.equal(R.roundState({ total: 20, reviewed: 20, correct: 13 }), "fail");
assert.equal(R.roundState({ total: 20, reviewed: 19, correct: 19 }), "open");
assert.equal(R.roundState({ total: 0 }), "empty");

/* 連續紀錄：從最新往回數，審核中的輪次跳過，遇到未通過就停 */
const t = (d) => "2026-12-" + d + "T00:00:00Z";
let s = R.summarize([
  { id: 1, created_at: t(10), total: 20, reviewed: 20, correct: 18 },
  { id: 2, created_at: t(11), total: 20, reviewed: 20, correct: 13 },
  { id: 4, created_at: t(13), total: 20, reviewed: 5, correct: 5 },
  { id: 3, created_at: t(12), total: 20, reviewed: 20, correct: 14 },
]);
assert.deepEqual(s.rounds.map((r) => [r.id, r.no, r.state]), [[1, 1, "pass"], [2, 2, "fail"], [3, 3, "pass"], [4, 4, "open"]]);
assert.equal(s.streak, 1);
assert.equal(s.cleared, false);
s = R.summarize([3, 4, 5].map((d, i) => ({ id: i + 1, created_at: t(d), total: 20, reviewed: 20, correct: 14 + i })));
assert.equal(s.streak, 3);
assert.equal(s.cleared, true);
assert.equal(R.summarize([]).streak, 0);

/* 校準輪：另外列出、不計入連續紀錄、審完顯示「已審完」而不是通過／未通過 */
s = R.summarize([
  { id: 1, created_at: t(10), total: 20, reviewed: 20, correct: 15 },
  { id: 2, created_at: t(11), total: 50, reviewed: 50, correct: 10, kind: "calibration" },
  { id: 3, created_at: t(12), total: 20, reviewed: 20, correct: 16 },
  { id: 4, created_at: t(13), total: 50, reviewed: 3, correct: 3, kind: "calibration" },
]);
assert.deepEqual(s.rounds.map((r) => [r.id, r.no, r.state, r.kind]), [[1, 1, "pass", "gate"], [3, 2, "pass", "gate"]]);
assert.deepEqual(s.calibration.map((r) => [r.id, r.no, r.state, r.pass_mark]), [[2, 1, "done", 0], [4, 2, "open", 0]]);
assert.equal(s.streak, 2, "a calibration round with few correct answers does not break the streak");
assert.equal(R.roundName(s.calibration[0]), "校準第 1 輪");
assert.equal(R.roundName(s.rounds[1]), "第 2 輪");
assert.equal(R.stateLabel("done"), "已審完");
assert.match(R.friendly({ message: "calibration_items_must_be_dev" }), /dev/);
assert.equal(R.summarize(null).rounds.length, 0);

/* 出處：只允許 https 連結 */
assert.deepEqual(R.sourceList(["學生手冊 › 請假要點", { title: "公告", url: "https://www.cysh.cy.edu.tw/x" }, { title: "壞", url: "javascript:alert(1)" }, null, ""]),
  [{ title: "學生手冊 › 請假要點", url: "" }, { title: "公告", url: "https://www.cysh.cy.edu.tw/x" }, { title: "壞", url: "" }]);

/* 錯誤訊息 */
assert.match(R.friendly({ message: "reviewer_only" }), /沒有審核權/);
assert.match(R.friendly({ message: "reviewer_must_be_co_admin" }), /聯席管理員/);
assert.match(R.friendly({ code: "PGRST202" }), /migration 20261216120000/);

/* 管理員分頁：審核面板歸在「審核」分頁 */
assert(S.TABS.some((x) => x.id === "review" && x.label === "審核"));
assert.equal(S.tabFor({ nodeType: 1, id: "qreviewPanel", className: "qbank-panel qreview-panel" }), "review");

/* migration：五張表都在 private、開 RLS、對 anon／authenticated 全部收回；函式都先檢查身分 */
const sql = read("supabase/migrations/20261216120000_qa_review_rounds.sql");
const tables = ["qa_reviewers", "qa_eval_split", "qa_review_rounds", "qa_review_items", "qa_agent_grades"];
for (const name of tables) {
  assert.match(sql, new RegExp("create table if not exists private\\." + name + " \\("), name);
  assert.match(sql, new RegExp("alter table private\\." + name + " enable row level security"), name + " RLS");
}
assert.match(sql, /revoke all on table private\.qa_reviewers, private\.qa_eval_split, private\.qa_review_rounds, private\.qa_review_items, private\.qa_agent_grades\s+from public, anon, authenticated/);
for (const fn of ["qa_review_list_rounds", "qa_review_round_items", "qa_review_mark"]) {
  const body = sql.split("create or replace function public." + fn + "(")[1].split("$function$;")[0];
  assert.match(body, /if not public\.is_qa_reviewer\(\) then\s+raise exception 'reviewer_only'/, fn + " checks reviewer");
}
for (const fn of ["owner_list_qa_reviewers", "owner_set_qa_reviewer"]) {
  const body = sql.split("create or replace function public." + fn + "(")[1].split("$function$;")[0];
  assert.match(body, /not public\.is_app_owner\(\)/, fn + " is owner only");
}
assert.match(sql, /admin_role = 'co_admin'/, "reviewers must be co-admins");
assert.match(sql, /revoke all on function private\.create_qa_review_round\(bigint, text, text, jsonb, text\) from public, anon, authenticated/);
assert.match(sql, /grant execute on function private\.create_qa_review_round\(bigint, text, text, jsonb, text\) to service_role/);
assert.match(sql, /round_items_must_be_holdout/, "rounds only draw from holdout");
assert.doesNotMatch(sql, /to anon/, "nothing is granted to anon");

/* 校準輪 migration：只能從 dev 抽、只給 service_role 建立；列輪次仍先檢查審核員 */
const cal = read("supabase/migrations/20261218130000_qa_review_calibration.sql");
assert.match(cal, /add column if not exists kind text not null default 'gate'/);
assert.match(cal, /check \(kind in \('gate', 'calibration'\)\)/);
assert.match(cal, /calibration_items_must_be_dev/);
assert.match(cal, /s\.part = 'dev'/);
assert.match(cal, /revoke all on function private\.create_qa_calibration_round\(bigint, text, text, jsonb, text\) from public, anon, authenticated/);
assert.match(cal, /grant execute on function private\.create_qa_calibration_round\(bigint, text, text, jsonb, text\) to service_role/);
assert.match(cal.split("create function public.qa_review_list_rounds()")[1].split("$function$;")[0], /if not public\.is_qa_reviewer\(\) then\s+raise exception 'reviewer_only'/);
assert.match(cal, /revoke all on function public\.qa_review_list_rounds\(\) from public, anon;/);
assert.doesNotMatch(cal, /to anon/);

/* 頁面、離線殼層、隱私說明 */
const index = read("docs/index.html"), sw = read("docs/sw.js"), legal = read("docs/legal.html");
for (const f of ["qa-review.js?v=3", "admin-qa-review-ui.js?v=3"]) {
  assert(index.includes('<script src="' + f + '" defer></script>'), f + " in index.html");
  assert(sw.includes('"./' + f + '"'), f + " in sw.js SHELL");
}
assert(index.indexOf("admin-qa-review-ui.js") < index.indexOf("admin-shell.js"), "shell loads after the review panel");
assert.match(legal, /審核員/);

/* 畫面：在極簡假 DOM 上載入 admin-qa-review-ui.js，模擬審核員開一輪、按答對、再按答錯、收回 */
function fakeDom() {
  const byId = {};
  class El {
    constructor(tag) { this.tagName = String(tag).toUpperCase(); this.children = []; this.attrs = {}; this.listeners = {}; this.style = {}; this.hidden = false; this._text = ""; this.className = ""; this.value = ""; this.checked = false; this.disabled = false; }
    set id(v) { this._id = v; byId[v] = this; } get id() { return this._id || ""; }
    set textContent(v) { this._text = String(v); this.children = []; } get textContent() { return this._text + this.children.map((c) => c.textContent).join(""); }
    set innerHTML(html) { this._html = html; this.children = []; for (const m of html.matchAll(/<(\w+)[^>]*\bid="([^"]+)"[^>]*>/g)) { const e = new El(m[1]); e.id = m[2]; if (/\bhidden\b/.test(m[0])) e.hidden = true; this.children.push(e); } }
    appendChild(c) { this.children.push(c); return c; }
    insertAdjacentElement(_, e) { this.after = e; return e; }
    setAttribute(k, v) { this.attrs[k] = String(v); } getAttribute(k) { return this.attrs[k] ?? null; }
    addEventListener(k, f) { (this.listeners[k] = this.listeners[k] || []).push(f); }
    fire(k) { (this.listeners[k] || []).forEach((f) => f({ target: this })); }
    all() { return [this].concat(...this.children.map((c) => (c.all ? c.all() : []))); }
  }
  const document = {
    head: new El("head"),
    createElement: (t) => new El(t),
    createTextNode: (x) => ({ textContent: String(x), all: () => [] }),
    getElementById: (id) => byId[id] || null,
    querySelector: (q) => (q === "#viewAdmin > .section-heading" ? new El("div") : null),
  };
  return { document, byId };
}

(async () => {
  const { document, byId } = fakeDom();
  const items = [
    { question_id: 11, item_no: 1, question: "改寫過的測試題一", answer: "回答一", sources: ["學生手冊 › 請假要點"], verdict: null, note: "", reviewed_at: null, reviewed_by_name: "" },
    { question_id: 12, item_no: 2, question: "改寫過的測試題二", answer: "回答二", sources: [], verdict: null, note: "", reviewed_at: null, reviewed_by_name: "" },
  ];
  const calls = [];
  const client = {
    rpc(name, args) {
      calls.push([name, args]);
      const data = {
        is_qa_reviewer: true,
        qa_review_list_rounds: [
          { id: 5, seed: 1, engine_version: "e6af4488", draw_method: "mulberry32", created_at: t(15), total: 20, reviewed: 20, correct: 15, kind: "gate" },
          { id: 7, seed: 99, engine_version: "e6af4488", draw_method: "mulberry32", created_at: t(16), total: 2, kind: "calibration",
            reviewed: items.filter((i) => i.verdict).length, correct: items.filter((i) => i.verdict === "correct").length }],
        qa_review_round_items: items.map((i) => Object.assign({}, i)),
        qa_review_mark: "2026-12-16T10:00:00Z",
        owner_list_qa_reviewers: [{ user_id: "u1", username: "owner1", admin_role: "owner", can_review: true }],
      }[name];
      if (name === "qa_review_mark") { const it = items.find((i) => i.question_id === args.p_question_id); it.verdict = args.p_verdict; }
      return Promise.resolve({ data, error: null });
    },
  };
  const controller = {
    getClient: () => Promise.resolve(client),
    getVerifiedSession: () => Promise.resolve({ user: { id: "u1" }, access_token: "real" }),
    getAccountAccess: () => Promise.resolve({ status: "approved", is_admin: true, admin_role: "owner" }),
    onAuthStateChange: () => Promise.resolve(),
  };
  global.window = { CyNewsQaReview: R, CyNewsAccountAuth: { createController: () => controller } };
  global.document = document;
  require(path.join(repo, "docs", "admin-qa-review-ui.js"));
  const tick = () => new Promise((r) => setTimeout(r, 0));
  for (let i = 0; i < 10; i++) await tick();

  const panel = byId.qreviewPanel;
  assert.equal(panel.hidden, false, "reviewer sees the panel");
  assert.equal(byId.qreviewManage.hidden, false, "owner sees reviewer management");
  assert.match(byId.qreviewStreak.textContent, /連續通過1 \/ 3/, "only the gate round counts");
  assert.equal(byId.qreviewRound.hidden, false, "the open round opens by itself");
  assert.match(byId.qreviewRounds.textContent, /第 1 輪・通過/);
  assert.match(byId.qreviewRounds.textContent, /校準第 1 輪・審核中/);
  assert.match(byId.qreviewRounds.textContent, /不計入過關/);
  assert.match(byId.qreviewRoundInfo.textContent, /^校準第 1 輪：已審 0\/2，答對 0。這是校準輪，不計入過關。/);
  assert.match(panel._html, /評分規則 2\.2 版/);
  assert.match(panel._html, /只說「某條規定在講這個，請點開原文」算錯/);
  assert.match(panel._html, /禮貌說「嘉中的資料裡沒有」就算對/);
  const buttons = () => byId.qreviewItems.all().filter((e) => e.tagName === "BUTTON");
  assert.equal(buttons().length, 4, "two buttons per item");
  assert.match(byId.qreviewItems.textContent, /改寫過的測試題一/);
  assert.match(byId.qreviewItems.textContent, /出處：學生手冊 › 請假要點/);

  buttons()[0].fire("click"); // 第 1 題答對
  for (let i = 0; i < 10; i++) await tick();
  assert.deepEqual(calls.filter((c) => c[0] === "qa_review_mark").pop()[1], { p_round_id: 7, p_question_id: 11, p_verdict: "correct", p_note: "" });
  assert.match(byId.qreviewRoundInfo.textContent, /已審 1\/2，答對 1/);
  assert.equal(buttons()[0].getAttribute("aria-pressed"), "true");

  buttons()[3].fire("click"); // 第 2 題答錯
  for (let i = 0; i < 10; i++) await tick();
  assert.match(byId.qreviewRoundInfo.textContent, /已審 2\/2，答對 1/);
  assert.match(byId.qreviewStatus.textContent, /第 2 題已記為「答錯」/);

  buttons()[3].fire("click"); // 再按一次＝收回
  for (let i = 0; i < 10; i++) await tick();
  assert.equal(calls.filter((c) => c[0] === "qa_review_mark").pop()[1].p_verdict, null);
  assert.match(byId.qreviewRoundInfo.textContent, /已審 1\/2/);

  console.log("test_qa_review: all passed");
})().catch((e) => { console.error(e); process.exit(1); });
