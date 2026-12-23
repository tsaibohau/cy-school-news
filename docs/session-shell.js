/* 開站先畫上次的畫面。
   問題：以前一打開一定先畫訪客的樣子，等登入程式下載完、伺服器確認身分和權限後才換成會員的樣子。
   做法：登入並同步完成後，把「今天」頁需要的東西存一份在這台裝置；下次開站先用它畫，背後照樣向伺服器確認身分。
   規則：
   - 只有這台裝置還留著同一個帳號的登入紀錄時才會用；登出、換帳號、刪除資料、登入過期就整份丟掉。
   - 這份只決定畫面長什麼樣子，不是通行證：會員內容、待辦、管理功能能不能讀寫，一律由資料庫判斷。
   - 不存 Email、密碼、登入代碼、公告內文和問校務的問題。 */
(function (root, factory) {
  var api = factory(root);
  if (typeof module !== "undefined" && module.exports) module.exports = api;
  root.CyNewsSession = api;
})(typeof window !== "undefined" ? window : globalThis, function (root) {
  "use strict";
  var KEY = "cyNews.session.v1", HOME_KEY = "cyNews.home.v1", VERSION = 1;
  var MAX_AGE = 45 * 864e5, MAX_CHARS = 200000;
  var CAPABILITIES = ["member_content", "assistant", "timetable", "calendar", "notifications"];

  function parse(text) { try { var v = JSON.parse(text); return v && typeof v === "object" && !Array.isArray(v) ? v : null; } catch (_) { return null; } }
  function get(storage, key) { try { return storage.getItem(key); } catch (_) { return null; } }
  function drop(storage, key) { try { storage.removeItem(key); } catch (_) {} }
  function put(storage, key, value) {
    var text = JSON.stringify(value);
    if (text.length > MAX_CHARS) return false;
    try { storage.setItem(key, text); return true; } catch (_) { return false; }
  }
  function text(value, max) { return String(value == null ? "" : value).slice(0, max); }
  function day(value) { var d = text(value, 10); return /^\d{4}-\d{2}-\d{2}$/.test(d) ? d : ""; }
  function list(rows, max, map) { return (Array.isArray(rows) ? rows : []).slice(0, max).map(map).filter(Boolean); }

  /* 這台裝置留著登入紀錄的帳號（supabase-js 的 sb-<專案>-auth-token）。只讀帳號編號，不碰代碼。 */
  function storedUids(storage) {
    var out = [], i, key;
    try {
      for (i = 0; i < storage.length; i += 1) {
        key = storage.key(i);
        if (!/^sb-[a-z0-9]+-auth-token$/.test(String(key))) continue;
        var saved = parse(get(storage, key)), uid = saved && saved.refresh_token && saved.user && saved.user.id;
        if (typeof uid === "string" && uid) out.push(uid);
      }
    } catch (_) {}
    return out;
  }

  /* 只留下畫面用得到的欄位，長度都有上限 */
  function news(row) {
    return row && row.id ? { id: text(row.id, 80), title: text(row.title, 200), category: text(row.category, 20), date: day(row.date), due: day(row.due), url: text(row.url, 500), unread: row.unread === true } : null;
  }
  function event(row) {
    var start = day(row && (row.start_date || row.date));
    return start ? { title: text(row.title, 120), start_date: start, end_date: day(row.end_date) || start } : null;
  }
  function task(row) { return row && row.title ? { title: text(row.title, 120), due_date: day(row.due_date) } : null; }
  function timetable(table) {
    if (!table || !Array.isArray(table.slots)) return null;
    return { academic_year: Number(table.academic_year) || 0, semester: Number(table.semester) || 0,
      slots: list(table.slots, 80, function (s) { return s ? { weekday: text(s.weekday, 6), period: Number(s.period) || 0, start: text(s.start, 5), end: text(s.end, 5), subject: text(s.subject, 40) } : null; }) };
  }
  function home(data) {
    data = data || {};
    return { news: list(data.news, 8, news), deadlines: list(data.deadlines, 8, news), deadlinesMine: data.deadlinesMine === true, events: list(data.events, 60, event) };
  }
  function capabilities(map) { var out = {}; CAPABILITIES.forEach(function (key) { out[key] = !!(map && map[key] === true); }); return out; }
  function clean(data) {
    var access = data.access || {}, status = ["approved", "pending", "rejected"].indexOf(access.status) !== -1 ? access.status : "";
    var out = { version: VERSION, uid: text(data.uid, 80), saved_at: Date.now(), nickname: text(data.nickname, 32), grade: text(data.grade, 1), class_name: text(data.class_name, 3),
      access: { status: status, is_admin: access.is_admin === true, admin_role: access.admin_role ? text(access.admin_role, 20) : null, service_level: access.service_level ? text(access.service_level, 20) : null },
      capabilities: capabilities(data.capabilities) };
    /* 還沒核准的帳號沒有自己的課表和待辦，不必存 */
    out.home = home(status === "approved" ? data.home : null);
    out.timetable = status === "approved" ? timetable(data.timetable) : null;
    out.tasks = status === "approved" ? list(data.tasks, 20, task) : [];
    return out;
  }

  function save(storage, data) {
    if (!data || !data.uid || !data.access || !data.access.status) return false;
    return put(storage, KEY, clean(data));
  }
  function clear(storage) { drop(storage, KEY); }
  /* 對不上這台裝置的登入紀錄、太舊或壞掉的，讀的時候就順手丟掉 */
  function read(storage) {
    var raw = get(storage, KEY);
    if (raw == null) return null;
    var saved = parse(raw), age = saved ? Date.now() - Number(saved.saved_at) : NaN;
    if (!saved || saved.version !== VERSION || !saved.uid || !saved.access || !saved.access.status || !(age >= -864e5 && age <= MAX_AGE) || storedUids(storage).indexOf(saved.uid) === -1) {
      clear(storage);
      return null;
    }
    return clean(saved);
  }
  /* 公開的公告和行事曆：訪客開站先畫這份，裡面沒有任何個人資料 */
  function savePublic(storage, data) {
    var shared = home(data);
    shared.deadlinesMine = false;
    shared.news.concat(shared.deadlines).forEach(function (row) { row.unread = false; });
    return put(storage, HOME_KEY, Object.assign({ version: VERSION, saved_at: Date.now(), capabilities: capabilities(data && data.capabilities) }, shared));
  }
  function readPublic(storage) {
    var saved = parse(get(storage, HOME_KEY) || "");
    return saved && saved.version === VERSION && Date.now() - Number(saved.saved_at) <= MAX_AGE ? Object.assign(home(saved), { capabilities: capabilities(saved.capabilities) }) : null;
  }
  /* member：有上次的畫面；checking：有登入紀錄但還沒存過畫面，或剛從 Google 登入回來；其他就是訪客 */
  function start(storage, href) {
    var snapshot = read(storage);
    if (snapshot) return { who: snapshot.access.status === "approved" ? "member" : "pending", snapshot: snapshot };
    if (storedUids(storage).length || /[?&#](?:code|access_token)=/.test(String(href || ""))) return { who: "checking", snapshot: null };
    return { who: "guest", snapshot: null };
  }

  /* 主程式（約 5 千行）下載、執行之前就先把畫面畫好 */
  function paint(doc, storage, href, now) {
    var View = root.CyNewsTodayView, begin = start(storage, href), snap = begin.snapshot, clock = View && View.clock(now);
    var node = function (id) { return doc.getElementById(id); };
    var html = function (id, value) { var n = node(id); if (n && value) n.innerHTML = value; };
    if (!View) return begin;
    doc.documentElement.setAttribute("data-who", begin.who);
    if (node("homeTitle")) node("homeTitle").textContent = View.dateTitle(clock.day);
    var member = begin.who === "member", shared = member ? null : readPublic(storage), shown = member ? snap.home : shared || home(null);
    var caps = snap ? snap.capabilities : begin.who === "guest" && shared ? shared.capabilities : {};
    html("homeHero", View.heroHTML({ who: begin.who, day: clock.day, time: clock.time, showLesson: member && caps.timetable, hasClass: !!(snap && snap.class_name), grade: snap && snap.grade,
      timetable: snap && snap.timetable, events: shown.events, greeting: member && snap.nickname ? "嗨，" + snap.nickname + "。" : "" }));
    if (member && node("homeSync")) node("homeSync").textContent = "先給你看上次的內容，正在更新";
    /* 上次的公告先當成「可以點開」畫出來；主程式接手後會照這次的權限重畫 */
    html("homeNews", View.newsHTML(shown.news.slice(0, 5), caps.member_content));
    var due = View.deadlinesHTML(shown.deadlines.slice(0, 5), clock.day, caps.member_content);
    html("homeDeadlines", due);
    if (node("homeDeadlinesBox")) node("homeDeadlinesBox").hidden = !due;
    if (node("homeDeadlinesTitle") && shown.deadlinesMine) node("homeDeadlinesTitle").textContent = "跟你有關的期限";
    var next = View.upcoming(shown.events, clock.day, snap && snap.grade).slice(0, 4);
    html("homeNext", View.nextHTML(next, clock.day));
    if (node("homeNextBox")) node("homeNextBox").hidden = !next.length;
    var exam = View.examHTML(View.nextExam(shown.events, clock.day, snap && snap.grade), clock.day);
    html("homeExam", exam);
    if (node("homeExamBox")) node("homeExamBox").hidden = !exam;
    if (member && caps.calendar) {
      html("taskOpenList", snap.tasks.length ? View.taskRows(snap.tasks, clock.day) : "");
      if (node("tasksBox")) node("tasksBox").hidden = false;
    }
    /* 導覽列：上次看得到的分頁先出現，才不會等一下多長出一格 */
    [["tabAssistant", "assistant"], ["tabCalendar", "calendar"]].forEach(function (pair) { if (node(pair[0]) && caps[pair[1]]) node(pair[0]).hidden = false; });
    if (shown.news.length && node("appLoading")) node("appLoading").hidden = true;
    if (node("sideAccountName") && snap) node("sideAccountName").textContent = snap.nickname || "已登入";
    return begin;
  }

  return { KEY: KEY, HOME_KEY: HOME_KEY, storedUids: storedUids, save: save, read: read, clear: clear, savePublic: savePublic, readPublic: readPublic, start: start, paint: paint };
});
