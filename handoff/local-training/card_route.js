#!/usr/bin/env node
/* 第二步：意圖卡帶路（2026-12-23.18，Bohau 19:35「照兩步寫」，照 Dot 17:50 的條件）。
 * 直接用網站同一版的程式決定每一題走哪條路，不另造分數器：
 *   - docs/assistant-qa.js 的 crisis()、semanticQuery()（危機和問題正規化）
 *   - docs/qa-intent-answer.js 的 cardQuery()、decide()（卡片門檻、差距、追問、非校務回覆卡、危機優先）
 *   - docs/qa-semantic.js 的 readFactsDir()／rankFacts() 和網站的卡片向量檔
 *   - tools/qa-bench/node-embedder.js（網站同一顆 bge-small-zh、同樣的繁轉簡；要先在 tools/qa-bench 跑 npm ci）
 * 卡片只拿來「縮小找原文的範圍」，卡片答案和摘要不會出現在輸出裡。
 *
 * 和網站不同的地方（寫進輸出的 note）：
 *   - 引擎只帶危機判斷（engine = { crisis } 或 { status: "none" }），不跑整個規則引擎。
 *   - 卡片確認紀錄：--confirmed <qa_intent_confirmed 匯出的 JSON>（和網站一樣）；
 *     或 --fetch-confirmed（用 docs/account-config.js 的公開網址和公開金鑰讀網站同一個匿名 RPC）；
 *     或 --assume-confirmed（離線試跑：把每張卡都當已確認，結果不能當正式數字）。
 *
 * 用法：node card_route.js <repo> <questions.jsonl> <輸出.json> [--confirmed f | --fetch-confirmed | --assume-confirmed] [--as-of YYYY-MM-DD]
 * 輸出只有題號、路線、卡號和分數，沒有題目、沒有原文。 */
"use strict";
const fs = require("node:fs");
const path = require("node:path");

async function main() {
  const argv = process.argv.slice(2);
  const [repo, qfile, out] = argv;
  if (!repo || !qfile || !out) {
    console.error("用法：node card_route.js <repo> <questions.jsonl> <輸出.json> [--confirmed f | --fetch-confirmed | --assume-confirmed] [--as-of YYYY-MM-DD]");
    process.exit(2);
  }
  const opt = (k) => { const i = argv.indexOf(k); return i >= 0 ? argv[i + 1] : null; };
  const has = (k) => argv.includes(k);
  const R = (p) => path.resolve(repo, p);
  const QA = require(R("docs/assistant-qa.js"));
  const A = require(R("docs/qa-intent-answer.js"));
  const I = require(R("docs/qa-intent-review.js"));
  const Sem = require(R("docs/qa-semantic.js"));
  const deck = JSON.parse(fs.readFileSync(R("docs/data/qa-intents/cysh.json"), "utf8"));
  const config = A.config(JSON.parse(fs.readFileSync(R("docs/data/qa-intents/config.json"), "utf8")));
  const replies = JSON.parse(fs.readFileSync(R("docs/data/qa-replies/cysh.json"), "utf8"));
  const cardVecs = Sem.readFactsDir(R("docs/data/qa-intents"), "cysh-vectors");
  const asOf = opt("--as-of") || undefined;

  let confirmed, confirmedFrom;
  if (opt("--confirmed")) {
    confirmed = JSON.parse(fs.readFileSync(opt("--confirmed"), "utf8"));
    confirmedFrom = "file";
  } else if (has("--fetch-confirmed")) {
    const cfgText = fs.readFileSync(R("docs/account-config.js"), "utf8");
    const url = (/supabaseUrl:\s*"([^"]+)"/.exec(cfgText) || [])[1];
    const key = (/supabaseAnonKey:\s*"([^"]+)"/.exec(cfgText) || [])[1];
    if (!url || !key) throw new Error("account-config.js 沒有公開網址或公開金鑰");
    const r = await fetch(url + "/rest/v1/rpc/qa_intent_confirmed", {
      method: "POST", headers: { apikey: key, Authorization: "Bearer " + key, "Content-Type": "application/json" }, body: "{}" });
    if (!r.ok) throw new Error("讀卡片確認紀錄失敗：HTTP " + r.status);
    confirmed = await r.json();
    confirmedFrom = "rpc";
  } else if (has("--assume-confirmed")) {
    confirmed = deck.intents.map((c) => ({ card_id: c.id, edits: {}, card_hash: I.cardHash(c, deck), reviewed_at: "offline" }));
    confirmedFrom = "assumed";
  } else {
    console.error("要給 --confirmed、--fetch-confirmed 或 --assume-confirmed 其中一個");
    process.exit(2);
  }
  const live = A.liveCards(deck, confirmed, asOf).map((c) => c.id);

  const embedder = await require(R("tools/qa-bench/node-embedder.js")).create(R("docs/models"));
  const qs = fs.readFileSync(qfile, "utf8").split("\n").filter((l) => l.trim()).map((l) => JSON.parse(l));
  const rows = [];
  for (const q of qs) {
    const text = QA.semanticQuery ? QA.semanticQuery(q.question) : q.question;
    const urgent = QA.crisis(text) || "";
    const cardText = A.cardQuery(text, QA.crisis, urgent) || text;
    const vec = await embedder.embed(cardText);
    const semantic = Sem.rankFacts(cardVecs, vec, 40);
    const engine = urgent ? { crisis: urgent, status: "answered", mode: "chat" } : { status: "none" };
    const d = A.decide(text, deck, confirmed, { engine, replies, semantic, config, crisis: QA.crisis, asOf });
    const m = d.match || {};
    rows.push({
      id: q.id, use: d.use, reason: d.reason || m.reason || "",
      card_id: d.use === "intent" || d.use === "crisis_plus" ? (m.card && m.card.id) || null : null,
      score: m.score != null ? Math.round(m.score * 1000) / 1000 : null,
      second: m.second != null ? Math.round(m.second * 1000) / 1000 : null,
      via: m.via || "", crisis: urgent || "",
    });
  }
  const counts = {};
  rows.forEach((r) => { counts[r.use] = (counts[r.use] || 0) + 1; });
  const result = {
    version: "2026-12-23.18", confirmed_from: confirmedFrom, live_cards: live.length, as_of: asOf || null, counts, routes: rows,
    note: "網站同一版 decide()；引擎只帶危機判斷。confirmed_from=assumed 時是離線試跑，不能當正式數字。",
  };
  fs.writeFileSync(out, JSON.stringify(result, null, 1));
  console.log(`卡片帶路：${rows.length} 題，${JSON.stringify(counts)}；可用的卡 ${live.length} 張（確認紀錄：${confirmedFrom}）`);
}

main().catch((e) => { console.error(e && e.message ? e.message : e); process.exit(1); });
