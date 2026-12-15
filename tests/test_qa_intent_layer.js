"use strict";
/* 問校務第二層（2026-12-14 真人題庫第一批）：閒聊、罵人、政治、要人推薦店家、只有表情符號、簡單算式，
   直接用寫好的回應接住，不去查公告、不說「找不到」。例句是改寫過的，不是題庫原文。
   長得像、但其實在問學校的事（「靠北段考什麼時候」「幹你娘有人偷我手機」「市長獎怎麼申請」）照常查。 */
const assert = require("node:assert/strict");
const QA = require("../docs/assistant-qa.js");

const text = r => [r.reply && r.reply.text, ...((r.reply && r.reply.bullets) || []), r.reply && r.reply.tail, r.summary].filter(Boolean).join(" ");

const TALK = [
  ["我真的好無聊喔", "bored"], ["我好想睡覺", "bored"], ["我又考爛了怎麼辦", "exam"], ["期末考成績拉完了", "exam"],
  ["你的回答好爛", "negative"], ["what the hell", "negative"], ["你可以幫我寫作業嗎", "homework"],
  ["2*3+4 等於多少", "arithmetic"], ["12/4", "arithmetic"],
  ["靠北", "profanity"], ["幹你娘咧", "profanity"],
  ["有推薦的補習班嗎", "shops"], ["學校附近哪家飲料好喝", "shops"],
  ["我們老師好爛", "vent"], ["這個講座有夠爛", "vent"], ["數學是什麼破課", "vent"],
  ["市長滾出嘉義", "politics"], ["今天好熱喔", "weather_talk"], ["我好冷", "weather_talk"],
  ["🥲🥲👀", "emoji"], ["你是 Copilot 嗎", "ai"], ["你信什麼教", "belief"],
  ["what are you", "help"], ["can you help me", "help"],
  ["你是做什麼的", "help"], ["你的工作是啥", "help"],
  ["我想跟你抱怨一下英文老師", "vent"], ["我們物理老師上課有夠混", "vent"],
  ["好想打手槍", "crude"],
];
for (const [q, kind] of TALK) {
  assert.equal(QA.smallTalk(q), kind, q);
  const r = QA.answer(q, [], {}, {});
  assert.equal(r.mode, "chat", q + " is answered as conversation");
  assert.equal((r.sources || []).length, 0, q + " cites no notice");
  assert.doesNotMatch(text(r), /沒有提到|找不到相關|沒有找到/, q + " never answers 「not found」");
}
assert.match(QA.answer("2*3+4 等於多少", [], {}, {}).summary, /= 10/, "simple arithmetic is worked out");
assert.match(QA.answer("有推薦的補習班嗎", [], {}, {}).summary, /不推薦/, "no shop or cram school is recommended");
assert.match(QA.answer("市長滾出嘉義", [], {}, {}).summary, /不(?:對政治|評論)/, "no side is taken on politics");

/* School questions that look alike are still searched. */
for (const q of ["靠北段考什麼時候", "幹你娘有人偷我手機", "市長獎怎麼申請", "總統教育獎", "推薦甄選", "飲料可以帶進圖書館嗎",
  "補習班可以請假嗎", "幹部選舉", "幹嘛要穿制服", "玉山學是什麼課", "老師好", "老師很好", "今天好熱要不要帶傘",
  "101 星期三第 3 節", "考試成績怎麼查", "段考成績什麼時候出來", "垃圾要怎麼分類", "我要幹架", "▲公告",
  "老師上課很水要怎麼反映", "抱怨信箱在哪", "水龍頭漏水要找誰", "老師很好相處嗎"]) {
  const k = QA.smallTalk(q);
  assert.ok(!["crude", "bored", "exam", "negative", "homework", "arithmetic", "profanity", "shops", "vent", "politics", "weather_talk", "emoji", "belief"].includes(k), q + " -> " + k);
}
/* 「我要幹架」 is a safety message (crisis layer), not small talk. */
assert.equal(QA.answer("我要幹架", [], {}, {}).crisis, "fight");

console.log("qa intent layer tests passed");
