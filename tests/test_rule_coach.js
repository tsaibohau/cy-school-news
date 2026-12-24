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

  /* 每一種情況 × 車種或事情 × 自己的狀況：勾每一個理由、走每一級、每種口氣，再把每段練習做完。 */
  for (const id of Object.keys(Content.scenarios)) {
    const s = Content.scenarios[id];
    press("go", id);
    const main = s.choices.find((c) => c.k === "車" || c.k === "事") || { k: "", o: [null] };
    for (const b of Object.keys(s.branches)) for (const kind of main.o) {
      if (kind === Content.SERIOUS) continue;
      press("step", 0);
      if (kind) press("choice-" + main.k, kind);
      press("branch", b);
      if (s.reasons) assert(/先記住這三句/.test(node.innerHTML) && /不能說謊/.test(node.innerHTML));
      press("step", 1);
      const rules = node.innerHTML;
      if (main.k === "車" && b !== "b") {
        const bike = /自行車|腳踏車/.test(kind);
        /* 腳踏車和電動輔助自行車：不能說騎它沒戴會因此記小過；和問校務的腳踏車卡一樣，說老師可以看情況。 */
        assert.equal(/經過勸導還是不改，可以記小過/.test(rules), !bike && !/不確定/.test(kind) && b === "c", `${kind} ${b}`);
        assert.equal(/老師可以看情況安排週末輔導，不是一定會被罰/.test(rules), bike, kind);
        assert.equal(rules.includes("我騎的是" + kind), bike, "套不上警告那一條的理由只給腳踏車和電動輔助自行車");
      }
      const ids = buttons().filter((x) => x.coach === "reason").map((x) => x.value);
      if (s.reasons) {
        assert(ids.length >= 3 && new Set(ids).size === ids.length, `${id} ${b} ${kind}`);
        const mine = b === s.notMine;
        const say = () => node.innerHTML.match(/id="coachSay">([\s\S]*?)<\/div>/)[1];
        press("step", 2);
        const levels = buttons().filter((x) => x.coach === "level").map((x) => x.value);
        assert.deepEqual([...new Set(levels)], mine ? ["1", "4"] : ["1", "2", "3", "4"], "沒做的事不求輕判，只有不處分和申訴");
        const list = s.reasons(b, { 車: kind, 名: kind, 事: kind });
        assert(!/我的理由/.test(say()), "沒有勾，就不會冒出理由");
        for (const r of list) {
          /* 只勾這一個：說法裡只有這個理由，申訴書也寫得出來。 */
          press("step", 1); press("reason", r.id);
          assert(r.src[0] && r.f && r.s && r.label, r.id);
          press("step", 2); press("level", r.level);
          for (const tone of ["f", "s"]) { press("tone", tone); assert(say().includes(r[tone].slice(0, 12)), `${id} ${b} ${kind} ${r.id} ${tone}`); }
          if (r.back) assert(node.innerHTML.includes(r.back[1]), "老師的反駁要有回答 " + r.id);
          press("level", 4); assert(/依據：《|依據：教育部/.test(say()) && !/請老師|跟老師|嗎？|undefined/.test(say()) && (!r.w || say().includes(r.w)), "申訴書是寫給學校的 " + r.id);
          press("step", 1); press("reason", r.id);
        }
        for (const r of list) press("reason", r.id);
        press("step", 2);
        for (const n of new Set(levels)) {
          press("level", n);
          if (n === "4") { assert(/不要打進網站/.test(node.innerHTML)); continue; }
          assert((say().match(/我的理由|再補一個理由/g) || []).length <= 2, "一次最多兩個理由");
          for (const tone of ["f", "s"]) for (const medium of ["talk", "msg"]) {
            press("tone", tone); press("medium", medium);
            for (const c of buttons().filter((x) => /^choice-/.test(x.coach))) press(c.coach, c.value);
          }
        }
        press("step", 1); for (const r of list) press("reason", r.id);
        if (!mine) {
          /* 有做的，不能教他說沒做。 */
          press("step", 2); press("level", 1); press("tone", "f");
          assert(/是我不對|我有做/.test(say()) && !/不是我做的|不能認/.test(say()));
        }
      } else {
        press("step", 2);
        for (const tone of ["f", "s"]) for (const medium of ["talk", "msg"]) { press("tone", tone); press("medium", medium); }
      }
      press("step", 3);
      const places = buttons().filter((x) => x.coach === "place").map((x) => x.value);
      for (const place of places.length ? places : [null]) {
        if (place) press("place", place);
        finishPractice(`${id} ${b} ${kind} ${place}`);
      }
      press("step", 4);
      if (id === "helmet" && b !== "b") { press("meeting"); press("step", 4); }
      if (s.reasons) { press("say", 4); press("step", 4); }
    }
    press("go", "help"); press("go", "list");
  }

  /* 傷到人、霸凌、偷拍、毒品：不給理由、不給說法，只給求助和該有的程序。 */
  press("go", "penalty"); press("choice-事", Content.SERIOUS);
  assert(/我不幫你找理由/.test(node.innerHTML) && !buttons().some((x) => ["reason", "level", "copy", "step"].includes(x.coach)));
  press("go", "help"); press("go", "list");

  /* 勸導：手冊那一條有寫「經勸導」的才給這個理由（第十四點(二)(十五)(十八)(二十一)）。 */
  const has = (kind, r) => Content.scenarios.penalty.reasons("b", { 事: kind }).some((x) => x.id === r);
  assert.deepEqual(["上課秩序", "用手機", "請假太晚", "帶牌或桌遊", "打掃或幹部工作", "弄壞東西", "說錯話或留言", "沒去週末輔導", "其他"].filter((k) => has(k, "nowarn")), ["上課秩序", "用手機", "打掃或幹部工作", "沒去週末輔導"]);
  assert(has("弄壞東西", "accident") && !has("用手機", "accident"), "不是故意只用在寫了蓄意或惡意的那一條");
  /* 身心狀況：只能說會被考慮，不能說不罰，也要提醒不可以假裝。 */
  const health = Content.scenarios.penalty.reasons("b", { 事: "其他" }).find((x) => x.id === "health");
  assert(/沒有寫「生病就不罰」/.test(health.note) && /不可以假裝/.test(health.note) && /私下/.test(health.f));

  /* 每一條規定都有出處；每一輪練習至少一個好答案、一個不好的答案。 */
  for (const [id, s] of Object.entries(Content.scenarios)) {
    for (const row of s.rules) assert(Array.isArray(row) && row[1], `${id} 有規定沒寫出處`);
    const places = Object.values(s.places || {}).filter((p) => p[1]).map((p) => s[p[1]]);
    const talks = [s.practice].concat(Object.values(s.practiceFor || {}), places.flatMap((p) => [p.play, p.a && p.a.play, p.b && p.b.play, p.c && p.c.play]).filter(Boolean));
    assert(talks.length >= 2);
    for (const talk of talks) for (const turn of talk) {
      assert(turn[2].some((o) => o[1]) && turn[2].some((o) => !o[1]), `${id}：${turn[1]}`);
      for (const option of turn[2]) assert(option[2], "每個選項都要有回饋");
    }
  }
  for (const row of Content.remedy.concat(Content.appeal)) assert(row[1], row[0]);

  /* 申訴期限：收到「或知道」的隔天起 30 天，兩個日子取早的。以下都是編的情況。 */
  const due = (known, received, today) => Coach.deadline(known, received, today || "2026-12-24");
  assert.equal(due("", "2026-12-24").text, "1 月 23 日（六）", "只有收到通知書的日子");
  assert.equal(due("2026-12-10", "").text, "1 月 9 日（六）", "老師口頭說了，還沒拿到紙本：從知道那天算，不等紙本");
  assert.equal(due("2026-12-10", "2026-12-18").text, "1 月 9 日（六）", "先知道、後來才收到：照早的那一天");
  assert.equal(due("2026-12-18", "2026-12-10").text, "1 月 9 日（六）", "填反了也照早的");
  assert.equal(due("2027-02-01", "", "2027-02-02").text, "3 月 3 日（三）", "跨月");
  assert(due("2026-12-10", "").weekend && !due("2026-12-08", "").weekend);
  /* 第 30 天碰到放假：不能直接說過期。知道 12/10 → 第 30 天是 1/9（六）。 */
  const sat = (today) => due("2026-12-10", "", today);
  assert(!sat("2027-01-08").maybe && !sat("2027-01-08").passed, "還沒到最後一天");
  for (const day of ["2027-01-09", "2027-01-10", "2027-01-11"]) assert(sat(day).maybe && !sat(day).passed, day + " 可能還來得及");
  const weekdayEnd = (today) => due("2026-11-24", "", today);
  assert(!weekdayEnd("2026-12-24").maybe && !weekdayEnd("2026-12-24").passed, "平日的最後一天當天還沒過");
  assert(weekdayEnd("2026-12-25").maybe, "平日也可能是國定假日，剛過先請他確認");
  assert(weekdayEnd("2027-01-07").maybe && weekdayEnd("2027-01-08").passed, "14 天以後才說可能過了");
  assert(due("2027-01-01", "").future);
  assert.equal(due("", ""), null);
  press("go", "penalty"); press("step", 4);
  assert(/不用等紙本/.test(node.innerHTML) && /性別事件和霸凌有另外的期限/.test(node.innerHTML));
  const out = { innerHTML: "" };
  node.querySelector = (q) => (q === "#coachDue" ? out : null);
  const realNow = Date.now;
  Date.now = () => Date.parse("2026-12-24T04:00:00Z");
  listeners.input({ target: { id: "coachReceived", value: "2026-12-18" } });
  assert(/1 月 17 日/.test(out.innerHTML));
  listeners.input({ target: { id: "coachKnown", value: "2026-12-10" } });
  assert(/1 月 9 日/.test(out.innerHTML) && /這是估算，不是保證/.test(out.innerHTML) && /收件日期/.test(out.innerHTML) && /週末/.test(out.innerHTML));
  Date.now = () => Date.parse("2027-01-11T01:00:00Z");
  listeners.input({ target: { id: "coachKnown", value: "2026-12-10" } });
  assert(/可能還來得及/.test(out.innerHTML) && /今天就帶著申訴書去輔導室/.test(out.innerHTML) && /星期一「上午」/.test(out.innerHTML) && !/已經過了/.test(out.innerHTML), "週一早上去看，不能說過期");
  Date.now = () => Date.parse("2027-01-12T01:00:00Z");
  listeners.input({ target: { id: "coachKnown", value: "2026-12-10" } });
  assert(/可能還來得及/.test(out.innerHTML) && /沒有算國定假日/.test(out.innerHTML) && !/星期一一早/.test(out.innerHTML), "週二了，不能再叫他星期一送");
  Date.now = () => Date.parse("2027-01-10T01:00:00Z");
  listeners.input({ target: { id: "coachKnown", value: "2026-12-10" } });
  assert(/下一個上班日一早就帶著申訴書/.test(out.innerHTML), "週日學校沒開");
  Date.now = () => Date.parse("2026-12-25T01:00:00Z");
  listeners.input({ target: { id: "coachReceived", value: "" } });
  listeners.input({ target: { id: "coachKnown", value: "2026-11-24" } });
  assert(/可能還來得及/.test(out.innerHTML) && /沒有算國定假日/.test(out.innerHTML) && !/那天是週末/.test(out.innerHTML) && !/星期六/.test(out.innerHTML));
  Date.now = () => Date.parse("2026-12-24T04:00:00Z");
  listeners.input({ target: { id: "coachKnown", value: "2026-11-01" } });
  assert(/問輔導室/.test(out.innerHTML) && !/最晚/.test(out.innerHTML), "過期不給日期，叫他馬上去問");
  Date.now = realNow;
  /* 表格和交件處：指到輔導室官網，交給輔導組長；每一處的期限說法都一樣。 */
  const appealTexts = JSON.stringify(Content.appeal), all = read("rule-coach-content.js").replace(/\/\*[\s\S]*?\*\//g, "");
  assert(appealTexts.includes("https://www.cysh.cy.edu.tw/p/412-1008-1760.php") && /輔導組長/.test(appealTexts) && /不要等紙本/.test(appealTexts));
  assert(!/沒有固定的申訴書表格/.test(all) && !/收到(?:通知書)?的隔天起(?:，還有)? 30 天/.test(all), "不能只寫收到通知書才開始算");
  const deck = JSON.parse(read("data/qa-intents/cysh.json")), card = deck.intents.find((x) => x.id === "disc_appeal");
  assert(/收到或知道處分的隔天起 30 天內/.test(card.conditions.join("")) && /輔導組長/.test(card.conditions.join("")) && !/申訴期限/.test(card.not_covered.join("")));
  assert(card.fact_refs.every((id) => deck.facts.some((f) => f.id === id)));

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
  press("step", 1); assert(!/data-coach="reason"[^>]*aria-pressed="true"/.test(node.innerHTML), "勾過的理由也清掉");
  press("step", 4); press("go", "help"); listeners.click({ target: { closest: () => ({ dataset: { coach: "close", value: "ask" } }) } });
  assert.deepEqual(closed, [false, true]);

  /* 哪些問題下面有按鈕。 */
  const yes = { helmet: ["沒戴安全帽被老師抓到怎麼辦", "騎腳踏車要戴安全帽嗎"], penalty: ["被記警告覺得不公平可以申訴嗎", "被記小過怎麼辦", "老師亂記我警告", "對處分不服要找誰", "上課用手機會被記過嗎", "被叫去生輔組怎麼辦"], grade: ["老師把分數算錯了要找誰", "成績單上的分數和考卷加起來不對", "成績更正要準備什麼"] };
  for (const [id, list] of Object.entries(yes)) for (const q of list) assert.equal(Coach.match(q, {}), id, q);
  const no = ["請假要怎麼請", "第二次段考是哪幾天", "安全帽不見了", "警告可以銷過嗎", "對霸凌調查結果不服要怎麼申訴", "老師性騷擾我還亂記我警告", "學測成績複查", "被同學威脅說要讓我被記過", "分數不夠會留級嗎", "打架會被記過嗎", ""];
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
  assert(!/律師|保證不罰|一定不會被罰/.test(text.replace(/\/\*[\s\S]*?\*\//g, "")) && !/—|–/.test(text));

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
