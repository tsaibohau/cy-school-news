"use strict";
/* 2026-12-23 改版：大家打開都先看到「今天」；問校務是自己的分頁，版面仍是聊天式。 */
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const read = f => fs.readFileSync(path.join(__dirname, "..", "docs", f), "utf8");
const app = read("app.js"), index = read("index.html"), css = read("style.css");

assert.match(app, /tab: "home",/, "everyone starts on 今天");
assert.doesNotMatch(app, /landOnAssistant/, "no automatic jump to 問校務 after the page has opened");
assert.match(app, /document\.addEventListener\("cy-capabilities-applied", function \(\) \{ try \{ refreshGuestNotice\(\); if \(state\.tab === "home"\) renderHome\(\); \} catch \(_\) \{\} \}\)/, "今天 is redrawn when permissions arrive");
assert.match(read("capability-layer.js"), /dispatchEvent\(new CustomEvent\("cy-capabilities-applied"\)\)/);
assert.match(read("capability-layer.js"), /if \(closest\(node, "#viewAssistant"\)\) return;/, "問校務 lists stay visible to guests");
assert.doesNotMatch(index, /sideMenuToggle|sidebarHint/, "every destination is always on screen, so no drawer and no drawer hint");
assert.match(app, /function renderAssistantScope\(\)/);
assert.match(app, /\(mineOpen \? '<option value="preferred">我的學校（'/, "我的學校 only appears when that school's 問校務 is open");
assert.doesNotMatch(app, /switchTab\("home"\);\s*\n\s*}\s*\n\s*function adminFilters/, "no automatic jump to 首頁 any more");
assert.match(index, /<button id="tabHome" class="tab is-active"[^>]*aria-current="page"/, "今天 is highlighted from the first paint");
assert.match(index, /id="tabHome"[\s\S]*id="tabLatest"[\s\S]*id="tabAssistant"[\s\S]*id="tabCalendar"[\s\S]*id="tabSub"/, "tab order: 今天、公告、問校務、行事曆、我的");

assert.match(index, /id="assistantWelcome" class="chat-welcome"/);
assert.match(index, /id="assistantThread" class="chat-thread"/);
assert.match(index, /<textarea id="assistantQuestion"/);
assert.match(app, /function startAssistantTurn\(question, context\)/);
assert.match(app, /e\.key === "Enter" && !e\.shiftKey && !e\.isComposing/, "Enter sends; IME composition and Shift+Enter do not");
assert.match(css, /\.chat-composer \{\s*position: sticky;/);
assert.match(css, /\.chat-view\.has-turns \.chat-welcome \{ display: none; \}/);
/* 2026-11-02: sources live behind a 「參考資料」 button at the top of 問校務 (like Claude's usage
   button): one section per question, appended in order; the panel can be closed. Nothing is
   listed under the answer any more. */
assert.match(index, /<button type="button" id="assistantSourcesToggle" class="chat-sources-toggle"[^>]*hidden>參考資料/);
assert.match(index, /<aside id="assistantSources" class="chat-sources"[^>]*hidden>[\s\S]*?id="assistantSourcesClose"/);
assert.ok(index.indexOf('id="assistantSources"') < index.indexOf('id="assistantThread"'), "the panel sits above the conversation");
assert.doesNotMatch(index, /id="assistantEvidence"/);
assert.doesNotMatch(app, /data-assistant-cite=/, "no source button under each answer");
assert.match(app, /function recordAssistantSources\(index\)/);
assert.match(app, /section\.setAttribute\("data-turn", String\(index\)\);/);
assert.match(app, /if \(e\.target\.closest\("#assistantSourcesClose"\)\) \{ toggleAssistantSources\(false\); return; \}/);
assert.match(index, /class="chat-box-foot">[\s\S]*?id="assistantSourcesToggle"[\s\S]*?id="mascotStage"[\s\S]*?id="assistantAsk"/, "the 參考資料 button and 小訊 sit in the input row, not over the answer");
assert.match(css, /\.chat-sources \{ position: fixed;/);
assert.match(app, /resolveFollowUp\(question, previous && \{ query: previous\.query, answered: answeredBefore \}\)/, "follow-up questions read the previous answered turn");
/* Mascot 小訊: the 訊 seal with eyes, arms and legs, walking above the composer. */
const Mascot = require("../docs/mascot.js");
const svg = Mascot.svg();
/* Pixel art: crisp square pixels, the 訊 glyph in cream, eyes, arms and legs in every pose. */
assert.match(svg, /shape-rendering="crispEdges"/);
const grid = Mascot.frame({}).map(r => r.join(""));
assert.ok(grid.join("").includes("C"), "the 訊 glyph is drawn"); assert.ok(grid.join("").includes("E") && grid.join("").includes("K"), "eyes");
for (const name of ["idle", "blink", "look", "wave", "dance", "yawn", "sleep", "think", "happy", "sad", "startle", "love", "walk"]) assert.ok(Mascot.animations[name].length >= 3, name + " has frames");
assert.ok(Mascot.animations.walk.some(p => p.legs === "walkA") && Mascot.animations.walk.some(p => p.legs === "walkB"), "walking alternates feet");
assert.doesNotMatch(read("mascot.js"), /scaleX\(-1\)|is-facing-left/, "the sprite is never mirrored, so 訊 stays readable");
assert.ok(Mascot.lines.thinking.length && Mascot.lines.happy.length && Mascot.lines.sad.length);
assert.match(index, /id="mascotStage" class="mascot-stage"/);
/* mascot.js is only needed by 問校務; it still loads before assistant-qa.js. */
assert.ok(index.indexOf('src="mascot.js') < index.indexOf('data-lazy-src="assistant-qa.js'));
assert.equal(typeof Mascot.loadingDance, "function");
assert.match(read("mascot.js"), /prefers-reduced-motion: reduce/, "the mascot stops moving for reduced motion");
assert.doesNotMatch(css, /transition: transform 1\.4s/, "no smooth sliding: the mascot walks step by step");
assert.match(app, /mascotMood\("thinking"\)/);
const manifest = JSON.parse(read("manifest.webmanifest"));
assert.ok(manifest.icons.some(i => i.purpose === "maskable"), "home-screen icon has a maskable version");
assert.match(index, /rel="apple-touch-icon" href="icons\/apple-touch-icon\.png\?v=\d+"/);
/* Square body: the red seal is as wide as it is tall. */
{
  const rows = Mascot.frame({}).map(r => r.join(""));
  const bodyRows = rows.filter(r => /[RL]/.test(r));
  const widths = bodyRows.map(r => r.lastIndexOf("D") - r.indexOf("D") + 1).filter(w => w > 0);
  const body = rows.map((r, y) => /[RL]/.test(r) ? y : -1).filter(y => y >= 0);
  assert.equal(body[body.length - 1] - body[0] + 3, 18, "body is 18 pixels tall");
  assert.ok(rows.some(r => /^\.{4}D[RLCEKP]{16}D\.{4}$/.test(r)), "body is 18 pixels wide");
}
/* Cameos: dash in from a side or pop out of the top-left corner, carrying books or a deadline sign. */
for (const name of ["booksWalk", "booksShow", "signWalk", "signShow", "run", "hello"]) assert.ok(Mascot.animations[name].length >= 2, name);
assert.ok(Mascot.frame({ arms: "hold", fx: ["books"] }).flat().includes("N"), "a stack of books");
assert.ok(Mascot.frame({ arms: "hold", fx: ["sign"] }).flat().includes("H"), "a sign with a red !");
assert.equal(typeof Mascot.cameo, "function");
/* 2026-12-23 改版（Bohau 看過預覽後同意）：小訊只待在問校務，不再從畫面邊跑出來，也不站在上方那一條。 */
assert.doesNotMatch(app, /planMascotCameo|cameoBlocked|mascotPerch/, "小訊 stays in 問校務");

/* 小訊 does things on its own (read, write, draw, phone game). */
const anims = typeof Mascot.animations === "function" ? Mascot.animations() : Mascot.animations;
for (const name of ["read", "write", "draw", "game", "gameWin", "gameLose"]) assert.ok(anims[name] && anims[name].length >= 3, name);
const reading = Mascot.frame(anims.read[0]).map(r => r.join(""));
assert.ok(reading.slice(18, 24).some(r => /E{5}/.test(r)), "the open book is drawn in front of the body");
assert.notDeepEqual(Mascot.frame(anims.write[0]), Mascot.frame(anims.write[6]), "the writing grows");
/* 電腦左側欄最下面是帳號和登出；手機在「我的」。 */
assert.match(index, /<div class="side-account">[\s\S]*id="sideLogout"/);
assert.match(css, /\.side-account \{ display: grid;[^}]*margin-top: auto;/, "pinned to the bottom of the sidebar");
assert.match(app, /new MutationObserver\(renderSideAccount\)\.observe\(box/, "follows the real account state");
/* 2026-11-01: answers type out like a typewriter; tap to show all; reduced motion skips it. */
assert.match(app, /function typeAnswer\(box\) \{\s*if \(!box \|\| !box\.querySelectorAll \|\| prefersReducedMotion\(\)\) return;/);
assert.match(app, /finishAnswerTyping\(\);\s*el\.assistantAnswer\.innerHTML = '<div class="assistant-result chat-answer">' \+ html \+ '<\/div>';\s*typeAnswer\(el\.assistantAnswer\.firstChild\);/);
assert.match(app, /spoken\.className = "visually-hidden";/, "screen readers get the whole answer at once");
assert.match(app, /box\.addEventListener\("click", finish\);/, "tap shows the whole answer");
assert.match(css, /\.chat-answer \.is-typing-hidden \{ display: none; \}/, "sources wait until the text is typed");
assert.match(css, /@media \(prefers-reduced-motion: reduce\) \{ \.type-caret \{ animation: none; \}/);
/* 可以報名的活動 is a public page, one tap from 公告. */
assert.match(index, /<button type="button" data-news-switch="activities">可以報名的活動<\/button>/);
assert.match(index, /<section id="viewActivities"[^>]* hidden/);
assert.match(app, /tab === "latest" \|\| tab === "cross" \|\| tab === "activities"/);

/* 2026-11-02: 問校務 is open for 嘉中 and 嘉女 only; other schools are listed as 尚未開放 and
   a question naming one gets a plain "not open yet" reply. */
assert.match(app, /var ASSISTANT_OPEN_SCHOOLS = \["cysh", "cygsh"\]\.filter\(function \(id\) \{ return !SCHOOL_REGISTRY \|\| !!SCHOOL_REGISTRY\.find\(id\); \}\);/, "嘉女 only for co-admins and owners");
assert.match(app, /'<optgroup label="尚未開放">' \+ closed\.map[^\n]*\+ '" disabled>'/);
assert.match(app, /if \(!scopeId \|\| scopeId === "all"\) return ASSISTANT_OPEN_SCHOOLS\.slice\(\);/, "「兩校都問」 means the open schools, not all 58");
assert.match(app, /if \(closedNamed\.length\) return assistantClosedAnswer\(asked, closedNamed\);/);
assert.doesNotMatch(app, /'<optgroup label="整個縣市">'/);

console.log("Chat landing and layout contract passed");
