"use strict";
/* 問校務題庫（真人提問）：拆行、去重、個資檢查、匯出，以及畫面、資料庫、PWA 的接線。 */
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const repo = path.resolve(__dirname, "..");
const Q = require(path.join(repo, "docs", "question-bank.js"));

// 比對鍵：忽略空白、標點、英文大小寫
assert.equal(Q.keyOf("段考 是哪幾天？"), Q.keyOf("段考是哪幾天"));
assert.equal(Q.keyOf("PR97 怎麼算?"), Q.keyOf("pr97怎麼算"));
assert.notEqual(Q.keyOf("段考是哪幾天"), Q.keyOf("期末考是哪幾天"));

// 個資：Email、手機、市話、身分證字號、六位以上數字
assert.equal(Q.personal("我的信箱 abc.d@gmail.com 收不到通知"), "Email");
assert.equal(Q.personal("打 0912-345-678 找誰"), "手機號碼");
assert.equal(Q.personal("學校電話 05-2763-008 嗎"), "電話號碼");
assert.equal(Q.personal("A123456789 可以查成績嗎"), "身分證字號");
assert.equal(Q.personal("學號 1120345 的成績"), "學號或長串數字");
assert.equal(Q.personal("115學年度第一次段考是哪天"), "");
assert.equal(Q.personal("4月20號停電網路會不會斷"), "");
assert.equal(Q.personal("PR97 要考幾題"), "");

// 拆行：一行一題、去行首編號、略過空行與重複、擋太短與個資
const existing = new Set([Q.keyOf("學餐今天吃什麼")]);
const p = Q.parse([
  "1. 翹課被抓到會怎樣",
  "",
  "(2) 段考是哪幾天？",
  "段考是哪幾天",          // same paste duplicate
  "學餐 今天吃什麼",        // already in the bank
  "嗯",                     // too short
  "- 打 0912345678 問誰",   // personal data
  "• 社團可以自己創嗎",
  "3、早修幾點開始",
].join("\n"), existing);
assert.deepEqual(p.ok.map(r => r.question), ["翹課被抓到會怎樣", "段考是哪幾天？", "社團可以自己創嗎", "早修幾點開始"]);
assert.deepEqual(p.duplicates.map(r => r.line), [4, 5]);
assert.deepEqual(p.rejected.map(r => [r.line, r.reason]), [[6, "太短"], [7, "含手機號碼"]]);
assert.equal(Q.parse("a".repeat(Q.MAX_LEN + 1)).rejected[0].reason, "超過 200 字");
assert.equal(Q.parse("？？？").rejected[0].reason, "只有標點");

// 分批（資料庫一次最多 200 題）
assert.deepEqual(Q.chunks(Array.from({ length: 450 }, (_, i) => i)).map(c => c.length), [200, 200, 50]);

// 統計與匯出
const rows = [{ id: 1, question: "a?", category: "校規手冊", batch: "第一批" }, { id: 2, question: "b?", category: "未分類" }];
assert.deepEqual(Q.counts(rows), { total: 2, 未分類: 1, 校規手冊: 1, 公告活動: 0, 學校資訊: 0, 可能沒有答案: 0 });
const file = Q.exportFile(rows, "2026-12-14T00:00:00Z");
assert.equal(file.kind, "cysh-qa-question-bank");
assert.deepEqual(file.questions[1], { id: 2, question: "b?", category: "未分類", batch: "", note: "", created_at: "" });

// 資料庫：分類清單、個資規則、owner 專用、不開放直接讀表
const sql = fs.readFileSync(path.join(repo, "supabase", "migrations", "20261214100000_qa_question_bank.sql"), "utf8");
for (const c of Q.CATEGORIES) assert.ok(sql.includes("'" + c + "'"), "category " + c + " must match the database check");
assert.match(sql, /create table if not exists private\.qa_question_bank/);
assert.match(sql, /revoke all on table private\.qa_question_bank from public, anon, authenticated/);
for (const fn of ["owner_add_qa_questions", "owner_update_qa_question", "owner_delete_qa_question", "owner_list_qa_questions"]) {
  assert.match(sql, new RegExp("revoke all on function public\\." + fn + "\\([^)]*\\) from public, anon"), fn + " must not be callable by anon");
  assert.match(sql, new RegExp("function public\\." + fn + "[\\s\\S]*?security definer[\\s\\S]*?set search_path"), fn + " must pin search_path");
}
assert.equal((sql.match(/raise exception 'owner_only'/g) || []).length, 4, "every function checks the owner");
assert.match(sql, /\[0-9\]\{6,\}/, "long digit runs are refused in the database too");

// 畫面：只給 owner、文字一律用 textContent、不把題目寫進 innerHTML
const ui = fs.readFileSync(path.join(repo, "docs", "admin-question-bank-ui.js"), "utf8");
assert.match(ui, /admin_role === "owner"/);
assert.doesNotMatch(ui, /innerHTML\s*=\s*[^'"]*\b(question|r\.|row)/, "questions must never be written as HTML");
assert.match(ui, /owner_add_qa_questions/);

// PWA 與頁面接線
const index = fs.readFileSync(path.join(repo, "docs", "index.html"), "utf8");
const sw = fs.readFileSync(path.join(repo, "docs", "sw.js"), "utf8");
assert.match(index, /<script src="question-bank\.js\?v=1" defer><\/script>\n<script src="admin-question-bank-ui\.js\?v=1" defer><\/script>/);
assert.match(sw, /"\.\/question-bank\.js\?v=1", "\.\/admin-question-bank-ui\.js\?v=1"/);

console.log("QUESTION_BANK_PASS");
