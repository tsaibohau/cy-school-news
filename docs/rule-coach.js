/* 校規軍師：學生可能被處分時，幫他一級一級爭取：不處分 → 最輕 → 補救 → 申訴。住在「問校務」裡面，不是新的分頁。
   這個檔只有畫面和「哪些問題下面要放按鈕」；內容在 rule-coach-content.js，第一次打開才下載。
   不用生成式 AI，也沒有打字問問題的地方。學生選的、填的只留在記憶體，不存、不送出，登出就清掉。 */
(function (root, factory) {
  if (typeof module === "object" && module.exports) module.exports = factory(root);
  else root.CyNewsRuleCoach = factory(root);
})(typeof self !== "undefined" ? self : this, function (root) {
  "use strict";
  const CONTENT_SRC = "rule-coach-content.js?v=1";
  const STYLE_SRC = "rule-coach.css?v=1";
  const STEPS = ["想清楚", "看規定", "怎麼說", "練一練", "找誰"];
  const DEFENCE_STEPS = ["想清楚", "找理由", "怎麼說", "練一練", "找誰"];
  const APPEAL_LAW = "https://law.moj.gov.tw/LawClass/LawAll.aspx?pcode=H0000135";

  /* ── 哪些問題的回答下面要放「怎麼跟老師說」 ──
     求助、霸凌、性平、受傷的問題一律不放：那些事不該教學生自己去談。 */
  const NEVER = /霸凌|欺負|排擠|騷擾|性侵|性平|猥褻|偷拍|體罰|威脅|勒索|打我|打人|打架|鬥毆|摸我|自殺|自殘|想死|受傷|毒品/;
  const TOPICS = [
    { id: "helmet", test: (q) => /安全帽/.test(q) && !/買|遺失|不見|弄丟|掉了|被偷|撿到/.test(q) },
    {
      id: "penalty",
      test: (q) =>
        !/銷過/.test(q) &&
        (/被記(?:警告|小過|大過|過)|(?:亂|誤)記|被叫去(?:生輔組|學務處|教官室)|減輕處分|不要被記/.test(q) ||
          (/處分|懲處|獎懲|警告|小過|大過|記過/.test(q) && /申訴|不服|不公平|冤枉|不是我|太重|不合理/.test(q))),
    },
    {
      id: "grade",
      test: (q) =>
        /成績|分數|考卷/.test(q) &&
        !/學測|分科|統測|會考|英聽|模擬考|比賽|競賽/.test(q) &&
        /算錯|登錯|登記錯|打錯|改錯|加錯|有錯|少算|少給|不對|更正|複查|扣分|被扣/.test(q),
    },
  ];
  function match(question, result) {
    const q = String(question || "").replace(/\s+/g, "");
    if (!q || NEVER.test(q) || (result && result.crisis)) return "";
    const topic = TOPICS.find((row) => row.test(q));
    return topic ? topic.id : "";
  }

  /* ── 狀態 ── */
  let C = null; // 內容
  let host = null;
  let onClose = null;
  let opener = null;
  let bound = null;
  let loading = null;
  let state = fresh();
  function fresh() {
    return { view: "list", step: 0, level: 1, branch: {}, picked: {}, tone: "f", medium: "talk", place: {}, choice: {}, paper: 78, system: 68, known: "", received: "", turn: 0, log: [], wrong: [] };
  }

  const esc = (s) => String(s).replace(/[&<>"']/g, (c) => "&#" + c.charCodeAt(0) + ";");
  const icon = (path) => `<svg class="i" viewBox="0 0 24 24" aria-hidden="true">${path}</svg>`;
  const ICON = {
    next: icon('<path d="M9 5l7 7-7 7"/>'),
    back: icon('<path d="M15 5l-7 7 7 7"/>'),
    care: icon('<path d="M12 20s-7.500-4.600-7.500-10A4.200 4.200 0 0 1 12 7.300 4.200 4.200 0 0 1 19.500 10c0 5.400-7.500 10-7.500 10z"/>'),
    helmet: icon('<path d="M3.500 15a8.500 8.500 0 0 1 17 0v2h-17z"/><path d="M12 6.500V17M20.500 15H12"/>'),
    penalty: icon('<path d="M6 3.500h8l4 4v13H6z"/><path d="M9 12h6M9 16h4"/>'),
    grade: icon('<path d="M5 19l1-4L16.500 4.500l3 3L9 18z"/>'),
  };
  const act = (name, value) => `data-coach="${name}" data-value="${esc(value === undefined ? "" : value)}"`;
  const source = (text, url) => `<span class="coach-src">出處：${url ? `<a href="${esc(url)}" target="_blank" rel="noopener noreferrer">${text}</a>` : text}</span>`;
  const points = (rows) => `<ul class="coach-points">${rows.map((r) => (Array.isArray(r) ? `<li>${r[0]}${source(r[1], r[2])}</li>` : `<li>${r}</li>`)).join("")}</ul>`;
  const segment = (name, options, current) =>
    `<div class="coach-seg" role="group">${options.map(([k, label]) => `<button type="button" ${act(name, k)} aria-pressed="${k === current}">${label}</button>`).join("")}</div>`;
  const speech = (rows) => rows.map(([label, text]) => `<p>${label ? `<small>${label}</small>` : ""}${esc(text)}</p>`).join("");
  const people = (rows) => `<ol class="coach-who">${rows.map(([name, text], n) => `<li><b>${n + 1}</b><div><strong>${name}</strong><span>${text}</span></div></li>`).join("")}</ol>`;
  const teacherSays = (line, reply, note) =>
    `<h3 class="coach-gap">老師說「${line}」</h3><p class="coach-teacher is-wide">「${reply}」</p><p class="coach-note">${note}</p>`;

  /* ── 從內容算出這個學生要看的那一份 ── */
  const scenario = () => C.scenarios[state.view];
  const branch = () => state.branch[state.view] || "a";
  function values(s) {
    const v = { x: Number(state.paper) || 0, y: Number(state.system) || 0, m: state.medium };
    s.choices.forEach((c) => (v[c.k] = state.choice[c.k] || c.o[0]));
    if (v.車) v.名 = C.unsure(v) ? "電動車" : v.車;
    return v;
  }
  /* 辯護：這個學生有哪幾級、每一級有哪些理由、他勾了哪些。 */
  const levels = (s) => Object.keys(s.goals(branch())).map(Number);
  const level = (s) => (levels(s).indexOf(state.level) !== -1 ? state.level : 1);
  const nextLevel = (s) => levels(s).find((n) => n > level(s));
  const reasons = (s) => s.reasons(branch(), values(s));
  const isPicked = (r) => !!(state.picked[state.view] || {})[r.id];
  const chosen = (s, n) => reasons(s).filter((r) => isPicked(r) && (!n || r.level === n));
  /* 練習的場地。不是第一次的人用 .c；沒有另外寫的場地就用原本那一份。 */
  function currentPlace(s) {
    if (!s.places || s.placesFor.indexOf(branch()) === -1) return "";
    return s.places[state.place[state.view]] ? state.place[state.view] : Object.keys(s.places)[0];
  }
  function placeStory(s) {
    const key = currentPlace(s), place = key && s[s.places[key][1]];
    return place ? place[branch()] || place : null;
  }
  /* 腳踏車、電動輔助自行車不太套得上警告那一條，要請教的話不一樣。 */
  function askWhichRule(s) {
    return `想請問警告是照哪一條？我看手冊把沒戴安全帽列在週末輔導，我騎的是${values(s).車}。可以請老師考慮用週末輔導處理${branch() === "c" ? "" : "，或先口頭提醒"}嗎？`;
  }
  function practice(s) {
    const place = placeStory(s);
    if (!place) return (s.practiceFor || {})[branch()] || s.practice;
    return place.play.map((turn) => {
      if (turn[1] !== "我打算記你警告。" || !C.bike(values(s))) return turn;
      const good = ["我是真的想改，不想再讓大家擔心。" + askWhichRule(s), 1, "情在前，條文在後，而且像在請教。最後由學校認定，但是該問的你都問到了！"];
      return [turn[0], turn[1], [good].concat(turn[2].slice(1)), turn[3]];
    });
  }
  function script(s) {
    const n = s.reasons ? level(s) : 0;
    if (n === 4) return C.appealText({ b: branch(), notMine: s.notMine, denial: s.denial, reasons: chosen(s), thing: s.appealThing(values(s)) }).map((text) => ["", text]);
    const rows = (n ? s.speech({ level: n, b: branch(), v: values(s), tone: state.tone, reasons: chosen(s, n) }) : s.say[branch()][state.tone](values(s))).map((row) => row.slice());
    if (state.medium === "talk") rows[0][1] = "老師，" + rows[0][1];
    else rows.unshift(["先說你是誰", "老師好，我是＿年＿班＿＿＿。"]);
    return rows;
  }
  function correction(s) {
    const v = values(s), b = branch();
    return [
      ["先更正", "老師，那天我很緊張，話沒有講清楚。安全帽我有帶，是我沒有戴上，這是我的錯。"],
      ["補上沒答的", "您問以前有沒有戴，我那時候也沒有好好回答。" + s.correct[b]],
      ["說出真的感受", C.feel[v.情]],
      ["我的請求", (b === "c" ? "我現在換了做法：" + v.換 + "。" : "") + "可以請老師再給我一次機會嗎？"],
    ];
  }
  /* 申訴期限的估算：法律寫「收受或知悉」的隔天起 30 天，所以兩個日子取早的那一個，不等紙本。
     只用日期算，不受時區影響。today 是台北的今天，測試可以換。 */
  const toDay = (text) => {
    const m = /^(\d{4})-(\d\d)-(\d\d)$/.exec(text || "");
    return m ? Date.UTC(+m[1], +m[2] - 1, +m[3]) : NaN;
  };
  const dayName = (time) => {
    const d = new Date(time);
    return `${d.getUTCMonth() + 1} 月 ${d.getUTCDate()} 日（${"日一二三四五六"[d.getUTCDay()]}）`;
  };
  function deadline(known, received, today) {
    const days = [toDay(known), toDay(received)].filter((t) => !isNaN(t));
    if (!days.length) return null;
    const start = Math.min.apply(null, days), last = start + 30 * 86400000, now = toDay(today);
    const weekday = new Date(last).getUTCDay(), weekend = weekday === 0 || weekday === 6, late = (now - last) / 86400000;
    /* 第 30 天碰到放假，期限可能往後延，所以剛過的時候不能說過期。國定假日和連假不在這裡算；
       最長的連假也在 14 天以內，14 天內都先請他去確認。週末那天學校沒開，也算「可能還來得及」。 */
    const maybe = late <= 14 && (late > 0 || (late === 0 && weekend));
    return { text: dayName(last), start: dayName(start), weekend, saturday: weekday === 6, justWeekend: weekend && late <= (weekday === 6 ? 2 : 1), future: start > now, maybe, passed: late > 0 && !maybe, schoolClosed: [0, 6].includes(new Date(now).getUTCDay()) };
  }
  const taipeiToday = () => new Date(Date.now() + 8 * 3600000).toISOString().slice(0, 10);
  function deadlineHtml() {
    const d = deadline(state.known, state.received, taipeiToday());
    if (!d) return `<p class="coach-note">填一個就可以算。兩個都有，會用早的那一天。</p>`;
    if (d.future) return `<p class="coach-note">你選的日子還沒到，請再看一次。</p>`;
    const exception = `如果是天災這類不是你造成的原因，規定有例外：原因結束後 20 天內，拿證明用書面申請。${source("《學生申訴實施要點》第19條")}`;
    /* 兩份官方文字對星期六的寫法不同，照早的那個提醒。 */
    const holiday = d.saturday
      ? "申訴手冊寫可以在下一個上班日下班前送，但是《行政程序法》第48條寫星期六只延到星期一「上午」。照早的那個，星期一一早就送。"
      : "申訴手冊寫最後一天是假日，可以在下一個上班日下班前送。";
    const guide = source("《113學生申訴手冊》常見問題", C.APPEAL_GUIDE);
    const holidaySource = guide + (d.saturday ? source("《行政程序法》第48條", C.PROCEDURE_LAW) : "");
    if (d.maybe) return `<p class="coach-due">第 30 天是 ${d.text}<b>可能還來得及</b>${d.schoolClosed ? "下一個上班日一早" : "今天"}就帶著申訴書去輔導室確認、直接交。${d.justWeekend ? `那天是週末。${holiday}${holidaySource}` : `如果剛好碰到國定假日或連假，期限可能往後延。申訴手冊寫最後一天是假日，可以在下一個上班日下班前送。這裡沒有算國定假日，要請輔導室確認。${guide}`}真的過了，也不要自己放棄。${exception}</p>`;
    if (d.passed) return `<p class="coach-due">照這樣算，30 天可能已經過了<b>今天就去問輔導室</b>不要自己放棄。${exception}</p>`;
    return `<p class="coach-due">估算：最晚要讓學校收到的日子<b>${d.text}</b>從${d.start}的隔天開始算 30 天，假日也算進去。${d.weekend ? `最後一天剛好是週末。${holiday}不要賭，提早交。` : ""}這是估算，不是保證。請早一個星期交，並請學校告訴你收件日期。${d.weekend ? holidaySource : ""}</p>`;
  }

  /* ── 畫面 ── */
  const helpRow = (title, small) =>
    `<button class="coach-row is-help" type="button" ${act("go", "help")}>${ICON.care}<span><strong>${title}</strong><small>${small}</small></span>${ICON.next}</button>`;
  const backTo = (view, label) => `<button class="coach-back" type="button" ${act("go", view)}>${ICON.back}${label}</button>`;
  function listView() {
    const rows = Object.keys(C.scenarios).map((id) => {
      const s = C.scenarios[id];
      return `<button class="coach-row" type="button" ${act("go", id)}>${ICON[id]}<span><strong>${s.title}</strong><small>${s.small}</small></span>${ICON.next}</button>`;
    });
    return `<button class="coach-back" type="button" ${act("close")}>${ICON.back}回問校務</button><h2>校規軍師</h2>
      <p class="coach-sub">可能被處分？我幫你一級一級爭取：先爭取不處分，不行就爭取最輕，再不行還有補救和申訴。說真話，也不用吃虧。</p>
      <div class="coach-list">${rows.join("")}${helpRow("被欺負、被亂碰、受傷，或很難過", "這些事不用自己去談，直接找人幫忙")}</div>
      <p class="coach-note">你選的和填的只留在這個畫面，不會送出去，也不會存起來。我教的是說話方法，不能保證結果，也不能代替律師。真的碰到法律糾紛，請找家長、學校或法律扶助基金會。這裡不是學校的官方網站。</p>`;
  }
  function helpView() {
    return `${backTo("list", "選別的情況")}<h2>這件事，不用你自己去談</h2><p class="coach-sub">不是你的錯。找一個大人幫你，現在就可以。</p>
      ${C.help.map(([title, rows]) => `<h3 class="coach-gap">${title}</h3>${points(rows)}`).join("")}
      <button class="coach-btn" type="button" ${act("close", "ask")}>回問校務，把事情打給我看</button>`;
  }
  function seriousView() {
    return `${backTo("penalty", "選別的事")}<h2>這種事，我不幫你找理由</h2><p class="coach-sub">有人受傷或受害，先把人顧好。但是你該有的程序，一樣都有。</p>
      ${points(C.serious)}${helpRow("其實你是受害的人？", "被欺負、被亂碰、受傷，或很難過")}`;
  }
  /* 四級的梯子：現在在爭取哪一級，一眼就看得到。 */
  function ladder(s, pressable) {
    const goals = s.goals(branch()), now = level(s);
    const rungs = levels(s).map((n, i) => {
      const text = `<b>${i + 1}</b><span><strong>${C.levels[n]}</strong><small>${goals[n]}</small></span>`;
      return pressable ? `<button type="button" class="coach-rung" ${act("level", n)} aria-pressed="${n === now}">${text}</button>` : `<div class="coach-rung">${text}</div>`;
    });
    return `<div class="coach-ladder"${pressable ? ' role="group" aria-label="現在爭取哪一級"' : ""}>${rungs.join("")}</div>`;
  }
  function reasonList(s, n) {
    return reasons(s)
      .filter((r) => r.level === n)
      .map(
        (r) =>
          `<button class="coach-pick is-check" type="button" ${act("reason", r.id)} aria-pressed="${isPicked(r)}"><i></i><span>${r.label}</span></button><div class="coach-why">${source(r.src[0], r.src[1])}${r.note ? `<p class="coach-note">${r.note}</p>` : ""}</div>`
      )
      .join("");
  }
  function matterPicker(s) {
    const c = s.choices.find((row) => row.k === "事");
    return c ? `<h3>${c.l}？</h3>${choiceChips(c, values(s))}<div class="coach-vehicle"></div>` : "";
  }
  function vehiclePicker(s) {
    const c = s.choices.find((row) => row.k === "車");
    if (!c) return "";
    const v = values(s);
    return `<h3>你騎什麼？</h3>${choiceChips(c, v)}<div class="coach-vehicle">${points(C.vehicles[v.車])}</div>`;
  }
  const choiceChips = (c, v) =>
    `<div class="coach-chips">${c.o.map((o) => `<button type="button" ${act("choice-" + c.k, o)} aria-pressed="${v[c.k] === o}">${o}</button>`).join("")}</div>`;
  const STEP_VIEWS = [thinkStep, rulesStep, sayStep, practiceStep, whoStep];
  function thinkStep(s, b) {
    const options = Object.keys(s.branches).map(
      (k) => `<button class="coach-pick" type="button" ${act("branch", k)} aria-pressed="${k === b}"><i></i><span>${s.branches[k]}</span></button>`
    );
    const defence = s.reasons ? `<h3 class="coach-gap">我們要爭取什麼</h3>${ladder(s, false)}<h3 class="coach-gap">被問話時，先記住這三句</h3>${points(C.shield)}` : "";
    return `${vehiclePicker(s)}${matterPicker(s)}<h3>哪一個比較像你？</h3>${options.join("")}${defence}<h3 class="coach-gap">開口以前</h3>${points(s.before[b])}`;
  }
  function rulesStep(s, b) {
    const v = values(s);
    /* 腳踏車沒有罰單的問題，「警察能不能只勸導」就不用列。 */
    const missing = ((s.notFoundFor || {})[b] || []).concat(s.notFound.filter((t) => !(/警察/.test(t) && C.bike(v))));
    const goals = s.reasons ? s.goals(b) : {};
    const pick = s.reasons
      ? `<h3>你有沒有這些理由？</h3><p class="coach-sub">像法院會看動機和事後的態度一樣，學校決定輕重也要看。只勾真的有的，下一步幫你變成一段話。</p>
         <h3 class="coach-gap">第 1 級：${C.levels[1]}</h3><p class="coach-sub">${goals[1]}</p>${reasonList(s, 1)}
         ${goals[2] ? `<h3 class="coach-gap">第 2 級：${C.levels[2]}</h3><p class="coach-sub">${goals[2]}</p>${reasonList(s, 2)}` : `<p class="coach-note">你沒有做，就不用求輕一點。直接守住「不處分」，真的被處理了就走申訴。</p>`}`
      : "";
    return `${pick}<span class="coach-kind">規定寫的</span>${points(s.rules)}
      <span class="coach-kind is-warn">要小心</span>${points(s.warnFor ? s.warnFor(b, v) : s.warn)}
      ${missing.length ? `<span class="coach-kind is-none">我沒有找到</span>${points(missing)}` : ""}
      <p class="coach-note">手冊用的是 115 學年度學生手冊。這裡是用白話改寫，正式的字以原文為準。</p>`;
  }
  function sayStep(s, b) {
    const v = values(s), n = s.reasons ? level(s) : 0, form = n === 4, plain = n >= 3;
    const choices = plain ? [] : s.choices.filter((c) => !/車|事/.test(c.k) && (!c.in || c.in === b) && (b !== "b" || !/做|情/.test(c.k)));
    const picked = n && !plain ? chosen(s, n) : [];
    /* 老師的反駁：先是這一級一定會遇到的，再來是他勾的理由會被問的。 */
    const back = !n || form ? [] : n === 3 ? C.remedyBack : s.back(n, b, v).concat(picked.filter((r) => r.back).map((r) => r.back), n === 1 ? C.anyBack : []);
    const next = n && nextLevel(s);
    const hint = !n || plain ? "" : !picked.length
      ? `<p class="coach-note">這一級你還沒有勾理由。有的話，回「找理由」勾起來，這段話會更有力。沒有也不要編。</p>`
      : picked.length > 2 ? `<p class="coach-note">一次最多說兩個理由，說太多會變弱。你還有 ${picked.length - 2} 個，留著老師反駁的時候用：${picked.slice(2).map((r) => r.label).join("、")}。</p>` : "";
    return `${n ? `<h3>現在爭取哪一級？</h3>${ladder(s, true)}` : ""}<span class="coach-kind is-say">軍師建議的說法，不是規定</span>
      ${state.view === "helmet" && b !== "b" && !plain ? "<p>先說真的感受，再說理由和你怎麼改。「得」是可以斟酌這一句先收著，等老師說「規定就是這樣」再拿出來。</p>" : ""}
      ${form ? "" : `<p class="coach-label">口氣</p>${segment("tone", [["f", "有禮貌但不吃虧"], ["s", "好好拜託"]], state.tone)}
      <p class="coach-label">用在哪裡</p>${segment("medium", [["talk", "當面說"], ["msg", "傳訊息"]], state.medium)}`}
      <div class="coach-say" id="coachSay">${speech(script(s))}</div>${hint}
      ${choices.map((c) => `<p class="coach-label">${c.l}</p>${choiceChips(c, v)}`).join("")}
      ${s.askScores && b === "a" ? `<div class="coach-numbers"><label>考卷加起來<input id="coachPaper" type="number" inputmode="numeric" value="${esc(state.paper)}"></label><label>系統上的分數<input id="coachSystem" type="number" inputmode="numeric" value="${esc(state.system)}"></label></div>` : ""}
      <button class="coach-btn" type="button" ${act("copy")}>複製這段話</button>
      <p class="coach-note" id="coachCopied" role="status">${form ? "這是草稿。正式的請用學校的申訴書表格，填好交給輔導室的輔導組長。姓名、生日、證件號碼、地址和電話，請寫在表格上，不要打進網站。" : "＿ 的地方換成你自己的。沒發生的事不要照抄，感受也要是你真的有的。"}</p>
      ${form ? source("申訴書表格在嘉中輔導室「學生申訴評議委員會」網頁", C.SCHOOL_APPEAL) + source("要寫哪些內容：《學生申訴實施要點》第6條，教育部的辦法也是第6條", APPEAL_LAW) : ""}
      ${back.map((row) => teacherSays(row[0], row[1], row[2] || "")).join("")}
      ${next && !plain ? `<h3 class="coach-gap">這一級談不成？</h3><p class="coach-sub">先不要生氣。退一步，還有下一級可以爭取。</p><button class="coach-btn" type="button" ${act("level", next)}>改成爭取「${C.levels[next]}」</button>` : ""}
      ${plain ? "" : `<h3 class="coach-gap">都談不成，這樣收尾</h3><p class="coach-teacher is-wide">「${s.ifRefused[b]}」</p>
      <h3 class="coach-gap">這些話先不要說</h3>${points(s.avoid[b])}`}`;
  }
  function practiceStep(s, b) {
    const turn = practice(s)[state.turn], place = placeStory(s), here = currentPlace(s);
    const story = (place ? place.story : (s.storyFor || {})[b] || s.story).replace("{車}", values(s).名 || "");
    const done = state.log.map((row) => `<p class="coach-teacher"><small>${row[0]}</small>${row[1]}</p><p class="coach-me">${row[2]}</p><p class="coach-feedback">${row[3]}</p>`).join("");
    const last = state.wrong[state.wrong.length - 1];
    const current = turn
      ? `${turn[3] ? `<p class="coach-kind is-say">正在爭取：${C.levels[turn[3]]}</p>` : ""}<p class="coach-teacher" id="coachNow"><small>${turn[0]}</small>${turn[1]}</p>
         ${state.wrong.length ? `<p class="coach-feedback is-no" role="status">${turn[2][last][2]} 再選一次。</p>` : ""}
         <p class="coach-label">你會怎麼說？</p>
         ${turn[2].map((o, n) => `<button class="coach-option" type="button" ${act("answer", n)}${state.wrong.indexOf(n) !== -1 ? " disabled" : ""}>${o[0]}</button>`).join("")}`
      : `<div class="coach-done" id="coachNow"><b>練完了！</b>${s.praise}</div><button class="coach-btn" type="button" ${act("again")}>再練一次</button>`;
    return `${here ? segment("place", Object.keys(s.places).map((k) => [k, s.places[k][0]]), here) : ""}
      <p class="coach-story"><b>練習的故事：</b>${story}</p>${done}${current}
      <p class="coach-note">對話是事先寫好的，不是 AI 現場編的。真的老師可能會說別的話。</p>`;
  }
  function whoStep(s, b) {
    const v = values(s);
    let meeting = "";
    if (s.prepare && b !== "b") {
      const repeat = b === "c" ? "不是第一次，「一時疏忽」比較難說服老師，重點要放在你換了什麼做法。" + (C.bike(v) ? "" : (C.unsure(v) ? "如果算微型電動二輪車，" : "") + "經過勸導還是不改，可以記小過。") : "";
      meeting = `<h3 class="coach-gap">老師說「下星期一到生輔組」？這樣準備</h3>${people(s.prepare)}
        ${source("《學生獎懲規定》第九、二十點，《學生週末生活輔導實施要點》貳、參之五")}
        <p class="coach-note">第九點寫的是「視情況」給你說明的機會，不是每次一定有。所以輪到你說的時候，要好好用。${repeat}</p>
        <h3 class="coach-gap">當下慌了、話講錯了？這樣補</h3><p class="coach-sub">慌張很正常。約談一開始就自己更正，比等老師問好。</p>
        ${points(s.correct.holes)}<div class="coach-say">${speech(correction(s))}</div>
        <p class="coach-note">${b === "c" ? s.correct.nc : s.correct.na}</p>
        <button class="coach-btn" type="button" ${act("meeting")}>練一次約談</button>`;
    }
    const due = s.deadlineCalculator
      ? `<p class="coach-sub">幫你估算申訴的最後一天。還沒拿到通知書也可以算，不用等紙本。</p>
         <div class="coach-dates"><label>哪一天知道的（老師口頭說的也先算）<input id="coachKnown" type="date" value="${esc(state.known)}"></label><label>哪一天收到通知書（還沒收到就空著）<input id="coachReceived" type="date" value="${esc(state.received)}"></label></div>
         <div id="coachDue" role="status">${deadlineHtml()}</div>
         ${source("《高級中等教育法》第54條、《學生申訴實施要點》第5條", C.SCHOOL_APPEAL)}
         <p class="coach-note">性別事件和霸凌有另外的期限，不能用這個算。不確定從哪一天開始，今天就問輔導室：05-2762613，分機 243。</p>`
      : points([s.deadline]);
    const later = s.reasons
      ? `${levels(s).indexOf(3) !== -1 ? `<h3 class="coach-gap">第 3 級：真的被記了，怎麼補救</h3>${points(C.remedy)}<button class="coach-btn" type="button" ${act("say", 3)}>看怎麼跟老師說要銷過</button>` : ""}
         <h3 class="coach-gap">書面申訴，你有這些權利</h3>${points(C.appeal)}<button class="coach-btn" type="button" ${act("say", 4)}>用我的理由寫申訴書</button>`
      : `<h3 class="coach-gap">還可以這樣</h3>${points([s.also])}`;
    return `<h3>照這個順序找人</h3>${people(s.who)}${meeting}
      <h3 class="coach-gap">什麼時候以前</h3>${due}${later}
      ${helpRow("其實更嚴重？", "有人欺負你、亂碰你，或你很難過")}`;
  }
  function scenarioView() {
    const s = scenario(), i = state.step, names = s.reasons ? DEFENCE_STEPS : STEPS;
    const steps = names.map((name, n) => `<button type="button" ${act("step", n)} class="${n < i ? "is-past" : ""}"${n === i ? ' aria-current="step"' : ""}>${name}</button>`);
    return `${backTo("list", "選別的情況")}<h2>${s.title}</h2><div class="coach-steps" role="group" aria-label="五個步驟">${steps.join("")}</div>
      ${STEP_VIEWS[i](s, branch())}
      ${i < 4 ? `<button class="coach-btn is-primary" type="button" ${act("step", i + 1)}>下一步：${names[i + 1]}</button>` : `<button class="coach-btn is-primary" type="button" ${act("go", "list")}>看別的情況</button>`}`;
  }
  function draw() {
    if (host && C) host.innerHTML = state.view === "list" ? listView() : state.view === "help" ? helpView() : state.view === "serious" ? seriousView() : scenarioView();
  }

  /* ── 操作 ── */
  const top = () => { try { root.scrollTo(0, 0); } catch (_) {} };
  function focusTitle() {
    const title = host && host.querySelector("h2");
    if (title) { title.tabIndex = -1; title.focus({ preventScroll: true }); }
  }
  function restartPractice() { state.turn = 0; state.log = []; state.wrong = []; }
  function show(view, step) {
    if (view !== state.view || !step) restartPractice();
    if (view !== state.view) state.level = 1;
    state.view = view === "help" || view === "serious" || C.scenarios[view] ? view : "list";
    state.step = step || 0;
    draw(); top(); focusTitle();
  }
  /* 重畫以後把焦點放回剛剛按的那一顆，鍵盤和報讀才不會跳掉。 */
  function redrawKeeping(name, value) {
    draw();
    const again = Array.prototype.find.call(host.querySelectorAll('[data-coach="' + name + '"]'), (node) => node.dataset.value === value);
    if (again) again.focus({ preventScroll: true });
  }
  function answer(index) {
    const turn = practice(scenario())[state.turn], option = turn && turn[2][index];
    if (!option) return;
    if (!option[1]) { state.wrong.push(index); draw(); return; }
    state.log.push([turn[0], turn[1], option[0], option[2]]);
    state.turn += 1; state.wrong = [];
    draw();
    const now = host.querySelector("#coachNow");
    if (now && now.scrollIntoView) now.scrollIntoView({ block: "center" });
  }
  function copy() {
    const text = script(scenario()).map((row) => row[1]).join(state.medium === "talk" && !(scenario().reasons && level(scenario()) === 4) ? "" : "\n"), note = host.querySelector("#coachCopied");
    const clipboard = root.navigator && root.navigator.clipboard;
    (clipboard ? clipboard.writeText(text) : Promise.reject(new Error("NO_CLIPBOARD"))).then(
      () => { note.textContent = "複製好了，貼上以後記得改成你自己的情況。"; },
      () => { note.textContent = "這裡不能自動複製，請按住上面的字自己選。"; }
    );
  }
  function click(event) {
    const button = event.target.closest && event.target.closest("[data-coach]");
    if (!button || !C) return;
    const name = button.dataset.coach, value = button.dataset.value;
    if (name === "close") return close(value === "ask");
    if (name === "go") return show(value);
    if (name === "step") return show(state.view, Number(value));
    if (name === "meeting") { state.place[state.view] = "meet"; restartPractice(); return show(state.view, 3); }
    if (name === "say") { state.level = Number(value); return show(state.view, 2); }
    if (name === "choice-事" && value === C.SERIOUS) return show("serious");
    if (name === "answer") return answer(Number(value));
    if (name === "again") { restartPractice(); draw(); top(); return; }
    if (name === "copy") return copy();
    if (name === "branch") { state.branch[state.view] = value; restartPractice(); }
    else if (name === "tone") state.tone = value;
    else if (name === "medium") state.medium = value;
    else if (name === "place") { state.place[state.view] = value; restartPractice(); }
    else if (name === "level") { state.level = Number(value); draw(); top(); return; }
    else if (name === "reason") {
      const picked = state.picked[state.view] || (state.picked[state.view] = {});
      picked[value] = !picked[value];
    }
    else if (name.indexOf("choice-") === 0) {
      state.choice[name.slice(7)] = value;
      /* 還不知道是哪一種車，就先不要教他騎走。 */
      if (/不確定/.test(value) && !state.choice.做) state.choice.做 = "先用牽的";
      if (name === "choice-車") restartPractice();
    }
    redrawKeeping(name, value);
  }
  function input(event) {
    const id = event.target.id;
    if (id === "coachKnown" || id === "coachReceived") { state[id === "coachKnown" ? "known" : "received"] = event.target.value; host.querySelector("#coachDue").innerHTML = deadlineHtml(); return; }
    if (id === "coachPaper") state.paper = event.target.value;
    else if (id === "coachSystem") state.system = event.target.value;
    else return;
    host.querySelector("#coachSay").innerHTML = speech(script(scenario()));
  }

  /* ── 打開、關掉 ── */
  function load(doc) {
    if (C) return Promise.resolve();
    if (root.CyNewsRuleCoachContent) { C = root.CyNewsRuleCoachContent; return Promise.resolve(); }
    if (loading) return loading;
    const wait = (node, attach) => new Promise((resolve, reject) => { node.onload = resolve; node.onerror = () => reject(new Error("LOAD")); attach(node); });
    const style = Object.assign(doc.createElement("link"), { rel: "stylesheet", href: STYLE_SRC });
    const script = Object.assign(doc.createElement("script"), { src: CONTENT_SRC });
    const add = (node) => doc.head.appendChild(node);
    loading = Promise.all([wait(style, add), wait(script, add)]).then(
      () => { C = root.CyNewsRuleCoachContent; loading = null; if (!C) throw new Error("LOAD"); },
      (error) => { loading = null; [style, script].forEach((node) => node.parentNode && node.parentNode.removeChild(node)); throw error; }
    );
    return loading;
  }
  /* node：放畫面的盒子。topic：直接打開哪個情況，空的就是選單。closed(想打字問)：關掉後由 app.js 換回對話。 */
  function open(node, topic, closed) {
    const doc = node.ownerDocument;
    opener = doc.activeElement;
    return load(doc).then(() => {
      host = node; onClose = closed || null;
      if (bound !== node) { node.addEventListener("click", click); node.addEventListener("input", input); bound = node; }
      node.hidden = false;
      show(topic || "list");
    });
  }
  function close(wantsToType) {
    if (!host || host.hidden) return;
    host.hidden = true; host.innerHTML = "";
    if (onClose) onClose(!!wantsToType);
    if (!wantsToType && opener && opener.isConnected && opener.focus) opener.focus({ preventScroll: true });
  }
  function reset() { state = fresh(); close(false); }
  const isOpen = () => !!host && !host.hidden;

  return { match, open, close, reset, isOpen, deadline, CONTENT_SRC, STYLE_SRC, _use: (content) => { C = content; } };
});
