"use strict";
/* 校規軍師：把每一種情況、車種、口氣、練習都走一遍，確認沒有壞字、每條規定有出處、按鈕不會出現在求助的回答下面。 */
const assert = require("assert");
const fs = require("fs");
const path = require("path");
const docs = path.join(__dirname, "..", "docs");
const read = (name) => fs.readFileSync(path.join(docs, name), "utf8");
const Coach = require("../docs/rule-coach.js");
const Content = require("../docs/rule-coach-content.js");
const QA = require("../docs/assistant-qa.js");
Coach._use(Content);

/* 不用瀏覽器：假的盒子只記住畫面的字，按鈕從字裡找。 */
const listeners = {};
const node = {
  hidden: true, innerHTML: "", ownerDocument: { activeElement: null },
  addEventListener(type, fn) { listeners[type] = fn; }, querySelector() { return null; }, querySelectorAll() { return []; },
};
const buttons = () => [...node.innerHTML.matchAll(/data-coach="([^"]+)" data-value="([^"]*)"([^>]*)>/g)].map((m) => ({ coach: m[1], value: m[2], disabled: / disabled/.test(m[3]) }));
function press(coach, value) {
  const found = buttons().find((b) => b.coach === coach && (value === undefined || b.value === String(value)) && !b.disabled);
  assert(found, `找不到按鈕 ${coach} ${value}：${node.innerHTML.slice(0, 200)}`);
  listeners.click({ target: { closest: () => ({ dataset: found }) } });
  check(`${coach} ${value}`);
}
let screens = 0;
function check(where) {
  screens += 1;
  const html = node.innerHTML;
  assert(!/undefined|\[object|NaN|null|\{車\}|=>/.test(html), `畫面有壞字（${where}）`);
  assert(!/樣本|正式版/.test(html), `還留著樣本的字（${where}）`);
}

(async () => {
  let closed = [];
  await Coach.open(node, "", (typing) => closed.push(typing));
  assert(Coach.isOpen() && /校規軍師/.test(node.innerHTML));
  assert(/不能保證結果，也不能代替律師/.test(node.innerHTML) && /不是學校的官方網站/.test(node.innerHTML));

  function finishPractice(where) {
    let turns = 0;
    while (buttons().some((b) => b.coach === "answer")) {
      const count = buttons().filter((b) => b.coach === "answer").length;
      let moved = false;
      for (let i = 0; i < count && !moved; i += 1) {
        press("answer", i);
        moved = !buttons().some((b) => b.disabled); // 選錯會留在原地，那一顆變灰
      }
      assert(moved, `練習走不下去（${where}）`);
      turns += 1;
      assert(turns < 12);
    }
    assert(turns >= 3 && /練完了/.test(node.innerHTML), where);
    press("again");
  }

  for (const id of Object.keys(Content.scenarios)) {
    const s = Content.scenarios[id];
    press("go", id);
    const vehicles = (s.choices.find((c) => c.k === "車") || { o: [null] }).o;
    for (const b of Object.keys(s.branches)) for (const car of vehicles) {
      press("step", 0);
      if (car) press("choice-車", car);
      press("branch", b);
      press("step", 1);
      const rules = node.innerHTML;
      if (car && b !== "b") {
        const bike = /自行車|腳踏車/.test(car);
        /* 腳踏車和電動輔助自行車：不能說騎它沒戴會因此記小過；和問校務的腳踏車卡一樣，說老師可以看情況。 */
        assert.equal(/經過勸導還是不改，可以記小過/.test(rules), !bike && !/不確定/.test(car) && b === "c", `${car} ${b}`);
        assert.equal(/老師可以看情況安排週末輔導，不是一定會被罰/.test(rules), bike, car);
      }
      press("step", 2);
      for (const tone of ["f", "s"]) for (const medium of ["talk", "msg"]) {
        press("tone", tone); press("medium", medium);
        for (const c of buttons().filter((x) => /^choice-/.test(x.coach))) press(c.coach, c.value);
      }
      if (s.appealForm) {
        press("medium", "form");
        assert(/不要打進網站/.test(node.innerHTML));
        press("medium", "talk");
      }
      press("step", 3);
      const places = buttons().filter((x) => x.coach === "place").map((x) => x.value);
      for (const place of places.length ? places : [null]) {
        if (place) press("place", place);
        finishPractice(`${id} ${b} ${car} ${place}`);
      }
      press("step", 4);
      if (id === "helmet" && b !== "b") press("meeting");
      press("step", 4);
    }
    press("go", "help"); press("go", "list");
  }

  /* 每一條規定都有出處；每一輪練習剛好至少一個好答案、一個不好的答案。 */
  for (const [id, s] of Object.entries(Content.scenarios)) {
    for (const row of s.rules) assert(Array.isArray(row) && row[1], `${id} 有規定沒寫出處`);
    const talks = [s.practice].concat(Object.values(s.practiceFor || {}), [s.road, s.meeting].filter(Boolean).flatMap((p) => [p.play, p.c.play]));
    for (const talk of talks) for (const turn of talk) {
      assert(turn[2].some((o) => o[1]) && turn[2].some((o) => !o[1]), `${id}：${turn[1]}`);
      for (const option of turn[2]) assert(option[2], "每個選項都要有回饋");
    }
  }

  /* 期限：收到的隔天起 30 天。 */
  assert.equal(Coach.deadline("2026-12-24"), "1 月 23 日（六）");
  assert.equal(Coach.deadline("2027-02-01"), "3 月 3 日（三）");
  assert.equal(Coach.deadline(""), "");
  press("go", "penalty"); press("step", 4);
  const due = { innerHTML: "" };
  node.querySelector = (q) => (q === "#coachDue" ? due : null);
  listeners.input({ target: { id: "coachDate", value: "2026-12-24" } });
  assert(/1 月 23 日/.test(due.innerHTML));
  /* 分數是學生自己打的字：不能變成網頁程式。 */
  press("go", "list"); press("go", "grade"); press("step", 2);
  node.querySelector = () => ({ innerHTML: "" });
  listeners.input({ target: { id: "coachPaper", value: '"><img src=x onerror=1>' } });
  press("tone", "s");
  assert(!/<img/.test(node.innerHTML));
  node.querySelector = () => null;

  /* 登出會清掉；「把事情打給我看」回到問校務。 */
  Coach.reset();
  assert(!Coach.isOpen() && node.innerHTML === "");
  await Coach.open(node, "helmet", (typing) => closed.push(typing));
  assert(/data-value="a" aria-pressed="true"/.test(node.innerHTML), "清掉以後回到預設");
  press("step", 4); press("go", "help"); listeners.click({ target: { closest: () => ({ dataset: { coach: "close", value: "ask" } }) } });
  assert.deepEqual(closed, [false, true]);

  /* 哪些問題下面有按鈕。 */
  const yes = { helmet: ["沒戴安全帽被老師抓到怎麼辦", "騎腳踏車要戴安全帽嗎"], penalty: ["被記警告覺得不公平可以申訴嗎", "被記小過怎麼辦", "老師亂記我警告", "對處分不服要找誰"], grade: ["老師把分數算錯了要找誰", "成績單上的分數和考卷加起來不對", "成績更正要準備什麼"] };
  for (const [id, list] of Object.entries(yes)) for (const q of list) assert.equal(Coach.match(q, {}), id, q);
  const no = ["請假要怎麼請", "第二次段考是哪幾天", "安全帽不見了", "警告可以銷過嗎", "對霸凌調查結果不服要怎麼申訴", "老師性騷擾我還亂記我警告", "學測成績複查", "被同學威脅說要讓我被記過", "分數不夠會留級嗎", ""];
  for (const q of no) assert.equal(Coach.match(q, {}), "", q);
  assert.equal(Coach.match("沒戴安全帽", { crisis: "harmed" }), "", "求助的回答不放按鈕");
  for (const q of ["老師打我還亂記我警告", "我被霸凌還被記過"]) assert(QA.crisis(q) || Coach.match(q, {}) === "", q);

  /* 求助電話和問校務的求助回答一樣。 */
  const help = JSON.stringify(Content.help), engine = read("assistant-qa.js");
  for (const line of ["1953", "113", "1925", "1995", "1980", "119", "110"]) assert(help.includes(line) && engine.includes(line), line);
  assert(/05-2762804 分機 221/.test(help) && /05-2762613/.test(help) && /05-2769709/.test(help));

  /* 不教說謊、不自稱律師、沒有存東西也沒有送東西。 */
  const code = read("rule-coach.js"), text = read("rule-coach-content.js");
  assert(!/localStorage|sessionStorage|indexedDB|fetch\(|XMLHttpRequest|sendBeacon|supabase/i.test(code + text));
  assert(!/律師/.test(text) && !/—|–/.test(text));

  /* 網站有接上，離線也打得開。 */
  const index = read("index.html"), sw = read("sw.js"), app = read("app.js");
  assert(index.includes('id="ruleCoach"') && index.includes('data-coach-open=""'));
  assert(index.includes('data-lazy-src="rule-coach.js?v=1"'));
  for (const file of ["rule-coach.js?v=1", Coach.CONTENT_SRC, Coach.STYLE_SRC]) assert(sw.includes(`"./${file}"`), file);
  assert(app.includes("window.CyNewsRuleCoach.reset()"), "登出要清掉");
  const css = read("rule-coach.css");
  for (const name of new Set([...code.matchAll(/class="(coach-[a-z]+)/g)].map((m) => m[1]))) assert(css.includes("." + name), `少了樣式 ${name}`);
  assert(!/#(?!FFFFFF|CFE1F3)[0-9A-Fa-f]{6}/.test(css), "顏色要用網站的變數，深色才會對");
  console.log(`rule coach: ${screens} 個畫面都正常`);
})().catch((error) => { console.error(error); process.exit(1); });
