/* 「今天」頁：把課表、行事曆、期限、公告排成畫面。純函式，不連網路、不存東西。
   開站時 session-shell.js 用上次存下來的內容先畫一次，資料到了 app.js 再用同一組函式重畫，
   所以前後長得一樣，不會跳。 */
(function (root, factory) {
  var api = factory();
  if (typeof module !== "undefined" && module.exports) module.exports = api;
  root.CyNewsTodayView = api;
})(typeof window !== "undefined" ? window : globalThis, function () {
  "use strict";
  var DATE = /^\d{4}-\d{2}-\d{2}$/;
  var WEEK = ["日", "一", "二", "三", "四", "五", "六"];
  var GRADES = ["", "高一", "高二", "高三"];

  function esc(s) {
    return String(s == null ? "" : s).replace(/[&<>"']/g, function (c) {
      return { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c];
    });
  }
  function safeUrl(value) { return /^https?:\/\//i.test(String(value || "")) ? String(value) : ""; }
  function isDay(value) { return DATE.test(String(value || "")); }
  function dayNumber(day) { return Date.parse(day + "T00:00:00Z") / 864e5; }
  function diff(from, to) { return Math.round(dayNumber(to) - dayNumber(from)); }
  function addDays(day, n) { return new Date(Date.parse(day + "T00:00:00Z") + n * 864e5).toISOString().slice(0, 10); }
  function weekdayOf(day) { return WEEK[new Date(day + "T00:00:00Z").getUTCDay()]; }
  function monthDay(day) { return Number(day.slice(5, 7)) + "/" + Number(day.slice(8, 10)); }
  function dateTitle(day) { return Number(day.slice(5, 7)) + " 月 " + Number(day.slice(8, 10)) + " 日 星期" + weekdayOf(day); }
  function whenLabel(today, day) {
    var n = diff(today, day);
    return n < 0 ? "已經過了" : n === 0 ? "今天" : n === 1 ? "明天" : n === 2 ? "後天" : n + " 天後";
  }
  function dueLabel(today, day) {
    var n = diff(today, day);
    return n < 0 ? "過期了" : n === 0 ? "今天截止" : n === 1 ? "明天截止" : monthDay(day) + " 截止";
  }
  /* 台灣時間的今天和現在幾點，跟手機設定的時區無關 */
  function clock(date) {
    var t = new Date((date ? date.getTime() : Date.now()) + 8 * 3600000).toISOString();
    return { day: t.slice(0, 10), time: t.slice(11, 16) };
  }
  function hm(value) {
    var raw = String(value == null ? "" : value).trim();
    return /^\d{4}$/.test(raw) ? raw.slice(0, 2) + ":" + raw.slice(2) : /^\d{2}:\d{2}$/.test(raw) ? raw : "";
  }

  /* ── 行事曆事件的種類：考試、放假、學校活動。只看標題的字，不猜內容 ── */
  function kind(title) {
    title = String(title || "");
    if (/成績|說明會|暫停開放|開放至/.test(title)) return "act";
    if (/放假|補假|停課|停班|春節/.test(title)) return "off";
    if (/段考|期中考|期末考|模擬考|補考|學科能力測驗|分科測驗|聽力測驗|統一入學測驗/.test(title)) return "exam";
    return "act";
  }
  var KIND_LABEL = { exam: "考試", off: "放假", act: "學校活動", due: "公告截止", mine: "我的" };
  function kindLabel(id) { return KIND_LABEL[id] || KIND_LABEL.act; }
  /* 標題有寫年級、又沒有寫到我的年級，就不是我的事 */
  function forGrade(title, grade) {
    var mine = GRADES[Number(grade)] || "", named = String(title || "").match(/高[一二三]/g);
    return !mine || !named || named.indexOf(mine) !== -1;
  }
  function eventStart(ev) { return String(ev && (ev.start_date || ev.date) || "").slice(0, 10); }
  function eventEnd(ev) { var end = String(ev && (ev.end_date || ev.endDate) || "").slice(0, 10); return isDay(end) && end >= eventStart(ev) ? end : eventStart(ev); }
  function eventsOn(events, day, grade) {
    return (events || []).filter(function (ev) { return isDay(eventStart(ev)) && eventStart(ev) <= day && day <= eventEnd(ev) && forGrade(ev.title, grade); });
  }
  /* 給老師和行政的項目不放進學生的「接下來」（行事曆頁還是看得到） */
  var STAFF_ONLY = /成績繳交|教職員|導師知能|IEP|實習老師|校務會議|教學研究會/;
  function upcoming(events, day, grade) {
    return (events || []).filter(function (ev) {
      return isDay(eventStart(ev)) && eventStart(ev) > day && forGrade(ev.title, grade) && !STAFF_ONLY.test(String(ev.title || ""));
    }).sort(function (a, b) { return eventStart(a).localeCompare(eventStart(b)) || String(a.title).localeCompare(String(b.title), "zh-Hant"); });
  }
  function nextExam(events, day, grade) {
    return upcoming(events, day, grade).filter(function (ev) { return kind(ev.title) === "exam"; })[0] || null;
  }

  /* ── 現在上什麼課 ── */
  function term(day) {
    var y = Number(day.slice(0, 4)), m = Number(day.slice(5, 7));
    return m >= 8 ? { year: y - 1911, semester: 1 } : m === 1 ? { year: y - 1912, semester: 1 } : { year: y - 1912, semester: 2 };
  }
  function slotsOn(timetable, day) {
    var name = "星期" + weekdayOf(day);
    return (timetable && Array.isArray(timetable.slots) ? timetable.slots : []).filter(function (slot) {
      return slot && slot.weekday === name && hm(slot.start) && hm(slot.end) && String(slot.subject || "").trim();
    }).map(function (slot) { return { period: Number(slot.period), start: hm(slot.start), end: hm(slot.end), subject: String(slot.subject).trim() }; })
      .sort(function (a, b) { return a.start.localeCompare(b.start); });
  }
  /* 寒暑假：結業式之後、開學之前 */
  function vacation(events, day) {
    var closed = "", opened = "", next = "";
    (events || []).forEach(function (ev) {
      var start = eventStart(ev), title = String(ev && ev.title || "");
      if (!isDay(start)) return;
      if (/結業式|休業式/.test(title) && start < day && start > closed) closed = start;
      if (/開學/.test(title)) { if (start <= day && start > opened) opened = start; if (start > day && (!next || start < next)) next = start; }
    });
    return closed && opened <= closed ? { since: closed, back: next } : null;
  }
  /* 回傳大字、說明和今天的節次；看不出來就照實說，不硬湊 */
  function lesson(input) {
    var day = input.day, time = input.time, events = input.events || [], grade = input.grade;
    var on = eventsOn(events, day, grade), off = on.filter(function (ev) { return kind(ev.title) === "off"; })[0];
    var exam = on.filter(function (ev) { return kind(ev.title) === "exam"; })[0];
    if (off) return { state: "off", big: "今天放假", line: String(off.title) + "。", slots: [] };
    var rest = vacation(events, day);
    if (rest) return { state: "vacation", big: "放假中", line: rest.back ? monthDay(rest.back) + " 開學，還有 " + diff(day, rest.back) + " 天。" : "學校還沒公布開學日。", slots: [] };
    if (exam) return { state: "exam", big: "今天考試", line: String(exam.title) + "。今天照考試時間表，平常的課表不適用。", slots: [] };
    var table = input.timetable, now = term(day);
    if (!table) return { state: "none", big: "", line: input.hasClass ? input.tableState === "loading" ? "正在讀你的課表。" : input.tableState === "failed" ? "現在讀不到課表，等一下再試。" : "學校沒有公布這一班的課表。" : "填好班級，這裡會直接告訴你現在上什麼課。", slots: [] };
    if (Number(table.academic_year) && (Number(table.academic_year) !== now.year || Number(table.semester) !== now.semester)) {
      return { state: "old", big: "", line: "學校還沒公布這學期的課表。", slots: [] };
    }
    var slots = slotsOn(table, day);
    function nextDayLine() {
      for (var i = 1; i <= 7; i += 1) {
        var d = addDays(day, i), rows = slotsOn(table, d);
        if (!rows.length || vacation(events, d)) continue;
        if (eventsOn(events, d, grade).some(function (ev) { return kind(ev.title) !== "act"; })) return "";
        return (i === 1 ? "明天" : "星期" + weekdayOf(d)) + "第一節是" + rows[0].subject + "。";
      }
      return "";
    }
    if (!slots.length) return { state: "free", big: "今天沒有課", line: nextDayLine(), slots: [] };
    var at = -1, i;
    for (i = 0; i < slots.length; i += 1) if (slots[i].start <= time && time < slots[i].end) at = i;
    if (at !== -1) {
      return { state: "class", at: at, big: slots[at].subject, slots: slots,
        line: "第 " + slots[at].period + " 節，" + slots[at].start + " 到 " + slots[at].end + "。" + (slots[at + 1] ? "下一節是" + slots[at + 1].subject + "。" : "這是今天最後一節。") };
    }
    for (i = 0; i < slots.length; i += 1) if (time < slots[i].start) {
      return { state: "before", at: i, waiting: true, big: slots[i].subject, slots: slots, line: "第 " + slots[i].period + " 節，" + slots[i].start + " 開始。" };
    }
    return { state: "after", at: slots.length, big: "今天的課上完了", line: nextDayLine(), slots: slots };
  }
  /* 課名太長時，節次條只放前面認得出來的部分（完整名稱在課表頁） */
  function shortSubject(name) { return String(name || "").split(/\s+/)[0].replace("與社會", "").replace(/活動$/, ""); }

  /* ── 畫面 ── */
  function heroHTML(input) {
    var who = input.who;
    if (who === "guest") {
      return '<p class="hero-text">' + (input.notice ? esc(input.notice) : "公告不用登入就能看。登入後，這裡會多出你的課表和待辦。") + '</p>' +
        '<button type="button" class="btn-hero" data-home-login>登入</button>';
    }
    if (who === "pending") return '<p class="hero-text">帳號建好了，正在等管理員核准。核准後，這裡會變成你的課表和待辦。</p>';
    if (who === "checking") return '<p class="hero-text">正在確認你的帳號</p>';
    if (!input.showLesson) return input.greeting ? '<p class="hero-text">' + esc(input.greeting) + '</p>' : "";
    var now = lesson(input);
    return (now.big ? '<p class="hero-now">' + esc(now.big) + '</p>' : "") + (now.line ? '<p class="hero-text">' + esc(now.line) + '</p>' : "") +
      (now.slots.length ? '<ol class="day-strip" aria-label="今天的課">' + now.slots.map(function (slot, i) {
        var cls = i < now.at ? "is-past" : i === now.at && !now.waiting ? "is-on" : i === now.at ? "is-next" : "";
        return '<li' + (cls ? ' class="' + cls + '"' : "") + (cls === "is-on" ? ' aria-current="time"' : "") + '><b>' + esc(shortSubject(slot.subject)) + '</b><span>' + slot.start + '</span></li>';
      }).join("") + '</ol>' : "") +
      (now.state === "none" && !input.hasClass ? '<button type="button" class="btn-hero" data-home-class>填班級</button>' : "");
  }
  function dateBox(day, hot) {
    return '<span class="row-date' + (hot ? " is-hot" : "") + '"><b>' + monthDay(day) + '</b><span>星期' + weekdayOf(day) + '</span></span>';
  }
  /* 公告可以在站內打開時是按鈕，不行時直接連到校網 */
  function newsRow(row, canOpen, inner) {
    var url = safeUrl(row.url);
    return canOpen ? '<button type="button" class="row" data-detail-id="' + esc(row.id) + '">' + inner + '</button>'
      : '<a class="row"' + (url ? ' href="' + esc(url) + '"' : "") + ' target="_blank" rel="noopener noreferrer">' + inner + '</a>';
  }
  function deadlinesHTML(rows, today, canOpen) {
    return (rows || []).filter(function (row) { return row && isDay(row.due) && row.due >= today; }).map(function (row) {
      return '<li>' + newsRow(row, canOpen, dateBox(row.due, diff(today, row.due) <= 3) + '<span class="row-main"><strong>' + esc(row.title) + '</strong><span class="row-meta"><span>' +
        esc(whenLabel(today, row.due)) + '截止</span>' + (row.category ? '<span>' + esc(row.category) + '</span>' : "") + '</span></span>') + '</li>';
    }).join("");
  }
  function newsHTML(rows, canOpen) {
    return (rows || []).map(function (row) {
      return '<li class="' + (row.unread ? "is-unread" : "is-read") + '">' + newsRow(row, canOpen, '<span class="row-main"><strong>' + esc(row.title) + '</strong><span class="row-meta">' +
        (row.category ? '<span>' + esc(row.category) + '</span>' : "") + (isDay(row.date) ? '<span>' + monthDay(row.date) + '</span>' : "") + '</span></span>') + '</li>';
    }).join("");
  }
  function nextHTML(rows, today) {
    return (rows || []).map(function (ev) {
      var start = eventStart(ev), end = eventEnd(ev), k = ev.kind_id || kind(ev.title);
      return '<li class="row">' + dateBox(start, k === "exam") + '<span class="row-main"><strong>' + esc(ev.title) + '</strong><span class="row-meta"><span>' + esc(whenLabel(today, start)) + '</span>' +
        (end > start ? '<span>到 ' + monthDay(end) + '</span>' : "") + '</span></span>' + (k !== "act" ? '<span class="pill is-' + k + '">' + esc(kindLabel(k)) + '</span>' : "") + '</li>';
    }).join("");
  }
  function examHTML(ev, today) {
    if (!ev) return "";
    var start = eventStart(ev), end = eventEnd(ev);
    return '<b>' + diff(today, start) + '</b><span>天後是' + esc(ev.title) + '<small>' + monthDay(start) + (end > start ? " 到 " + monthDay(end) : "") + '</small></span>';
  }
  function taskRows(rows, today) {
    return (rows || []).map(function (task) {
      return '<article class="task-item"><span class="task-check" aria-hidden="true"></span><div class="task-item-main"><div class="task-item-title">' + esc(task.title) + '</div>' +
        '<div class="task-item-meta">' + (isDay(task.due_date) ? monthDay(task.due_date) + '，' + esc(dueLabel(today, task.due_date)) : "沒有設定期限") + '</div></div></article>';
    }).join("");
  }

  return {
    clock: clock, dateTitle: dateTitle, monthDay: monthDay, weekdayOf: weekdayOf, addDays: addDays, diff: diff, dueLabel: dueLabel, whenLabel: whenLabel,
    kind: kind, kindLabel: kindLabel, forGrade: forGrade, eventStart: eventStart, eventEnd: eventEnd, eventsOn: eventsOn, upcoming: upcoming, nextExam: nextExam,
    term: term, vacation: vacation, lesson: lesson, shortSubject: shortSubject, time: hm,
    heroHTML: heroHTML, deadlinesHTML: deadlinesHTML, newsHTML: newsHTML, nextHTML: nextHTML, examHTML: examHTML, taskRows: taskRows,
  };
});
