/* 嘉義校訊 前端邏輯(無框架) */
(function () {
  "use strict";

  function loadNotificationStateScript(done) {
    if (window.CyNewsNotificationState) {
      done();
      return;
    }
    var script = document.createElement("script");
    script.src = "notification-state.js?v=2";
    script.onload = done;
    script.onerror = done;
    document.head.appendChild(script);
  }

  function finishInitialLoading() {
    var loading = document.getElementById("appLoading");
    if (loading) loading.hidden = true;
  }

  function startApp() {
    var NotificationState = window.CyNewsNotificationState;
    if (!NotificationState) { finishInitialLoading(); return; }

    var LS_SEEN = "cyNews.lastSeen";
    var LS_EVENTS = "cyNews.calendarEvents.v1"; /* import candidate only; never the active account store */
    var LS_SCHOOL = "cyNews.school.v1";
    // v2：只記錄使用者「主動改看」的學校；沒記錄時行事曆跟著個人設定的學校。
    var LS_CALENDAR_SCHOOL = "cyNews.calendarSchool.v2";
    var CalendarState = window.CyNewsCalendarState || (function () {
      function validDate(value) { return /^\d{4}-\d{2}-\d{2}$/.test(String(value || "")); }
      function normalize(rows) {
        return (Array.isArray(rows) ? rows : []).filter(function (row) {
          return row && String(row.title || "").trim() && validDate(row.date);
        }).map(function (row, index) {
          return { id: String(row.id || "user:legacy:" + index + ":" + row.date + ":" + row.title), title: String(row.title).trim(), date: String(row.date), notes: String(row.notes || "").trim() };
        });
      }
      function upsert(rows, event) {
        var normalized = normalize(rows), next = { id: String(event.id), title: String(event.title || "").trim(), date: String(event.date || ""), notes: String(event.notes || "").trim() }, found = false;
        if (!next.id || !next.title || !validDate(next.date)) return normalized;
        return normalized.map(function (row) { if (row.id !== next.id) return row; found = true; return next; }).concat(found ? [] : [next]);
      }
      function remove(rows, id) { return normalize(rows).filter(function (row) { return row.id !== String(id); }); }
      return { normalize: normalize, upsert: upsert, remove: remove };
    })();
    var LS_READS = "cyNews.reads.v1";
    var LS_VISITOR_CONTEXT = "cyNews.visitorContext.v1";
    var PAGE_SIZE = 200;  // 最新清單一次渲染的則數,避免一口氣塞入上千張卡片
    var notificationState = NotificationState.load();
    var queueAccountMutation = function () {};
    var createTaskReminder = function () { return Promise.reject(new Error("account not ready")); };
    var rememberScreen = function () {};
    var toggleKeywordPush = function () {};
    var publicCapabilities = null;
    var accountAuth = null;
    var searchTimer = null;
    // 停用或隱藏的學校一律由 school-registry.js 決定（visible: false），不在這裡寫死
    var SCHOOL_REGISTRY = window.CyNewsSchoolRegistry || null;
    /* 2026-12-23：網站目前只做嘉義高中，畫面上不出現其他學校（管理員也一樣）。
       共用程式和資料都留著；要讓管理員再看到其他學校時改成 true。 */
    var OTHER_SCHOOLS_UI = false;
    if (!OTHER_SCHOOLS_UI && SCHOOL_REGISTRY && SCHOOL_REGISTRY.setAdminViewer) SCHOOL_REGISTRY.setAdminViewer(false);
    var HIDDEN_SCHOOL_IDS = SCHOOL_REGISTRY && SCHOOL_REGISTRY.hiddenIds ? SCHOOL_REGISTRY.hiddenIds() : {};
    var HIDDEN_SCHOOL_NAMES = SCHOOL_REGISTRY && SCHOOL_REGISTRY.hiddenNames ? SCHOOL_REGISTRY.hiddenNames() : [];
    /* 只放行名單上看得到的學校（白名單）：不認識的學校代號一律不顯示，不會因為名單變短就跑出來。 */
    var SHOWN_SCHOOL_IDS = SCHOOL_REGISTRY ? SCHOOL_REGISTRY.schools().reduce(function (out, school) { out[school.id] = true; return out; }, Object.create(null)) : null;
    function shownSchoolId(value) { return !SHOWN_SCHOOL_IDS || !!SHOWN_SCHOOL_IDS[String(value)]; }
    /* 以前存過的學校如果已經不在名單上，就改看「全部」；存著的設定不刪。 */
    function knownSchool(value) { value = String(value || "all"); return value === "all" || shownSchoolId(value) ? value : "all"; }
    var HIDDEN_SCHOOL_PREFIX = Object.keys(HIDDEN_SCHOOL_IDS).length
      ? new RegExp("^(?:" + Object.keys(HIDDEN_SCHOOL_IDS).join("|") + ")(?:-|$)") : null;
    function linkGone(item) { return !!item && item.link_status === "gone"; }
    /* 其他學校的資料在私有 bucket（restricted-data.js）；只有管理員合併得到，其他人與任何失敗都原樣回傳公開資料 */
    var RESTRICTED = window.CyNewsRestricted || null;
    function restrictedOn() { return !!(RESTRICTED && RESTRICTED.enabled()); }
    function restrictedMerge(url, json, force) {
      return RESTRICTED ? RESTRICTED.loadMerged(url, json, force ? { force: true } : undefined).catch(function () { return json; }) : Promise.resolve(json);
    }
    /* 非公開學校沒有 data/schools/<id>/ 分片：改讀合併後的總檔再依學校篩出 */
    function restrictedShardOf(url) {
      var shard = RESTRICTED && RESTRICTED.shardOf ? RESTRICTED.shardOf(url) : null;
      return shard && SCHOOL_REGISTRY && !SCHOOL_REGISTRY.isPublic(shard.school) ? shard : null;
    }
    /* 管理員身分改變（聯席管理員登入、登出）時，學校清單、問校務範圍、已載入的公告都要重算：直接重新載入頁面最穩。
       回傳 true 表示頁面即將重新載入。 */
    function syncAdminSchoolView(isAdmin) {
      if (!SCHOOL_REGISTRY || !SCHOOL_REGISTRY.setAdminViewer) return false;
      if (!SCHOOL_REGISTRY.setAdminViewer(OTHER_SCHOOLS_UI && !!isAdmin)) return false;
      try { window.location.reload(); } catch (_) { return false; }
      return true;
    }
    function visibleSchool(row) {
      if (!row) return false;
      // 舊來源整批匯入、年份未經官方文章頁確認的日期：確認前不顯示，避免錯的日期出現在清單
      if (row.date_status === "unverified" || row.date_source === "legacy_unverified") return false;
      if (SCHOOL_REGISTRY && SCHOOL_REGISTRY.unverifiedLegacyDate && SCHOOL_REGISTRY.unverifiedLegacyDate(row)) return false;
      if ([row.school_name, row.schoolName, row.school_short, row.short, row.name].some(function (value) {
        value = String(value || "");
        return !!value && HIDDEN_SCHOOL_NAMES.indexOf(value) !== -1;
      })) return false;
      if (row.school_id && !shownSchoolId(row.school_id)) return false;
      if (/^[a-z0-9]{2,16}$/.test(String(row.school || "")) && !shownSchoolId(row.school)) return false;
      if (/^[a-z][a-z0-9]{1,15}$/.test(String(row.id || "")) && (row.short || row.name) && !shownSchoolId(row.id)) return false; // 學校清單的列
      return [row.school, row.school_id, row.source_id, row.id].every(function (value) {
        value = String(value || "");
        return !HIDDEN_SCHOOL_IDS[value] && !(HIDDEN_SCHOOL_PREFIX && HIDDEN_SCHOOL_PREFIX.test(value));
      });
    }

    var state = {
      data: null,
      school: knownSchool(loadSchool()),
      calendarSchool: "all",
      calendarSchoolChoice: localStorage.getItem(LS_CALENDAR_SCHOOL) || "",
      cat: "all",
      q: "",
      tab: "home",
      who: "guest",           // guest｜checking（有登入紀錄，還在確認）｜pending（等核准）｜member
      provisional: false,     // true：正用上次存下來的畫面，伺服器還沒確認身分
      homeSeed: null,         // 上次存下來的「今天」內容，新資料到之前先用
      loaded: {},             // 行事曆、課表這次開站有沒有讀到過
      calendarMine: (function () { try { return localStorage.getItem("cyNews.calendarMine.v1") !== "0"; } catch (_) { return true; } })(),
      calendarMonth: new Date(new Date().getFullYear(), new Date().getMonth(), 1),
      calendarSelected: new Date(Date.now() + 8 * 3600000).toISOString().slice(0, 10),
      eventEditingId: null,
      officialEvents: [],
      calendarStatus: "partial",
      timetables: [],
      userEvents: loadUserEvents("anonymous"),
      reads: loadReads(),
      shown: PAGE_SIZE,
      sort: (function () { try { var v = localStorage.getItem("cy-news-sort"); return /^(?:newest|oldest|office|urgent)$/.test(v || "") ? v : "newest"; } catch (_) { return "newest"; } })(),
      archive: "none",  /* none | loading | loaded:歷史封存資料的載入狀態 */
      archivePromise: null,
      subscriptions: notificationState.subscriptions,
      tasks: [],
      profile: loadVisitorContext(),
      accountUser: null,
      accountAccess: null,
      memberContent: {},
      deletedAnnouncements: {},
      partial: false,       /* true：目前只有最新 ~300 則的首屏快照，完整檔案還在載入 */
      fullFailed: false,
      todayStale: false,    /* 資料換了但「我的今日」還沒重畫（看到那一頁時才畫） */
      dataSchool: "",
      adminOffset: 0,
      adminTotal: 0,
      cleanupCandidates: [],
      cleanupScanned: false,
      archivedAnnouncements: [],
      archiveTotal: 0,
      classificationRows: [],
      nickname: "",
      assistantFeedback: window.CyNewsAssistantFeedback ? window.CyNewsAssistantFeedback.normalize({}) : {},
      assistantAnswer: null,
      assistantTurns: [],
      assistantScope: "preferred",
      assistantItems: {},
      personalizedNotifications: false,
      reminderPreset: "single",
      reminderCustomOffsets: "1",
      reminderRules: [],
      reminderPushReady: false,
      keywordPush: { ready: false, active: false, busy: false, error: "" },  // 這台裝置的關鍵字推播
      activeAccountId: "anonymous",
      lastSeen: localStorage.getItem(LS_SEEN) || "",
      detailCache: {},
      detailRequestGeneration: 0,
    };

    var $ = function (id) { return document.getElementById(id); };
    var el = {
      appLoading: $("appLoading"), list: $("list"), subList: $("subList"), countLine: $("countLine"),
      updatedAt: $("updatedAt"), staleBanner: $("staleBanner"), q: $("q"),
      schoolFilter: $("schoolFilter"), catChips: $("catChips"),
      viewHome: $("viewHome"), viewLatest: $("viewLatest"), viewAssistant: $("viewAssistant"), viewTimetable: $("viewTimetable"), viewSub: $("viewSub"), viewAdmin: $("viewAdmin"), brandHome: $("brandHome"),
      tabHome: $("tabHome"), tabToday: $("tabToday"), tabLatest: $("tabLatest"), tabAssistant: $("tabAssistant"), tabTimetable: $("tabTimetable"), tabSub: $("tabSub"), tabAdmin: $("tabAdmin"), subBadge: $("subBadge"),
      kwForm: $("kwForm"), kwInput: $("kwInput"), kwChips: $("kwChips"),
      btnNotify: $("btnNotify"), notifyState: $("notifyState"), notifySteps: $("notifySteps"),
      reminderPushSection: $("reminderPushSection"), reminderPushToggle: $("reminderPushToggle"), reminderPushState: $("reminderPushState"),
      reminderPreset: $("reminderPreset"), nextReminder: $("nextReminder"),
      reminderCustomWrap: $("reminderCustomWrap"), reminderCustomOffsets: $("reminderCustomOffsets"),
      btnRefresh: $("btnRefresh"), refreshState: $("refreshState"),
      accountState: $("accountState"), accountService: $("accountService"), accountReapply: $("accountReapply"), accountEmail: $("accountEmail"), accountLogin: $("accountLogin"), accountSwitch: $("accountSwitch"),
      accountLogout: $("accountLogout"), functionDock: $("functionDock"), publicAccountEntry: $("publicAccountEntry"), publicAccountLogin: $("publicAccountLogin"), publicAccountSignUp: $("publicAccountSignUp"), publicAccountLogout: $("publicAccountLogout"), publicAccessTitle: $("publicAccessTitle"), publicAccessLead: $("publicAccessLead"), publicAccessStatus: $("publicAccessStatus"),
      adminRefresh: $("adminRefresh"), adminStatus: $("adminStatus"), adminAccounts: $("adminAccounts"), adminMetrics: $("adminMetrics"), adminFilters: $("adminFilters"), adminSearch: $("adminSearch"), adminStatusFilter: $("adminStatusFilter"), adminRoleFilter: $("adminRoleFilter"), adminServiceFilter: $("adminServiceFilter"), adminPrevious: $("adminPrevious"), adminNext: $("adminNext"), adminPage: $("adminPage"),
      adminCleanupScan: $("adminCleanupScan"), adminCleanupStatus: $("adminCleanupStatus"), adminCleanupFilters: $("adminCleanupFilters"), adminCleanupConfidence: $("adminCleanupConfidence"), adminCleanupReason: $("adminCleanupReason"), adminCleanupSchool: $("adminCleanupSchool"), adminCleanupMetrics: $("adminCleanupMetrics"), adminCleanupResults: $("adminCleanupResults"),
      adminArchiveToggle: $("adminArchiveToggle"), adminArchivePanel: $("adminArchivePanel"), adminArchiveStatus: $("adminArchiveStatus"), adminArchiveRefresh: $("adminArchiveRefresh"), adminArchiveFilters: $("adminArchiveFilters"), adminArchiveSearch: $("adminArchiveSearch"), adminArchiveSchool: $("adminArchiveSchool"), adminArchiveCategory: $("adminArchiveCategory"), adminArchiveYear: $("adminArchiveYear"), adminArchiveSemester: $("adminArchiveSemester"), adminArchiveReference: $("adminArchiveReference"), adminArchiveMetrics: $("adminArchiveMetrics"), adminArchiveResults: $("adminArchiveResults"),
      adminClassificationToggle: $("adminClassificationToggle"), adminClassificationPanel: $("adminClassificationPanel"), adminClassificationStatus: $("adminClassificationStatus"), adminClassificationRefresh: $("adminClassificationRefresh"), adminClassificationFilters: $("adminClassificationFilters"), adminClassificationMain: $("adminClassificationMain"), adminClassificationSub: $("adminClassificationSub"), adminClassificationSchool: $("adminClassificationSchool"), adminClassificationYear: $("adminClassificationYear"), adminClassificationConfidence: $("adminClassificationConfidence"), adminClassificationLow: $("adminClassificationLow"), adminClassificationUnclassified: $("adminClassificationUnclassified"), adminClassificationMetrics: $("adminClassificationMetrics"), adminClassificationResults: $("adminClassificationResults"),
      passwordAuthDialog: $("passwordAuthDialog"), passwordAuthForm: $("passwordAuthForm"), passwordAuthTitle: $("passwordAuthTitle"), passwordAuthHint: $("passwordAuthHint"), passwordAuthProgress: $("passwordAuthProgress"), passwordAuthUsernameField: $("passwordAuthUsernameField"), passwordAuthUsername: $("passwordAuthUsername"), passwordAuthIdentitySummary: $("passwordAuthIdentitySummary"), passwordAuthIdentityText: $("passwordAuthIdentityText"), passwordAuthChangeIdentifier: $("passwordAuthChangeIdentifier"), passwordAuthEmailField: $("passwordAuthEmailField"), passwordAuthEmail: $("passwordAuthEmail"), passwordAuthPasswordField: $("passwordAuthPasswordField"), passwordAuthPassword: $("passwordAuthPassword"), passwordSignIn: $("passwordSignIn"), passwordSignUp: $("passwordSignUp"), passwordResetRequest: $("passwordResetRequest"), passwordAuthBack: $("passwordAuthBack"), passwordAuthCancel: $("passwordAuthCancel"), passwordGoogleLogin: $("passwordGoogleLogin"), passwordAuthStatus: $("passwordAuthStatus"),
      passwordRecoveryDialog: $("passwordRecoveryDialog"), passwordRecoveryForm: $("passwordRecoveryForm"), passwordRecoveryPassword: $("passwordRecoveryPassword"), passwordRecoveryConfirm: $("passwordRecoveryConfirm"), passwordRecoveryCancel: $("passwordRecoveryCancel"), passwordRecoveryStatus: $("passwordRecoveryStatus"),
      accountDeleteCloud: $("accountDeleteCloud"),
      viewCalendar: $("viewCalendar"), tabCalendar: $("tabCalendar"),
      viewActivities: $("viewActivities"), tabActivities: $("tabActivities"), activityQ: $("activityQ"), activitySort: $("activitySort"),
      activityChips: $("activityChips"), activityList: $("activityList"), activityMore: $("activityMore"), activityCount: $("activityCount"),
      viewCross: $("viewCross"), tabCross: $("tabCross"), crossQ: $("crossQ"), crossSchool: $("crossSchool"), crossSort: $("crossSort"),
      crossMissing: $("crossMissing"), crossList: $("crossList"), crossMore: $("crossMore"), crossCount: $("crossCount"), crossSpeed: $("crossSpeed"),
      calendarTitle: $("calendarTitle"), calendarGrid: $("calendarGrid"), agenda: $("agenda"), agendaTitle: $("agendaTitle"),
      calendarSchoolFilter: $("calendarSchoolFilter"),
      prevMonth: $("prevMonth"), nextMonth: $("nextMonth"), todayCalendar: $("todayCalendar"),
      addEvent: $("addEvent"), eventFormWrap: $("eventFormWrap"), eventForm: $("eventForm"), cancelEvent: $("cancelEvent"),
      eventTitle: $("eventTitle"), eventDate: $("eventDate"), eventNotes: $("eventNotes"),
      eventFormTitle: $("eventFormTitle"),
      legacyEventImport: $("legacyEventImport"), legacyEventImportStatus: $("legacyEventImportStatus"),
      homeTitle: $("homeTitle"), homeSync: $("homeSync"), homeHero: $("homeHero"), homeAlert: $("homeAlert"), dailyBrief: $("dailyBrief"),
      homeDeadlines: $("homeDeadlines"), homeDeadlinesBox: $("homeDeadlinesBox"), homeDeadlinesTitle: $("homeDeadlinesTitle"), homeNews: $("homeNews"),
      homeRelevant: $("homeRelevant"), homeRelevantBox: $("homeRelevantBox"), homeNext: $("homeNext"), homeNextBox: $("homeNextBox"), homeExam: $("homeExam"), homeExamBox: $("homeExamBox"),
      mastSearch: $("mastSearch"), mastBell: $("mastBell"), sideAdmin: $("sideAdmin"), readAll: $("readAll"), newsPane: $("newsPane"), toast: $("toast"),
      calendarMine: $("calendarMine"), calendarMineWrap: $("calendarMineWrap"), agendaNext: $("agendaNext"), meTitle: $("meTitle"), meSub: $("meSub"),
      profileSection: $("profileSection"), accountSection: $("accountSection"), matchedCount: $("matchedCount"), detailActions: $("detailActions"),
      assistantForm: $("assistantForm"), assistantQuestion: $("assistantQuestion"),
      assistantAsk: $("assistantAsk"), assistantScope: $("assistantScope"), assistantStatus: $("assistantStatus"), assistantAnswer: $("assistantAnswer"),
      profileBox: $("profileBox"), profileHint: $("profileHint"), profileForm: $("profileForm"),
      profileNickname: $("profileNickname"),
      profileSchool: $("profileSchool"), profileGrade: $("profileGrade"), profileClass: $("profileClass"),
      profileInterests: $("profileInterests"), profileCategories: $("profileCategories"), profileKeywords: $("profileKeywords"),
      profileSave: $("profileSave"), profileStatus: $("profileStatus"), personalizedToggle: $("personalizedToggle"),
      tasksBox: $("tasksBox"), taskForm: $("taskForm"), taskTitle: $("taskTitle"), taskDue: $("taskDue"),
      taskPriority: $("taskPriority"), taskNotes: $("taskNotes"), taskSave: $("taskSave"), taskCancel: $("taskCancel"),
      taskStatus: $("taskStatus"), taskOpenList: $("taskOpenList"), taskDoneList: $("taskDoneList"),
      taskComposerToggle: $("taskComposerToggle"), taskOpenCount: $("taskOpenCount"), taskDoneCount: $("taskDoneCount"),
      todayCoverage: $("todayCoverage"), standaloneTimetable: $("standaloneTimetable"),
      detailDialog: $("detailDialog"), detailTitle: $("detailTitle"), detailMeta: $("detailMeta"),
      detailBody: $("detailBody"), detailClose: $("detailClose"),
      nicknameDialog: $("nicknameDialog"), nicknameForm: $("nicknameForm"), nicknameInput: $("nicknameInput"),
      nicknameSchool: $("nicknameSchool"), nicknameLater: $("nicknameLater"), nicknameStatus: $("nicknameStatus"),

    };

    function loadUserEvents(accountId) {
      try { return CalendarState && CalendarState.loadCache ? CalendarState.loadCache(localStorage, accountId || "anonymous") : []; }
      catch (e) { return []; }
    }
    function loadReads() {
      try { var rows = JSON.parse(localStorage.getItem(LS_READS) || "{}"); return rows && typeof rows === "object" && !Array.isArray(rows) ? rows : {}; }
      catch (e) { return {}; }
    }
    function loadSchool() {
      var value = String(localStorage.getItem(LS_SCHOOL) || "all");
      return value === "all" || /^[a-z0-9-]{1,32}$/.test(value) ? value : "all";
    }
    function loadVisitorContext() {
      if (!window.CyNewsProfile) return {};
      try {
        var saved = JSON.parse(localStorage.getItem(LS_VISITOR_CONTEXT) || "{}");
        return window.CyNewsProfile.normalize({
          school_id: saved.school_id,
          grade_level: saved.grade_level,
          class_name: saved.class_name,
        });
      } catch (_) { return window.CyNewsProfile.empty(); }
    }
    function saveVisitorContext(profile) {
      var visitor = window.CyNewsProfile.normalize(profile);
      localStorage.setItem(LS_VISITOR_CONTEXT, JSON.stringify({
        schema_version: 1,
        school_id: visitor.school_id,
        grade_level: visitor.grade_level,
        class_name: visitor.class_name,
      }));
      return visitor;
    }
    function saveReads() { localStorage.setItem(LS_READS, JSON.stringify(state.reads)); }
    function saveUserEvents() {
      state.userEvents = CalendarState ? CalendarState.normalize(state.userEvents) : state.userEvents;
      if (CalendarState && CalendarState.saveCache) CalendarState.saveCache(localStorage, state.activeAccountId || "anonymous", state.userEvents);
    }
    function populateProfileSchools() {
      if (!el.profileSchool || !window.CyNewsSchoolRegistry) return;
      var current = el.profileSchool.value;
      var options = window.CyNewsSchoolRegistry.schools().map(function (school) {
        return '<option value="' + esc(school.id) + '">' + esc(school.short) + '</option>';
      }).join("");
      el.profileSchool.innerHTML = '<option value="">請選擇學校</option>' + options;
      el.profileSchool.value = current;
      if (el.nicknameSchool) {
        var onboardingCurrent = el.nicknameSchool.value;
        el.nicknameSchool.innerHTML = '<option value="">請選擇學校</option>' + options;
        el.nicknameSchool.value = onboardingCurrent;
      }
    }
    /* 問校務的範圍：有設定學校時多一個「我的學校」；所有人都能直接挑任何一間學校或所有學校。 */
    var LS_ASK_SCOPE = "cy-news-ask-scope";
    /* 問校務目前只開放這幾間學校（規定、行事曆、公告都收齊的學校）；其他學校顯示「尚未開放」。 */
    var ASSISTANT_OPEN_SCHOOLS = ["cysh"].filter(function (id) { return !SCHOOL_REGISTRY || !!SCHOOL_REGISTRY.find(id); });
    function assistantOpen(id) { return ASSISTANT_OPEN_SCHOOLS.indexOf(String(id || "")) !== -1; }
    function assistantOpenNames() {
      var registry = window.CyNewsSchoolRegistry;
      return ASSISTANT_OPEN_SCHOOLS.map(function (id) { var school = registry && registry.find(id); return school ? school.short : id; }).join("、");
    }
    function renderAssistantScope() {
      var select = el.assistantScope, registry = window.CyNewsSchoolRegistry;
      if (!select || !registry) return;
      var mine = preferredSchoolId(), saved = "";
      try { saved = localStorage.getItem(LS_ASK_SCOPE) || ""; } catch (_) {}
      var current = select.getAttribute("data-ready") ? select.value : saved;
      var open = registry.schools().filter(function (school) { return assistantOpen(school.id); });
      var closed = registry.schools().filter(function (school) { return !assistantOpen(school.id); });
      var mineOpen = !!mine && assistantOpen(mine);
      select.innerHTML = (mineOpen ? '<option value="preferred">我的學校（' + esc(registry.find(mine).short) + '）</option>' : "") +
        open.map(function (school) { return '<option value="' + esc(school.id) + '">' + esc(school.short) + '</option>'; }).join("") +
        (open.length > 1 ? '<option value="all">' + esc(assistantOpenNames()) + '都問</option>' : "") +
        (closed.length ? '<optgroup label="尚未開放">' + closed.map(function (school) { return '<option value="' + esc(school.id) + '" disabled>' + esc(school.short) + '（尚未開放）</option>'; }).join("") + '</optgroup>' : "");
      var valid = function (value) { return value === "all" || value === "preferred" && mineOpen || assistantOpen(value); };
      /* 沒選過：有我的學校就用它；訪客沿用公告頁選的學校（有開放的話），否則第一間開放的學校。 */
      select.value = valid(current) ? current : mineOpen ? "preferred" : assistantOpen(state.school) ? state.school : ASSISTANT_OPEN_SCHOOLS[0];
      select.setAttribute("data-ready", "1");
    }
    /* 只看得到一間學校時不必問，直接用那一間。存過別的學校的帳號照舊，不替人改。 */
    function onlySchoolId() {
      var rows = window.CyNewsSchoolRegistry && window.CyNewsSchoolRegistry.schools ? window.CyNewsSchoolRegistry.schools() : [];
      return rows.length === 1 ? rows[0].id : "";
    }
    function preferredSchoolId() {
      var id = String(state.profile && state.profile.school_id || "") || onlySchoolId();
      return window.CyNewsSchoolRegistry && window.CyNewsSchoolRegistry.find(id) ? id : "";
    }
    function applyPreferredSchool(id, reload) {
      id = String(id || "");
      if (!window.CyNewsSchoolRegistry || !window.CyNewsSchoolRegistry.find(id)) return false;
      var changed = state.school !== id;
      state.school = id;
      localStorage.setItem(LS_SCHOOL, id);
      renderAssistantScope();
      if (changed) {
        state.archive = "none";
        state.archivePromise = null;
        resetPaging();
        if (reload && state.data) fetchData(true);
      }
      return changed;
    }
    /* 「我的」頁最上面：名字、年級班級 */
    function renderGreeting() {
      if (!el.meTitle) return;
      var profile = state.profile || {}, grade = ["", "高一", "高二", "高三"][Number(profile.grade_level)] || "";
      el.meTitle.textContent = state.accountUser && state.nickname ? state.nickname : "我的";
      if (el.meSub) {
        el.meSub.textContent = state.accountUser ? [grade, profile.class_name ? profile.class_name + " 班" : ""].filter(Boolean).join(" ") : "";
        el.meSub.hidden = !el.meSub.textContent;
      }
    }
    /* 班級範例跟著年級走（高一 → 101），不再固定顯示 109 */
    function syncClassPlaceholder() {
      if (!el.profileClass || !el.profileGrade) return;
      var grade = Number(el.profileGrade.value);
      el.profileClass.placeholder = grade >= 1 && grade <= 3 ? "例如 " + grade + "01" : "三位數班級，例如 101";
    }
    if (el.profileGrade) el.profileGrade.addEventListener("change", syncClassPlaceholder);
    /* Features the user's school does not have are hidden (class timetables: 嘉中). */
    function updateSchoolSupport() {
      if (!window.CyNewsCapabilities || !window.CyNewsCapabilities.setSchoolSupport) return;
      var school = window.CyNewsSchoolRegistry && window.CyNewsSchoolRegistry.find(preferredSchoolId());
      window.CyNewsCapabilities.setSchoolSupport({ timetable: !!(school && school.capabilities && school.capabilities.class_timetable) });
    }
    function renderProfile() {
      try { renderAssistantScope(); } catch (_) {}
      updateSchoolSupport();
      if (!el.profileForm || !window.CyNewsProfile) return;
      var profile = window.CyNewsProfile.toInputs(state.profile || {});
      if (el.profileNickname) el.profileNickname.value = state.nickname || "";
      /* 只剩一所學校時欄位是藏起來的；以前選的學校已經不在清單裡，就填這一所，才存得了 */
      el.profileSchool.value = window.CyNewsSchoolRegistry && window.CyNewsSchoolRegistry.find(profile.school_id) ? profile.school_id : onlySchoolId();
      el.profileGrade.value = profile.grade_level || "";
      el.profileClass.value = profile.class_name || "";
      syncClassPlaceholder();
      el.profileInterests.value = profile.interests_text || "";
      el.profileCategories.value = profile.tracked_categories_text || "";
      el.profileKeywords.value = profile.tracked_keywords_text || "";
      renderGreeting();
    }
    function profileFromForm() {
      return window.CyNewsProfile.normalize({
        school_id: el.profileSchool.value,
        grade_level: el.profileGrade.value,
        class_name: el.profileClass.value,
        interests: el.profileInterests.value,
        tracked_categories: el.profileCategories.value,
        tracked_keywords: el.profileKeywords.value,
      });
    }
    function hasProfileContext(profile) {
      profile = profile || {};
      return !!(profile.school_id || profile.grade_level || (profile.interests || []).length ||
        (profile.tracked_categories || []).length || (profile.tracked_keywords || []).length);
    }
    function preferencePayload(overrides) {
      overrides = overrides || {};
      return {
        schema_version: 1,
        preferences: {
          profile: window.CyNewsProfile.normalize(Object.prototype.hasOwnProperty.call(overrides, "profile") ? overrides.profile : state.profile),
          notification_preferences: {
            personalized: Object.prototype.hasOwnProperty.call(overrides, "personalized") ? !!overrides.personalized : !!state.personalizedNotifications,
          },
          reminder: { preset: overrides.reminderPreset || state.reminderPreset || "single",
            custom_offsets: Object.prototype.hasOwnProperty.call(overrides, "reminderCustomOffsets") ? overrides.reminderCustomOffsets : (state.reminderCustomOffsets || "1") },
          assistant_feedback: window.CyNewsAssistantFeedback ? window.CyNewsAssistantFeedback.normalize(state.assistantFeedback) : {},
        },
        updated_at: new Date().toISOString(),
      };
    }
    function recordAssistantFeedback(announcementId, action) {
      if (!window.CyNewsAssistantFeedback || !announcementId) return false;
      var previous = state.assistantFeedback;
      state.assistantFeedback = window.CyNewsAssistantFeedback.record(state.assistantFeedback, "announcement:" + announcementId, action);
      var result = queueAccountMutation("preferences.upsert", preferencePayload());
      if (!result) { state.assistantFeedback = previous; return false; }
      renderToday();
      return true;
    }
    function personalizedBaselineKey(accountId) {
      return "cyNews.personalizedThrough.v1:" + String(accountId || "anonymous");
    }
    function establishPersonalizedBaseline(accountId) {
      var key = personalizedBaselineKey(accountId);
      var existing = localStorage.getItem(key);
      if (!existing || isNaN(Date.parse(existing))) {
        existing = new Date().toISOString();
        localStorage.setItem(key, existing);
      }
      notificationState.personalizedThrough = existing;
      NotificationState.save(notificationState);
    }
    function renderPersonalizedSetting() {
      if (el.personalizedToggle) el.personalizedToggle.checked = !!state.personalizedNotifications;
    }
    function editUserEvent(id) {
      if (!canEditCalendar()) return false;
      var row = state.userEvents.find(function (ev) { return ev.id === String(id); });
      if (!row) return false;
      state.eventEditingId = row.id;
      el.eventForm.dataset.editingId = row.id;
      el.eventForm.dataset.editingDate = row.date;
      el.eventFormTitle.textContent = "編輯自己的事件";
      el.eventTitle.value = row.title;
      el.eventDate.value = row.date;
      el.eventNotes.value = row.notes || "";
      el.eventFormWrap.hidden = false;
      el.eventTitle.focus();
      return true;
    }
    function removeUserEvent(id) {
      if (!canEditCalendar()) return;
      var current = state.userEvents.find(function (event) { return event.id === String(id); });
      if (!current) return;
      var payload = { id: current.id, expected_version: current.version || 1,
        mutation_id: CalendarState.randomUuid() };
      var next = queueAccountMutation("calendar.delete", payload);
      if (!next) return;
      state.userEvents = CalendarState.visible(next.calendar_events || []);
      saveUserEvents();
      renderCalendar();
    }
    /* Keep handlers available to the generated agenda buttons across rerenders. */
    window.__cyNewsCalendarHandlers = {
      edit: function (id) {
        editUserEvent(id);
      },
      remove: function (id) {
        removeUserEvent(id);
      },
    };

    function setupAccountSync() {
      if (!el.accountState || !window.CyNewsAccountAuth || !window.CyNewsAccountSync) return;
      var auth = accountAuth || window.CyNewsAccountAuth.createController();
      accountAuth = auth;
      if (RESTRICTED && auth.getClient) RESTRICTED.useClient(function () { return auth.getClient(); });
      if (!auth.isConfigured()) {
        var accountBox = document.getElementById("accountBox");
        if (accountBox) accountBox.hidden = true;
        if (el.functionDock) el.functionDock.hidden = true;
        if (el.publicAccountEntry) el.publicAccountEntry.hidden = false;
        switchTab("latest");
        return;
      }
      var lifecycle = new window.CyNewsAccountSync.AccountLifecycle({
        subscriptions: notificationState.subscriptions,
        reads: Object.keys(state.reads).map(function (id) { return { announcement_id: id, read_at: state.reads[id] }; }),
        preferences: { schema_version: 1, preferences: { profile: loadVisitorContext() } },
        tasks: state.tasks,
        calendar_events: state.userEvents,
        reminderRules: state.reminderRules,
      }, localStorage);
      var syncGeneration = 0;
      var requestedUid = null;
      var readyUid = null;
      var accountPhase = "ANONYMOUS_READY";
      var activeSyncAdapter = null;
      var calendarDrainRunning = false;
      var pushManager = window.CyNewsPushSubscription ? window.CyNewsPushSubscription.createManager({ auth: auth }) : null;
      var reminderAdapter = window.CyNewsReminderRules ? window.CyNewsReminderRules.createAdapter({ auth: auth }) : null;
      function status(text) { el.accountState.textContent = text; }
      function renderLegacyImport() {
        if (!el.legacyEventImport || !el.legacyEventImportStatus) return;
        var claim = CalendarState.readClaim(localStorage);
        var rows = CalendarState.legacyRows(localStorage);
        var available = accountPhase === "ACCOUNT_READY" && readyUid &&
          ((claim && claim.account_id === readyUid) || (!claim && rows.length));
        el.legacyEventImport.hidden = !available;
        el.legacyEventImportStatus.hidden = !available;
        if (!available) { el.legacyEventImportStatus.textContent = ""; return; }
        if (claim) {
          var remaining = claim.entries.filter(function (entry) { return !entry.confirmed; }).length;
          el.legacyEventImport.textContent = "繼續匯入舊事件";
          el.legacyEventImportStatus.textContent = "這批舊事件已綁定目前帳號，尚有 " + remaining + " 筆等待雲端確認。";
        } else {
          el.legacyEventImport.textContent = "匯入此裝置的舊事件";
          el.legacyEventImportStatus.textContent = "偵測到 " + rows.length + " 筆未分帳號的舊事件；只有明確確認後才會綁定目前帳號。";
        }
      }
      function acceptCalendarServerResult(item, result) {
        var owner = readyUid || requestedUid;
        if (!item || item.account_id !== owner || !result) return;
        if (result.event) lifecycle.reconcileCalendarEvent(result.event);
        else if (result.status === "conflict" && item.payload && item.payload.id) lifecycle.discardCalendarEvent(item.payload.id);
        if (result.status === "applied" && item.payload && item.payload.legacy_import_key) {
          var confirmation = CalendarState.confirmLegacy(localStorage, owner, item.payload.legacy_import_key);
          if (confirmation.cleanup_pending) throw new Error(confirmation.cleanup_error || "legacy cleanup pending");
        }
        var current = lifecycle.state();
        CalendarState.saveCache(localStorage, owner, current.calendar_events || []);
        if (accountPhase === "ACCOUNT_READY" && readyUid === owner) {
          state.userEvents = CalendarState.visible(current.calendar_events || []);
          renderCalendar();
        }
        renderLegacyImport();
      }
      /* Settings, keywords and reads go to the server right away (they used to wait for the next
         page load, so another device, or a cleared cache, showed the old values). Only the newest
         pending settings row is sent: each one already carries the whole settings object. */
      var accountDrainRunning = false, accountDrainTimer = null;
      function scheduleAccountDrain() {
        clearTimeout(accountDrainTimer);
        accountDrainTimer = setTimeout(drainAccountOutbox, 400);
      }
      function drainAccountOutbox() {
        if (accountDrainRunning || accountPhase !== "ACCOUNT_READY" || !readyUid || !activeSyncAdapter) return Promise.resolve([]);
        var owner = readyUid;
        var outbox = new window.CyNewsAccountSync.Outbox(localStorage, owner);
        var items = outbox.pending().filter(function (item) { return item.type && item.type.indexOf("calendar.") !== 0; });
        if (!items.length) return Promise.resolve([]);
        var lastPreferences = items.filter(function (item) { return item.type === "preferences.upsert"; }).pop();
        var superseded = items.filter(function (item) { return item.type === "preferences.upsert" && item !== lastPreferences; }).map(function (item) { return item.id; });
        if (superseded.length) outbox.ack(superseded, null, owner);
        items = items.filter(function (item) { return superseded.indexOf(item.id) === -1; });
        accountDrainRunning = true;
        status("同步中");
        return items.reduce(function (chain, item) {
          return chain.then(function () {
            if (accountPhase !== "ACCOUNT_READY" || readyUid !== owner) throw new Error("account sync superseded");
            return activeSyncAdapter.sendMutation(item).then(function () { outbox.ack([item.id], null, owner); });
          });
        }, Promise.resolve()).then(function () {
          if (readyUid === owner) status("已同步");
        }).catch(function () {
          if (readyUid === owner) status("已存在此裝置，等待同步");
        }).finally(function () {
          accountDrainRunning = false;
        });
      }
      function drainCalendarOutbox() {
        if (calendarDrainRunning || accountPhase !== "ACCOUNT_READY" || !readyUid || !activeSyncAdapter) return Promise.resolve([]);
        var owner = readyUid;
        var outbox = new window.CyNewsAccountSync.Outbox(localStorage, owner);
        var items = outbox.pending().filter(function (item) { return item.type && item.type.indexOf("calendar.") === 0; });
        if (!items.length) return Promise.resolve([]);
        calendarDrainRunning = true;
        var done = [], continueDrain = false;
        return items.reduce(function (chain, item) {
          return chain.then(function () {
            if (accountPhase !== "ACCOUNT_READY" || readyUid !== owner) throw new Error("account sync superseded");
            return activeSyncAdapter.sendMutation(item).then(function (result) {
              acceptCalendarServerResult(item, result);
              done.push(item.id);
              outbox.ack([item.id], null, owner);
            });
          });
        }, Promise.resolve()).then(function () {
          if (readyUid === owner) status("已同步");
          continueDrain = true;
          return done;
        }).catch(function () {
          if (readyUid === owner) status("事件已保留在此裝置，等待同步");
          return done;
        }).finally(function () {
          calendarDrainRunning = false;
          if (continueDrain && readyUid === owner) {
            var remaining = new window.CyNewsAccountSync.Outbox(localStorage, owner).pending()
              .some(function (item) { return item.type && item.type.indexOf("calendar.") === 0; });
            if (remaining) setTimeout(drainCalendarOutbox, 0);
          }
        });
      }
      function enqueueLegacyClaim(claim) {
        (claim.entries || []).filter(function (entry) { return !entry.confirmed; }).forEach(function (entry) {
          queueAccountMutation("calendar.create", {
            id: entry.event_id, expected_version: 0, mutation_id: entry.mutation_id,
            title: entry.title, event_date: entry.event_date, notes: entry.notes,
            legacy_import_key: entry.legacy_import_key,
            outbox_id: "calendar-import:" + entry.legacy_import_key,
          });
        });
        drainCalendarOutbox();
      }
      if (el.legacyEventImport) el.legacyEventImport.addEventListener("click", function () {
        if (accountPhase !== "ACCOUNT_READY" || !readyUid) return;
        var claim = CalendarState.claimForAccount(localStorage, readyUid);
        if (!claim) {
          if (CalendarState.readClaim(localStorage)) return;
          if (!window.confirm("要把這個瀏覽器中的舊行事曆事件綁定並匯入目前帳號嗎？綁定後不能改交給其他帳號。")) return;
          try { claim = CalendarState.createLegacyClaim(localStorage, readyUid); }
          catch (_) { status("舊事件認領未完成，資料仍保留在此裝置"); return; }
        }
        enqueueLegacyClaim(claim);
        renderLegacyImport();
      });
      if (window.addEventListener) window.addEventListener("online", function () { drainCalendarOutbox(); });
      /* 誰在用：決定「今天」和「我的」顯示哪一種 */
      function setWho(who) {
        state.who = who;
        if (document.documentElement && document.documentElement.setAttribute) document.documentElement.setAttribute("data-who", who);
        if (el.accountSection) el.accountSection.hidden = who === "guest" || who === "checking";
        renderSideAccount();
        renderHome();
      }
      function showAnonymousShell(notice) {
        if (el.publicAccountEntry) el.publicAccountEntry.hidden = false;
        if (el.publicAccountLogin) el.publicAccountLogin.hidden = false;
        if (el.publicAccountSignUp) el.publicAccountSignUp.hidden = false;
        if (el.publicAccountLogout) el.publicAccountLogout.hidden = true;
        if (el.publicAccountEntry) el.publicAccountEntry.dataset.state = "anonymous";
        refreshGuestNotice();
        if (el.publicAccessStatus) el.publicAccessStatus.textContent = notice || "";
        state.guestNotice = notice || "";
        if (el.tabAdmin) el.tabAdmin.hidden = true;
        if (el.tabTimetable) el.tabTimetable.hidden = true;
        if (el.accountReapply) el.accountReapply.hidden = true;
        if (el.accountService) el.accountService.hidden = true;
        setWho("guest");
        /* 只有會員看得到的頁面不能留在畫面上 */
        if (["home", "latest", "activities", "sub"].indexOf(state.tab) === -1) switchTab("home");
      }
      /* 有登入紀錄、但還沒有上次的畫面可以用：不畫成訪客，說清楚正在確認 */
      function showCheckingShell() {
        if (el.publicAccountEntry) el.publicAccountEntry.hidden = true;
        setWho("checking");
        status("正在確認登入");
      }
      function showPendingAccountShell(message) {
        showAnonymousShell();
        if (el.publicAccountLogin) el.publicAccountLogin.hidden = true;
        if (el.publicAccountSignUp) el.publicAccountSignUp.hidden = true;
        if (el.publicAccountLogout) el.publicAccountLogout.hidden = false;
        if (el.publicAccountEntry) el.publicAccountEntry.dataset.state = "pending";
        if (el.publicAccessTitle) el.publicAccessTitle.textContent = "帳號已建立，正在等待核准";
        if (el.publicAccessLead) el.publicAccessLead.textContent = "你現在仍可搜尋所有公告；核准後不用重新登入，下次打開就能使用個人功能。";
        if (el.publicAccessStatus) el.publicAccessStatus.textContent = message;
        if (el.accountReapply) el.accountReapply.hidden = !(state.accountAccess && state.accountAccess.can_reapply);
        setWho("pending");
      }
      function showAccountShell() {
        if (el.publicAccountEntry) el.publicAccountEntry.hidden = true;
        setWho("member");
      }
      function setAccountUser(user) {
        state.accountUser = user || null;
        if (window.CyNewsCapabilities) window.CyNewsCapabilities.setAuthenticated(!!user);
        if (!user) state.accountAccess = null;
        state.nickname = window.CyNewsAccountAuth ? window.CyNewsAccountAuth.displayName(user) : "";
        var email = window.CyNewsAccountAuth ? window.CyNewsAccountAuth.displayEmail(user) : "";
        if (el.accountEmail) {
          el.accountEmail.textContent = email ? "登入信箱：" + email : "";
          el.accountEmail.hidden = !email;
        }
        renderGreeting(); renderProfile();
      }
      function applyServiceAccess() {
        var approved = !!(state.accountAccess && state.accountAccess.status === "approved");
        var full = approved && !isTimetableOnly();
        [el.tabAssistant, el.tabCalendar].forEach(function (node) { if (node) node.hidden = !full; });
        if (el.tabTimetable) el.tabTimetable.hidden = !approved;
        document.querySelectorAll(".full-service-only").forEach(function (node) { node.hidden = !full; });
        /* No service tiers any more: features are one policy for all members. */
        if (el.accountService) el.accountService.hidden = true;
        if (el.accountReapply) el.accountReapply.hidden = !(state.accountAccess && state.accountAccess.can_reapply);
        if (!full && ["assistant", "calendar"].indexOf(state.tab) !== -1) switchTab(approved ? "timetable" : "home");
        /* The member policy and school support decide the feature tabs; apply them last. */
        if (window.CyNewsCapabilities && window.CyNewsCapabilities.applyVisibility) window.CyNewsCapabilities.applyVisibility();
      }
      function adminFilters() {
        return {
          search: el.adminSearch ? el.adminSearch.value : "",
          status: el.adminStatusFilter ? el.adminStatusFilter.value : "all",
          role: el.adminRoleFilter ? el.adminRoleFilter.value : "all",
          service: "all",
          limit: 50,
          offset: state.adminOffset,
        };
      }
      function renderAdminAccounts(rows) {
        if (!el.adminAccounts) return;
        var owner = state.accountAccess && state.accountAccess.admin_role === "owner";
        state.adminTotal = rows.length ? Number(rows[0].total_count) || rows.length : 0;
        if (el.adminMetrics) el.adminMetrics.innerHTML = '<span><strong>' + esc(state.adminTotal) + '</strong> 筆符合條件</span><span>每頁最多 50 筆</span>';
        if (el.adminPage) el.adminPage.textContent = state.adminTotal ? "第 " + (Math.floor(state.adminOffset / 50) + 1) + " 頁" : "沒有資料";
        if (el.adminPrevious) el.adminPrevious.disabled = state.adminOffset === 0;
        if (el.adminNext) el.adminNext.disabled = state.adminOffset + rows.length >= state.adminTotal;
        el.adminAccounts.innerHTML = rows.length ? rows.map(function (row) {
          var statusLabel = row.status === "pending" ? "等待審核" : row.status === "approved" ? "已核准" : "已拒絕／已移除・可重新送審";
          var roleLabel = row.admin_role === "owner" ? "主要管理員" : row.admin_role === "co_admin" ? "聯席管理員" : "一般會員";
          /* Every regular member gets the same features (一般使用者功能, set by a primary
             administrator); administrators keep everything. No per-account tiers. */
          var featureLabel = row.admin_role ? "全部功能" : "一般使用者功能";
          var protectedAdmin = !!row.admin_role;
          var accessActions = protectedAdmin ? "" : (row.status === "approved" ? "" : '<button class="btn-primary" type="button" data-admin-access="approved" data-admin-user="' + esc(row.user_id) + '">核准</button>') + '<button class="btn-ghost danger-button" type="button" data-admin-access="rejected" data-admin-user="' + esc(row.user_id) + '">' + (row.status === "pending" ? "拒絕本次申請" : "移除存取權") + '</button>';
          var self = state.accountUser && row.user_id === state.accountUser.id;
          var roleAction = "";
          if (owner && !self && row.status === "approved") {
            if (row.admin_role === "owner") roleAction = '<button class="btn-ghost danger-button" type="button" data-admin-role="none" data-admin-user="' + esc(row.user_id) + '">移除主要管理員</button>';
            else if (row.admin_role === "co_admin") roleAction = '<button class="btn-ghost" type="button" data-admin-role="owner" data-admin-user="' + esc(row.user_id) + '">升為主要管理員</button><button class="btn-ghost danger-button" type="button" data-admin-role="none" data-admin-user="' + esc(row.user_id) + '">移除聯席管理員</button>';
            else roleAction = '<button class="btn-ghost" type="button" data-admin-role="owner" data-admin-user="' + esc(row.user_id) + '">設為主要管理員</button><button class="btn-ghost" type="button" data-admin-role="co_admin" data-admin-user="' + esc(row.user_id) + '">設為聯席管理員</button>';
          }
          return '<article class="admin-account"><div class="admin-account-main"><div class="admin-account-title"><strong>' + esc(row.email) + '</strong><span class="admin-role-badge" data-role="' + esc(row.admin_role || "member") + '">' + esc(roleLabel) + '</span></div><div class="admin-account-meta"><span>' + esc(statusLabel) + '</span><span>' + esc(featureLabel) + '</span><span>申請：' + esc(String(row.requested_at || "").slice(0, 10)) + '</span></div></div><div class="admin-account-actions">' + accessActions + roleAction + '</div></article>';
        }).join("") : '<p class="empty">目前沒有符合條件的帳號。</p>';
      }
      function loadAdminAccounts() {
        if (!accountAuth || !state.accountUser || !state.accountAccess || !state.accountAccess.is_admin || !el.adminAccounts) return;
        el.adminStatus.textContent = "讀取帳號申請中";
        accountAuth.getAdminAccounts(adminFilters()).then(function (rows) { el.adminStatus.textContent = ""; renderAdminAccounts(rows); }).catch(function () { el.adminStatus.textContent = "目前無法讀取帳號申請，請重新整理後再試。"; });
      }
      var classificationCategoryLabels = {
        academic_exam: "段考考試", course_selection: "課程選修", admission: "升學",
        student_affairs: "學務", club: "社團", competition: "競賽",
        event_learning: "研習活動", scholarship: "獎助學金", honor_roll: "榮譽榜",
        enrollment: "招生編班", administration: "行政公告", rules_policy: "規章政策",
        campus_service: "校園服務", other: "其他",
      };
      function classificationFilters() {
        var confidenceText = el.adminClassificationConfidence ? el.adminClassificationConfidence.value.trim() : "";
        var confidence = confidenceText === "" ? NaN : Number(confidenceText);
        confidence = Number.isFinite(confidence) && confidence >= 0 && confidence <= 1 ? confidence : null;
        if (el.adminClassificationLow && el.adminClassificationLow.checked) confidence = confidence === null ? 0.6 : Math.min(confidence, 0.6);
        return {
          mainCategory: el.adminClassificationMain ? el.adminClassificationMain.value : "all",
          subCategory: el.adminClassificationSub && el.adminClassificationSub.value.trim() || "all",
          school: el.adminClassificationSchool ? el.adminClassificationSchool.value : "all",
          academicYear: el.adminClassificationYear ? el.adminClassificationYear.value : "",
          confidenceMax: confidence,
          unclassifiedOnly: !!(el.adminClassificationUnclassified && el.adminClassificationUnclassified.checked),
        };
      }
      function renderAdminClassifications(rows) {
        if (!el.adminClassificationResults) return;
        state.classificationRows = rows;
        var visible = rows.slice(0, 200);
        if (el.adminClassificationMetrics) el.adminClassificationMetrics.innerHTML = '<span><strong>' + esc(rows.length) + '</strong> 筆符合條件</span><span>classification v1</span>' + (rows.length > visible.length ? '<span>畫面先顯示前 ' + esc(visible.length) + ' 筆</span>' : '');
        el.adminClassificationResults.innerHTML = visible.length ? visible.map(function (row) {
          var confidence = Math.round((Number(row.classification_confidence) || 0) * 100) + "%";
          var sources = Array.isArray(row.classification_sources) ? row.classification_sources.join(" → ") : "未提供";
          var category = classificationCategoryLabels[row.main_category] || row.main_category || "其他";
          return '<article class="cleanup-card" data-classification-id="' + esc(row.announcement_id) + '"><div class="cleanup-card-head"><div><h4>' + esc(row.title || "未命名公告") + '</h4><div class="cleanup-meta"><span>' + esc(row.school || "未知學校") + '</span><span>' + esc(category) + '／' + esc(row.sub_category || "other") + '</span><span>' + esc(row.academic_year || "未判定學年") + '</span><span>' + esc(row.data_layer || "ACTIVE") + '</span></div></div><span class="cleanup-confidence">' + esc(confidence) + '</span></div><div class="cleanup-reason"><span>分類來源：' + esc(sources) + '</span><span>版本：' + esc(row.classification_version) + '</span></div></article>';
        }).join("") : '<p class="empty">目前沒有符合條件的分類資料。</p>';
      }
      function loadAdminClassifications() {
        if (!accountAuth || !state.accountUser || !state.accountAccess || !state.accountAccess.is_admin || !el.adminClassificationResults) return;
        el.adminClassificationStatus.textContent = "正在唯讀載入分類資料…";
        accountAuth.listAnnouncementClassifications(classificationFilters()).then(function (rows) {
          renderAdminClassifications(rows);
          el.adminClassificationStatus.textContent = "已載入；此檢視不會修改分類資料。";
        }).catch(function () {
          state.classificationRows = [];
          el.adminClassificationStatus.textContent = "目前無法讀取分類資料，未變更任何資料。";
        });
      }
      var cleanupReasonLabels = {
        deadline_passed: "截止日期已過", event_ended: "活動已結束",
        term_ended: "所屬學期已結束", replaced: "可能已有新版取代",
      };
      var cleanupConfidenceLabels = { high: "高信心", medium: "中信心", low: "低信心" };
      function cleanupFilteredRows() {
        var confidence = el.adminCleanupConfidence ? el.adminCleanupConfidence.value : "all";
        var reason = el.adminCleanupReason ? el.adminCleanupReason.value : "all";
        var school = el.adminCleanupSchool ? el.adminCleanupSchool.value : "all";
        return state.cleanupCandidates.filter(function (row) {
          return (confidence === "all" || row.confidence === confidence) &&
            (reason === "all" || row.reason === reason) &&
            (school === "all" || String(row.item.school || "") === school);
        });
      }
      function renderCleanupCandidates() {
        if (!el.adminCleanupResults) return;
        var rows = cleanupFilteredRows(), all = state.cleanupCandidates;
        var reasonCounts = {};
        all.forEach(function (row) { reasonCounts[row.reason] = (reasonCounts[row.reason] || 0) + 1; });
        if (el.adminCleanupMetrics) el.adminCleanupMetrics.innerHTML = state.cleanupScanned ?
          '<span><strong>' + esc(all.length) + '</strong> 筆候選</span><span>高信心 ' + esc(all.filter(function (row) { return row.confidence === "high"; }).length) + '</span>' +
          Object.keys(cleanupReasonLabels).map(function (reason) { return '<span>' + esc(cleanupReasonLabels[reason]) + ' ' + esc(reasonCounts[reason] || 0) + '</span>'; }).join("") : "";
        el.adminCleanupResults.innerHTML = !state.cleanupScanned ? "" : rows.length ? rows.map(function (row) {
          var item = row.item || {};
          return '<article class="cleanup-card" data-cleanup-id="' + esc(row.announcement_id) + '"><div class="cleanup-card-head"><div><h4>' + esc(item.title || "未命名公告") + '</h4><div class="cleanup-meta"><span>' + esc(item.school_name || item.school || "未知學校") + '</span><span>公告日期：' + esc(item.date || "未提供") + '</span><span>' + esc(item.category || item.source_category || "未分類") + '</span></div></div><span class="cleanup-confidence" data-confidence="' + esc(row.confidence) + '">' + esc(cleanupConfidenceLabels[row.confidence]) + '</span></div><div class="cleanup-reason"><strong>疑似失效：' + esc(cleanupReasonLabels[row.reason]) + '</strong><span>' + esc(row.detail) + '</span>' + (row.related_date ? '<span>相關日期：' + esc(row.related_date) + '</span>' : '') + '</div><label class="cleanup-reference-label">歷史參考價值<select data-cleanup-reference="' + esc(row.announcement_id) + '"><option value="HIGH"' + (row.reference_value === "HIGH" ? " selected" : "") + '>HIGH：制度／長期規則</option><option value="MEDIUM"' + (row.reference_value === "MEDIUM" ? " selected" : "") + '>MEDIUM：歷年時程</option><option value="LOW"' + (row.reference_value === "LOW" ? " selected" : "") + '>LOW：單次活動</option><option value="NONE"' + (row.reference_value === "NONE" ? " selected" : "") + '>NONE：無後續價值</option></select></label><div class="cleanup-actions"><a class="btn-ghost" href="' + esc(item.url || "#") + '" target="_blank" rel="noopener">查看原公告</a><button class="btn-ghost" type="button" data-cleanup-action="keep" data-cleanup-id="' + esc(row.announcement_id) + '">保留</button><button class="btn-ghost danger-button" type="button" data-cleanup-action="archive" data-cleanup-id="' + esc(row.announcement_id) + '">歸檔並移除</button></div></article>';
        }).join("") : '<p class="empty">目前篩選條件下沒有疑似失效公告。</p>';
      }
      function archiveFilters() {
        return { school: el.adminArchiveSchool ? el.adminArchiveSchool.value : "all",
          category: el.adminArchiveCategory ? el.adminArchiveCategory.value : "all",
          academicYear: el.adminArchiveYear ? el.adminArchiveYear.value : "",
          semester: el.adminArchiveSemester ? el.adminArchiveSemester.value : "",
          referenceValue: el.adminArchiveReference ? el.adminArchiveReference.value : "all",
          search: el.adminArchiveSearch ? el.adminArchiveSearch.value : "", limit: 100, offset: 0 };
      }
      function renderArchivedAnnouncements() {
        if (!el.adminArchiveResults) return;
        if (el.adminArchiveMetrics) el.adminArchiveMetrics.innerHTML = '<span><strong>' + esc(state.archiveTotal) + '</strong> 筆 Archive</span><span>目前顯示 ' + esc(state.archivedAnnouncements.length) + ' 筆</span>';
        el.adminArchiveResults.innerHTML = state.archivedAnnouncements.length ? state.archivedAnnouncements.map(function (row) {
          var term = row.academic_year ? row.academic_year + ' 學年' + (row.semester ? '第 ' + row.semester + ' 學期' : '') : '未辨識學年';
          return '<article class="cleanup-card" data-archive-id="' + esc(row.announcement_id) + '"><div class="cleanup-card-head"><div><h4>' + esc(row.title) + '</h4><div class="cleanup-meta"><span>' + esc(row.school) + '</span><span>' + esc(row.category || '未分類') + '／' + esc(row.subcategory || '未細分') + '</span><span>' + esc(term) + '</span><span>' + esc(row.reference_value) + '</span></div></div><span class="admin-role-badge">歷史參考</span></div><div class="cleanup-reason"><span>歸檔原因：' + esc(cleanupReasonLabels[row.archive_reason] || row.archive_reason) + '</span><span>歸檔日期：' + esc(String(row.archived_at || '').slice(0, 10)) + '</span><span>附件：' + esc(row.attachment_count || 0) + '</span></div><div class="cleanup-actions"><a class="btn-ghost" href="' + esc(row.source_url || '#') + '" target="_blank" rel="noopener">原始公告</a><button class="btn-ghost" type="button" data-archive-restore="' + esc(row.announcement_id) + '">恢復為有效公告</button></div></article>';
        }).join('') : '<p class="empty">目前沒有符合條件的歷史公告。</p>';
      }
      function loadArchivedAnnouncements() {
        if (!isAdminAccount() || !accountAuth || !el.adminArchiveStatus) return;
        el.adminArchiveStatus.textContent='讀取歷史公告中…';
        accountAuth.listArchivedAnnouncements(archiveFilters()).then(function (rows) {
          state.archivedAnnouncements=(rows || []).filter(visibleSchool); state.archiveTotal=state.archivedAnnouncements.length;
          renderArchivedAnnouncements();
          el.adminArchiveStatus.textContent='已載入；歷史資料不會加入首頁或一般搜尋。';
        }).catch(function () { el.adminArchiveStatus.textContent='無法讀取歷史公告，未變更任何資料。'; });
      }
      function populateCleanupSchools(rows) {
        if (!el.adminCleanupSchool) return;
        var current = el.adminCleanupSchool.value || "all", schools = {};
        rows.forEach(function (row) { var item = row.item || {}; if (item.school) schools[item.school] = item.school_name || item.school; });
        el.adminCleanupSchool.innerHTML = '<option value="all">全部學校</option>' + Object.keys(schools).sort().map(function (id) { return '<option value="' + esc(id) + '">' + esc(schools[id]) + '</option>'; }).join("");
        if (current === "all" || schools[current]) el.adminCleanupSchool.value = current;
      }
      function loadCleanupCorpus() {
        return Promise.all(["data/announcements.json", "data/archive.json"].map(function (url) {
          return fetch(url + "?_=" + Date.now(), { cache: "no-store" }).then(function (response) {
            if (!response.ok) throw new Error(String(response.status));
            return response.json();
          }).then(function (json) { return restrictedMerge(url, json); });
        })).then(function (sets) {
          var byId = {};
          sets.forEach(function (set) { (set.items || []).filter(visibleSchool).forEach(function (item) { if (item && item.id && !state.deletedAnnouncements[item.id]) { applyMemberContent(item); byId[item.id] = item; } }); });
          return Object.keys(byId).map(function (id) { return byId[id]; });
        });
      }
      function scanAnnouncementCleanup() {
        if (!isAdminAccount() || !accountAuth || !window.CyNewsAnnouncementCleanup) return;
        el.adminCleanupScan.disabled = true;
        el.adminCleanupStatus.textContent = "正在載入完整公告並套用失效規則…";
        Promise.all([loadCleanupCorpus(), accountAuth.getAdminCleanupDecisions(), accountAuth.getMemberAnnouncementIndex().catch(function () { return []; })]).then(function (values) {
          values[2].forEach(function (row) { if (row && row.announcement_id) state.memberContent[row.announcement_id] = row; });
          values[0].forEach(applyMemberContent);
          state.cleanupCandidates = window.CyNewsAnnouncementCleanup.scan(values[0], values[1]);
          state.cleanupScanned = true;
          populateCleanupSchools(state.cleanupCandidates);
          if (el.adminCleanupFilters) el.adminCleanupFilters.hidden = false;
          el.adminCleanupStatus.textContent = "掃描完成，共列出 " + state.cleanupCandidates.length + " 筆，尚未歸檔任何公告。";
          renderCleanupCandidates();
        }).catch(function () {
          el.adminCleanupStatus.textContent = "掃描失敗：無法取得完整公告或管理員決策，未變更任何資料。";
        }).finally(function () { el.adminCleanupScan.disabled = false; });
      }
      function reviewCleanupCandidate(id, action, button) {
        var row = state.cleanupCandidates.find(function (candidateRow) { return candidateRow.announcement_id === id; });
        if (!row || (action !== "keep" && action !== "archive")) return;
        var card = button.closest("[data-cleanup-id]");
        var referenceSelect = card ? card.querySelector("select[data-cleanup-reference]") : null;
        if (referenceSelect) row.reference_value = referenceSelect.value;
        if (action === "archive" && !window.confirm("確定歸檔並移除此公告嗎？系統會先保存原始資料與既有附件關係，確認成功後才退出一般公告。")) return;
        button.disabled = true;
        el.adminCleanupStatus.textContent = action === "archive" ? "正在先寫入 Archive，驗證後移除 ACTIVE…" : "正在記錄保留決定…";
        accountAuth.reviewAnnouncementCleanup(row, action).then(function () {
          state.cleanupCandidates = state.cleanupCandidates.filter(function (candidateRow) { return candidateRow.announcement_id !== id; });
          if (action === "archive") {
            state.deletedAnnouncements[id] = true;
            delete state.memberContent[id];
            if (state.data && Array.isArray(state.data.items)) state.data.items = state.data.items.filter(function (item) { return item.id !== id; });
            renderAll();
          }
          el.adminCleanupStatus.textContent = action === "archive" ? "已歸檔並移除；Archive 與防復活紀錄均已建立。" : "已保留；內容未變時不會再次列出。";
          if (action === "archive" && el.adminArchivePanel && !el.adminArchivePanel.hidden) loadArchivedAnnouncements();
          populateCleanupSchools(state.cleanupCandidates);
          renderCleanupCandidates();
        }).catch(function () {
          button.disabled = false;
          el.adminCleanupStatus.textContent = "操作失敗，資料未變更；請確認管理員權限後再試。";
        });
      }
      function maybePromptNickname(user) {
        if (!user || !el.nicknameDialog || !el.nicknameInput) return;
        var metadata = user.user_metadata || {};
        var missingNickname = !window.CyNewsAccountAuth.normalizeNickname(metadata.nickname);
        var missingSchool = !preferredSchoolId() && !onlySchoolId();
        if (!missingNickname && !missingSchool) return;
        if (localStorage.getItem("cyNews.onboardingLater.v2:" + user.id) === "true") return;
        el.nicknameInput.value = state.nickname || "";
        if (el.nicknameSchool) el.nicknameSchool.value = preferredSchoolId() || onlySchoolId();
        if (typeof el.nicknameDialog.showModal === "function" && !el.nicknameDialog.open) {
          el.nicknameDialog.showModal();
        }
      }
      /* 關鍵字推播：問伺服器這台裝置是不是真的開著，再畫開關。 */
      function refreshKeywordPush(afterToggle) {
        var push = state.keywordPush;
        if (push.busy && afterToggle !== true) return Promise.resolve();  // 正在開或關，做完會自己再查一次
        push.ready = accountPhase === "ACCOUNT_READY";
        if (pushSetup() !== "ready" || !push.ready) { push.active = false; refreshNotifyState(); return Promise.resolve(); }
        return pushManager.current().then(function (result) { push.active = !!result.active; push.error = ""; })
          .catch(function () { push.active = false; push.error = "現在查不到這台有沒有開通知，請稍後再試。"; })
          .then(refreshNotifyState);
      }
      toggleKeywordPush = function () {
        var push = state.keywordPush;
        if (push.busy || accountPhase !== "ACCOUNT_READY") return;
        push.busy = true; push.error = ""; refreshNotifyState();
        var failed = "";
        (push.active ? pushManager.disable() : pushManager.enable()).catch(function (error) {
          failed = /permission/.test(String(error && error.message)) ? "" : "沒有設定成功，請稍後再試。";
        }).then(function () { return refreshKeywordPush(true); }).then(function () { push.busy = false; push.error = push.error || failed; refreshNotifyState(); });
      };
      function renderReminderPush() {
        refreshKeywordPush();
        if (!el.reminderPushToggle || !el.reminderPushState) return;
        /* 後台排程還沒啟用，或這台裝置不支援時，提醒根本送不出去：整塊不顯示，待辦的「設定提醒」也不顯示。 */
        state.reminderPushReady = !!(pushManager && pushManager.supported() && window.CYNEWS_ACCOUNT_CONFIG && window.CYNEWS_ACCOUNT_CONFIG.reminderPush === true);
        if (el.reminderPushSection) el.reminderPushSection.classList.toggle("is-ready", state.reminderPushReady);
        if (!state.reminderPushReady) return;
        el.reminderPushToggle.hidden = false;
        el.reminderPushToggle.disabled = accountPhase !== "ACCOUNT_READY";
        if (accountPhase !== "ACCOUNT_READY") {
          el.reminderPushToggle.textContent = "在此裝置開啟";
          el.reminderPushState.textContent = "請先登入並完成同步";
          return;
        }
        pushManager.current().then(function (result) {
          el.reminderPushToggle.textContent = result.active ? "在此裝置關閉" : "在此裝置開啟";
          el.reminderPushState.textContent = result.active ? "背景推播已開啟" : "背景推播未開啟";
          el.reminderPushToggle.dataset.active = result.active ? "true" : "false";
        }).catch(function () { el.reminderPushState.textContent = "無法讀取此裝置推播狀態"; });
      }
      function projectSubscriptions(rows) {
        var now = new Date().toISOString();
        var existing = {};
        notificationState.subscriptions.forEach(function (sub) {
          existing[sub.keyword.toLowerCase()] = sub;
        });
        return (rows || []).filter(function (row) { return !row.deleted_at && row.keyword; }).map(function (row) {
          var key = String(row.keyword).trim().toLowerCase();
          var old = existing[key];
          /* A subscription arriving from another device is new on this device:
             establish a local notification baseline now, never at its server age. */
          return { id: old ? old.id : String(row.id || "sub-" + key), keyword: row.keyword,
            createdAt: old ? old.createdAt : now };
        });
      }
      function publishState(merged, accountId) {
        state.activeAccountId = accountId || "anonymous";
        state.userEvents = CalendarState.visible(merged.calendar_events || []);
        saveUserEvents();
        notificationState.subscriptions = projectSubscriptions(merged.subscriptions);
        state.reads = {};
        (merged.reads || []).forEach(function (row) { if (row && row.announcement_id && row.read_at) state.reads[row.announcement_id] = row.read_at; });
        saveReads();
        NotificationState.save(notificationState);
        state.profile = window.CyNewsProfile.normalize(merged.preferences && merged.preferences.preferences && merged.preferences.preferences.profile);
        var schoolChanged = applyPreferredSchool(state.profile.school_id, false);
        state.assistantFeedback = window.CyNewsAssistantFeedback ? window.CyNewsAssistantFeedback.normalize(
          merged.preferences && merged.preferences.preferences && merged.preferences.preferences.assistant_feedback) : {};
        state.tasks = window.CyNewsTaskState ? window.CyNewsTaskState.visible(merged.tasks || []) : [];
        var notificationPreferences = merged.preferences && merged.preferences.preferences && merged.preferences.preferences.notification_preferences;
        state.personalizedNotifications = !!(notificationPreferences && notificationPreferences.personalized);
        var reminderPreferences = merged.preferences && merged.preferences.preferences && merged.preferences.preferences.reminder;
        state.reminderPreset = reminderPreferences && ["single", "standard", "dense", "custom"].indexOf(reminderPreferences.preset) !== -1 ? reminderPreferences.preset : "single";
        state.reminderCustomOffsets = reminderPreferences && typeof reminderPreferences.custom_offsets === "string" ? reminderPreferences.custom_offsets : "1";
        state.reminderRules = [];
        if (el.reminderPreset) el.reminderPreset.value = state.reminderPreset;
        if (el.reminderCustomOffsets) el.reminderCustomOffsets.value = state.reminderCustomOffsets;
        if (el.reminderCustomWrap) el.reminderCustomWrap.hidden = state.reminderPreset !== "custom";
        establishPersonalizedBaseline(accountId || "anonymous");
        renderProfile();
        renderPersonalizedSetting();
        renderLatest(); renderSub(); renderTasks(); renderToday(); renderBadge(); renderCalendar();
        renderReminderPush();
        renderLegacyImport();
        if (schoolChanged && state.data) fetchData(true);
        if (accountId && accountId !== "anonymous" && reminderAdapter && accountPhase === "ACCOUNT_READY") {
          var reminderGeneration = syncGeneration;
          reminderAdapter.listRules().then(function (rows) {
            if (reminderGeneration !== syncGeneration || readyUid !== accountId) return;
            state.reminderRules = rows;
            renderToday();
          }).catch(function () {
            if (reminderGeneration !== syncGeneration) return;
            state.reminderRules = [];
            if (el.reminderPushState) el.reminderPushState.textContent = "提醒規則暫時無法讀取";
          });
        }
        return merged;
      }
      /* ── 上次的畫面（session-shell.js）：同步完成後存一份，下次開站先畫；登出、換人、過期就丟掉 ── */
      var Session = window.CyNewsSession || null;
      function forgetLastScreen() {
        if (Session) Session.clear(localStorage);
        state.provisional = false;
        state.homeSeed = Session ? Session.readPublic(localStorage) : null;
        state.homeModel = null;
      }
      rememberScreen = function () {
        if (!Session || !state.homeModel) return;
        var model = state.homeModel, home = { news: model.news, deadlines: model.deadlines, deadlinesMine: model.deadlinesMine, events: model.events };
        if (state.who === "guest" && state.data) {
          Session.savePublic(localStorage, Object.assign({ capabilities: publicCapabilities }, home));
          return;
        }
        var ready = state.who === "member" ? accountPhase === "ACCOUNT_READY" && !!readyUid : state.who === "pending";
        if (!ready || state.provisional || !state.accountUser || !state.accountAccess) return;
        Session.save(localStorage, {
          uid: state.accountUser.id, nickname: state.nickname, grade: state.profile && state.profile.grade_level, class_name: state.profile && state.profile.class_name,
          access: state.accountAccess, capabilities: state.accountAccess.capabilities, home: home, timetable: model.timetable, tasks: model.tasks,
        });
      };
      /* 同一個帳號之前同步到這台裝置的那一份；沒有就是 null */
      function cachedAccountState(uid) {
        var key = window.CyNewsAccountSync.STATE_KEY_PREFIX;
        if (!key || localStorage.getItem(key + uid) == null) return null;
        return lifecycle.loadState(uid, null);
      }
      function showLastScreen(snapshot) {
        var uid = snapshot.uid, approved = snapshot.access.status === "approved";
        state.provisional = true;
        state.homeSeed = Object.assign({}, snapshot.home, { timetable: snapshot.timetable, tasks: snapshot.tasks });
        accountPhase = "ACCOUNT_RESOLVING";
        state.accountAccess = Object.assign({}, snapshot.access, { capabilities: snapshot.capabilities });
        setAccountUser({ id: uid, user_metadata: { nickname: snapshot.nickname } });
        if (window.CyNewsCapabilities && window.CyNewsCapabilities.restore) window.CyNewsCapabilities.restore(snapshot.capabilities, approved);
        el.accountLogin.hidden = true;
        el.accountLogout.hidden = false;
        if (!approved) { showPendingAccountShell("正在確認核准狀態。"); status("正在確認登入"); return; }
        var cached = cachedAccountState(uid);
        if (cached) publishState(cached, uid);
        else state.profile = window.CyNewsProfile.normalize({ school_id: onlySchoolId(), grade_level: snapshot.grade, class_name: snapshot.class_name });
        applyServiceAccess();
        if (el.tabAdmin) el.tabAdmin.hidden = !snapshot.access.is_admin;
        showAccountShell();
        status("正在確認登入");
      }
      /* 伺服器明確說「這個登入無效」，跟連不上網路是兩回事 */
      function loginRejected(error) {
        var code = String(error && error.code || ""), name = String(error && error.name || ""), http = Number(error && error.status);
        return http === 401 || http === 403 || /^PGRST30[0-3]$/.test(code) || name === "AuthSessionMissingError" ||
          /^(?:refresh_token_not_found|refresh_token_already_used|session_not_found|session_expired|bad_jwt|user_not_found|user_banned)$/.test(code) ||
          /identity changed/.test(String(error && error.message || ""));
      }
      function verificationFailed(error) {
        if (loginRejected(error)) {
          restoreAnonymous("登入過期了，請重新登入。");
          setAccountUser(null);
          status("未登入"); el.accountLogin.hidden = false; el.accountLogout.hidden = true;
          return;
        }
        if (state.provisional) { state.offline = true; status("連不上網路，先看上次的內容"); renderHome(); return; }
        if (state.who === "checking") showAnonymousShell("現在連不上登入服務，等一下再試。");
        if (!hasSignedInAccount()) status("未登入");
      }
      function clearAccountOwnedView() {
        forgetLastScreen();
        notificationState.subscriptions = [];
        state.reads = {};
        saveReads();
        NotificationState.save(notificationState);
        state.profile = loadVisitorContext();
        state.assistantFeedback = window.CyNewsAssistantFeedback ? window.CyNewsAssistantFeedback.normalize({}) : {};
        state.tasks = [];
        state.userEvents = [];
        state.personalizedNotifications = false;
        state.reminderPreset = "single";
        state.reminderCustomOffsets = "1";
        state.reminderRules = [];
        state.school = knownSchool(state.profile.school_id);
        state.archive = "none";
        state.archivePromise = null;
        if (el.reminderPreset) el.reminderPreset.value = "single";
        state.activeAccountId = "anonymous";
        establishPersonalizedBaseline("anonymous");
        renderProfile();
        renderPersonalizedSetting();
        renderLatest(); renderSub(); renderTasks(); renderToday(); renderBadge(); renderCalendar();
        renderReminderPush();
        renderLegacyImport();
      }
      /* 訪客：公開「會員摘要」開著時載入嘉中公告的摘要（資料庫只回嘉中），畫面重畫出「看內文」與摘要。 */
      function loadGuestContent() {
        if (!auth.getPublicCapabilities) return;
        auth.getPublicCapabilities().then(function (capabilities) {
          publicCapabilities = capabilities;
          renderHome();
          if (!capabilities.member_content) return;
          if (state.data) renderAll();
          return deferredMemberIndex(auth).then(function (rows) {
            if (hasSignedInAccount()) return;
            state.memberContent = {}; rows.forEach(function (row) { if (row && row.announcement_id) state.memberContent[row.announcement_id] = row; });
            if (state.data) { state.data.items.forEach(applyMemberContent); renderAll(); }
          });
        }).catch(function () { state.memberContent = {}; });
      }
      function restoreAnonymous(notice) {
        var wasSignedIn = !!state.accountUser;
        syncGeneration += 1;
        forgetLastScreen();
        state.offline = false;
        activeSyncAdapter = null;
        var anonymousState = lifecycle.logout();
        requestedUid = null;
        readyUid = null;
        accountPhase = "ANONYMOUS_READY";
        state.school = knownSchool(loadVisitorContext().school_id);
        localStorage.setItem(LS_SCHOOL, state.school);
        state.archive = "none";
        state.archivePromise = null;
        state.memberContent = {};
        state.detailCache = {};
        publishState(anonymousState, "anonymous");
        /* 同一支手機的下一個人不能看到上一個人的東西：對話、打開的公告、填到一半的表單都清掉 */
        if (wasSignedIn) {
          resetAssistantChat(true);
          if (el.detailDialog && el.detailDialog.open) closeDetailDialog();
          resetTaskForm();
          if (el.profileStatus) el.profileStatus.textContent = "";
        }
        showAnonymousShell(notice);
        loadGuestContent();
        if (state.data) fetchData(true);
      }
      function sync(uid, authRetry) {
        authRetry = authRetry || 0;
        var generation = ++syncGeneration;
        requestedUid = uid;
        readyUid = null;
        accountPhase = "ACCOUNT_RESOLVING";
        /* 畫面上已經是這個帳號上次的內容就留著，等伺服器的資料到了再換；是別人的或沒有，就清空。 */
        if (state.activeAccountId !== uid) {
          var cached = cachedAccountState(uid);
          clearAccountOwnedView();
          if (cached) publishState(cached, uid);
        }
        function stillCurrent() {
          if (generation !== syncGeneration || requestedUid !== uid) throw new Error("account sync superseded");
        }
        status("同步中");
        var merged = null;
        auth.getClient().then(function (client) {
          stillCurrent();
          accountPhase = "REMOTE_LOADING";
          var adapter = window.CyNewsSupabaseSync.createAdapter(client, { serviceLevel: state.accountAccess && state.accountAccess.service_level, isCurrent: function (currentUid) {
            return generation === syncGeneration && requestedUid === uid && currentUid === uid;
          }});
          activeSyncAdapter = adapter;
          var outbox = new window.CyNewsAccountSync.Outbox(localStorage, uid);
          return adapter.fetchRemoteState().then(function (remote) {
            stillCurrent();
            /* Do not mutate or publish account state until the verified UID's remote
               namespace has been fetched. The lifecycle remains anonymous while this
               transition is resolving, so no old account state can be adopted. */
            accountPhase = "MERGING";
            merged = lifecycle.login(uid, remote || {});
            /* Supabase is canonical. Rebuild the UID cache from remote rows,
               then replay only that UID's durable pending calendar mutations. */
            lifecycle.replaceCalendarEvents(remote && remote.calendar_events || []);
            outbox.pending().filter(function (item) { return item.type && item.type.indexOf("calendar.") === 0; })
              .forEach(function (item) { lifecycle.applyMutation(item.type, item.payload || {}); });
            merged = lifecycle.state();
            accountPhase = "SYNCING";
            return adapter.pushState(merged).then(function () {
              stillCurrent();
              return adapter.drain(outbox, function (item) {
                return adapter.sendMutation(item).then(function (result) {
                  if (item.type && item.type.indexOf("calendar.") === 0) acceptCalendarServerResult(item, result);
                  return result;
                });
              });
            });
          });
        }).then(function () {
          stillCurrent();
          merged = lifecycle.state();
          readyUid = uid;
          accountPhase = "ACCOUNT_READY";
          state.provisional = false;
          state.offline = false;
          publishState(merged, uid);
          status("已同步");
          el.accountLogin.hidden = true;
          if (el.accountSwitch) el.accountSwitch.hidden = false;
          el.accountLogout.hidden = false;
          if (el.accountDeleteCloud) { el.accountDeleteCloud.hidden = false; el.accountDeleteCloud.disabled = false; }
          maybePromptNickname(state.accountUser);
          renderReminderPush();
          drainCalendarOutbox();
        }).catch(function () {
          if (generation !== syncGeneration || requestedUid !== uid) return;
          /* An OAuth callback can expose a server-verified user a fraction before
             the data client begins attaching its bearer credential. Retry once in
             place; never publish another account or make this an endless loop. */
          if (!merged && authRetry === 0) {
            status("同步中");
            setTimeout(function () {
              if (generation === syncGeneration && requestedUid === uid) sync(uid, 1);
            }, 300);
            return;
          }
          if (merged) {
            merged = lifecycle.state();
            readyUid = uid;
            accountPhase = "ACCOUNT_READY";
            publishState(merged, uid);
            status("同步待完成");
            if (el.accountSwitch) el.accountSwitch.hidden = false;
            el.accountLogout.hidden = false;
            if (el.accountDeleteCloud) { el.accountDeleteCloud.hidden = false; el.accountDeleteCloud.disabled = false; }
          } else {
            status("已登入・同步待完成");
            if (el.accountDeleteCloud) el.accountDeleteCloud.hidden = true;
            el.accountLogin.hidden = true;
            if (el.accountSwitch) el.accountSwitch.hidden = false;
            el.accountLogout.hidden = false;
          }
        });
      }
      queueAccountMutation = function (type, payload) {
        if (type === "preferences.upsert" && payload && payload.preferences && payload.preferences.profile && lifecycle.active_account_id === window.CyNewsAccountSync.ANONYMOUS_ACCOUNT) return null;
        if (lifecycle.active_account_id === window.CyNewsAccountSync.ANONYMOUS_ACCOUNT) {
          if (accountPhase === "ANONYMOUS_READY") return lifecycle.applyMutation(type, payload);
          return null;
        }
        if (accountPhase !== "ACCOUNT_READY" || !readyUid || lifecycle.active_account_id !== readyUid) return null;
        var next = lifecycle.applyMutation(type, payload);
        var mutation = { type: type, payload: payload };
        if (payload && payload.outbox_id) mutation.id = payload.outbox_id;
        new window.CyNewsAccountSync.Outbox(localStorage, readyUid).enqueue(mutation);
        status("等待同步");
        if (type.indexOf("calendar.") !== 0) scheduleAccountDrain();
        if (type.indexOf("calendar.") === 0) {
          state.userEvents = CalendarState.visible(next.calendar_events || []);
          saveUserEvents();
          drainCalendarOutbox();
        }
        return next;
      };
      createTaskReminder = function (task) {
        if (accountPhase !== "ACCOUNT_READY" || !reminderAdapter) return Promise.reject(new Error("account not ready"));
        return reminderAdapter.upsertTask(task, state.reminderPreset, state.reminderCustomOffsets);
      };
      function handleVerifiedSession() {
        return auth.getVerifiedSession().then(function (session) {
          var uid = session && session.user && session.user.id;
          if (typeof uid === "string" && uid) {
            var pendingUsername = window.CyNewsAccountAuth.normalizeUsername(session.user && session.user.user_metadata && session.user.user_metadata.pending_username);
            if (pendingUsername) {
              return auth.claimUsername(pendingUsername).then(function () { return handleVerifiedSession(); }).catch(function () {
                status("帳號名稱無法啟用；請聯絡管理者協助。");
                return auth.getClient().then(function (client) { return client.auth["signOut"](); }).then(function () { restoreAnonymous(); setAccountUser(null); });
              });
            }
            /* 確認出來是另一個人：先把上一個人的畫面清掉再繼續 */
            if (state.activeAccountId !== "anonymous" && state.activeAccountId !== uid) clearAccountOwnedView();
            setAccountUser(session.user);
            return auth.getAccountAccess().then(function (access) {
              state.accountAccess = access;
              if (syncAdminSchoolView(access.status === "approved" && !!access.is_admin)) return;
              applyServiceAccess();
              if (access.status !== "approved") {
                if (state.activeAccountId !== "anonymous") { clearAccountOwnedView(); accountPhase = "ACCOUNT_RESOLVING"; }
                state.provisional = false;
                if (el.tabAdmin) el.tabAdmin.hidden = true;
                showPendingAccountShell(access.status === "rejected" ? "本次申請未通過或存取權已移除；這不是黑名單，你可以重新送審。" : "帳號已登入，等待管理員核准後才能使用個人功能。");
                status(access.status === "rejected" ? "未獲核准" : "等待核准");
                return;
              }
              showAccountShell();
              deferredMemberIndex(auth).then(function (rows) {
                if (!hasSignedInAccount()) return;
                state.memberContent = {};
                rows.forEach(function (row) { if (row && row.announcement_id) state.memberContent[row.announcement_id] = row; });
                if (state.data) {
                  state.data.items.forEach(applyMemberContent);
                  renderAll();
                }
              }).catch(function () {
                state.memberContent = {};
                if (el.publicAccessStatus) el.publicAccessStatus.textContent = "會員摘要暫時無法載入，仍可查看校網原文。";
              });
              if (el.tabAdmin) el.tabAdmin.hidden = !access.is_admin;
              loadAdminAccounts();
              if (uid === requestedUid) return;
            /* A verified session is authenticated before remote sync completes.
               Keep account controls truthful while the single transition runs. */
              status("已登入・同步中");
              el.accountLogin.hidden = true;
              if (el.accountSwitch) el.accountSwitch.hidden = false;
              el.accountLogout.hidden = false;
              if (el.accountDeleteCloud) el.accountDeleteCloud.hidden = true;
              sync(uid);
            }).catch(function (error) {
              /* 正在看上次的畫面，只是暫時問不到權限：畫面留著，不要變回訪客 */
              if (state.provisional && !loginRejected(error)) { verificationFailed(error); return; }
              state.accountAccess = null;
              if (el.tabAdmin) el.tabAdmin.hidden = true;
              showPendingAccountShell("帳號權限暫時無法確認，請稍後再試。");
              status("權限待確認");
            });
          } else if (requestedUid !== null || readyUid !== null || accountPhase !== "ANONYMOUS_READY") {
            if (syncAdminSchoolView(false)) return;
            restoreAnonymous(state.provisional ? "登入過期了，請重新登入。" : "");
            setAccountUser(null);
            if (el.accountDeleteCloud) el.accountDeleteCloud.hidden = true;
            status("未登入"); el.accountLogin.hidden = false;
            if (el.accountSwitch) el.accountSwitch.hidden = true;
            el.accountLogout.hidden = true;
          }
          if (!(typeof uid === "string" && uid)) {
            if (state.who !== "guest") showAnonymousShell();
            loadGuestContent();
          }
        });
      }
      function setPasswordSignInStep(step) {
        step = step === "password" ? "password" : "identifier";
        el.passwordAuthDialog.dataset.step = step;
        var passwordStep = step === "password";
        el.passwordAuthUsernameField.hidden = passwordStep;
        el.passwordAuthUsername.disabled = passwordStep;
        el.passwordAuthIdentitySummary.hidden = !passwordStep;
        el.passwordAuthIdentityText.textContent = passwordStep ? el.passwordAuthUsername.value.trim() : "";
        el.passwordAuthPasswordField.hidden = !passwordStep;
        el.passwordAuthPassword.disabled = !passwordStep;
        el.passwordResetRequest.hidden = !passwordStep;
        el.passwordSignIn.textContent = passwordStep ? "登入" : "繼續";
        el.passwordAuthHint.textContent = passwordStep ? "輸入密碼以完成登入。" : "先輸入 Email 或帳號名稱。";
        el.passwordAuthProgress.classList.toggle("is-password", passwordStep);
        var progressSteps = el.passwordAuthProgress.querySelectorAll("span");
        if (progressSteps[1]) progressSteps[1].classList.toggle("is-active", passwordStep);
      }
      function setPasswordAuthMode(mode) {
        mode = mode === "signup" || mode === "reset" ? mode : "signin";
        var signup = mode === "signup";
        var reset = mode === "reset";
        el.passwordAuthDialog.dataset.mode = mode;
        el.passwordAuthTitle.textContent = signup ? "建立帳號・第 1 步" : reset ? "重設密碼" : "登入校訊";
        el.passwordAuthHint.textContent = signup ? "設定帳號名稱、救援 Email 與密碼。完成 Email 驗證後，帳號會等待管理員核准。" : reset ? "輸入註冊時的救援 Email，我們會寄送重設連結。" : "先輸入 Email 或帳號名稱。";
        el.passwordAuthProgress.hidden = signup || reset;
        el.passwordAuthIdentitySummary.hidden = true;
        el.passwordAuthUsernameField.hidden = reset;
        el.passwordAuthUsername.disabled = reset;
        el.passwordAuthEmailField.hidden = !signup && !reset;
        el.passwordAuthEmail.disabled = !signup && !reset;
        el.passwordAuthPasswordField.hidden = reset;
        el.passwordAuthPassword.disabled = reset;
        el.passwordAuthPassword.autocomplete = signup ? "new-password" : "current-password";
        el.passwordSignIn.hidden = signup || reset;
        el.passwordSignUp.hidden = false;
        el.passwordSignUp.textContent = signup ? "建立帳號" : reset ? "寄送重設信" : "建立帳號";
        el.passwordSignUp.classList.toggle("btn-primary", signup || reset);
        el.passwordSignUp.classList.toggle("auth-text-button", !signup && !reset);
        el.passwordResetRequest.hidden = signup || reset;
        el.passwordAuthBack.hidden = !signup && !reset;
        el.passwordAuthBack.textContent = "返回登入";
        var signupPrompt = el.passwordSignUp.parentNode;
        var signupLead = signupPrompt && signupPrompt.querySelector("span");
        if (signupLead) signupLead.textContent = signup ? "資料都填好了？" : reset ? "想起密碼了？" : "沒有帳號？";
        if (!signup && !reset) setPasswordSignInStep("identifier");
      }
      function showPasswordAuth(mode) {
        if (!el.passwordAuthDialog || typeof el.passwordAuthDialog.showModal !== "function") { status("帳密登入介面暫時不可用"); return; }
        setPasswordAuthMode(mode);
        if (el.passwordGoogleLogin) el.passwordGoogleLogin.hidden = window.CYNEWS_ACCOUNT_CONFIG && window.CYNEWS_ACCOUNT_CONFIG.googleLoginUiEnabled === false;
        el.passwordAuthStatus.textContent = "";
        el.passwordAuthPassword.value = "";
        if (!el.passwordAuthDialog.open) el.passwordAuthDialog.showModal();
        (mode === "reset" ? el.passwordAuthEmail : el.passwordAuthUsername).focus();
      }
      function showPasswordRecovery() {
        if (!el.passwordRecoveryDialog || typeof el.passwordRecoveryDialog.showModal !== "function") return;
        el.passwordRecoveryPassword.value = "";
        el.passwordRecoveryConfirm.value = "";
        el.passwordRecoveryStatus.textContent = "";
        if (!el.passwordRecoveryDialog.open) el.passwordRecoveryDialog.showModal();
        el.passwordRecoveryPassword.focus();
      }
      function requestPasswordReset() {
        el.passwordAuthStatus.textContent = "寄送中";
        auth.resetPasswordForEmail(el.passwordAuthEmail.value).then(function () {
          el.passwordAuthPassword.value = "";
          el.passwordAuthStatus.textContent = "若此 Email 已註冊，重設信已寄出。";
        }).catch(function (error) {
          el.passwordAuthPassword.value = "";
          var code = String(error && error.code || "");
          if (code === "redirect_not_allowed") el.passwordAuthStatus.textContent = "這個網址尚未開放寄送重設信；請改用固定測試站。";
          else if (code === "over_email_send_rate_limit") el.passwordAuthStatus.textContent = "寄送太頻繁，請稍後再試。";
          else if (code === "email_address_not_authorized") el.passwordAuthStatus.textContent = "此 Email 暫時無法使用重設服務，請聯絡管理員。";
          else if (code === "invalid_email") el.passwordAuthStatus.textContent = "請輸入有效的救援 Email。";
          else el.passwordAuthStatus.textContent = "重設信暫時無法寄出，請稍後再試。";
        });
      }
      function beginPasswordSession(work, successMessage) {
        syncGeneration += 1;
        requestedUid = null;
        readyUid = null;
        accountPhase = "AUTHENTICATING";
        clearAccountOwnedView();
        el.passwordAuthStatus.textContent = "處理中";
        return work().then(function () {
          el.passwordAuthPassword.value = "";
          if (el.passwordAuthDialog.open) el.passwordAuthDialog.close();
          status(successMessage || "登入中");
          return handleVerifiedSession();
        }).catch(function () {
          el.passwordAuthPassword.value = "";
          el.passwordAuthStatus.textContent = "帳號或密碼錯誤；請再試一次。";
          status("未登入");
        });
      }
      if (el.passwordAuthForm) el.passwordAuthForm.addEventListener("submit", function (event) {
        event.preventDefault();
        var mode = el.passwordAuthDialog.dataset.mode || "signin";
        if (mode === "signup") { el.passwordSignUp.click(); return; }
        if (mode === "reset") { requestPasswordReset(); return; }
        if ((el.passwordAuthDialog.dataset.step || "identifier") === "identifier") {
          if (!el.passwordAuthUsername.value.trim()) { el.passwordAuthStatus.textContent = "請輸入 Email 或帳號名稱。"; el.passwordAuthUsername.focus(); return; }
          el.passwordAuthStatus.textContent = "";
          setPasswordSignInStep("password");
          el.passwordAuthPassword.focus();
          return;
        }
        beginPasswordSession(function () { return auth.signInWithIdentifier(el.passwordAuthUsername.value, el.passwordAuthPassword.value); });
      });
      if (el.passwordSignUp) el.passwordSignUp.addEventListener("click", function () {
        var mode = el.passwordAuthDialog.dataset.mode || "signin";
        if (mode === "signin") { setPasswordAuthMode("signup"); return; }
        if (mode === "reset") { requestPasswordReset(); return; }
        var username = el.passwordAuthUsername.value;
        var email = el.passwordAuthEmail.value;
        var password = el.passwordAuthPassword.value;
        el.passwordAuthStatus.textContent = "建立帳號中";
        auth.signUpWithPassword(email, password, "", username).then(function (result) {
          el.passwordAuthPassword.value = "";
          if (result.session) return auth.claimUsername(username).then(function () { if (el.passwordAuthDialog.open) el.passwordAuthDialog.close(); return handleVerifiedSession(); });
          el.passwordAuthStatus.textContent = "請到救援 Email 完成驗證，再用 Email 與密碼首次登入，即可啟用帳號名稱。";
        }).catch(function (error) { el.passwordAuthPassword.value = ""; el.passwordAuthStatus.textContent = window.CyNewsAccountAuth.signUpErrorMessage(error); });
      });
      if (el.passwordResetRequest) el.passwordResetRequest.addEventListener("click", function () { setPasswordAuthMode("reset"); el.passwordAuthStatus.textContent = ""; });
      if (el.passwordAuthBack) el.passwordAuthBack.addEventListener("click", function () { setPasswordAuthMode("signin"); el.passwordAuthStatus.textContent = ""; el.passwordAuthUsername.focus(); });
      if (el.passwordAuthChangeIdentifier) el.passwordAuthChangeIdentifier.addEventListener("click", function () { el.passwordAuthPassword.value = ""; el.passwordAuthStatus.textContent = ""; setPasswordSignInStep("identifier"); el.passwordAuthUsername.focus(); });
      if (el.passwordAuthCancel) el.passwordAuthCancel.addEventListener("click", function () { el.passwordAuthPassword.value = ""; el.passwordAuthDialog.close(); });
      if (el.adminRefresh) el.adminRefresh.addEventListener("click", loadAdminAccounts);
      if (el.adminFilters) el.adminFilters.addEventListener("submit", function (event) { event.preventDefault(); state.adminOffset = 0; loadAdminAccounts(); });
      if (el.adminPrevious) el.adminPrevious.addEventListener("click", function () { state.adminOffset = Math.max(0, state.adminOffset - 50); loadAdminAccounts(); });
      if (el.adminNext) el.adminNext.addEventListener("click", function () { if (state.adminOffset + 50 < state.adminTotal) { state.adminOffset += 50; loadAdminAccounts(); } });
      if (el.adminClassificationToggle) el.adminClassificationToggle.addEventListener("click", function () {
        var opening = el.adminClassificationPanel.hidden;
        el.adminClassificationPanel.hidden = !opening;
        el.adminClassificationToggle.setAttribute("aria-expanded", String(opening));
        if (opening) loadAdminClassifications();
      });
      if (el.adminClassificationRefresh) el.adminClassificationRefresh.addEventListener("click", loadAdminClassifications);
      if (el.adminClassificationFilters) el.adminClassificationFilters.addEventListener("submit", function (event) { event.preventDefault(); loadAdminClassifications(); });
      if (el.adminCleanupScan) el.adminCleanupScan.addEventListener("click", scanAnnouncementCleanup);
      [el.adminCleanupConfidence, el.adminCleanupReason, el.adminCleanupSchool].forEach(function (node) {
        if (node) node.addEventListener("change", renderCleanupCandidates);
      });
      if (el.adminCleanupResults) el.adminCleanupResults.addEventListener("click", function (event) {
        var button = event.target.closest("button[data-cleanup-action]");
        if (button) reviewCleanupCandidate(button.dataset.cleanupId, button.dataset.cleanupAction, button);
      });
      if (el.adminArchiveToggle) el.adminArchiveToggle.addEventListener("click", function () {
        var opening=el.adminArchivePanel.hidden; el.adminArchivePanel.hidden=!opening;
        el.adminArchiveToggle.setAttribute("aria-expanded", String(opening));
        if (opening) loadArchivedAnnouncements();
      });
      if (el.adminArchiveRefresh) el.adminArchiveRefresh.addEventListener("click", loadArchivedAnnouncements);
      if (el.adminArchiveFilters) el.adminArchiveFilters.addEventListener("submit", function (event) { event.preventDefault(); loadArchivedAnnouncements(); });
      if (el.adminArchiveResults) el.adminArchiveResults.addEventListener("click", function (event) {
        var button=event.target.closest("button[data-archive-restore]"); if (!button || !accountAuth) return;
        var id=button.dataset.archiveRestore;
        if (!window.confirm("確定將此歷史公告恢復為有效公告嗎？它之後仍可能再次被失效檢查列為候選。")) return;
        button.disabled=true; el.adminArchiveStatus.textContent="正在恢復公告…";
        accountAuth.restoreArchivedAnnouncement(id).then(function (item) {
          delete state.deletedAnnouncements[id];
          if (item && state.data && Array.isArray(state.data.items) && !state.data.items.some(function (row) { return row.id===id; })) state.data.items.push(item);
          renderAll(); loadArchivedAnnouncements();
        }).catch(function () { button.disabled=false; el.adminArchiveStatus.textContent="恢復失敗，Archive 與 ACTIVE 均保持原狀。"; });
      });
      if (el.adminAccounts) el.adminAccounts.addEventListener("click", function (event) {
        var button = event.target.closest("button[data-admin-access], button[data-admin-role]");
        if (!button || !accountAuth) return;
        var accessAction = button.dataset.adminAccess;
        var roleAction = button.dataset.adminRole;
        var userId = button.dataset.adminUser;
        if ((accessAction === "rejected" || roleAction === "none") && !window.confirm(accessAction === "rejected" ? "確定拒絕本次申請或移除此帳號的存取權嗎？帳號不會被封鎖，之後仍可重新送審。" : "確定移除此人的管理員身分嗎？系統不允許移除最後一位主要管理員。")) return;
        el.adminStatus.textContent = "處理中";
        var operation;
        if (roleAction) operation = accountAuth.setAdminRole(userId, roleAction);
        else {
          operation = accountAuth.updateAccountAccess(userId, accessAction, "full");
        }
        operation.then(function () { el.adminStatus.textContent = roleAction === "owner" ? "已設為主要管理員。" : roleAction === "co_admin" ? "已設為聯席管理員。" : roleAction === "none" ? "已移除管理員身分。" : accessAction === "approved" ? "帳號權限已更新。" : "存取權已移除；對方仍可重新送審。"; loadAdminAccounts(); }).catch(function () { el.adminStatus.textContent = "無法更新帳號狀態；請確認主要管理員權限，且不可移除最後一位主要管理員。"; });
      });
      if (el.accountReapply) el.accountReapply.addEventListener("click", function () {
        if (!accountAuth) return;
        el.accountReapply.disabled = true;
        status("重新送審中");
        accountAuth.requestAccountAccess().then(function () { el.accountReapply.hidden = true; return handleVerifiedSession(); }).catch(function () { status("重新送審失敗，請稍後再試"); }).finally(function () { el.accountReapply.disabled = false; });
      });
      if (el.passwordRecoveryForm) el.passwordRecoveryForm.addEventListener("submit", function (event) {
        event.preventDefault();
        var password = el.passwordRecoveryPassword.value;
        if (password !== el.passwordRecoveryConfirm.value) { el.passwordRecoveryStatus.textContent = "兩次密碼不一致。"; return; }
        el.passwordRecoveryStatus.textContent = "更新中";
        auth.updatePassword(password).then(function () {
          el.passwordRecoveryPassword.value = "";
          el.passwordRecoveryConfirm.value = "";
          el.passwordRecoveryStatus.textContent = "密碼已更新。";
          if (el.passwordRecoveryDialog.open) el.passwordRecoveryDialog.close();
          return handleVerifiedSession();
        }).catch(function () {
          el.passwordRecoveryPassword.value = "";
          el.passwordRecoveryConfirm.value = "";
          el.passwordRecoveryStatus.textContent = "無法更新密碼；請重新開啟重設連結。";
        });
      });
      if (el.passwordRecoveryCancel) el.passwordRecoveryCancel.addEventListener("click", function () { el.passwordRecoveryPassword.value = ""; el.passwordRecoveryConfirm.value = ""; el.passwordRecoveryDialog.close(); });
      if (el.passwordGoogleLogin) el.passwordGoogleLogin.addEventListener("click", function () { el.passwordAuthDialog.close(); el.accountLogin.dataset.googleLogin = "1"; el.accountLogin.click(); });
      if (el.publicAccountLogin) el.publicAccountLogin.addEventListener("click", function () { showPasswordAuth("signin"); });
      if (el.publicAccountSignUp) el.publicAccountSignUp.addEventListener("click", function () { showPasswordAuth("signup"); });
      if (el.publicAccountLogout) el.publicAccountLogout.addEventListener("click", function () {
        var detach = pushManager ? pushManager.disable() : Promise.resolve();
        forgetLastScreen();
        detach.then(function () { return auth.signOut(); }).then(function () { restoreAnonymous(); setAccountUser(null); status("未登入"); }).catch(function () { if (el.publicAccessStatus) el.publicAccessStatus.textContent = "登出失敗，請稍後再試。"; });
      });
      el.accountLogin.addEventListener("click", function () {
        if (el.accountLogin.dataset.googleLogin !== "1") { showPasswordAuth("signin"); return; }
        delete el.accountLogin.dataset.googleLogin;
        if (el.accountDeleteCloud) el.accountDeleteCloud.hidden = true;
        syncGeneration += 1;
        requestedUid = null;
        readyUid = null;
        accountPhase = "AUTHENTICATING";
        clearAccountOwnedView();
        status("前往 Google 登入中");
        auth.signInWithGoogle().then(function (result) {
          if (result && result.error) throw result.error;
        }).catch(function () { status("登入失敗，請稍後再試"); handleVerifiedSession().catch(function () {}); });
      });
      if (el.accountSwitch) el.accountSwitch.addEventListener("click", function () {
        if (el.accountDeleteCloud) el.accountDeleteCloud.hidden = true;
        syncGeneration += 1;
        requestedUid = null;
        readyUid = null;
        accountPhase = "AUTHENTICATING";
        clearAccountOwnedView();
        status("選擇 Google 帳號中");
        var detach = pushManager ? pushManager.disable() : Promise.resolve();
        detach.then(function () { return auth.signInWithGoogle({ forceAccountChooser: true }); }).then(function (result) {
          if (result && result.error) throw result.error;
        }).catch(function () { status("切換前無法安全停用此裝置推播，請稍後再試"); handleVerifiedSession().catch(function () {}); });
      });
      el.accountLogout.addEventListener("click", function () {
        if (el.accountDeleteCloud) el.accountDeleteCloud.hidden = true;
        syncGeneration += 1;
        requestedUid = null;
        readyUid = null;
        accountPhase = "AUTHENTICATING";
        clearAccountOwnedView();
        status("同步中");
        var detach = pushManager ? pushManager.disable() : Promise.resolve();
        detach.then(function () { return auth.signOut(); }).then(function () {
          restoreAnonymous();
          setAccountUser(null);
          status("未登入"); el.accountLogin.hidden = false;
          if (el.accountSwitch) el.accountSwitch.hidden = true;
          el.accountLogout.hidden = true;
        }).catch(function () { status("登出前無法安全停用此裝置推播，請稍後再試"); });
      });
      if (el.accountDeleteCloud) el.accountDeleteCloud.addEventListener("click", function () {
        if (accountPhase !== "ACCOUNT_READY" || !readyUid) return;
        if (!window.confirm("確定刪除這個登入帳號在本站同步的偏好、追蹤、閱讀紀錄、待辦與行事曆事件？此操作無法復原，但不會刪除 Google 帳號。")) return;
        var deletionUid = readyUid;
        var generation = ++syncGeneration;
        var dataDeleted = false;
        requestedUid = deletionUid;
        readyUid = null;
        accountPhase = "AUTHENTICATING";
        el.accountDeleteCloud.disabled = true;
        status("正在刪除已同步資料");
        var detach = pushManager ? pushManager.disable() : Promise.resolve();
        detach.then(function () { return auth.getClient(); }).then(function (client) {
          return window.CyNewsSupabaseSync.createAdapter(client, { isCurrent: function (currentUid) {
            return generation === syncGeneration && currentUid === deletionUid;
          }}).deleteOwnData();
        }).then(function () {
          dataDeleted = true;
          lifecycle.clearAccountData(deletionUid);
          clearAccountOwnedView();
          return auth.signOut();
        }).then(function () {
          restoreAnonymous();
          setAccountUser(null);
          status("已刪除同步資料並登出");
          el.accountLogin.hidden = false;
          if (el.accountSwitch) el.accountSwitch.hidden = true;
          el.accountLogout.hidden = true;
          el.accountDeleteCloud.hidden = true;
        }).catch(function () {
          if (generation !== syncGeneration) return;
          if (dataDeleted) {
            accountPhase = "AUTHENTICATING";
            status("同步資料已刪除，但登出未完成；請再按登出");
            el.accountDeleteCloud.hidden = true;
            el.accountLogout.hidden = false;
            return;
          }
          readyUid = deletionUid;
          accountPhase = "ACCOUNT_READY";
          status("刪除未完成，請稍後重試");
          el.accountDeleteCloud.disabled = false;
          el.accountDeleteCloud.hidden = false;
        });
      });
      /* Subscribe before the first session read. On an OAuth callback the client
         begins exchanging the URL grant as it is constructed; registering after
         the first read can miss that one SIGNED_IN event and leave the page at
         "已登入・同步待完成" until a manual reload. */
      var opening = Session ? Session.start(localStorage, window.location && window.location.href) : { who: "guest", snapshot: null };
      if (opening.snapshot) showLastScreen(opening.snapshot);
      else {
        state.homeSeed = Session ? Session.readPublic(localStorage) : null;
        if (opening.who === "checking") showCheckingShell();
        else {
          if (state.homeSeed && window.CyNewsCapabilities && window.CyNewsCapabilities.restorePublic) window.CyNewsCapabilities.restorePublic(state.homeSeed.capabilities);
          showAnonymousShell();
        }
      }
      auth.onAuthStateChange(function (event) { if (event === "PASSWORD_RECOVERY") { showPasswordRecovery(); return; } handleVerifiedSession().catch(verificationFailed); }).catch(function () {});
      auth.getClient().then(function () { return handleVerifiedSession(); })
        .catch(verificationFailed);
      /* 開站時沒有網路：連上之後自動再確認一次 */
      if (window.addEventListener) window.addEventListener("online", function () { if (state.provisional) handleVerifiedSession().catch(verificationFailed); });

      if (el.reminderPushToggle) el.reminderPushToggle.addEventListener("click", function () {
        if (!pushManager || accountPhase !== "ACCOUNT_READY") return;
        el.reminderPushToggle.disabled = true;
        el.reminderPushState.textContent = "更新此裝置中";
        var action = el.reminderPushToggle.dataset.active === "true" ? pushManager.disable() : pushManager.enable();
        action.then(renderReminderPush).catch(function (error) {
          el.reminderPushToggle.disabled = false;
          el.reminderPushState.textContent = /denied/.test(String(error && error.message)) ? "通知權限已被封鎖" : "推播設定失敗，請稍後再試";
        });
      });
      renderReminderPush();
    }

    function syncSubscriptions() {
      state.subscriptions = notificationState.subscriptions;
    }

    function esc(s) {
      return String(s == null ? "" : s).replace(/[&<>"']/g, function (c) {
        return { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c];
      });
    }

    function responseSource(response) {
      return response.headers && typeof response.headers.get === "function"
        ? response.headers.get("X-CyNews-Data-Source") : null;
    }

    function isFreshNetworkResponse(response) {
      var source = responseSource(response);
      if (source === "network") return true;
      if (source === "cache") return false;
      /* Before the new SW controls this page, a direct response is fresh. */
      return !(navigator.serviceWorker && navigator.serviceWorker.controller);
    }

    /* First load asks the browser to revalidate (a 304 when nothing changed) instead of
       downloading every file again; the refresh button still bypasses every cache. */
    function dataFetch(url, revalidate) {
      if (revalidate) {
        /* index.html 的 <head> 已提早開始下載第一份資料，這裡只接手一次 */
        var early = window.__cyNewsEarly, taken = early && early[url];
        if (taken) { delete early[url]; return taken; }
        return fetch(url, { cache: "no-cache" });
      }
      return fetch(url + "?_=" + Date.now(), { cache: "no-store" });
    }

    function fetchManifest(revalidate) {
      return dataFetch("data/schools/manifest.json", revalidate)
        .then(function (r) { if (!r.ok) throw new Error(r.status); return r.json(); });
    }

    /* 首屏快照（scraper/latest_slim.py 產生）：最新 ~300 則，約整份檔案的 1/25。
       還沒產生（部署後的第一次排程前）或抓不到時，自動退回完整檔案。 */
    function currentDataRequest(revalidate, schoolId) {
      schoolId = schoolId || state.school;
      if (schoolId === "all") return Promise.resolve({ url: "data/announcements.json", slim: "data/announcements-latest.json", manifest: null });
      /* 非公開學校（管理員才選得到）沒有公開分片：讀總檔、合併私有資料後只留這所學校 */
      if (SCHOOL_REGISTRY && !SCHOOL_REGISTRY.isPublic(schoolId) && restrictedOn()) {
        return Promise.resolve({ url: "data/announcements.json", slim: "data/announcements-latest.json", manifest: null, onlySchool: schoolId });
      }
      return fetchManifest(revalidate).then(function (manifest) {
        var school = (manifest.schools || []).find(function (row) { return row.id === schoolId; });
        if (!school || !school.current) throw new Error("unknown school shard");
        return { url: school.current, slim: /current\.json$/.test(school.current) ? school.current.replace(/current\.json$/, "latest.json") : "", manifest: manifest };
      }).catch(function () {
        return { url: "data/announcements.json", slim: "", manifest: null };
      });
    }

    function normalizeCurrentData(data, manifest) {
      if (manifest && data.school) {
        data.schools = manifest.schools || [];
        data.categories = manifest.categories || [];
        data.category_slugs = manifest.category_slugs || {};
      }
      data.schools = (data.schools || []).filter(visibleSchool);
      /* 校網原文已確認不存在（連續兩次 404）的公告不顯示 */
      data.items = (data.items || []).filter(function (item) { return visibleSchool(item) && !linkGone(item); });
      return data;
    }

    /* 問校務的回答引擎（qa-typo / answer-composer / assistant-qa，約 130KB 壓縮後）不擋公告列表：
       index.html 只放 <script type="text/lazy-assistant" data-lazy-src>，第一份公告畫出後才依序載入，
       載入完成再重畫一次（期限排序與問校務範例用得到）。要發問時若還沒載好會先等它。 */
    var assistantLoading = null;
    function ensureAssistant() {
      if (window.CyNewsAssistantQA) return Promise.resolve(true);
      if (assistantLoading) return assistantLoading;
      var tags = [];
      try { tags = Array.prototype.slice.call(document.querySelectorAll('script[type="text/lazy-assistant"][data-lazy-src]')); } catch (_) { tags = []; }
      if (!tags.length) return Promise.resolve(false);
      assistantLoading = tags.reduce(function (chain, tag) {
        return chain.then(function () {
          return new Promise(function (resolve) {
            var script = document.createElement("script");
            script.src = tag.getAttribute("data-lazy-src");
            script.onload = script.onerror = function () { resolve(); };
            document.head.appendChild(script);
          });
        });
      }, Promise.resolve()).then(function () {
        var ok = !!window.CyNewsAssistantQA;
        if (ok && state.data) renderAll();
        return ok;
      });
      return assistantLoading;
    }

    /* 已被刪除的公告編號（帳號服務的 RPC，要等 Supabase 載入才拿得到）：記在本機，
       下次開站畫面就能先濾掉，不必等網路；RPC 回來後再校正。 */
    var LS_DELETED = "cyNews.deletedIds.v1";
    function loadCachedDeletedIds() {
      try {
        var ids = JSON.parse(localStorage.getItem(LS_DELETED) || "[]");
        (Array.isArray(ids) ? ids : []).slice(0, 5000).forEach(function (id) { if (typeof id === "string") state.deletedAnnouncements[id] = true; });
      } catch (_) {}
    }
    function applyDeletedIds(ids) {
      var next = {}, grew = false;
      ids.forEach(function (id) { next[id] = true; if (!state.deletedAnnouncements[id]) grew = true; });
      state.deletedAnnouncements = next;
      try { localStorage.setItem(LS_DELETED, JSON.stringify(ids.slice(0, 5000))); } catch (_) {}
      if (grew && state.data && Array.isArray(state.data.items)) {
        state.data.items = state.data.items.filter(function (item) { return !state.deletedAnnouncements[item.id]; });
        renderAll();
      }
    }
    loadCachedDeletedIds();

    /* 會員摘要（每則公告的 summary／snippet，可能有數 MB）只有搜尋內文與問校務會用到，不該跟第一頁搶頻寬：
       等公告畫完、完整資料與問校務引擎都到了（或 12 秒後）才開始下載；發問時若還沒下載完會先等它。 */
    var memberGateOpen = null, memberGate = new Promise(function (resolve) { memberGateOpen = resolve; });
    var memberIndexPending = null;
    setTimeout(function () { memberGateOpen(); }, 12000);
    function deferredMemberIndex(auth) {
      var started = memberGate.then(function () { return auth.getMemberAnnouncementIndex(); });
      memberIndexPending = started;
      var clear = function () { if (memberIndexPending === started) memberIndexPending = null; };
      started.then(clear, clear);
      return started;
    }
    function waitForMemberIndex() {
      memberGateOpen();
      return memberIndexPending ? memberIndexPending.catch(function () {}).then(function () {}) : Promise.resolve();
    }

    function parseDataResponse(r, request, url) {
      if (!r.ok) throw new Error(r.status);
      return r.json().then(function (data) {
        if (request.onlySchool) {
          /* 管理員選了非公開學校：沒有可畫的公開資料，等私有資料合併完再畫（失敗就是空清單） */
          return restrictedMerge(url, data, request.force).then(function (merged) {
            merged = Object.assign({}, merged);
            merged.items = (merged.items || []).filter(function (item) { return String(item && item.school || "") === request.onlySchool; });
            return { data: normalizeCurrentData(merged, null), freshNetwork: isFreshNetworkResponse(r), url: url };
          });
        }
        return { data: normalizeCurrentData(data, request.manifest), freshNetwork: isFreshNetworkResponse(r), url: url };
      });
    }
    /* 「全部學校」：公開資料先畫（不等私有 bucket），管理員的私有資料到了再合併並重畫。 */
    function mergeRestrictedLater(url, base, school, force) {
      if (school !== "all" || !restrictedOn()) return;
      restrictedMerge(url, base, force).then(function (merged) {
        if (!merged || merged === base || state.data !== base || state.dataSchool !== school) return;
        var next = normalizeCurrentData(merged, null);
        next.items = next.items.filter(function (item) { return !state.deletedAnnouncements[item.id]; });
        next.items.forEach(applyMemberContent);
        state.data = next;
        renderAll();
      }).catch(function () {});
    }
    function withRestricted(result, school, force) {
      if (school !== "all" || !restrictedOn()) return Promise.resolve(result);
      return restrictedMerge(result.url, result.data, force).then(function (merged) {
        if (!merged || merged === result.data) return result;
        var next = normalizeCurrentData(merged, null);
        next.partial = result.data.partial;
        return Object.assign({}, result, { data: next });
      });
    }

    function fetchData(skipNotifications, options) {
      var revalidate = !!(options && options.revalidate);
      /* 公告列表不等帳號服務：已刪除清單在背景取回，回來後再校正畫面（見 applyDeletedIds）。 */
      if (accountAuth && typeof accountAuth.getDeletedAnnouncementIds === "function") {
        accountAuth.getDeletedAnnouncementIds().then(applyDeletedIds).catch(function () {});
      }
      var requestedSchool = state.school;
      var download = currentDataRequest(revalidate, requestedSchool).then(function (request) {
        request.force = !revalidate;
        /* 這所學校的資料還沒進來：先下載精簡快照畫出第一頁，完整檔案畫完後再背景載入。 */
        var wantSlim = !!request.slim && !window.__CYNEWS_NO_SLIM__ && (!state.data || state.dataSchool !== requestedSchool);
        if (wantSlim) {
          return dataFetch(request.slim, revalidate).then(function (r) {
            return parseDataResponse(r, request, request.slim).then(function (result) {
              if (!Array.isArray(result.data.items) || !result.data.items.length) throw new Error("empty slim");
              result.data.partial = true;
              return result;
            });
          }).catch(function () {
            return dataFetch(request.url, revalidate).then(function (r) { return parseDataResponse(r, request, request.url); });
          });
        }
        return dataFetch(request.url, revalidate).then(function (r) { return parseDataResponse(r, request, request.url); });
      });
      return download
        .then(function (result) {
          var data = result.data, usedCached = false;
          if (requestedSchool === "all" && restrictedOn()) {
            /* 重新整理時先用這頁已下載過的私有資料，畫面不會閃一下 */
            var cachedMerge = RESTRICTED.mergeCached(result.url, data);
            if (cachedMerge !== data) {
              var cachedData = normalizeCurrentData(cachedMerge, null);
              cachedData.partial = data.partial;
              data = cachedData; usedCached = true;
            }
          }
          if (Array.isArray(data.items)) data.items = data.items.filter(function (item) { return !state.deletedAnnouncements[item.id]; });
          var recentItems = Array.isArray(data.items) ? data.items.slice() : [];
          if (!Array.isArray(data.items)) data.items = [];
          data.items.forEach(applyMemberContent);
          if (state.archive === "loaded" && state.data) {
            /* 已載入過封存資料:重新抓的檔案只有近一年,把封存部分接回去 */
            var ids = {};
            data.items.forEach(function (it) { ids[it.id] = true; });
            state.data.items.forEach(function (it) {
              if (!ids[it.id] && !state.deletedAnnouncements[it.id]) data.items.push(it);
            });
          }
          state.data = data;
          state.dataSchool = requestedSchool;
          state.partial = !!data.partial;
          state.fullFailed = false;
          /* 換上了另一份資料（例如登入後切到自己的學校，又是精簡快照）：之前的完整檔下載屬於舊資料，
             不能再拿來用，否則 loadFullData() 一直回傳那個早已完成的舊下載，完整資料永遠不會來。 */
          fullPromise = null;
          renderAll();
          if (!usedCached || !revalidate) mergeRestrictedLater(result.url, data, requestedSchool, !revalidate);
          if (result.freshNetwork && !skipNotifications) processFreshRecentNotifications(recentItems);
          return { ok: true, freshNetwork: result.freshNetwork, generatedAt: data.generated_at || "" };
        })
        .catch(function () {
          if (!state.data) {
            el.list.innerHTML = '<p class="empty">目前離線且尚無快取資料,連上網路後再試一次。</p>';
          }
          return { ok: false, freshNetwork: false, generatedAt: state.data && state.data.generated_at || "" };
        });
    }

    /* 首屏只載入最新 ~300 則；搜尋、篩選分類、問校務、看到清單底端、切到其他分頁時才需要完整資料。
       第一頁畫完且問校務引擎載入後，也會在背景自動載入。 */
    var fullPromise = null;
    function loadFullData() {
      if (!state.partial || state.fullFailed) return Promise.resolve(state.data);
      if (fullPromise) return fullPromise;
      var school = state.dataSchool || state.school;
      var started = currentDataRequest(true, school).then(function (request) {
        return dataFetch(request.url, true).then(function (r) { return parseDataResponse(r, request, request.url); });
      }).then(function (result) {
        return withRestricted(result, school, false);
      }).then(function (result) {
        if (state.dataSchool !== school || !state.partial) return state.data;
        var data = result.data;
        data.items = (data.items || []).filter(function (item) { return !state.deletedAnnouncements[item.id]; });
        data.items.forEach(applyMemberContent);
        if (state.archive === "loaded" && state.data) {
          var ids = {};
          data.items.forEach(function (it) { ids[it.id] = true; });
          state.data.items.forEach(function (it) {
            if (!ids[it.id] && !state.deletedAnnouncements[it.id]) data.items.push(it);
          });
        }
        state.data = data;
        state.partial = false;
        renderAllChunked();
        return state.data;
      }).catch(function () {
        /* 下載期間已換成另一份資料：這次失敗是舊資料的事，不能把新資料標成失敗 */
        if (fullPromise !== started) return state.data;
        state.fullFailed = true;
        fullPromise = null;
        renderLatest();
        return state.data;
      });
      fullPromise = started;
      return started;
    }
    function needsFullData() {
      return !!state.partial && !state.fullFailed;
    }

    /* 歷史封存資料:開站不載,搜尋或篩選時才背景載入一次 */
    function ensureArchive() {
      if (!state.data || state.archive === "loaded") return Promise.resolve(state.data);
      if (state.archive === "loading" && state.archivePromise) return state.archivePromise;
      state.archive = "loading";
      renderLatest();
      var archiveUrl = state.school === "all" ? "data/archive.json" : "data/schools/" + encodeURIComponent(state.school) + "/archive.json";
      var archiveSchool = state.school;
      state.archivePromise = fetchShardedJson(archiveUrl)
        .then(function (arc) {
          /* 管理員看全部學校時，封存也要接上私有資料 */
          return archiveSchool === "all" ? restrictedMerge("data/archive.json", arc) : arc;
        })
        .then(function (arc) {
          var ids = {};
          state.data.items.forEach(function (it) { ids[it.id] = true; });
          (arc.items || []).forEach(function (it) {
            applyMemberContent(it);
            if (!ids[it.id] && !state.deletedAnnouncements[it.id] && !linkGone(it)) state.data.items.push(it);
          });
          state.archive = "loaded";
          renderAll();
          return state.data;
        })
        .catch(function () { state.archive = "none"; renderLatest(); return state.data; }); /* 離線等下次再試 */
      return state.archivePromise;
    }

    /* ── 篩選與比對 ── */
    function itemText(it) {
      return (it.title + " " + (canReadContent() ? (it.summary || "") + " " + (it.snippet || "") : "") + " " +
        (it.category || "") + " " + (Array.isArray(it.categories) ? it.categories.join(" ") : "") + " " + (it.source_category || "")).toLowerCase();
    }
    function applyMemberContent(it) {
      if (!it || !canReadContent()) return it;
      var member = state.memberContent[String(it.id)] || null;
      if (!member) return it;
      it.summary = member.summary || "";
      it.snippet = member.snippet || "";
      it.detail_revision = member.source_hash || "";
      return it;
    }
    /* Without content access, search reads titles only. The stripped copy is made once per notice, so search caches
       keyed by the notice object (fields, scores) keep working across keystrokes. */
    var guestCopies = typeof WeakMap !== "undefined" ? new WeakMap() : null;
    function searchableItem(it) {
      if (canReadContent()) return it;
      var copy = guestCopies && guestCopies.get(it);
      if (!copy) {
        copy = Object.assign({}, it, { summary: "", snippet: "", calendar_events: [], detail_ref: "", detail_available: false });
        if (guestCopies) guestCopies.set(it, copy);
      }
      return copy;
    }
    function queryScore(it, q) {
      if (!q) return true;
      var text = itemText(it);
      if (window.CyNewsSearchQuery) return window.CyNewsSearchQuery.announcementScore(searchableItem(it), q);
      return q.toLowerCase().split(/\s+/).filter(Boolean).every(function (tok) { return text.indexOf(tok) !== -1; }) ? 1 : 0;
    }
    function matchKeywords(it) {
      syncSubscriptions();
      return state.subscriptions.some(function (sub) { return NotificationState.keywordMatches(it, sub.keyword); });
    }
    /* 「近期」：有截止日的看有沒有過期，沒有截止日的看是不是最近 30 天發布的。 */
    var TRACK_DAYS = 30;
    function isCurrentNotice(it, today) {
      var Sort = window.CyNewsAnnouncementSort;
      var due = Sort ? Sort.deadline(it, today, window.CyNewsAssistantQA && window.CyNewsAssistantQA.titleDeadline) : "";
      if (due) return due >= today;
      var published = String(it.date || it.first_seen || "").slice(0, 10);
      return !!published && Date.parse(today) - Date.parse(published) <= TRACK_DAYS * 86400000;
    }
    function isNew(it) {
      return !!it.first_seen && (!state.lastSeen || it.first_seen > state.lastSeen);
    }
    function isUnread(it) { return isNew(it) && !state.reads[it.id]; }
    function isExplicitlyImportant(it) {
      return it && (it.important === true || it.importance === "high" || it.source_pin === "important");
    }
    function latestItems() {
      if (!state.data) return [];
      /* 嘉中公告的主＋次分類（category-labels.js）蓋過關鍵字規則的分類；還沒載到就用原本的。 */
      if (window.CyNewsCategoryLabels) window.CyNewsCategoryLabels.applyAll(state.data.items);
      /* 首屏快照只有最新 ~300 則：搜尋、篩選分類、改排序要看完整資料，先在背景載入，載完會自動重畫。 */
      if (needsFullData() && (state.q || state.cat !== "all" || state.sort !== "newest")) loadFullData();
      var candidates = state.data.items.filter(function (it) {
        if (!visibleSchool(it)) return false;
        if (state.school !== "all" && it.school !== state.school) return false;
        if (state.cat !== "all" && it.category !== state.cat &&
            !(Array.isArray(it.categories) && it.categories.indexOf(state.cat) !== -1)) return false;
        /* 資安通報、會計、人事等教職員公告不出現在「全部分類」；點「教職員」或搜尋仍找得到。 */
        if (state.cat === "all" && !state.q && it.category === "教職員") return false;
        return true;
      });
      if (state.q && window.CyNewsSearchQuery && typeof window.CyNewsSearchQuery.select === "function") {
        var originals = {};
        var searchable = candidates.map(function (item) { originals[item.id] = item; return searchableItem(item); });
        return window.CyNewsSearchQuery.select(searchable, state.q).map(function (row) { return originals[row.item.id] || row.item; });
      }
      var rows = candidates.map(function (it) {
        var score = queryScore(it, state.q);
        return score ? { item: it, score: score } : false;
      }).filter(Boolean);
      if (state.q) rows.sort(function (a, b) {
        return b.score - a.score || String(b.item.date || b.item.first_seen || "").localeCompare(String(a.item.date || a.item.first_seen || ""));
      });
      /* Keep low-confidence body-only matches as a fallback, but do not let them
         drown out strong title/category matches for a specific school task. */
      if (state.q && window.CyNewsSearchQuery && typeof window.CyNewsSearchQuery.cutoff === "function") {
        var floor = window.CyNewsSearchQuery.cutoff(rows.map(function (row) { return row.score; }));
        rows = rows.filter(function (row) { return row.score >= floor; });
      }
      return rows.map(function (row) { return row.item; });
    }
    function subItems() {
      if (!state.data) return [];
      var today = taipeiToday();
      return state.data.items.filter(function (it) { return visibleSchool(it) && matchKeywords(it) && isCurrentNotice(it, today); });
    }
    function newSubCount() {
      return subItems().filter(isNew).length;
    }

    /* ── 畫面渲染 ── */
    function displayDate(it) {
      /* 沒有公告日期時,退而顯示首次抓到的日期 */
      return String(it.date || "").slice(0, 10) || (it.first_seen || "").slice(0, 10) || "—";
    }
    function displaySnippet(it) {
      if (!canReadContent()) return "";
      return String(it && (it.summary || it.snippet) || "").replace(/\s+/g, " ").trim()
        .replace(/^作者\s*[：:]\s*.*?\s+發[佈布]日期\s*[：:]\s*\d{4}-\d{2}-\d{2}(?:\s+最後更新日期\s*[：:]\s*\d{4}-\d{2}-\d{2})?\s*/, "");
    }
    function displayTitle(it) {
      var title = String(it && it.title || "").replace(/\s+/g, " ").trim();
      var generic = title === "國立嘉義高中" || title === "國立嘉義女子高級中學";
      var valid = !generic && title.length >= 4 && /[0-9A-Za-z\u3400-\u9fff]/.test(title);
      if (valid) return title;
      /* Legacy RulingDigital records may contain the ::: access-key label.
         Use readable article text while the Actions-owned snapshot self-heals. */
      var snippet = displaySnippet(it);
      return snippet ? snippet.slice(0, 140) : "公告標題暫時無法解析";
    }
    function calendarEvents() {
      var announcementEvents = [];
      (state.data && state.data.items || []).forEach(function (it) {
        /* Only explicit, provenance-bearing event records enter the calendar.
           it.date is publication date and is intentionally never used here. */
        (Array.isArray(it.calendar_events) ? it.calendar_events : []).forEach(function (ev) {
          if (!ev || !/^\d{4}-\d{2}-\d{2}$/.test(ev.date) || !ev.title || !ev.provenance) return;
          if (state.calendarSchool !== "all" && it.school !== state.calendarSchool) return;
          announcementEvents.push({ id: "announcement:" + it.id + ":" + ev.date + ":" + ev.title,
            date: ev.date, endDate: ev.end_date || ev.date, title: ev.title, school: it.school_name, school_id: it.school,
            kind: ev.kind === "deadline" ? "deadline" : "announcement", url: it.url,
            sourceLabel: ev.kind === "deadline" ? "公告截止日期" : "公告事件" });
        });
      });
      return announcementEvents.concat(state.officialEvents.filter(function (ev) {
        return state.calendarSchool === "all" || ev.school_id === state.calendarSchool;
      })).concat((canEditCalendar() ? state.userEvents : []).map(function (ev) {
        return { id: ev.id, date: ev.date, endDate: ev.date, title: ev.title, notes: ev.notes,
          kind: "user", sourceLabel: "我的事件" };
      }));
    }
    function isoDate(y, m, d) { return y + "-" + String(m + 1).padStart(2, "0") + "-" + String(d).padStart(2, "0"); }
    function eventStart(ev) { return ev.start_date || ev.date || ""; }
    function eventEnd(ev) { return ev.end_date || ev.endDate || eventStart(ev); }
    function eventsForDate(day) {
      return calendarEvents().filter(function (ev) {
        var start = eventStart(ev), end = eventEnd(ev);
        return start && end && start <= day && day <= end && calendarForMe(ev);
      });
    }
    /* 記號只分用途：考試、放假、學校活動、公告截止、我的 */
    function calendarKind(ev) {
      if (ev.kind === "user") return "mine";
      if (ev.kind === "deadline") return "due";
      return window.CyNewsTodayView ? window.CyNewsTodayView.kind(ev.title) : "act";
    }
    function calendarKindLabel(ev) { return window.CyNewsTodayView ? window.CyNewsTodayView.kindLabel(calendarKind(ev)) : ev.sourceLabel; }
    /* 開關打開時，標題寫明是其他年級的學校活動先收起來；自己的事件和公告截止不受影響。 */
    function calendarForMe(ev) {
      var grade = state.profile && state.profile.grade_level;
      return !state.calendarMine || !grade || ev.kind === "user" || !window.CyNewsTodayView || window.CyNewsTodayView.forGrade(ev.title, grade);
    }
    function calendarSchoolOptions() {
      return [{ id: "all", short: "所有學校" }].concat((state.data && state.data.schools || []).filter(visibleSchool));
    }
    function preferredCalendarSchool() {
      var preferred = String(state.profile && state.profile.school_id || "");
      return calendarSchoolOptions().some(function (s) { return s.id === preferred && s.id !== "all"; }) ? preferred : "all";
    }
    /* 行事曆預設只看個人設定的學校；使用者在選單改看其他學校或「所有學校」才記住。
       學校變多時，行事曆不會一打開就混進所有學校的事件。 */
    function syncCalendarSchool() {
      var schools = calendarSchoolOptions();
      var preferred = preferredCalendarSchool();
      var choice = state.calendarSchoolChoice;
      state.calendarSchool = choice && schools.some(function (s) { return s.id === choice; }) ? choice : preferred;
      if (!el.calendarSchoolFilter) return;
      el.calendarSchoolFilter.innerHTML = schools.map(function (s) {
        var label = s.id === preferred && s.id !== "all" ? s.short + "（我的學校）" : s.short;
        return '<option value="' + esc(s.id) + '">' + esc(label) + "</option>";
      }).join("");
      el.calendarSchoolFilter.value = state.calendarSchool;
    }
    function renderCalendar() {
      syncCalendarSchool();
      if (el.addEvent) el.addEvent.hidden = !canEditCalendar();
      if (!canEditCalendar() && el.eventFormWrap) el.eventFormWrap.hidden = true;
      var grade = Number(state.profile && state.profile.grade_level) || 0;
      if (el.calendarMineWrap) el.calendarMineWrap.hidden = !grade;
      if (el.calendarMine) el.calendarMine.checked = !!state.calendarMine;
      var y = state.calendarMonth.getFullYear(), m = state.calendarMonth.getMonth();
      el.calendarTitle.textContent = y + " 年 " + (m + 1) + " 月";
      var first = new Date(y, m, 1), start = new Date(y, m, 1 - first.getDay()), today = taipeiToday();
      var html = ["日", "一", "二", "三", "四", "五", "六"].map(function (d) { return '<div class="calendar-weekday">' + d + '</div>'; }).join("");
      var cells = Math.ceil((first.getDay() + new Date(y, m + 1, 0).getDate()) / 7) * 7;
      for (var i = 0; i < cells; i++) {
        var day = new Date(start); day.setDate(start.getDate() + i);
        var key = isoDate(day.getFullYear(), day.getMonth(), day.getDate()), evs = eventsForDate(key);
        var classes = "calendar-day" + (day.getMonth() !== m ? " is-outside" : "") + (key === today ? " is-today" : "") + (key === state.calendarSelected ? " is-selected" : "");
        var marks = evs.map(calendarKind).filter(function (k, at, all) { return all.indexOf(k) === at; }).slice(0, 4);
        html += '<button type="button" class="' + classes + '" data-day="' + key + '" aria-pressed="' + (key === state.calendarSelected) + '" aria-label="' + (day.getMonth() + 1) + ' 月 ' + day.getDate() + ' 日，' + (evs.length ? evs.length + ' 件事' : '沒有事情') + '"><span class="day-number">' + day.getDate() + '</span>' +
          '<span class="day-marks">' + marks.map(function (k) { return '<i class="mark is-' + k + '"></i>'; }).join("") + '</span>' +
          evs.slice(0, 2).map(function (ev) { return '<span class="day-event is-' + calendarKind(ev) + '">' + esc(ev.title) + '</span>'; }).join("") + '</button>';
      }
      el.calendarGrid.innerHTML = html;
      renderAgenda(state.calendarSelected);
    }
    function renderAgenda(day) {
      var evs = eventsForDate(day);
      window.__cyNewsCalendarHandlers = {
        edit: function (id) {
          var row = state.userEvents.find(function (ev) { return ev.id === id; });
          if (!row) return;
          state.eventEditingId = row.id; el.eventFormTitle.textContent = "編輯自己的事件";
          el.eventTitle.value = row.title; el.eventDate.value = row.date; el.eventNotes.value = row.notes || "";
          el.eventFormWrap.hidden = false; el.eventTitle.focus();
        },
        remove: function (id) {
          removeUserEvent(id);
        },
      };
      el.agendaTitle.textContent = day === taipeiToday() ? "今天" : md(day) + " 星期" + ["日", "一", "二", "三", "四", "五", "六"][new Date(day + "T00:00:00Z").getUTCDay()];
      el.agenda.innerHTML = evs.length ? evs.map(function (ev) {
        var start = eventStart(ev), end = eventEnd(ev);
        var range = start !== end ? '<span>' + md(start) + ' 到 ' + md(end) + '</span>' : '';
        return '<article class="agenda-item"><i class="mark is-' + calendarKind(ev) + '"></i><div class="row-main"><h4>' + esc(ev.title) + '</h4><p class="row-meta"><span>' + esc(calendarKindLabel(ev)) + '</span>' + range + (ev.notes ? '<span>' + esc(ev.notes) + '</span>' : '') + '</p>' + (ev.url && ev.kind !== "user" ? '<a href="' + esc(ev.url) + '" target="_blank" rel="noopener">查看原始公告 ↗</a>' : '') + (ev.kind === "user" ? '<div class="event-actions"><button type="button" class="link-btn" data-edit-event="' + esc(ev.id) + '">編輯</button><button type="button" class="link-btn danger-button" data-delete-event="' + esc(ev.id) + '">刪除</button></div>' : '') + '</div></article>';
      }).join("") : '<p class="empty">這天沒有排事情。</p>';
      if (el.agendaNext && window.CyNewsTodayView) {
        var later = calendarEvents().filter(function (ev) { return eventStart(ev) > day && calendarForMe(ev); })
          .sort(function (a, b) { return eventStart(a).localeCompare(eventStart(b)); }).slice(0, 5)
          .map(function (ev) { return { title: ev.title, start_date: eventStart(ev), end_date: eventEnd(ev), kind_id: calendarKind(ev) }; });
        el.agendaNext.innerHTML = later.length ? window.CyNewsTodayView.nextHTML(later, taipeiToday()) : '<li class="empty">學校還沒公布更後面的行事曆。</li>';
      }
      Array.prototype.forEach.call(el.agenda.querySelectorAll("button[data-edit-event]"), function (button) {
        button.addEventListener("click", function () {
          editUserEvent(button.dataset.editEvent);
        });
      });
      Array.prototype.forEach.call(el.agenda.querySelectorAll("button[data-delete-event]"), function (button) {
        button.addEventListener("click", function () {
          removeUserEvent(button.dataset.deleteEvent);
        });
      });
    }
    function loadOfficialEvents() {
      /* no-cache：沒改過時伺服器只回「沒變」，不必每次開站重新下載整份 */
      return fetch("data/calendar-events.json", { cache: "no-cache" }).then(function (r) { return r.ok ? r.json() : []; }).then(function (rows) { return restrictedMerge("data/calendar-events.json", rows); }).then(function (rows) {
        state.officialEvents = Array.isArray(rows) ? rows.filter(function (ev) {
          return ev && visibleSchool(ev) && (ev.start_date || ev.date) && ev.title && ev.provenance &&
            /^\d{4}-\d{2}-\d{2}$/.test(ev.start_date || ev.date) &&
            /^\d{4}-\d{2}-\d{2}$/.test(ev.end_date || ev.start_date || ev.date);
        }) : [];
        state.loaded.events = true;
        if (state.tab === "calendar") renderCalendar();
        renderTodayLazy();
      }).catch(function () {});
    }
    function loadCalendarStatus() {
      fetch("data/calendar-source-status.json?_=" + Date.now(), { cache: "no-store" }).then(function (r) {
        if (!r.ok) throw new Error(r.status);
        return r.json();
      }).then(function (status) { return restrictedMerge("data/calendar-source-status.json", status); }).then(function (status) {
        var rows = Array.isArray(status) ? status : (Array.isArray(status && status.schools) ? status.schools : []);
        if (state.calendarSchool !== "all") rows = rows.filter(function (row) { return String(row.school_id || row.id || "") === state.calendarSchool; });
        state.calendarStatus = rows.length && rows.every(function (row) { return row.status === "official_complete" && !row.review_pending; }) ? "complete" : "partial";
        renderHome();
      }).catch(function () { state.calendarStatus = "partial"; renderHome(); });
    }
    function loadTimetables() {
      return fetch("data/class-timetables.json", { cache: "no-cache" }).then(function (response) {
        if (!response.ok) throw new Error(String(response.status));
        return response.json();
      }).then(function (data) { return restrictedMerge("data/class-timetables.json", data); }).then(function (data) {
        state.timetables = Array.isArray(data && data.timetables) ? data.timetables.filter(visibleSchool) : [];
        state.loaded.timetables = true; state.loaded.timetablesFailed = false;
        renderHome();
      }).catch(function () { state.loaded.timetablesFailed = true; renderHome(); });
    }
    function officialTimetableUrl(value) {
      try {
        var url = new URL(String(value || ""), window.location.href);
        return url.protocol === "https:" && url.hostname === "www.cysh.cy.edu.tw" ? url.href : "";
      } catch (_) { return ""; }
    }
    function timetableSchool(id) {
      var school = id && window.CyNewsSchoolRegistry && window.CyNewsSchoolRegistry.find(id);
      return !!(school && school.capabilities && school.capabilities.class_timetable);
    }
    function timetableForProfile() {
      var profile = state.profile || {};
      var className = String(profile.class_name || "").trim();
      var schoolId = preferredSchoolId();
      if (!timetableSchool(schoolId) || !/^\d{3}$/.test(className)) return null;
      var candidates = (state.timetables || []).filter(function (row) {
        return row && row.school_id === schoolId && Array.isArray(row.classes);
      }).sort(function (left, right) {
        var leftTerm = Number(left.academic_year || 0) * 2 + Number(left.semester || 0);
        var rightTerm = Number(right.academic_year || 0) * 2 + Number(right.semester || 0);
        if (leftTerm !== rightTerm) return rightTerm - leftTerm;
        return (right.version === "formal" ? 1 : 0) - (left.version === "formal" ? 1 : 0);
      });
      for (var index = 0; index < candidates.length; index += 1) {
        var classRow = candidates[index].classes.find(function (row) { return String(row && row.class_name || "") === className; });
        if (classRow && Array.isArray(classRow.slots)) return { timetable: candidates[index], classRow: classRow };
      }
      return null;
    }
    function timetableTime(value) {
      var raw = String(value == null ? "" : value).trim();
      return /^\d{4}$/.test(raw) ? raw.slice(0, 2) + ":" + raw.slice(2) : raw;
    }
    /* 整週課表；現在這一節和今天那一欄標出來 */
    function timetableHTML() {
      var profile = state.profile || {}, schoolId = preferredSchoolId();
      var className = String(profile.class_name || "").trim();
      if (!schoolId) return '<p class="empty">先到「我的」填好資料，才能顯示課表。</p>';
      if (!timetableSchool(schoolId)) return '<p class="empty">目前只讀取學校已公開的班級課表。</p>';
      if (!/^\d{3}$/.test(className)) return '<div class="notice-card"><h3>填好班級就能看課表</h3><p>三位數班級，例如 ' + ((Number(profile.grade_level) || 1) + "01") + '。</p><div class="access-actions"><button type="button" class="btn-primary" data-home-class>填班級</button></div></div>';
      var found = timetableForProfile();
      if (!found) return '<p class="empty">' + (state.loaded.timetables ? "校方目前沒有這個班級可讀取的公開課表。" : "現在讀不到課表，等一下再試。") + '</p>';
      var row = found.timetable, View = window.CyNewsTodayView, now = View ? View.clock() : { day: taipeiToday(), time: "" };
      var today = "星期" + ["日", "一", "二", "三", "四", "五", "六"][new Date(now.day + "T00:00:00Z").getUTCDay()];
      var sourceUrl = officialTimetableUrl(row.source_url);
      var weekdays = ["星期一", "星期二", "星期三", "星期四", "星期五"], periods = {};
      found.classRow.slots.forEach(function (slot) { if (!periods[slot.period]) periods[slot.period] = slot; });
      var body = Object.keys(periods).map(Number).sort(function (a, b) { return a - b; }).map(function (period) {
        var start = timetableTime(periods[period].start), end = timetableTime(periods[period].end), on = start <= now.time && now.time < end;
        return '<tr><th scope="row"><span class="visually-hidden">第 ' + period + ' 節 </span>' + esc(start) + '<br>' + esc(end) + '</th>' + weekdays.map(function (day) {
          var slot = found.classRow.slots.find(function (item) { return item.weekday === day && Number(item.period) === period; });
          return '<td' + (day === today ? ' class="' + (on ? "is-now" : "is-today") + '"' : "") + '>' + esc(slot && slot.subject || "") + '</td>';
        }).join("") + '</tr>';
      }).join("");
      return '<div class="list-bar"><h3 class="table-title">' + esc(found.classRow.class_name) + ' 班，' + esc(row.academic_year) + ' 學年第' + (Number(row.semester) === 2 ? "二" : "一") + '學期</h3><button type="button" class="link-btn" data-home-class>換班級</button></div>' +
        '<table class="timetable"><thead><tr><th scope="col"><span class="visually-hidden">時間</span></th>' + weekdays.map(function (day) { return '<th scope="col"' + (day === today ? ' class="is-today"' : "") + '>' + day.slice(2) + '</th>'; }).join("") + '</tr></thead><tbody>' + body + '</tbody></table>' +
        '<p class="hint">深色格子是現在這一節。課表來自學校公布的' + (row.version === "formal" ? "正式" : "試行") + '班級課表' + (sourceUrl ? '，<a href="' + esc(sourceUrl) + '" target="_blank" rel="noopener noreferrer">看校方公告 ↗</a>' : '') + '。考試週照考試時間表。</p>';
    }
    /* 這則公告是不是跟自己有關：年級、班級、關注內容或追蹤的關鍵字有對到，不是只有同校 */
    function personalReason(it) {
      if (!window.CyNewsRelevance || !window.CyNewsProfile || !window.CyNewsSchoolRegistry) return "";
      var result = window.CyNewsRelevance.calculate(it, state.profile, window.CyNewsSchoolRegistry);
      if (result.not_for_me || result.school_mismatch) return "";
      var labels = result.reasons.filter(function (row) { return /^(?:grade_explicit|class_explicit|tracked_keyword|tracked_category|interest)$/.test(row.rule); }).map(function (row) { return row.label; });
      state.subscriptions.forEach(function (sub) { var kw = String(sub.keyword || ""); if (kw && labels.indexOf(kw) === -1 && String(it.title || "").toLowerCase().indexOf(kw.toLowerCase()) !== -1) labels.push(kw); });
      return labels.slice(0, 3).join("・");
    }
    /* 截止日標籤：三天內用紅色 */
    function duePill(it) {
      var Sort = window.CyNewsAnnouncementSort;
      if (!Sort) return "";
      var u = Sort.urgency(it, taipeiToday(), window.CyNewsAssistantQA && window.CyNewsAssistantQA.titleDeadline);
      return u.due && u.days >= 0 ? '<span class="pill' + (u.days <= 3 ? " is-hot" : "") + '" title="截止日 ' + esc(u.due) + '">' + esc(u.days === 0 ? "今天截止" : u.days === 1 ? "明天截止" : md(u.due) + " 截止") + '</span>' : "";
    }
    function cardHTML(it, showDate) {
      if (!visibleSchool(it)) return "";
      var unread = hasSignedInAccount() && isUnread(it), reason = hasSignedInAccount() ? personalReason(it) : "";
      var inner = '<span class="row-main"><strong class="card-title">' + esc(displayTitle(it)) + '</strong>' +
        (state.q && displaySnippet(it) ? '<span class="card-snippet">' + esc(displaySnippet(it)) + '</span>' : "") +
        '<span class="row-meta"><span>' + esc(it.category) + '</span>' + (Array.isArray(it.categories) && it.categories[1] ? '<span>' + esc(it.categories[1]) + '</span>' : '') +
        (showDate === false ? "" : '<span class="card-date">' + esc(displayDate(it).replace(/-/g, "/")) + '</span>') +
        (reason ? '<span class="relevance-note">跟你有關：' + esc(reason) + '</span>' : '') + '</span></span>' + duePill(it);
      var cls = "row card " + (unread ? "is-unread" : "is-read");
      /* 讀得到內文就在站內打開；讀不到（公開摘要關著）就直接連到校網原文 */
      return canReadContent() ? '<button type="button" class="' + cls + '" data-detail-id="' + esc(it.id) + '">' + inner + '</button>'
        : '<a class="' + cls + '" href="' + esc(it.url) + '" target="_blank" rel="noopener noreferrer" title="前往校網原文">' + inner + '</a>';
    }

    /* 有還沒到的截止日：一鍵開啟 Google 日曆「新增活動」，內容已填好，使用者按儲存就寫進自己的日曆。 */
    function googleCalendarLink(it) {
      var Cal = window.CyNewsGoogleCalendar, Sort = window.CyNewsAnnouncementSort;
      if (!Cal || !Sort) return "";
      var today = taipeiToday(), due = Sort.deadline(it, today, window.CyNewsAssistantQA && window.CyNewsAssistantQA.titleDeadline);
      if (!due || due < today) return "";
      var url = Cal.eventUrl({ title: "截止：" + displayTitle(it), date: due, url: it.url, details: (it.school_name || "") + "公告" });
      return url ? '<a class="link-btn" href="' + esc(url) + '" target="_blank" rel="noopener">加入 Google 日曆</a>' : "";
    }
    function detailItem(id) {
      var current = state.data && state.data.items.find(function (row) { return String(row.id) === String(id); });
      return current || state.assistantItems[String(id)] || (crossCache.items && crossCache.items[String(id)]) || null;
    }
    /* 電腦寬螢幕看公告清單時，內容開在右邊那一欄；其他時候是彈出視窗 */
    function paneOpen() {
      try { return state.tab === "latest" && !!el.newsPane && window.matchMedia("(min-width: 1180px)").matches; } catch (_) { return false; }
    }
    function showDetailDialog() {
      if (!el.detailDialog) return;
      if (typeof el.detailDialog.showModal !== "function") { el.detailDialog.setAttribute("open", ""); return; }
      var docked = paneOpen();
      if (el.detailDialog.open && el.detailDialog.classList.contains("is-docked") !== docked) el.detailDialog.close();
      el.detailDialog.classList.toggle("is-docked", docked);
      if (docked) {
        if (el.detailDialog.parentNode !== el.newsPane) el.newsPane.appendChild(el.detailDialog);
        if (!el.detailDialog.open) el.detailDialog.show();
      } else {
        if (el.detailDialog.parentNode !== document.body) document.body.appendChild(el.detailDialog);
        if (!el.detailDialog.open) el.detailDialog.showModal();
      }
    }
    function detailActionsHTML(item) {
      var member = hasSignedInAccount(), url = /^https?:\/\//i.test(String(item.url || "")) ? item.url : "";
      var has = (state.tasks || []).some(function (task) { return String(task.source_announcement_id) === String(item.id); });
      var due = duePill(item);
      return (due ? '<p>' + due + '</p>' : "") + '<div class="access-actions">' +
        (member && canEditCalendar() ? '<button type="button" class="btn-primary" data-add-task="' + esc(item.id) + '"' + (has ? " disabled" : "") + '>' + (has ? "已加入待辦" : "加入待辦") + '</button>' : "") +
        (url ? '<a class="btn-ghost" href="' + esc(url) + '" target="_blank" rel="noopener noreferrer">前往校網原文 ↗</a>' : "") + '</div>' +
        '<div class="detail-more">' + googleCalendarLink(item) + '</div>';
    }
    function closeDetailDialog() {
      if (!el.detailDialog) return;
      state.detailRequestGeneration += 1;
      if (typeof el.detailDialog.close === "function") el.detailDialog.close();
      else el.detailDialog.removeAttribute("open");
    }
    function detailFallback(item, message) {
      var renderer = window.CyNewsDetailUI;
      var source = renderer && renderer.safeUrl(item && item.url);
      el.detailBody.innerHTML = '<p class="detail-state">' + esc(message) + '</p>' +
        (displaySnippet(item) ? '<p class="detail-paragraph">' + esc(displaySnippet(item)) + '</p>' : '') +
        (source ? '<a class="detail-source" href="' + esc(source) + '" target="_blank" rel="noopener noreferrer">查看官方原始公告 ↗</a>' : '');
    }
    function openDetail(id) {
      var item = detailItem(id);
      if (!item || !el.detailDialog || !window.CyNewsDetailUI) return;
      if (!canReadContent()) {
        el.detailTitle.textContent = displayTitle(item);
        el.detailMeta.textContent = (item.school_name || "官方公告") + " · " + displayDate(item);
        if (el.detailActions) el.detailActions.innerHTML = "";
        showDetailDialog();
        detailFallback(item, "公告內文目前未開放；你仍可前往校網查看原始公告。");
        return;
      }
      if (hasSignedInAccount() && isUnread(item)) markRead(item.id);
      el.detailTitle.textContent = displayTitle(item);
      el.detailMeta.textContent = (item.school_name || "官方公告") + " · " + displayDate(item);
      if (el.detailActions) el.detailActions.innerHTML = detailActionsHTML(item);
      el.detailBody.innerHTML = '<p class="detail-state">正在載入公告內文…</p>';
      showDetailDialog();
      if (el.list.querySelectorAll) Array.prototype.forEach.call(el.list.querySelectorAll("[data-detail-id]"), function (node) { node.classList.toggle("is-open", node.dataset.detailId === String(id)); });
      var generation = ++state.detailRequestGeneration;
      if (!accountAuth || typeof accountAuth.getMemberAnnouncementDetail !== "function") {
        detailFallback(item, "公告內文服務暫時無法使用，請改看官方來源。");
        return;
      }
      var cacheKey = "member:" + item.id + "@" + String(item.detail_revision || "");
      if (state.detailCache[cacheKey]) {
        el.detailBody.innerHTML = window.CyNewsDetailUI.render(state.detailCache[cacheKey]);
        return;
      }
      accountAuth.getMemberAnnouncementDetail(item.id).then(function (protectedRow) {
          if (generation !== state.detailRequestGeneration) return;
          var record = protectedRow && protectedRow.detail;
          if (!record) throw new Error("member detail unavailable");
          if (!record || String(record.announcement_id) !== String(item.id) || record.provenance !== "official_article" ||
              (protectedRow.source_hash && String(record.source_hash) !== String(protectedRow.source_hash))) throw new Error("detail identity mismatch");
          state.detailCache[cacheKey] = record;
          el.detailBody.innerHTML = window.CyNewsDetailUI.render(record);
        })
        .catch(function () { if (generation === state.detailRequestGeneration) detailFallback(item, "摘要如下；完整原文請前往官方來源。"); });
    }
    function renderList(container, items, emptyMsg) {
      container.innerHTML = items.length
        ? items.map(function (it) { return cardHTML(it); }).join("")
        : '<p class="empty">' + emptyMsg + '</p>';
    }
    /* 排序：最新／最早／依處室（分組標題）／依急迫性（快截止的在前，卡片標「剩 N 天」）。
       搜尋時預設照相關程度排，使用者選了其他排序才改。 */
    function sortedLatest(items) {
      var Sort = window.CyNewsAnnouncementSort;
      if (!Sort || (state.q && state.sort === "newest")) return items;
      if (state.sort === "office" && state.office) items = items.filter(function (it) { return Sort.office(it) === state.office; });
      return Sort.sort(items, state.sort, { today: taipeiToday(), titleDeadline: window.CyNewsAssistantQA && window.CyNewsAssistantQA.titleDeadline });
    }
    function latestCardsHTML(items, all) {
      var Sort = window.CyNewsAnnouncementSort;
      if (!Sort || (state.sort !== "office" && state.sort !== "urgent")) {
        if (state.q) return items.map(function (it) { return cardHTML(it); }).join("");
        /* 照日期排時，同一天的放在一起 */
        var lastDay = "", now = taipeiToday();
        return items.map(function (it) {
          var card = cardHTML(it, false), day = displayDate(it);
          if (!card || day === lastDay) return card;
          lastDay = day;
          return '<h3 class="day-head">' + (day === now ? "今天" : /^\d{4}-\d{2}-\d{2}$/.test(day) ? (day.slice(0, 4) === now.slice(0, 4) ? md(day) : day.replace(/-/g, "/")) + " 星期" + ["日", "一", "二", "三", "四", "五", "六"][new Date(day + "T00:00:00Z").getUTCDay()] : "沒有寫日期") + '</h3>' + card;
        }).join("");
      }
      var counts = {};
      if (state.sort === "office") all.forEach(function (it) { var o = Sort.office(it); counts[o] = (counts[o] || 0) + 1; });
      /* 依處室：每個處室先列最新 10 則，按「看全部」只看那個處室。 */
      if (state.sort === "office" && state.office) {
        return '<div class="office-focus"><h3 class="list-group">' + esc(state.office) + '<small>' + all.length + ' 則</small></h3><button type="button" class="btn-ghost" data-office="">← 所有處室</button></div>' +
          items.map(function (it) { return cardHTML(it); }).join("");
      }
      if (state.sort === "office") {
        var groups = [], byOffice = {};
        all.forEach(function (it) { var o = Sort.office(it); if (!byOffice[o]) { byOffice[o] = []; groups.push(o); } byOffice[o].push(it); });
        return groups.map(function (o) {
          var rows = byOffice[o];
          return '<h3 class="list-group">' + esc(o) + '<small>' + rows.length + ' 則</small></h3>' + rows.slice(0, 10).map(function (it) { return cardHTML(it); }).join("") +
            (rows.length > 10 ? '<div class="more-wrap"><button type="button" class="btn-ghost" data-office="' + esc(o) + '">看' + esc(o) + '全部 ' + rows.length + ' 則</button></div>' : "");
        }).join("");
      }
      return items.map(function (it) { return cardHTML(it); }).join("");
    }
    /* ── 活動系列：選了分類後，列出歷屆同名活動（簡章／報名／延期／得獎），點開看時間軸 ──
       data/series.json 由 Actions 產生，只有 id、名稱、成員 id；第一次需要時才載入。 */
    var seriesState = { doc: null, loading: false, open: {}, all: false, itemsRef: null, itemsLen: -1, items: null };
    var SERIES_SHOWN = 6;
    function ensureSeries() {
      if (seriesState.doc || seriesState.loading) return;
      seriesState.loading = true;
      fetch("data/series.json?_=" + Date.now(), { cache: "no-store" })
        .then(function (r) { return r.ok ? r.json() : { series: [] }; })
        .catch(function () { return { series: [] }; })
        .then(function (doc) { return restrictedMerge("data/series.json", doc); })
        .then(function (doc) { seriesState.doc = doc || { series: [] }; seriesState.loading = false; renderLatest(); });
    }
    function seriesItemMap() {
      var rows = state.data ? state.data.items : [];
      if (seriesState.itemsRef !== rows || seriesState.itemsLen !== rows.length) {
        seriesState.items = {};
        rows.forEach(function (it) { seriesState.items[String(it.id)] = it; });
        seriesState.itemsRef = rows; seriesState.itemsLen = rows.length;
      }
      return seriesState.items;
    }
    function seriesBlockHTML() {
      var View = window.CyNewsSeriesView;
      if (!View || !state.data || state.cat === "all" || state.q) return "";
      if (!seriesState.doc) { ensureSeries(); return ""; }
      var list = View.forCategory(seriesState.doc, { category: state.cat, school: state.school, items: seriesItemMap(),
        hidden: function (it) { return !visibleSchool(it) || !!state.deletedAnnouncements[it.id] || linkGone(it); } });
      if (!list.length) return "";
      var shown = seriesState.all ? list : list.slice(0, SERIES_SHOWN);
      return '<section class="series-box" aria-label="歷屆活動"><h3 class="list-group">歷屆活動<small>' + list.length + ' 個系列，點開看時間軸</small></h3>' +
        shown.map(function (s) {
          var first = s.groups[0].rows[0];
          return '<details class="series-item" data-series="' + esc(s.id) + '"' + (seriesState.open[s.id] ? " open" : "") + '><summary>' +
            (state.school === "all" && first.school_name ? '<span class="tag tag-school">' + esc(first.school_name) + '</span>' : "") +
            '<span class="series-name">' + esc(s.label) + '</span></summary><ol class="series-timeline">' +
            s.groups.map(function (g) {
              return '<li class="series-year"><b>' + esc(View.yearTitle(g.year)) + '</b><ul>' + g.rows.map(function (r) {
                return '<li>' + (r.stage ? '<span class="series-stage">' + esc(r.stage) + '</span>' : "") +
                  '<a href="' + esc(r.url) + '" target="_blank" rel="noopener">' + esc(displayTitle(r.item)) + '</a><time>' + esc(displayDate(r.item)) + '</time></li>';
              }).join("") + '</ul></li>';
            }).join("") + '</ol></details>';
        }).join("") +
        (list.length > shown.length ? '<div class="more-wrap"><button type="button" class="btn-ghost" data-series-more>看全部 ' + list.length + ' 個系列</button></div>' : "") +
        '</section>';
    }
    function renderLatest() {
      var items = sortedLatest(latestItems());
      var shown = Math.min(state.shown, items.length);
      var rest = items.length - shown;
      var partialNow = needsFullData();
      if (el.readAll) el.readAll.hidden = !hasSignedInAccount() || !items.some(isUnread);
      el.countLine.textContent = partialNow ? "最新 " + items.length + " 則，完整資料載入中" : "共 " + items.length + " 則"
        + (state.archive === "loading" ? " · 搜尋歷史資料中…" : "");
      if (partialNow && items.length <= state.shown) loadFullData();
      el.list.innerHTML = seriesBlockHTML() + (shown ? latestCardsHTML(items.slice(0, shown), items) : '<p class="empty">找不到符合的公告。換一個短一點的詞，或把分類改回「全部」。</p>');
      if (state.sort === "office" && !state.office) rest = 0;  // every office is already listed
      if (rest > 0) {
        el.list.insertAdjacentHTML("beforeend",
          '<div class="more-wrap"><button type="button" id="btnMore" class="btn-ghost">' +
          "載入更多（還有 " + rest + " 則）</button></div>");
      }
    }
    function resetPaging() { state.shown = PAGE_SIZE; }
    function renderSub() {
      syncSubscriptions();
      var msg = state.subscriptions.length
        ? "最近沒有符合的公告。有新的會出現在這裡。"
        : "先在上面新增關鍵字。";
      var hits = subItems();
      if (el.matchedCount) el.matchedCount.textContent = state.subscriptions.length ? hits.length + " 則，近 " + TRACK_DAYS + " 天或還沒截止" : "還沒有關鍵字";
      renderList(el.subList, hits, msg);
      renderKwChips();
    }
    function taskDateLabel(due) {
      if (!due) return "沒有設定期限";
      var today = window.CyNewsToday ? window.CyNewsToday.build({ today: new Date(Date.now() + 8 * 3600000).toISOString().slice(0, 10) }).today : new Date().toISOString().slice(0, 10);
      return md(due) + "，" + (window.CyNewsToday ? window.CyNewsToday.dueLabel(today, due) : due);
    }
    function taskHTML(task, completed) {
      var dueTarget = task.due_date ? new Date(task.due_date + "T00:00:00+08:00") : null;
      var canRemind = state.reminderPushReady && !completed && dueTarget && !isNaN(dueTarget.getTime()) && dueTarget > new Date();
      var primary = completed ? '<button type="button" class="link-btn" data-task-reopen="' + esc(task.id) + '">復原</button>' :
        '<button type="button" class="task-check" data-task-complete="' + esc(task.id) + '" aria-label="完成：' + esc(task.title) + '" title="標成完成"></button>';
      var more = '<details class="task-more"><summary aria-label="更多待辦操作">更多</summary><div>' +
        (canRemind ? '<button type="button" class="btn-ghost" data-task-reminder="' + esc(task.id) + '">設定提醒</button>' : '') +
        (!completed ? '<button type="button" class="btn-ghost" data-task-edit="' + esc(task.id) + '">編輯</button>' : '') +
        (!completed && task.due_date && window.CyNewsGoogleCalendar ? '<a class="btn-ghost" href="' + esc(window.CyNewsGoogleCalendar.eventUrl({ title: task.title, date: task.due_date, details: task.notes || "" })) + '" target="_blank" rel="noopener">加入 Google 日曆</a>' : '') +
        '<button type="button" class="btn-ghost danger-button" data-task-delete="' + esc(task.id) + '">刪除</button></div></details>';
      return '<article class="task-item' + (completed ? ' is-completed' : '') + '">' + (completed ? "" : primary) +
        '<div class="task-item-main"><div class="task-item-title">' + esc(task.title) + '</div>' +
        '<div class="task-item-meta">' + esc(taskDateLabel(task.due_date)) + (Number(task.priority) >= 4 ? '，高優先' : '') + '</div>' +
        (task.notes ? '<div class="task-item-meta">' + esc(task.notes) + '</div>' : '') + '</div>' +
        '<div class="task-item-actions">' + (completed ? primary : "") + more + '</div></article>';
    }
    function renderTasks() {
      if (!el.taskOpenList || !window.CyNewsTaskState) return;
      var all = window.CyNewsTaskState.visible(state.tasks || []);
      var open = window.CyNewsTaskState.sortOpen(all), done = all.filter(function (task) { return task.status === "completed"; }).sort(function (a, b) { return a.updated_at < b.updated_at ? 1 : -1; });
      if (el.taskOpenCount) el.taskOpenCount.textContent = open.length ? open.length + " 件" : "";
      if (el.taskDoneCount) el.taskDoneCount.textContent = done.length ? "（" + done.length + "）" : "";
      if (el.tasksBox) el.tasksBox.classList.toggle("has-done", !!done.length);
      el.taskOpenList.innerHTML = open.length ? open.map(function (task) { return taskHTML(task, false); }).join("") : '<p class="empty">沒有待辦。打開公告按「加入待辦」也會出現在這裡。</p>';
      el.taskDoneList.innerHTML = done.length ? done.map(function (task) { return taskHTML(task, true); }).join("") : '<p class="empty">完成的待辦會放在這裡。</p>';
    }
    function prefersReducedMotion() {
      try { return !!(window.matchMedia && window.matchMedia("(prefers-reduced-motion: reduce)").matches); } catch (_) { return false; }
    }
    /* ── 今天 ──
       renderToday：算出今天要看的東西（對每則公告算相關度，比較花時間）。
       renderHome：只把算好的東西畫出來，登入狀態、課表或行事曆一變就重畫。
       新資料還沒到之前，用上次存下來的（state.homeSeed），畫面才不會先空白再跳。 */
    function briefLines(projection) {
      if (!window.CyNewsDailyBrief) return { alert: "", text: "" };
      var brief = window.CyNewsDailyBrief.compose({
        today: projection.today, nickname: "", projection: projection,
        announcementItems: state.data ? state.data.items : [], isVisible: visibleSchool, schoolShort: "",
      });
      var lines = brief.lines.slice(1);
      /* 期限、待辦、相關公告下面各有自己的區塊，這裡不重複 */
      return { alert: lines.filter(function (line) { return /^停課/.test(line); }).join(""),
        text: lines.filter(function (line) { return !/^(?:停課|快到期|你的待辦|與你最相關)/.test(line); }).join("") };
    }
    function homeRow(it, due) {
      return { id: String(it.id), title: displayTitle(it), category: it.category || "", date: displayDate(it), due: due || "", url: it.url, unread: hasSignedInAccount() && isUnread(it) };
    }
    function homeDeadlines(today) {
      var Sort = window.CyNewsAnnouncementSort, titleDeadline = window.CyNewsAssistantQA && window.CyNewsAssistantQA.titleDeadline;
      if (!Sort || !state.data) return { rows: [], mine: false };
      var oldest = window.CyNewsTodayView ? window.CyNewsTodayView.addDays(today, -120) : "";
      var rows = state.data.items.filter(function (it) { return visibleSchool(it) && it.category !== "教職員" && displayDate(it) >= oldest; }).map(function (it) {
        return { item: it, due: Sort.deadline(it, today, titleDeadline) };
      }).filter(function (row) { return row.due >= today && daysFromToday(row.due) <= 21; })
        .sort(function (a, b) { return a.due.localeCompare(b.due) || String(b.item.date || "").localeCompare(String(a.item.date || "")); });
      var mine = hasSignedInAccount() ? rows.filter(function (row) { return !!personalReason(row.item) && !focusDismissed(row.item.id); }) : [];
      return { rows: (mine.length ? mine : rows).slice(0, 5).map(function (row) { return homeRow(row.item, row.due); }), mine: mine.length > 0 };
    }
    function focusDismissed(id) {
      return !!(window.CyNewsAssistantFeedback && window.CyNewsAssistantFeedback.signal(state.assistantFeedback, "announcement:" + id).score <= -10);
    }
    function renderToday() {
      if (!el.viewHome || !window.CyNewsToday || !window.CyNewsTodayView) return;
      var projection = window.CyNewsToday.build({
        officialEvents: state.officialEvents.filter(function (ev) { var school = preferredSchoolId(); return !school || ev.school_id === school; }),
        announcementItems: state.data ? state.data.items : [],
        tasks: state.tasks,
        reminderRules: state.reminderRules,
        profile: state.profile,
        relevance: function (item, profile) { return window.CyNewsRelevance && window.CyNewsSchoolRegistry ? window.CyNewsRelevance.calculate(item, profile, window.CyNewsSchoolRegistry) : null; },
      });
      var today = projection.today, due = homeDeadlines(today), Sort = window.CyNewsAnnouncementSort;
      var newest = state.data ? state.data.items.filter(function (it) { return visibleSchool(it) && it.category !== "教職員"; }) : [];
      if (Sort) newest = Sort.sort(newest, "newest", { today: today });
      var taken = {};
      due.rows.forEach(function (row) { taken[row.id] = true; });
      state.homeBuilt = {
        news: newest.slice(0, 5).map(function (it) { return homeRow(it); }),
        deadlines: due.rows, deadlinesMine: due.mine,
        relevant: hasSignedInAccount() ? projection.relevantAnnouncements.filter(function (it) { return !taken[String(it.id)] && !focusDismissed(it.id) && !!personalReason(it); }).slice(0, 4)
          .map(function (it) { return Object.assign(homeRow(it), { reason: personalReason(it) }); }) : [],
        reminders: projection.upcomingReminders,
        brief: briefLines(projection),
      };
      renderHome();
    }
    /* 內容沒變就不動畫面：每分鐘重看一次時間時，不會打斷正在點的人 */
    function paintHTML(node, html) {
      if (!node || node.__painted === html) return;
      node.innerHTML = html;
      node.__painted = html;
    }
    function renderHome() {
      var View = window.CyNewsTodayView;
      if (!View || !el.viewHome || !el.homeHero) return;
      var now = View.clock(), seed = state.homeSeed || {}, built = state.data && state.homeBuilt || {}, caps = window.CyNewsCapabilities;
      var member = state.who === "member", profile = state.profile || {}, grade = member ? profile.grade_level : "";
      var schoolId = preferredSchoolId(), found = member ? timetableForProfile() : null;
      var events = state.loaded.events ? state.officialEvents.filter(function (ev) { return !schoolId || ev.school_id === schoolId; }).filter(function (ev) {
        /* 存一份在裝置上：從最近的結業式往後就夠判斷寒暑假 */
        return View.eventEnd(ev) >= View.addDays(now.day, -75);
      }).sort(function (a, b) { return View.eventStart(a).localeCompare(View.eventStart(b)); }) : seed.events || [];
      var timetable = found ? { academic_year: found.timetable.academic_year, semester: found.timetable.semester, slots: found.classRow.slots }
        : member && !state.loaded.timetables ? seed.timetable || null : null;
      var model = state.homeModel = {
        news: built.news || seed.news || [], deadlines: built.deadlines || seed.deadlines || [], deadlinesMine: built.deadlines ? !!built.deadlinesMine : !!seed.deadlinesMine,
        events: events, timetable: timetable,
        tasks: window.CyNewsTaskState ? window.CyNewsTaskState.sortOpen(window.CyNewsTaskState.visible(state.tasks || [])) : [],
      };
      var canOpen = canReadContent(), showLesson = member && !!(caps && caps.has("timetable"));
      if (el.homeTitle) el.homeTitle.textContent = View.dateTitle(now.day);
      if (el.homeSync) el.homeSync.textContent = state.offline ? "連不上網路，先看上次存下來的內容" : state.provisional ? "先給你看上次的內容，正在更新" : "";
      paintHTML(el.homeHero, View.heroHTML({ who: state.who, day: now.day, time: now.time, showLesson: showLesson, hasClass: /^\d{3}$/.test(String(profile.class_name || "")), grade: grade,
        timetable: timetable, tableState: state.loaded.timetables ? "" : state.loaded.timetablesFailed ? "failed" : "loading", events: events, greeting: member && state.nickname ? "嗨，" + state.nickname + "。" : "", notice: state.guestNotice }));
      var brief = built.brief || { alert: "", text: "" };
      if (el.homeAlert) { el.homeAlert.textContent = brief.alert; el.homeAlert.hidden = !brief.alert; }
      if (el.dailyBrief) el.dailyBrief.textContent = brief.text;
      paintHTML(el.homeNews, View.newsHTML(model.news, canOpen));
      var dueHTML = View.deadlinesHTML(model.deadlines, now.day, canOpen);
      paintHTML(el.homeDeadlines, dueHTML);
      if (el.homeDeadlinesBox) el.homeDeadlinesBox.hidden = !dueHTML;
      if (el.homeDeadlinesTitle) el.homeDeadlinesTitle.textContent = model.deadlinesMine ? "跟你有關的期限" : "快截止";
      var relevant = built.relevant || [];
      if (el.homeRelevantBox) el.homeRelevantBox.hidden = !relevant.length;
      paintHTML(el.homeRelevant, relevant.map(function (row) {
        return '<li class="' + (row.unread ? "is-unread" : "is-read") + ' with-action">' + '<button type="button" class="row" data-detail-id="' + esc(row.id) + '"><span class="row-main"><strong>' + esc(row.title) + '</strong><span class="row-meta"><span>跟你有關：' + esc(row.reason) + '</span></span></span></button>' +
          '<button type="button" class="link-btn" data-focus-dismiss="' + esc(row.id) + '" aria-label="不再推薦：' + esc(row.title) + '">略過</button></li>';
      }).join(""));
      var next = View.upcoming(events, now.day, grade).slice(0, 4).concat((built.reminders || []).slice(0, 3).map(function (row) { return { title: "提醒：" + row.title, start_date: row.date, kind_id: "mine" }; }))
        .sort(function (a, b) { return View.eventStart(a).localeCompare(View.eventStart(b)); });
      paintHTML(el.homeNext, View.nextHTML(next, now.day));
      if (el.homeNextBox) el.homeNextBox.hidden = !next.length;
      var exam = View.nextExam(events, now.day, grade);
      paintHTML(el.homeExam, View.examHTML(exam, now.day));
      if (el.homeExamBox) el.homeExamBox.hidden = !exam;
      if (el.todayCoverage) {
        el.todayCoverage.hidden = state.calendarStatus === "complete" || !state.loaded.events;
        el.todayCoverage.textContent = "官方學期行事曆還沒完整公布，先顯示已確認的。";
      }
      if (el.tasksBox) el.tasksBox.hidden = !(member && caps && caps.has("calendar"));
      rememberScreen();
      /* 登入、換班級之後，這個人需要的資料不一樣了，補讀一次 */
      if (state.tab === "home" && homeDataFor && homeDataFor !== homeDataKey()) loadHomeData();
    }
    /* 「今天」需要的行事曆和課表：開站、登入後、切回這一頁時讀（很小，沒變過就不重新下載） */
    var homeDataAt = 0, homeDataFor = "";
    function homeDataKey() { return state.who + ":" + String(state.who === "member" && state.profile && state.profile.class_name || ""); }
    function loadHomeData() {
      var who = homeDataKey();
      if (homeDataFor === who && Date.now() - homeDataAt < 10 * 60000) return;
      homeDataFor = who; homeDataAt = Date.now();
      loadOfficialEvents(); loadCalendarStatus();
      if (state.who === "member" && state.profile && state.profile.class_name) loadTimetables();
    }
    /* 每分鐘看一次時間：上課、下課、換日時畫面跟著換 */
    if (typeof setInterval === "function") setInterval(function () { if (state.tab === "home" && !(document.hidden)) renderHome(); }, 60000);
    function renderKwChips() {
      syncSubscriptions();
      el.kwChips.innerHTML = state.subscriptions.map(function (sub) {
        return '<span class="kw-chip"><span class="kw-name">' + esc(sub.keyword) + '</span>' +
          '<button type="button" data-id="' + esc(sub.id) + '" aria-label="移除 ' + esc(sub.keyword) + '">×</button></span>';
      }).join("");
    }
    function assistantDetail(item) {
      if (!item || !accountAuth || typeof accountAuth.getMemberAnnouncementDetail !== "function") return Promise.resolve(null);
      var key = String(item.id || "");
      var cacheKey = "member:" + key + "@" + String(item.detail_revision || "");
      if (state.detailCache[cacheKey]) return Promise.resolve(state.detailCache[cacheKey]);
      return accountAuth.getMemberAnnouncementDetail(key).then(function (protectedRow) {
        var record = protectedRow && protectedRow.detail;
        if (!record || String(record.announcement_id) !== key || record.provenance !== "official_article" ||
            (protectedRow.source_hash && String(record.source_hash) !== String(protectedRow.source_hash))) return null;
        state.detailCache[cacheKey] = record;
        return record;
      }).catch(function () { return null; });
    }
    /* 抓公開 JSON；404 視為空。非公開學校的分片網址改讀合併後的總檔再依學校篩出。 */
    function fetchShardedJson(url) {
      var shard = restrictedShardOf(url);
      if (shard && restrictedOn()) {
        return fetchShardedJson(shard.url).then(function (data) {
          return restrictedMerge(shard.url, data).then(function (merged) {
            return { items: ((merged && merged.items) || []).filter(function (item) { return String(item && item.school || "") === shard.school; }) };
          });
        });
      }
      return fetch(url + "?_=" + Date.now(), { cache: "no-store" }).then(function (response) {
        if (response.status === 404) return { items: [] }; /* 尚未產生,視為空 */
        if (!response.ok) throw new Error(response.status);
        return response.json();
      });
    }
    function fetchJsonItems(url) {
      return fetchShardedJson(url).then(function (data) { return restrictedMerge(url, data); }).then(function (data) { return Array.isArray(data && data.items) ? data.items.filter(function (item) { return visibleSchool(item) && !linkGone(item); }) : []; });
    }
    /* 問校務的範圍：所有學校、一個縣市（"region:臺南市"）、或一間學校。回傳學校代碼清單；所有學校回傳 null。 */
    function scopeMembers(scopeId) {
      if (!scopeId || scopeId === "all") return ASSISTANT_OPEN_SCHOOLS.slice();
      var registry = window.CyNewsSchoolRegistry;
      if (String(scopeId).indexOf("region:") === 0) {
        var county = String(scopeId).slice(7);
        return registry ? registry.schools().filter(function (school) { return school.county === county; }).map(function (school) { return school.id; }) : [];
      }
      return [String(scopeId)];
    }
    function isRegionScope(scopeId) { return String(scopeId || "").indexOf("region:") === 0; }
    function inAssistantScope(scopeId) {
      /* 查詢範圍選「我的學校」時，只能引用那所學校的公告；選縣市時只引用那個縣市的學校 */
      var members = scopeMembers(scopeId);
      return function (item) { return !members || members.indexOf(String(item && item.school || "")) !== -1; };
    }
    /* 問到尚未開放的學校：照實說，不拿別間學校的資料硬答。 */
    function assistantClosedAnswer(asked, schools) {
      startAssistantTurn(asked, "");
      var names = schools.map(function (school) { return school.short; }).join("、");
      var text = names + "的問校務還沒開放，目前只開放" + assistantOpenNames() + "。" + names + "的公告可以到「公告總庫」看。";
      var result = { status: "insufficient", mode: "closed", query: asked, summary: text, reply: { text: text, bullets: [] }, evidence: [], sources: [], related: [] };
      renderAssistantAnswer(result, state.assistantTurns.length - 1);
      mascotMood("sad");
      return Promise.resolve(result);
    }
    function restrictedSchoolWord(text) {
      var registry = window.CyNewsSchoolRegistry;
      if (!registry || !registry.hiddenNames) return "";
      text = String(text || "");
      var names = registry.hiddenNames().filter(function (name) { return name && !/^[a-z0-9-]+$/i.test(name); });
      names.sort(function (a, b) { return b.length - a.length; });
      return names.filter(function (name) { return text.indexOf(name) !== -1; })[0] || "";
    }
    function assistantRestrictedAnswer(asked, word) {
      startAssistantTurn(asked, "");
      var text = "「" + word + "」的內容目前沒有開放。問校務現在可以問" + assistantOpenNames() + "的事。";
      var result = { status: "insufficient", mode: "closed", query: asked, summary: text, reply: { text: text, bullets: [] }, evidence: [], sources: [], related: [] };
      renderAssistantAnswer(result, state.assistantTurns.length - 1);
      return Promise.resolve(result);
    }
    /* Every school's public pages and handbook (scraper/school_info.py); a school not collected yet is a 404 = nothing. */
    function schoolInfoIds() {
      var all = window.CyNewsSchoolRegistry ? window.CyNewsSchoolRegistry.schools().map(function (school) { return school.id; }) : [];
      return all.length ? all : ["cysh"];
    }
    function fetchSchoolInfo(scopeId) {
      var members = scopeMembers(scopeId);
      var ids = schoolInfoIds().filter(function (id) { return !members || members.indexOf(id) !== -1; });
      state.schoolInfo = state.schoolInfo || {};
      return Promise.all(ids.map(function (id) {
        if (state.schoolInfo[id]) return state.schoolInfo[id];
        state.schoolInfo[id] = fetchJsonItems("data/school-info/" + encodeURIComponent(id) + ".json").catch(function () { delete state.schoolInfo[id]; return []; });
        return state.schoolInfo[id];
      })).then(function (parts) { return [].concat.apply([], parts); });
    }
    function announcementCorpus(scopeId) {
      if (scopeId === state.school) return ensureArchive().then(function () { return (state.data && state.data.items || []).filter(inAssistantScope(scopeId)); });
      var wide = scopeId === "all" || isRegionScope(scopeId);
      var current = wide ? "data/announcements.json" : "data/schools/" + encodeURIComponent(scopeId) + "/current.json";
      var archive = wide ? "data/archive.json" : "data/schools/" + encodeURIComponent(scopeId) + "/archive.json";
      return Promise.all([fetchJsonItems(current), fetchJsonItems(archive)]).then(function (parts) { return parts[0].concat(parts[1]); });
    }
    /* 問校務 searches announcements plus school pages and handbook chapters. */
    function fetchAssistantCorpus(scopeId) {
      return Promise.all([announcementCorpus(scopeId), fetchSchoolInfo(scopeId)]).then(function (parts) {
        var seen = {};
        return parts[0].concat(parts[1]).filter(inAssistantScope(scopeId)).filter(function (item) {
          if (!item || !item.id || seen[item.id]) return false;
          seen[item.id] = true;
          return true;
        }).map(function (item) { return item.kind === "school_info" || item.kind === "school_handbook" ? applyMemberContent(Object.assign({}, item)) : applyMemberContent(item); });
      });
    }
    var AREA_IN_QUESTION = /(臺南|台南|高雄|雲林|嘉義市|嘉義縣)(?:市|縣)?(?:的|地區|區)?(?:學校|高中|高職|各校|每間)(?:的)?/;
    function assistantScopeFor(question) {
      var mentioned = window.CyNewsSchoolRegistry && window.CyNewsSchoolRegistry.mentionedSchool(question);
      if (mentioned) return { id: mentioned.id, label: mentioned.short + "（依問題指定）" };
      var picked = el.assistantScope ? el.assistantScope.value : "preferred";
      if (picked === "all") return { id: "all", label: assistantOpenNames() };
      var chosen = picked !== "preferred" && assistantOpen(picked) && window.CyNewsSchoolRegistry && window.CyNewsSchoolRegistry.find(picked);
      if (chosen) return { id: chosen.id, label: chosen.short };
      var preferred = preferredSchoolId() || state.school;
      if (!assistantOpen(preferred)) preferred = ASSISTANT_OPEN_SCHOOLS[0];
      var school = window.CyNewsSchoolRegistry && window.CyNewsSchoolRegistry.find(preferred);
      return { id: preferred, label: school ? school.short : "所有學校" };
    }
    /* Entry links to the school's login systems (校務行政系統、自修室預約…). */
    function assistantServiceLinks(result) {
      var links = (result && result.service_links || []).filter(function (link) { return link && /^https:\/\//.test(String(link.url || "")); });
      var docs = result ? (result.document_links || []).filter(function (doc) { return doc && /^https:\/\//.test(String(doc.url || "")); }) : [];
      var asked = (result && result.links || []).filter(function (link) { return link && /^https?:\/\/[^\s]+$/i.test(String(link.url || "")); });
      var askedHtml = asked.length ? '<div class="assistant-links">' + asked.map(function (link) {
        return '<a class="assistant-link" href="' + esc(link.url) + '" target="_blank" rel="noopener noreferrer"><strong>' + esc(link.name) + '</strong><small>' + esc(link.url) + '</small></a>';
      }).join("") + '</div>' : "";
      if (!links.length && !docs.length) return askedHtml;
      return askedHtml + '<div class="assistant-office">' + links.map(function (link) {
        return '<a class="btn-ghost" href="' + esc(link.url) + '" target="_blank" rel="noopener">前往' + esc(link.name) + (link.login_required ? "（需登入）" : "") + '</a>';
      }).concat(docs.map(function (doc) {
        return '<a class="btn-ghost" href="' + esc(doc.url) + '" target="_blank" rel="noopener">官方文件：' + esc(doc.name) + '</a>';
      })).join(" ") + '</div>';
    }
    /* One answer = a few plain sentences. Sources, quoted evidence and data notes for every
       answer go to one shared 依據與來源 panel under the conversation. */
    /* 「看公告原文」: one tap from the answer to the school's own page (up to 3 sources), instead of
       opening 參考資料 first. An ended notice is kept here without its dates, so it says where the dates are. */
    function assistantOriginalLinks(result) {
      if (!result || result.status !== "answered" || result.mode === "browse") return "";
      var seen = {};
      var rows = (result.sources || []).filter(function (item) {
        var url = String(item && item.url || "");
        if (!item || item.kind === "calendar" || !/^https:\/\//.test(url) || seen[url]) return false;
        seen[url] = true;
        return true;
      }).slice(0, 3);
      if (!rows.length) return "";
      var ended = rows.some(function (item) { return item.condensed || item.body_condensed; });
      return '<div class="chat-original">' + rows.map(function (item) {
        var title = displayTitle(item), short = title.length > 16 ? title.slice(0, 16) + "…" : title;
        /* 手冊、法規、官方系統不是公告，寫出是哪一份 */
        var label = item.kind === "service" ? "出處：" + title : rows.length === 1 ? "看公告原文" : "原文：" + short;
        return '<a class="chat-original-link" href="' + esc(item.url) + '" target="_blank" rel="noopener" title="' + esc(title) + '">' +
          esc(label) + ' <span aria-hidden="true">↗</span></a>';
      }).join("") + (ended ? '<p class="chat-original-note">這則活動已結束，站內整理版不列日期；原本的日期請看公告原文。</p>' : "") + '</div>';
    }
    function assistantSourceButtons(result) {
      return (result.sources || []).slice(0, result.cross_school ? 20 : result.multi_school ? 8 : result.mode === "browse" ? 8 : 5).map(function (item) {
        var validityLabel = window.CyNewsAnnouncementValidity && item.validity ? window.CyNewsAnnouncementValidity.label(item.validity) : "";
        var sourceMeta = (item.school_name || "官方公告") + " · " + displayDate(item) + (validityLabel ? " · " + validityLabel : "") + (item.note ? " · " + item.note : "");
        if (item.kind === "service") return '<a class="assistant-source" href="' + esc(/^https:\/\//.test(String(item.url || "")) ? item.url : "#") + '" target="_blank" rel="noopener"><strong>' + esc(item.title) + '</strong><small>' + esc(item.note || "官方系統") + '</small></a>';
        if (item.kind === "calendar") return '<div class="assistant-source"><strong>' + esc(item.title) + '</strong><small>' + esc((item.school_name || "學校") + " · " + (item.note || "學校行事曆")) + '</small></div>';
        return '<button type="button" class="assistant-source" data-detail-id="' + esc(item.id) + '"><strong>' + esc(displayTitle(item)) + '</strong><small>' + esc(sourceMeta) + '</small></button>';
      }).join("");
    }
    /* 參考資料面板：每一題一段（問題、官方來源、其他地方也找到的、可能有關的公告、官方原文、
       資料說明），依提問順序接下去。上方按鈕開關，不擠在回答下面。 */
    function assistantEvidenceHtml(turn) {
      var result = turn.result || {}, parts = [];
      var sources = result.mode === "browse" ? "" : assistantSourceButtons(result);
      if (sources) parts.push('<h5>官方來源（' + result.sources.length + '）</h5><div class="assistant-sources">' + sources + '</div>');
      (result.also || []).forEach(function (row) {
        if (!(row.sources || []).length) return;
        parts.push('<h5>' + esc(row.label || "其他") + '</h5><div class="assistant-sources">' + assistantSourceButtons({ sources: row.sources, mode: "browse" }) + '</div>');
      });
      var related = (result.status !== "answered" ? result.related || [] : []).slice(0, 4).map(function (item) {
        var meta = (item.school_name || "官方公告") + " · " + (item.date || "日期未知") + (item.note ? " · " + item.note : "");
        return '<button type="button" class="assistant-source" data-detail-id="' + esc(item.id) + '"><strong>' + esc(item.title) + '</strong><small>' + esc(meta) + '</small></button>';
      }).join("");
      if (related) parts.push('<h5>可能有關的公告</h5><div class="assistant-sources">' + related + '</div>');
      var evidence = (result.evidence || []).map(function (row, index) {
        return '<li><span class="assistant-evidence-rank">' + (index + 1) + '</span><div><strong class="assistant-evidence-title">' + esc(row.title || "官方公告") + '</strong><p>' + esc(row.text) + '</p><button type="button" class="btn-ghost" data-detail-id="' + esc(row.announcement_id) + '">查看這則官方依據</button></div></li>';
      }).join("");
      if (evidence) parts.push('<h5>為什麼這樣回答（官方原文，回答由這些句子整理）</h5><ol class="assistant-evidence">' + evidence + '</ol>');
      if (result.limitation) parts.push('<h5>資料說明</h5><p class="assistant-limitation">' + esc(result.limitation) + '</p>');
      return parts.join("");
    }
    function recordAssistantSources(index) {
      var body = document.getElementById("assistantSourcesBody"), toggle = document.getElementById("assistantSourcesToggle"), count = document.getElementById("assistantSourcesCount");
      var turn = state.assistantTurns[index];
      if (!body || !turn) return;
      var html = assistantEvidenceHtml(turn), old = body.querySelector('[data-turn="' + index + '"]');
      if (!html) { if (old) old.remove(); }
      else {
        var section = old || document.createElement("section");
        section.className = "chat-sources-turn";
        section.setAttribute("data-turn", String(index));
        section.innerHTML = '<h4>' + esc(turn.question) + '</h4>' + html;
        if (!old) body.appendChild(section);
      }
      var n = body.querySelectorAll(".chat-sources-turn").length;
      if (count) count.textContent = String(n);
      if (toggle) { toggle.hidden = !n; if (html) { toggle.classList.remove("is-new"); void toggle.offsetWidth; toggle.classList.add("is-new"); } }
    }
    /* The 參考資料 button stays just under the sticky site header. */
    function syncMastHeight() {
      var mast = typeof document.querySelector === "function" ? document.querySelector(".mast") : null;
      if (mast && document.documentElement.style.setProperty) document.documentElement.style.setProperty("--mast-h", mast.offsetHeight + "px");
    }
    syncMastHeight();
    if (typeof window.addEventListener === "function") window.addEventListener("resize", syncMastHeight);
    function toggleAssistantSources(open) {
      var panel = document.getElementById("assistantSources"), toggle = document.getElementById("assistantSourcesToggle");
      if (!panel) return;
      var show = typeof open === "boolean" ? open : panel.hidden;
      panel.hidden = !show;
      if (toggle) toggle.setAttribute("aria-expanded", show ? "true" : "false");
      if (show) { var last = panel.querySelector(".chat-sources-turn:last-child"); var bodyBox = document.getElementById("assistantSourcesBody"); if (last && bodyBox) bodyBox.scrollTop = last.offsetTop - bodyBox.offsetTop; }
    }
    /* 打字機效果：回答的文字一個字一個字出現（句讀稍停），整段最多約 3 秒；
       來源、連結和「依據與來源」等打完再出現。點一下回答就直接顯示全部。
       螢幕閱讀器一次讀到完整的回答；系統設定「減少動態效果」時不打字。 */
    var answerTyping = null;
    function finishAnswerTyping() { if (answerTyping) answerTyping.finish(); }
    function typeAnswer(box) {
      if (!box || !box.querySelectorAll || prefersReducedMotion()) return;
      var targets = Array.prototype.slice.call(box.querySelectorAll(".assistant-lead, .chat-bullets li, .chat-tail"));
      var texts = targets.map(function (node) { return node.textContent; });
      var total = texts.join("").length;
      if (!targets.length || total < 4) return;
      var rest = Array.prototype.filter.call(box.children, function (node) {
        return targets.indexOf(node) === -1 && !(node.querySelector && node.querySelector(".assistant-lead, .chat-bullets li, .chat-tail"));
      });
      var caret = document.createElement("span");
      caret.className = "type-caret";
      caret.setAttribute("aria-hidden", "true");
      var spoken = document.createElement("p");
      spoken.className = "visually-hidden";
      spoken.textContent = texts.join(" ");
      box.insertBefore(spoken, box.firstChild);
      rest.forEach(function (node) { node.classList.add("is-typing-hidden"); });
      targets.forEach(function (node, i) { node.setAttribute("aria-hidden", "true"); node.textContent = ""; if (i > 0 && node.tagName === "LI") node.hidden = true; });
      box.classList.add("is-typing");
      var line = 0, typed = 0, timer = null, chunk = Math.max(1, Math.ceil(total / 170));
      function paint() { var node = targets[line]; node.hidden = false; node.textContent = texts[line].slice(0, typed); node.appendChild(caret); }
      function finish() {
        clearTimeout(timer);
        targets.forEach(function (node, i) { node.hidden = false; node.textContent = texts[i]; node.removeAttribute("aria-hidden"); });
        if (caret.parentNode) caret.parentNode.removeChild(caret);
        if (spoken.parentNode) spoken.parentNode.removeChild(spoken);
        rest.forEach(function (node) { node.classList.remove("is-typing-hidden"); node.classList.add("typing-reveal"); });
        box.classList.remove("is-typing");
        box.removeEventListener("click", finish);
        if (answerTyping && answerTyping.box === box) answerTyping = null;
      }
      function step() {
        typed = Math.min(texts[line].length, typed + chunk);
        paint();
        if (typed >= texts[line].length) {
          line += 1; typed = 0;
          if (line >= targets.length) { timer = setTimeout(finish, 150); return; }
          timer = setTimeout(step, 140);
          return;
        }
        timer = setTimeout(step, /[，。！？：；、]/.test(texts[line].charAt(typed - 1)) ? 90 : 18);
      }
      box.addEventListener("click", finish);
      answerTyping = { box: box, finish: finish };
      step();
    }
    function renderAssistantAnswer(result, turnIndex) {
      if (!el.assistantAnswer) return;
      state.assistantAnswer = result;
      var index = typeof turnIndex === "number" ? turnIndex : state.assistantTurns.length - 1, turn = state.assistantTurns[index];
      if (turn) turn.result = result;
      var reply = result && result.reply || { text: result && result.summary || "", bullets: [] };
      /* The key fact first, in bold (「下一次：11/26～11/27 第二次期中考」); the explanation follows. */
      var html = (result && result.headline ? '<p class="chat-headline">' + esc(result.headline) + '</p>' : "") +
        '<p class="assistant-lead">' + esc(reply.text || "請換一種問法，或查看官方公告。") + '</p>';
      /* Sections (one per school): a heading, a short paragraph, the details as points, then that section's own notes and source. */
      var sections = Array.isArray(reply.paragraphs) ? reply.paragraphs.filter(function (part) { return part && (part.text || (part.bullets && part.bullets.length)); }) : [];
      if (sections.length) {
        html += sections.map(function (part) {
          return '<section class="chat-section">' + (part.heading ? '<h3 class="chat-heading">' + esc(part.heading) + '</h3>' : '') +
            (part.text ? '<p class="chat-para">' + esc(part.text) + '</p>' : '') +
            (part.bullets && part.bullets.length ? '<ul class="chat-bullets">' + part.bullets.map(function (line) { return '<li>' + esc(line) + '</li>'; }).join("") + '</ul>' : '') +
            (part.tail ? '<p class="chat-tail">' + esc(part.tail) + '</p>' : '') +
            (part.asides || []).map(function (line) { return '<p class="chat-aside">' + esc(line) + '</p>'; }).join("") +
            (part.source ? '<p class="chat-source">' + esc(part.source) + '</p>' : '') + '</section>';
        }).join("");
      } else {
        if (reply.bullets && reply.bullets.length) html += '<ul class="chat-bullets">' + reply.bullets.map(function (line) { return '<li>' + esc(line) + '</li>'; }).join("") + '</ul>';
        if (reply.tail) html += '<p class="chat-tail">' + esc(reply.tail) + '</p>';
        if (reply.source) html += '<p class="chat-source">' + esc(reply.source) + '</p>';
      }
      if (sections.length && reply.tail && !sections.some(function (part) { return part.tail; })) html += '<p class="chat-tail">' + esc(reply.tail) + '</p>';
      html += assistantOriginalLinks(result);
      if (result && result.status === "answered" && result.mode === "browse" && (result.sources || []).length) html += '<div class="assistant-sources chat-list">' + assistantSourceButtons(result) + '</div>';
      /* 規定 → 行事曆 → 公告：主答案以外，其他地方也找到的，依序列在後面。 */
      var asidesShown = sections.some(function (part) { return part.asides && part.asides.length; });
      (asidesShown ? [] : result && result.also || []).forEach(function (row) {
        html += '<div class="chat-also"><p class="chat-aside">' + esc(row.text || "另外，" + row.label + "提到：" + row.summary) + '</p></div>';
      });
      var related = (result && result.status !== "answered" && result.related || []).slice(0, 3).map(function (item) {
        var meta = (item.school_name || "官方公告") + " · " + (item.date || "日期未知") + (item.note ? " · " + item.note : "");
        return '<button type="button" class="assistant-source" data-detail-id="' + esc(item.id) + '"><strong>' + esc(item.title) + '</strong><small>' + esc(meta) + '</small></button>';
      }).join("");
      if (related) html += '<p class="chat-aside">有幾則公告可能有關，放在下方的「參考資料」裡。</p>';
      var office = result && result.status !== "answered" && result.office_link && /^https:\/\//.test(result.office_link.url) ? '<a class="btn-ghost" href="' + esc(result.office_link.url) + '" target="_blank" rel="noopener">前往' + esc(result.office_link.label) + '</a>' : '';
      var links = assistantServiceLinks(result);
      if (office) links = links ? links.replace('</div>', ' ' + office + '</div>') : '<div class="assistant-office">' + office + '</div>';
      html += links;
      html += coachButton(turn && turn.question, result);
      html += deepReportHTML(result && result.deep);

      finishAnswerTyping();
      el.assistantAnswer.innerHTML = '<div class="assistant-result chat-answer">' + html + '</div>';
      typeAnswer(el.assistantAnswer.firstChild);
      if (turn && turn.ragHtml) ragTrialSlot(el.assistantAnswer, turn.ragHtml);
      if (turn && turn.intentHtml) intentTrialSlot(el.assistantAnswer, turn.intentHtml);
      recordAssistantSources(index);
    }
    /* 校規軍師（rule-coach.js）：回答告訴他規定，軍師教他怎麼跟老師說。求助的回答不放這個按鈕。 */
    function coachButton(question, result) {
      var Coach = window.CyNewsRuleCoach, topic = Coach ? Coach.match(question, result) : "";
      return topic ? '<div class="assistant-office"><button type="button" class="btn-ghost" data-coach-open="' + esc(topic) + '">' + (topic === "grade" ? "怎麼跟老師說？" : "可能被處分？") + '問校規軍師</button></div>' : "";
    }
    function openRuleCoach(topic) {
      var node = $("ruleCoach");
      if (!node || !el.viewAssistant) return Promise.resolve(false);
      return ensureAssistant().then(function () {
        if (!window.CyNewsRuleCoach) throw new Error("LOAD");
        return window.CyNewsRuleCoach.open(node, topic, function (wantsToType) {
          el.viewAssistant.classList.remove("is-coach");
          if (wantsToType && el.assistantQuestion) el.assistantQuestion.focus();
        });
      }).then(function () { toggleAssistantSources(false); el.viewAssistant.classList.add("is-coach"); return true; })
        .catch(function () { toast("校規軍師暫時打不開，請再按一次。"); return false; });
    }
    function assistantOptions(scope) {
      var label = String(scope && scope.label || "").replace(/（.*?）/g, "");
      var profile = Object.assign({}, state.profile || {});
      var single = scope && scope.id !== "all" && !isRegionScope(scope.id), members = scopeMembers(scope && scope.id);
      if (single) profile.school_id = scope.id; else profile.school_id = "";
      return {
        scopeLabel: label === "所有學校" || (scope && scope.id === "all") ? "" : label,
        schoolId: single ? scope.id : "",
        timetables: state.timetables || [],
        /* 嘉中、嘉女 both have a class 101: the timetable comes from the asked school, else the student's own. */
        timetableSchool: single ? scope.id : (state.profile && state.profile.school_id || ""),
        className: state.profile && state.profile.class_name || "",
        /* 「明天有什麼講座」 is answered from the school calendar as well as announcements. */
        calendarEvents: (state.officialEvents || []).filter(function (ev) { return !members || members.indexOf(ev.school_id) !== -1; }).map(function (ev) {
          var school = window.CyNewsSchoolRegistry && window.CyNewsSchoolRegistry.find(ev.school_id);
          return Object.assign({}, ev, { school_name: school ? school.short : "" });
        }),
        relevance: function (item) { return window.CyNewsRelevance && window.CyNewsSchoolRegistry ? window.CyNewsRelevance.calculate(item, profile, window.CyNewsSchoolRegistry) : null; },
        deep: assistantDeep(),
      };
    }
    /* 深度判斷: read more notice bodies, prefer notices that cover every asked word, explain the pick. */
    var ASSISTANT_DEEP_KEY = "cynews-assistant-deep";
    function assistantDeep() { try { return localStorage.getItem(ASSISTANT_DEEP_KEY) === "1"; } catch (_) { return false; } }
    function renderAssistantDeep() {
      var button = document.getElementById("assistantDeep");
      if (!button) return;
      var on = assistantDeep();
      button.setAttribute("aria-pressed", on ? "true" : "false");
      button.classList.toggle("is-on", on);
    }
    (function () {
      var button = document.getElementById("assistantDeep");
      if (!button) return;
      renderAssistantDeep();
      button.addEventListener("click", function () {
        try { localStorage.setItem(ASSISTANT_DEEP_KEY, assistantDeep() ? "0" : "1"); } catch (_) {}
        renderAssistantDeep();
        if (el.assistantStatus) el.assistantStatus.textContent = assistantDeep() ? "深度判斷已開啟：會多讀幾則公告，比較慢一點。" : "深度判斷已關閉。";
      });
    })();
    function deepReportHTML(deep) {
      if (!deep || !deep.compared) return "";
      var rows = deep.picked.map(function (r) { return '<li><strong>選了</strong>「' + esc(r.title) + '」：' + esc(r.why) + '</li>'; })
        .concat(deep.skipped.slice(0, 3).map(function (r) { return '<li>沒選「' + esc(r.title) + '」：' + esc(r.why) + '</li>'; }));
      return '<details class="chat-deep"><summary>判斷過程（比對 ' + deep.compared + ' 則，讀了 ' + deep.read + ' 則內文' + (deep.words.length ? '，關鍵字：' + esc(deep.words.join("、")) : '') + '）</summary><ul>' + rows.join("") + '</ul></details>';
    }
    var ASSISTANT_HISTORY_KEY = "cynews-assistant-history";
    function assistantHistory() {
      try { var rows = JSON.parse(localStorage.getItem(ASSISTANT_HISTORY_KEY) || "[]"); return Array.isArray(rows) ? rows.filter(function (q) { return typeof q === "string"; }) : []; }
      catch (_) { return []; }
    }
    function rememberAssistantQuestion(question) {
      try {
        var rows = assistantHistory().filter(function (q) { return q !== question; });
        rows.unshift(question);
        localStorage.setItem(ASSISTANT_HISTORY_KEY, JSON.stringify(rows.slice(0, 6)));
      } catch (_) {}
    }
    function shortAnnouncementTitle(title) {
      var text = String(title || "").replace(/[\u{1F300}-\u{1FAFF}\u2600-\u27BF]/gu, "")
        .replace(/^\s*(?:【[^】]{1,10}】|\[[^\]]{1,10}\]|轉知[:：]?|\(活動轉知\))\s*/g, "")
        .replace(/^\s*\d{3}\s*[-－]\s*[12]\s*/, "").replace(/^\s*\d{3}\s*學年度?(?:第[一二12]學期)?\s*/, "").trim();
      /* 「「2027長庚大學高中生寒假營隊」活動資訊。」: the first non-empty part, not the whole string. */
      var cut = text.split(/[，,。：:「」『』（）()]/).map(function (part) { return part.trim(); }).filter(Boolean)[0] || text;
      return cut;
    }
    /* The chip shows a short label; the question sent is the whole topic, never a cut-off 「…」. */
    function announcementChip(title) {
      var topic = shortAnnouncementTitle(title);
      return { label: topic.length > 14 ? topic.slice(0, 13) + "…" : topic, question: topic.slice(0, 40) + "有什麼要注意？" };
    }
    /* 推薦問題依使用者而變：快到的截止日、關注的主題與關鍵字、與年級班級相關的最新公告、最近問過的問題 */
    function renderAssistantExamples() {
      try { setupMascot(); } catch (_) {}
      /* 推薦問題只是加分功能，任何錯誤都不能影響通知或其他畫面 */
      try { buildAssistantExamples(); } catch (_) {}
    }
    function buildAssistantExamples() {
      var box = typeof document.querySelector === "function" ? document.querySelector(".assistant-examples") : null;
      if (!box || !state.data || !window.CyNewsAssistantQA) return;
      var QA = window.CyNewsAssistantQA, chips = [], seen = {};
      function add(label, question) { if (!label || !question || seen[question] || chips.length >= 4) return; seen[question] = true; chips.push({ label: label, question: question }); }
      var school = preferredSchoolId() || (state.school !== "all" ? state.school : "");
      var profile = Object.assign({}, state.profile || {}, { school_id: school });
      var today = new Date(Date.now() + 8 * 3600000).toISOString().slice(0, 10);
      var todayMs = Date.parse(today), soonLimit = todayMs + 21 * 86400000;
      var mine = (state.data.items || []).filter(function (item) {
        if (!item || linkGone(item) || (school && item.school !== school)) return false;
        /* 下面只會用到「21 天內截止」和「30 天內發布」的公告：其他的先剔除，不必逐則算相關度（完整資料有 8 千則） */
        var day = String(item.date || item.first_seen || "").slice(0, 10), age = (todayMs - Date.parse(day)) / 86400000;
        if (!(age >= 0 && age <= 30)) {
          var soonDue = false, events = item.calendar_events || [];
          for (var i = 0; i < events.length && !soonDue; i += 1) {
            var ev = events[i], t = ev && ev.kind === "deadline" ? Date.parse(ev.date) : NaN;
            soonDue = t >= todayMs && t <= soonLimit;
          }
          if (!soonDue && QA.titleDeadline) { var titleDue = Date.parse(QA.titleDeadline(item)); soonDue = titleDue >= todayMs && titleDue <= soonLimit; }
          if (!soonDue) return false;
        }
        var rel = window.CyNewsRelevance && window.CyNewsSchoolRegistry ? window.CyNewsRelevance.calculate(item, profile, window.CyNewsSchoolRegistry) : null;
        item.__chipRel = rel;
        return !(rel && (rel.not_for_me || rel.school_mismatch));
      });
      add("最近有什麼新消息", "最近有什麼新消息？");
      var soon = mine.filter(function (item) {
        var days = (item.calendar_events || []).filter(function (ev) { return ev && ev.kind === "deadline"; }).map(function (ev) { return ev.date; });
        var fromTitle = QA.titleDeadline ? QA.titleDeadline(item) : "";
        if (fromTitle) days.push(fromTitle);
        return days.some(function (d) { var diff = (Date.parse(d) - Date.parse(today)) / 86400000; return diff >= 0 && diff <= 21; });
      });
      if (soon.length) add("快截止的事（" + soon.length + "）", "有什麼快截止的？");
      (profile.tracked_keywords || []).concat(profile.interests || [], profile.tracked_categories || []).slice(0, 2).forEach(function (word) {
        add(word + " 最新消息", "最近有什麼" + word + "的消息？");
      });
      var strong = mine.filter(function (item) {
        var rel = item.__chipRel, day = String(item.date || item.first_seen || "").slice(0, 10);
        var age = (Date.parse(today) - Date.parse(day)) / 86400000;
        return rel && rel.tier === "strong" && age >= 0 && age <= 30;
      }).sort(function (a, b) { return String(b.date || b.first_seen || "").localeCompare(String(a.date || a.first_seen || "")); })[0];
      if (strong) { var chip = announcementChip(strong.title); add(chip.label, chip.question); }
      var last = assistantHistory()[0];
      if (last) add("再問：" + (last.length > 10 ? last.slice(0, 9) + "…" : last), last);
      mine.forEach(function (item) { delete item.__chipRel; });
      if (chips.length < 3) add("最近的比賽", "最近有什麼比賽？");
      box.innerHTML = chips.map(function (chip) { return '<button type="button" data-assistant-example="' + esc(chip.question) + '">' + esc(chip.label) + '</button>'; }).join("");
    }
    /* 對話式問校務：每個問題一則，像聊天一樣往下排（只存在這次開啟的頁面裡）。 */
    function startAssistantTurn(question, context) {
      state.assistantTurns.push({ question: question, query: question, result: null });
      var thread = document.getElementById("assistantThread");
      if (!thread || typeof document.createElement !== "function") return;
      /* 按下傳送時先畫好的那一則（sendAssistant）直接拿來用，不再多長一則 */
      var turn = thread.querySelector(".chat-turn.is-pending") || document.createElement("article");
      turn.className = "chat-turn";
      turn.innerHTML = '<div class="chat-user"><p>' + esc(question) + '</p>' + (context ? '<small class="chat-context">接續上一題：' + esc(context) + '</small>' : '') + '</div><div class="chat-reply assistant-answer"></div>';
      if (!turn.parentNode) thread.appendChild(turn);
      el.assistantAnswer = turn.querySelector(".chat-reply");
      if (el.viewAssistant) el.viewAssistant.classList.add("has-turns");
      syncAssistantNewChat();
      if (el.assistantQuestion) { el.assistantQuestion.value = ""; resizeAssistantInput(); }
      if (turn.scrollIntoView) turn.scrollIntoView({ block: "start", behavior: "smooth" });
    }
    /* 開啟新問校務: forget this conversation (turns, saved question history, follow-up context, 參考資料) but keep 範圍 and 深度判斷. */
    function resetAssistantChat(quiet) {
      try { finishAnswerTyping(); } catch (_) {}
      state.assistantTurns = [];
      state.assistantAnswer = null;
      state.assistantItems = {};
      try { localStorage.removeItem(ASSISTANT_HISTORY_KEY); } catch (_) {}
      var thread = document.getElementById("assistantThread");
      if (thread) {
        thread.innerHTML = '<div id="assistantAnswer" class="assistant-answer"></div>';
        el.assistantAnswer = thread.querySelector("#assistantAnswer");
      }
      var body = document.getElementById("assistantSourcesBody"), count = document.getElementById("assistantSourcesCount"), toggle = document.getElementById("assistantSourcesToggle");
      if (body) body.innerHTML = "";
      if (count) count.textContent = "0";
      if (toggle) { toggle.hidden = true; toggle.classList.remove("is-new"); }
      toggleAssistantSources(false);
      if (el.assistantQuestion) { el.assistantQuestion.value = ""; resizeAssistantInput(); }
      if (el.assistantStatus) el.assistantStatus.textContent = quiet ? "" : "已開啟新的問校務。";
      if (quiet) { hideAssistantToast(); if (window.CyNewsRuleCoach) window.CyNewsRuleCoach.reset(); }
      if (el.viewAssistant) el.viewAssistant.classList.remove("has-turns");
      syncAssistantNewChat();
      mascotMood("idle", false);
      renderAssistantGreeting();
      renderAssistantExamples();
      if (!quiet && el.assistantQuestion && typeof el.assistantQuestion.focus === "function") el.assistantQuestion.focus();
    }
    /* 開啟新問校務會清掉對話：先把舊的對話節點收起來，約 6 秒內可以按「復原」放回去。 */
    var assistantUndo = null;
    function hideAssistantToast() {
      var toast = document.getElementById("assistantToast");
      if (assistantUndo && assistantUndo.timer) clearTimeout(assistantUndo.timer);
      assistantUndo = null;
      if (toast) toast.hidden = true;
    }
    function resetAssistantChatWithUndo() {
      if (!state.assistantTurns.length) return;
      var thread = document.getElementById("assistantThread"), body = document.getElementById("assistantSourcesBody"), count = document.getElementById("assistantSourcesCount");
      var snap = {
        turns: state.assistantTurns, answer: state.assistantAnswer, items: state.assistantItems,
        threadNodes: thread ? Array.prototype.slice.call(thread.childNodes) : [],
        sourceNodes: body ? Array.prototype.slice.call(body.childNodes) : [],
        count: count ? count.textContent : "0", history: null
      };
      try { snap.history = localStorage.getItem(ASSISTANT_HISTORY_KEY); } catch (_) {}
      resetAssistantChat();
      var toast = document.getElementById("assistantToast"), text = document.getElementById("assistantToastText");
      if (!toast || !text) return;
      if (assistantUndo && assistantUndo.timer) clearTimeout(assistantUndo.timer);
      text.textContent = "已開啟新對話";
      if (el.assistantStatus) el.assistantStatus.textContent = "";
      toast.hidden = false;
      snap.timer = setTimeout(hideAssistantToast, 6000);
      assistantUndo = snap;
    }
    function undoAssistantReset() {
      var snap = assistantUndo;
      if (!snap) return;
      hideAssistantToast();
      var thread = document.getElementById("assistantThread"), body = document.getElementById("assistantSourcesBody"), count = document.getElementById("assistantSourcesCount"), toggle = document.getElementById("assistantSourcesToggle");
      state.assistantTurns = snap.turns; state.assistantAnswer = snap.answer; state.assistantItems = snap.items;
      if (thread) {
        thread.innerHTML = "";
        snap.threadNodes.forEach(function (node) { thread.appendChild(node); });
        var replies = thread.querySelectorAll(".chat-reply");
        el.assistantAnswer = replies.length ? replies[replies.length - 1] : thread.querySelector("#assistantAnswer");
      }
      if (body) { body.innerHTML = ""; snap.sourceNodes.forEach(function (node) { body.appendChild(node); }); }
      if (count) count.textContent = snap.count;
      if (toggle && snap.sourceNodes.length) toggle.hidden = false;
      try { if (snap.history !== null) localStorage.setItem(ASSISTANT_HISTORY_KEY, snap.history); } catch (_) {}
      if (el.viewAssistant) el.viewAssistant.classList.add("has-turns");
      if (el.assistantStatus) el.assistantStatus.textContent = "已復原先前的對話。";
      syncAssistantNewChat();
    }
    function syncAssistantNewChat() {
      var button = document.getElementById("assistantNewChat");
      if (button) button.hidden = !state.assistantTurns.length;
    }
    function resizeAssistantInput() {
      var input = el.assistantQuestion;
      if (!input || !input.style) return;
      input.style.height = "auto";
      input.style.height = Math.min(input.scrollHeight || 0, 160) + "px";
    }
    var mascot = null;
    function setupMascot() {
      if (!window.CyNewsMascot) return;
      var hero = $("mascotHero");
      if (hero && !hero.firstChild) {
        var heroMascot = window.CyNewsMascot.mount(hero, { walk: false, pixel: 4 });
        if (heroMascot) heroMascot.play("wave");
      }
      /* 輸入框那一排的小訊：坐著做自己的事，點了才說話，不擋回答。 */
      if (!mascot) mascot = window.CyNewsMascot.mount($("mascotStage"), { perch: true, pixel: 1.5 });
    }
    function taipeiToday() { return new Date(Date.now() + 8 * 3600000).toISOString().slice(0, 10); }
    function daysFromToday(day) { return Math.round((Date.parse(day + "T00:00:00Z") - Date.parse(taipeiToday() + "T00:00:00Z")) / 86400000); }
    /* Moods change its pose only; it speaks only with a real message (「網路好像怪怪的…」). */
    function mascotMood(mood, text) { try { if (mascot) mascot.setMood(mood, text === undefined ? false : text); } catch (_) {} }
    function renderAssistantGreeting() {
      setupMascot();
      var title = document.getElementById("assistantTitle");
      if (!title) return;
      var hour = new Date(Date.now() + 8 * 3600000).getUTCHours();
      var hello = hour < 5 ? "夜深了" : hour < 11 ? "早安" : hour < 18 ? "午安" : "晚安";
      title.textContent = state.nickname ? hello + "，" + state.nickname : hello + "，想問學校什麼？";
    }
    /* 跨校比對：用所有學校的公告找出同一項活動，算一次後重用（約 0.3–1 秒）。
       選了單一學校時 state.data 只有那間學校，所以另外讀全部學校的公告檔。 */
    var crossCache = { key: "", groups: null, promise: null };
    function crossSchoolGroups() {
      var CrossSchool = window.CyNewsCrossSchool, registry = window.CyNewsSchoolRegistry;
      if (!CrossSchool || !registry) return Promise.resolve([]);
      var source = state.school === "all" && state.data && Array.isArray(state.data.items) ? Promise.resolve(state.data.items) : fetchJsonItems("data/announcements.json");
      var key = (state.data && state.data.updated_at || "") + "|" + Object.keys(state.deletedAnnouncements || {}).length;
      if (crossCache.groups && crossCache.key === key) return Promise.resolve(crossCache.groups);
      if (crossCache.promise && crossCache.key === key) return crossCache.promise;
      crossCache.key = key;
      crossCache.promise = source.then(function (items) {
        return new Promise(function (resolve) { setTimeout(function () { resolve(items); }, 20); });
      }).then(function (items) {
        var visible = items.filter(function (item) { return item && !state.deletedAnnouncements[item.id] && !linkGone(item); });
        crossCache.items = {};
        visible.forEach(function (item) { crossCache.items[String(item.id)] = item; });
        crossCache.groups = CrossSchool.build(visible, { schools: registry.schools(), titleDeadline: window.CyNewsAssistantQA && window.CyNewsAssistantQA.titleDeadline });
        crossCache.promise = null;
        return crossCache.groups;
      }).catch(function () { crossCache.promise = null; return []; });
      return crossCache.promise;
    }
    var crossView = { shown: 30, ready: false };
    function crossSchoolId() {
      var v = el.crossSchool ? el.crossSchool.value : "all";
      return v && v !== "all" && window.CyNewsSchoolRegistry && window.CyNewsSchoolRegistry.find(v) ? v : "";
    }
    function md(d) { return Number(String(d).slice(5, 7)) + "/" + Number(String(d).slice(8, 10)); }
    function crossCardHTML(group, schoolId, today) {
      var n = group.schools.length, first = group.schools[0], last = group.schools[n - 1];
      var left = group.deadline ? daysFromToday(group.deadline) : null;
      var due = group.deadline ? '<span class="cross-due' + (left !== null && left >= 0 && left <= 3 ? " is-soon" : left !== null && left < 0 ? " is-past" : "") + '">' +
        (left < 0 ? md(group.deadline) + " 已截止" : left === 0 ? "今天截止" : md(group.deadline) + " 截止・剩 " + left + " 天") + '</span>' : "";
      var meta = [group.organizer, group.category].filter(Boolean).map(esc).join(" · ");
      var mineMissing = schoolId && !group.schools.some(function (s) { return s.school === schoolId; });
      var mineName = schoolId && window.CyNewsSchoolRegistry.find(schoolId) ? window.CyNewsSchoolRegistry.find(schoolId).short : "";
      var timeline = group.schools.map(function (s) {
        return '<li class="' + (s.school === schoolId ? "is-mine" : "") + '"><button type="button" class="cross-stop" data-cross-open="' + esc(s.id) + '">' +
          '<strong>' + esc(s.school_name) + '</strong><small>' + md(s.date) + (s.lag_days ? "・+" + s.lag_days + " 天" : "・最早") + '</small></button></li>';
      }).join("");
      return '<article class="card cross-card">' +
        '<h3 class="cross-name">' + esc(group.name) + '</h3>' +
        (meta || due ? '<p class="cross-meta">' + meta + (meta && due ? " " : "") + due + '</p>' : "") +
        '<p class="cross-sum"><b>' + n + ' 校公告</b>　最早 ' + esc(first.school_name) + ' ' + md(first.date) +
        (n > 1 ? '，最晚 ' + esc(last.school_name) + ' ' + md(last.date) + (group.spread_days ? '（相差 ' + group.spread_days + ' 天）' : '（同一天）') : '') + '</p>' +
        (mineMissing ? '<p class="cross-missing-note">' + esc(mineName) + '還沒公告這項；可以點其他學校的公告看內容。</p>' : "") +
        '<ol class="cross-timeline">' + timeline + '</ol></article>';
    }
    function renderCrossSchool() {
      if (!el.crossList) return;
      if (!crossView.ready) {
        crossView.ready = true;
        var options = '<option value="all">所有學校</option>' + window.CyNewsSchoolRegistry.schools().map(function (school) { return '<option value="' + esc(school.id) + '">' + esc(school.short) + '</option>'; }).join("");
        el.crossSchool.innerHTML = options;
        var start = preferredSchoolId() || (state.school !== "all" ? state.school : "all");
        el.crossSchool.value = window.CyNewsSchoolRegistry.find(start) ? start : "all";
      }
      if (!crossCache.groups) el.crossList.innerHTML = '<p class="empty">正在比對各校公告…</p>';
      crossSchoolGroups().then(function (groups) {
        var CrossSchool = window.CyNewsCrossSchool, schoolId = crossSchoolId(), today = taipeiToday();
        var q = String(el.crossQ && el.crossQ.value || "").trim(), qKey = q && CrossSchool ? CrossSchool.normalize(q, []) : "";
        if (el.crossMissing) { el.crossMissing.disabled = !schoolId; if (!schoolId) el.crossMissing.checked = false; }
        var list = groups.filter(function (g) {
          if (qKey && CrossSchool.normalize(g.name + " " + g.organizer + " " + g.schools.map(function (s) { return s.title; }).join(" "), []).indexOf(qKey) === -1) return false;
          var has = schoolId && g.schools.some(function (s) { return s.school === schoolId; });
          if (el.crossMissing && el.crossMissing.checked) return !has;
          return !schoolId || has;
        });
        var sort = el.crossSort ? el.crossSort.value : "recent";
        if (sort === "schools") list.sort(function (a, b) { return b.schools.length - a.schools.length || b.last_date.localeCompare(a.last_date); });
        else if (sort === "deadline") list.sort(function (a, b) {
          var da = a.deadline && a.deadline >= today ? a.deadline : "9999", db = b.deadline && b.deadline >= today ? b.deadline : "9999";
          return da.localeCompare(db) || b.last_date.localeCompare(a.last_date);
        });
        if (el.crossCount) el.crossCount.textContent = groups.length ? "共 " + groups.length + " 項活動被 2 間以上學校公告" + (list.length !== groups.length ? "；符合條件 " + list.length + " 項" : "") : "";
        el.crossList.innerHTML = list.length ? list.slice(0, crossView.shown).map(function (g) { return crossCardHTML(g, schoolId, today); }).join("") :
          '<p class="empty">' + (groups.length ? "沒有符合條件的活動。" : "目前沒有可比對的公告。") + '</p>';
        if (el.crossMore) el.crossMore.hidden = list.length <= crossView.shown;
        if (el.crossSpeed && CrossSchool) {
          var speed = CrossSchool.schoolSpeed(groups, 8);
          el.crossSpeed.innerHTML = speed.length ? '<p class="cross-speed-note">只算 8 項以上的學校。「中位數」是比第一間公告的學校晚幾天；「最早」是它第一個公告的次數。</p><ol class="cross-speed-list">' + speed.map(function (row) {
            return '<li' + (row.school === schoolId ? ' class="is-mine"' : '') + '><strong>' + esc(row.school_name) + '</strong><span>中位數 ' + (row.median_lag ? "晚 " + row.median_lag + " 天" : "當天") + '・最早 ' + row.first_count + '／' + row.groups + ' 項</span></li>';
          }).join("") + '</ol>' : '<p class="cross-speed-note">資料還不夠。</p>';
        }
      });
    }
    /* 活動總覽：所有學校還能報名的活動，不分學校，依類別、再依報名截止日。
       跟跨校比對共用同一份全部學校的公告與分組，同一項活動只列一次。 */
    var activityView = { shown: 40, category: "all", cache: null, cacheKey: "" };
    function activityEntries() {
      var Overview = window.CyNewsActivityOverview, CrossSchool = window.CyNewsCrossSchool;
      if (!Overview) return Promise.resolve([]);
      return crossSchoolGroups().then(function (groups) {
        var key = crossCache.key + "|" + taipeiToday();
        if (activityView.cache && activityView.cacheKey === key) return activityView.cache;
        var items = Object.keys(crossCache.items || {}).map(function (id) { return crossCache.items[id]; });
        activityView.cache = Overview.build(items, { groups: groups, today: taipeiToday(), titleDeadline: window.CyNewsAssistantQA && window.CyNewsAssistantQA.titleDeadline,
          normalize: CrossSchool ? function (text) { return CrossSchool.normalize(text, []); } : null });
        activityView.cacheKey = key;
        return activityView.cache;
      });
    }
    function activityCardHTML(entry) {
      var Overview = window.CyNewsActivityOverview, left = entry.days_left;
      var due = '<span class="cross-due' + (!entry.deadline ? " is-unknown" : left <= 3 ? " is-soon" : "") + '">' + esc(Overview.deadlineLabel(entry)) + '</span>';
      var schools = entry.schools.map(function (s) {
        return '<li><button type="button" class="cross-stop" data-cross-open="' + esc(s.id) + '"><strong>' + esc(s.school_name) + '</strong><small>' + md(s.date) + ' 公告</small></button></li>';
      }).join("");
      var calendar = entry.deadline && window.CyNewsGoogleCalendar ? window.CyNewsGoogleCalendar.eventUrl({ title: "報名截止：" + entry.name, date: entry.deadline,
        details: (entry.organizer ? "主辦：" + entry.organizer + "\n" : "") + entry.schools.map(function (s) { return s.school_name; }).join("、") + " 公告", url: entry.schools[0].url }) : "";
      var calendarLink = calendar ? '<p class="activity-actions"><a class="card-action" href="' + esc(calendar) + '" target="_blank" rel="noopener">把截止日加入 Google 日曆</a></p>' : '';
      /* 只有一所學校公告：跟公告清單一樣，整列點開 */
      if (entry.schools.length === 1) return '<article class="cross-card activity-card">' +
        '<button type="button" class="row" data-cross-open="' + esc(entry.schools[0].id) + '"><span class="row-main"><strong>' + esc(entry.name) + '</strong><span class="row-meta">' +
        (entry.organizer ? '<span>' + esc(entry.organizer) + '</span>' : '') + '<span>' + md(entry.schools[0].date) + ' 公告</span></span></span>' +
        '<span class="pill' + (entry.deadline && left <= 3 ? " is-hot" : "") + '">' + esc(Overview.deadlineLabel(entry)) + '</span></button>' + calendarLink + '</article>';
      return '<article class="card cross-card activity-card">' +
        '<h3 class="cross-name">' + esc(entry.name) + '</h3>' +
        '<p class="cross-meta">' + (entry.organizer ? esc(entry.organizer) + " " : "") + due + '</p>' +
        '<p class="cross-sum">' + (entry.schools.length > 1 ? '<b>' + entry.schools.length + ' 校公告</b>，點學校看公告：' : '點開看公告：') + '</p>' +
        '<ol class="cross-timeline">' + schools + '</ol>' +
        calendarLink + '</article>';
    }
    function renderActivities() {
      var Overview = window.CyNewsActivityOverview;
      if (!el.activityList || !Overview) return;
      if (!activityView.cache) el.activityList.innerHTML = '<p class="empty">正在整理可以報名的活動…</p>';
      activityEntries().then(function (entries) {
        var CrossSchool = window.CyNewsCrossSchool, q = String(el.activityQ && el.activityQ.value || "").trim();
        var qKey = q && CrossSchool ? CrossSchool.normalize(q, []) : q;
        var matched = entries.filter(function (entry) {
          if (!qKey) return true;
          var text = entry.name + " " + entry.organizer + " " + entry.schools.map(function (s) { return s.title + " " + s.school_name; }).join(" ");
          return (CrossSchool ? CrossSchool.normalize(text, []) : text).indexOf(qKey) !== -1;
        });
        var counts = {};
        matched.forEach(function (entry) { counts[entry.category] = (counts[entry.category] || 0) + 1; });
        if (el.activityChips) el.activityChips.innerHTML = [{ id: "all", label: "全部" }].concat(Overview.CATEGORIES).map(function (cat) {
          var n = cat.id === "all" ? matched.length : counts[cat.id] || 0;
          return '<button type="button" class="chip' + (activityView.category === cat.id ? " is-active" : "") + '" data-activity-category="' + cat.id + '"' + (n || cat.id === "all" ? "" : " disabled") + '>' + esc(cat.label) + ' ' + n + '</button>';
        }).join("");
        var mode = el.activitySort ? el.activitySort.value : "category";
        var list = Overview.sort(matched.filter(function (entry) { return activityView.category === "all" || entry.category === activityView.category; }), mode);
        var dated = entries.filter(function (entry) { return entry.deadline; }).length;
        if (el.activityCount) el.activityCount.textContent = entries.length ? entries.length + " 項可報名，" + dated + " 項有截止日" : "";
        /* 「全部」依類別時，每類先列最快截止的 6 項，按「看全部」進那一類；其他情況分頁顯示。 */
        var preview = mode === "category" && activityView.category === "all", perCategory = {};
        var shown = preview ? list.filter(function (entry) { perCategory[entry.category] = (perCategory[entry.category] || 0) + 1; return perCategory[entry.category] <= 6; }) : list.slice(0, activityView.shown);
        var html = "", lastCategory = "", undatedOpen = false;
        function moreButton(category) {
          return preview && (counts[category] || 0) > 6 ? '<button type="button" class="btn-ghost activity-see-all" data-activity-category="' + esc(category) + '">看全部 ' + counts[category] + ' 項' + esc(Overview.label(category)) + '</button>' : "";
        }
        shown.forEach(function (entry) {
          if (mode === "category" && entry.category !== lastCategory) {
            if (lastCategory) html += moreButton(lastCategory);
            lastCategory = entry.category; undatedOpen = false;
            html += '<h3 class="list-group">' + esc(Overview.label(entry.category)) + '<small>' + (counts[entry.category] || 0) + ' 項</small></h3>';
          }
          if (!entry.deadline && !undatedOpen) {
            undatedOpen = true;
            html += '<p class="activity-undated-note">以下的截止日沒寫在標題裡（近 30 天公告），報名前請點開公告確認。</p>';
          }
          html += activityCardHTML(entry);
        });
        if (lastCategory) html += moreButton(lastCategory);
        el.activityList.innerHTML = html || '<p class="empty">' + (entries.length ? "沒有符合的活動。" : "目前沒有可報名的活動。") + '</p>';
        if (el.activityMore) el.activityMore.hidden = preview || list.length <= activityView.shown;
      });
    }
    /* 問校務：「哪些學校有公告 X」「X 各校什麼時候公告」由跨校比對回答。 */
    function crossSchoolAnswer(question, scope) {
      var CrossSchool = window.CyNewsCrossSchool;
      if (!CrossSchool || !CrossSchool.asksAcrossSchools(question)) return Promise.resolve(null);
      return crossSchoolGroups().then(function (groups) {
        var group = CrossSchool.find(groups, question);
        if (!group) return null;
        return CrossSchool.answer(group, { today: taipeiToday(), schoolId: preferredSchoolId() || (scope && scope.id !== "all" && !isRegionScope(scope.id) ? scope.id : ""), query: question });
      });
    }
    /* 問校務的語意檢索：第一次打開「問校務」分頁才開始載入（transformers.js、模型約 24 MB、WASM 約 14 MB、嘉中段落向量約 5 MB），
       首頁與公告列表完全不受影響。載入前、載入失敗、離線、省流量或舊瀏覽器：semanticLookup 回傳 null，照舊只用關鍵字引擎。
       只用在嘉中範圍（向量檔只含嘉中公開內容）。權重／門檻是在開發題組（dev）上選的，見 tools/qa-bench/e2e.js。 */
    /* pointer 0.6 → 0.65（2026-12-11）：瀏覽器實測時 0.63 的語意指標把「小過要做幾小時勞動服務」指到不相干的公務員服勤辦法。
       dev：0.65 的引用率 0.634（0.6 時 0.663，現行 0.525），但答出來的那些，引用正確的比例較高；寧可少指也不要亂指。 */
    /* 資訊條（2026-12-15）：fact＝引擎找不到時，最接近的資訊條至少這麼像才列成「相關規定」；factStrong＝像到可以直接當答案講；
       factSpan＝同一份文件、分數差在這之內的第二條一起列。引擎原本已答別份文件時不換（曾有 factOver 0.74，CI 整體測試 -6 題，拿掉）。 */
    var SEMANTIC_TUNING = { first: 0, weight: 0.5, k: 60, limit: 20, pointer: 0.65, school: 0.55, fact: 0.70, factStrong: 0.77, factSpan: 0.03 };
    var semanticState = null;
    function startSemantic() {
      if (semanticState) return semanticState;
      semanticState = new Promise(function (resolve) {
        if (window.CyNewsSemantic) { resolve(window.CyNewsSemantic); return; }
        var script = document.createElement("script");
        script.src = "qa-semantic.js?v=4";
        script.onload = function () { resolve(window.CyNewsSemantic || null); };
        script.onerror = function () { resolve(null); };
        document.head.appendChild(script);
      }).then(function (api) {
        if (!api || typeof api.browserController !== "function") return null;
        var controller = api.browserController();
        controller.start();
        return controller;
      }).catch(function () { return null; });
      return semanticState;
    }
    function semanticLookup(question, scope, urgent) {
      if (!scope || scope.id !== "cysh" || !semanticState) return Promise.resolve(null);
      return Promise.all([semanticState, loadIntentConfig()]).then(function (parts) {
        var controller = parts[0], A = window.CyNewsQaIntentAnswer;
        /* 卡片問法要排序的時候：管理員試用，或學生照卡回答的開關打開（config.students）。開關關著，學生什麼都不多下載。 */
        var wantCards = !!A && (intentTrialWanted() || A.studentsOn({ config: parts[1] || undefined, scope: "cysh", urgent: urgent }));
        /* 危機訊息只在要比對卡片時才排序（危機回應照給，卡片只補答夾帶的校務問題）；不需要卡片就不比對。 */
        if (urgent && !wantCards) return null;
        /* The same normalized question for every phrasing (校名、請問、問號 do not move the ranking). */
        var qa = window.CyNewsAssistantQA, text = qa && qa.semanticQuery ? qa.semanticQuery(question) : question;
        /* 卡片問法用切掉閒聊前綴後的問題排序；危機訊息只用「不是危機的那一段」，沒有那一段就不排。 */
        var cards = wantCards ? A.cardQuery(text, qa && qa.crisis, urgent) : undefined;
        if (urgent && !cards && !(A.REFUSAL_KINDS && A.REFUSAL_KINDS[urgent])) return null;
        return controller && controller.isReady() ? controller.search(text, 20, cards) : null;
      }).catch(function () { return null; });
    }
    /* 按下傳送（按鈕、Enter、建議問題）都走這裡：
       1. 當下就把問題畫成一則對話、顯示「收到」的動畫、清空輸入框——資料、會員摘要或引擎還在下載時，畫面也不會沒反應；
       2. 上一題還沒回答完就不再送出，避免同學以為沒送到而連按好幾次；正在打的下一題留在輸入框。 */
    var assistantSending = null;
    function showPendingAssistantTurn(question) {
      var thread = document.getElementById("assistantThread");
      if (!thread || typeof document.createElement !== "function") return null;
      var turn = document.createElement("article");
      turn.className = "chat-turn is-pending";
      turn.innerHTML = '<div class="chat-user"><p>' + esc(question) + '</p></div><div class="chat-reply assistant-answer"><div class="assistant-loading" role="status" aria-live="polite"><span class="assistant-loading-dots" aria-hidden="true"><i></i><i></i><i></i></span><p>收到，準備資料中…</p></div></div>';
      thread.appendChild(turn);
      if (el.viewAssistant) el.viewAssistant.classList.add("has-turns");
      if (turn.scrollIntoView) turn.scrollIntoView({ block: "start", behavior: "smooth" });
      return turn;
    }
    function sendAssistant(text) {
      var question = String(text || "").trim().slice(0, 160);
      if (!question) return Promise.resolve(null);
      if (assistantSending) {
        if (el.assistantStatus) el.assistantStatus.textContent = "上一題還在回答中，等一下再送喔。";
        return assistantSending;
      }
      if (el.assistantAsk) el.assistantAsk.disabled = true;
      if (el.assistantStatus) el.assistantStatus.textContent = "";
      var pending = showPendingAssistantTurn(question);
      if (el.assistantQuestion) { el.assistantQuestion.value = ""; resizeAssistantInput(); }
      var run;
      try { run = Promise.resolve(askAssistant(question)); } catch (error) { run = Promise.reject(error); }
      var done = function (result) {
        assistantSending = null;
        if (el.assistantAsk) el.assistantAsk.disabled = false;
        /* 沒有真的開始回答（例如引擎載入失敗）：收回那一則，把問題放回輸入框 */
        if (pending && pending.parentNode && pending.classList.contains("is-pending")) {
          pending.parentNode.removeChild(pending);
          if (!state.assistantTurns.length && el.viewAssistant) el.viewAssistant.classList.remove("has-turns");
          if (el.assistantQuestion && !el.assistantQuestion.value) { el.assistantQuestion.value = question; resizeAssistantInput(); }
          if (el.assistantStatus) el.assistantStatus.textContent = "問校務暫時載入不了，請稍後再送一次。";
        }
        return result;
      };
      assistantSending = run.then(done, function () { return done(null); });
      return assistantSending;
    }
    function askAssistant(question, waitedFull) {
      /* 完整資料只等一次：等完還不完整（下載中換了學校之類），就用手上的資料回答。
         無條件重試會變成不停的 Promise 迴圈，分頁卡住、記憶體一路漲到當掉。 */
      if (!waitedFull && needsFullData()) return loadFullData().then(function () { return askAssistant(question, true); });
      if (memberIndexPending) return waitForMemberIndex().then(function () { return askAssistant(question, waitedFull); });
      if (!window.CyNewsAssistantQA && state.data) {
        return ensureAssistant().then(function (ok) { return ok ? askAssistant(question, waitedFull) : null; });
      }
      if (!window.CyNewsAssistantQA || !state.data) return Promise.resolve(null);
      question = String(question || "").trim().slice(0, 160);
      if (!question) return Promise.resolve(null);
      /* 「那要多久？」「那嘉女呢？」 continue the previous question. */
      var asked = question, previous = state.assistantTurns[state.assistantTurns.length - 1];
      /* 「你查的是得獎名單」: the last answer missed; ask the previous question again without it. */
      /* 「我想自殺」「我被霸凌了」: crisis messages skip every shortcut below (weather, compare, corrections);
         CyNewsAssistantQA.answer() gives the help lines first. */
      var urgent = window.CyNewsAssistantQA.crisis ? window.CyNewsAssistantQA.crisis(question) : "";
      var fix = !urgent && window.CyNewsAssistantQA.correction ? window.CyNewsAssistantQA.correction(question, previous && { query: previous.query, result: previous.result }) : null;
      if (fix) return askAssistantAgain(asked, fix, previous);
      var answeredBefore = !!(previous && previous.result && previous.result.status === "answered" && previous.result.mode !== "chat");
      var followUp = !urgent && window.CyNewsAssistantQA.resolveFollowUp ? window.CyNewsAssistantQA.resolveFollowUp(question, previous && { query: previous.query, answered: answeredBefore }) : { query: question, context: "" };
      question = followUp.query || question;
      /* 「嘉中跟嘉女的請假規定差在哪」: answer once per school, then side by side.
         A follow-up after a comparison (「那服裝儀容呢」) compares the same schools again. */
      var registry = window.CyNewsSchoolRegistry, QA = window.CyNewsAssistantQA;
      var named = registry && registry.mentionedSchools ? registry.mentionedSchools(asked) : [];
      /* 「明天要不要帶傘」: the weather forecast for the school's 縣市, not the notices. */
      var weatherPlan = !urgent && window.CyNewsWeather && window.CyNewsWeather.asks(asked);
      if (weatherPlan) return askWeather(asked, weatherPlan);
      /* 問到看不到的學校（一般使用者只看得到嘉中）：照實說沒有開放，不拿嘉中的資料硬答，也不列出其他學校。 */
      var restrictedWord = !urgent && !named.length && restrictedSchoolWord(asked);
      if (restrictedWord) return assistantRestrictedAnswer(asked, restrictedWord);
      var closedNamed = urgent ? [] : named.filter(function (school) { return !assistantOpen(school.id); });
      if (closedNamed.length) return assistantClosedAnswer(asked, closedNamed);
      /* 「哪間學校段考最早」「嘉中跟嘉女誰先放寒假」: compare dates across schools. */
      var schedulePlan = !urgent && window.CyNewsScheduleCompare && window.CyNewsScheduleCompare.asks(asked, named.map(function (school) { return school.id; }));
      if (schedulePlan) return askScheduleCompare(asked, schedulePlan, named);
      var plan = !urgent && QA.comparePlan ? QA.comparePlan(asked, named, previous && { scopeId: previous.scopeId, query: previous.query }) : null;
      if (!plan && previous && previous.compare && followUp.context && !named.length) plan = { schools: previous.compare, topic: question };
      if (plan) return askAssistantCompare(asked, plan);
      var scope = assistantScopeFor(question);
      /* The 縣市 is now the scope; searching for 「嘉義市學校」 as a topic would find nothing. */
      if (isRegionScope(scope.id) && /依問題指定/.test(scope.label)) question = question.replace(AREA_IN_QUESTION, "").trim() || question;
      if (followUp.context && previous && previous.scopeId && !(window.CyNewsSchoolRegistry && window.CyNewsSchoolRegistry.mentionedSchool(asked))) {
        var keep = window.CyNewsSchoolRegistry && window.CyNewsSchoolRegistry.find(previous.scopeId);
        if (keep) scope = { id: keep.id, label: keep.short };
      }
      startAssistantTurn(asked, followUp.context);
      setupMascot();
      mascotMood("thinking");
      var current = state.assistantTurns[state.assistantTurns.length - 1];
      if (current) { current.query = question; current.scopeId = scope.id; }
      /* A second question sent before this one finishes must not take over its answer. */
      var turnIndex = state.assistantTurns.length - 1, target = el.assistantAnswer;
      if (el.assistantAsk) el.assistantAsk.disabled = true;
      if (el.assistantStatus) el.assistantStatus.textContent = "正在查「" + scope.label + "」的規定、行事曆與公告…";
      if (el.assistantAnswer) el.assistantAnswer.innerHTML = '<div class="assistant-loading" role="status" aria-live="polite"><span class="assistant-loading-dots" aria-hidden="true"><i></i><i></i><i></i></span><p>正在翻找「' + esc(scope.label) + '」的規定與公告…</p></div>';
      var calendarReady = state.officialEvents && state.officialEvents.length ? Promise.resolve() : loadOfficialEvents();
      var timetablesReady = Array.isArray(state.timetables) && state.timetables.length ? Promise.resolve() : loadTimetables();
      if (!urgent) loadKnowledge();
      return Promise.all([fetchAssistantCorpus(scope.id), calendarReady, timetablesReady]).then(function (loaded) { return loaded[0]; }).then(function (items) {
        /* 讓載入動畫先畫出來，再開始比對（比對會佔用主執行緒約一秒） */
        return new Promise(function (resolve) { setTimeout(function () { resolve(items); }, 30); });
      }).then(function (items) {
        state.assistantItems = {};
        items.forEach(function (item) { state.assistantItems[String(item.id)] = item; });
        rememberAssistantQuestion(asked);
        var options = assistantOptions(scope);
        options.hour = new Date(Date.now() + 8 * 3600000).getUTCHours();
        options.lastQuestion = previous ? previous.question : "";
        /* 「這兩個人差在哪裡？」: what the previous turn was about (its subject, schools and the people it named). */
        options.previousTurn = previous && previous.result && QA.turnSummary ? QA.turnSummary(previous.question, previous.result) : null;
        options.doubt = !!followUp.doubt;
        return (urgent ? Promise.resolve(null) : crossSchoolAnswer(question, scope)).then(function (cross) {
        if (cross) {
          el.assistantAnswer = target;
          renderAssistantAnswer(cross, turnIndex);
          mascotMood("happy");
          renderAssistantExamples();
          if (el.assistantStatus) el.assistantStatus.textContent = "";
          return cross;
        }
        /* 「最近有什麼新消息」這類問題直接列公告，不必先做逐句比對 */
        /* Handbook chapters and notices are picked separately (rules are not crowded out by
           notices), and a penalty question always reads the 獎懲 chapters (CyNewsAssistantQA.readList). */
        var listOnly = window.CyNewsAssistantQA.browsePlan && window.CyNewsAssistantQA.browsePlan(question);
        /* 語意檢索（已載入好才用；沒載好、失敗、非嘉中範圍就維持純關鍵字）：找到的文件也進候選。 */
        return semanticLookup(question, scope, urgent).then(function (found) {
        /* 危機訊息的引擎答案不受語意檢索影響（排序只拿來比對卡片）；拒絕類照舊。 */
        var crisisTurn = urgent && !(window.CyNewsQaIntentAnswer && window.CyNewsQaIntentAnswer.REFUSAL_KINDS && window.CyNewsQaIntentAnswer.REFUSAL_KINDS[urgent]);
        if (found && !crisisTurn && window.CyNewsAssistantQA.semanticPlan) options.semantic = window.CyNewsAssistantQA.semanticPlan(found.ids, SEMANTIC_TUNING, found.scores, found.facts);
        var candidates = listOnly ? [] : window.CyNewsAssistantQA.readList(question, items, options).map(function (item) { return { item: item }; });
        return Promise.all(candidates.map(function (row) { return assistantDetail(row.item); })).then(function (records) {
          var details = {};
          records.forEach(function (record) { if (record && record.announcement_id) details[record.announcement_id] = record; });
          var engine = window.CyNewsAssistantQA.answer(question, items, details, options);
          return (urgent ? Promise.resolve(engine) : withKnowledge(question, engine, items)).then(function (result) {
            return studentCardAnswer(question, result, { urgent: urgent, found: found, scope: scope });
          }).then(function (result) {
          el.assistantAnswer = target;
          renderAssistantAnswer(result, turnIndex);
          mascotMood(result.mode === "chat" || result.crisis ? "idle" : result.status === "answered" ? "happy" : "sad", result.mode === "chat" || result.crisis ? false : undefined);
          renderAssistantExamples();
          if (el.assistantStatus) el.assistantStatus.textContent = "";
          judgeLater(result, turnIndex, target);
          ragTrialLater(question, result, turnIndex, target, { urgent: urgent, found: found, candidates: candidates, details: details, engine: result });
          intentTrialLater(question, result, turnIndex, target, { urgent: urgent, found: found, scope: scope });
          return result;
          });
        });
        });
        });
      }).catch(function () {
        var result = { status: "insufficient", summary: "目前無法讀取資料，請稍後再試。", evidence: [], sources: [] };
        el.assistantAnswer = target;
        renderAssistantAnswer(result, turnIndex);
        mascotMood("sad", "網路好像怪怪的…");
        if (el.assistantStatus) el.assistantStatus.textContent = "資料讀取失敗";
        return result;
      }).finally(function () { if (el.assistantAsk) el.assistantAsk.disabled = false; });
    }
    /* 學科與法律題（qa-knowledge.js）：課綱與法規索引約 2.7MB（gzip 後約 65 萬位元組），第一次問問題時和校務資料一起載入，之後重複使用。 */
    var knowledgeIndex = null, knowledgeWords = { items: null, words: null };
    function loadKnowledge() {
      if (!window.CyNewsKnowledge) return Promise.resolve(null);
      if (!knowledgeIndex) {
        knowledgeIndex = Promise.all(["data/knowledge/syllabus.json", "data/knowledge/laws.json"].map(function (url) {
          return fetch(url).then(function (r) { if (!r.ok) throw new Error(url); return r.json(); });
        })).then(function (parts) { return window.CyNewsKnowledge.build(parts[0], parts[1]); })
          .catch(function () { knowledgeIndex = null; return null; });
      }
      return knowledgeIndex;
    }
    /* 主引擎的答案出來後：閒聊與危機照用；課綱或法規高度吻合的學科、法律題改用知識層（主引擎常拿不相干的公告硬答）；
       主引擎找不到時，再用較寬鬆的比對，或至少告訴學生這是學科題、該去問誰。 */
    /* 先回答、再更正（docs/qa-judge.js）：資訊條給的答案先顯示，裁判的分數回來後由 factVerdict 決定要不要改。
       只改還是最新一題、而且還沒被換掉的那個回答；裁判沒回來就什麼都不做。 */
    /* AI 試寫版（docs/qa-rag-trial.js，管理員試用）：危機訊息不送；正式答案照常顯示，下面多一張卡片並排比較。
       卡片記在 turn.ragHtml，答案被裁判更正而重畫時會再放回去；換了一題就不再更新舊的那一題。 */
    function ragTrialSlot(target, html) {
      if (!target || typeof target.querySelector !== "function" || typeof document.createElement !== "function") return;
      var slot = target.querySelector(".rag-trial-slot");
      if (!slot) { slot = document.createElement("div"); slot.className = "rag-trial-slot"; target.appendChild(slot); }
      slot.innerHTML = html;
    }
    function ragTrialLater(question, result, turnIndex, target, ctx) {
      var R = window.CyNewsRagTrial, cfg = window.CYNEWS_ACCOUNT_CONFIG || {};
      if (!R || !accountAuth || typeof accountAuth.getVerifiedSession !== "function" || typeof fetch !== "function") return;
      if (!R.shouldAsk({ isAdmin: isAdminAccount(), urgent: ctx.urgent || (result && result.crisis), question: question })) return;
      var turn = state.assistantTurns[turnIndex];
      if (!turn) return;
      var show = function (card) {
        if (state.assistantTurns[turnIndex] !== turn) return;
        turn.ragHtml = R.renderCard(card);
        ragTrialSlot(target, turn.ragHtml);
      };
      show({ pending: true });
      var found = ctx.found || {}, details = Object.assign({}, ctx.details || {});
      var docIds = (found.ids || []).slice(0, 5).map(String);
      var missing = docIds.filter(function (id) { return !details[id] && state.assistantItems[id]; });
      Promise.all(missing.map(function (id) { return assistantDetail(state.assistantItems[id]); })).then(function (records) {
        records.forEach(function (record) { if (record && record.announcement_id) details[record.announcement_id] = record; });
        var materials = R.buildMaterials(question, {
          facts: found.facts || [], docIds: docIds,
          candidateIds: (ctx.candidates || []).map(function (row) { return row && row.item && String(row.item.id); }),
          items: state.assistantItems, details: details, engine: ctx.engine,
        });
        return accountAuth.getVerifiedSession().then(function (session) {
          return R.ask(question, materials, { fetch: fetch.bind(window), url: cfg.supabaseUrl, anonKey: cfg.supabaseAnonKey, accessToken: session && session.access_token });
        });
      }).then(show, function () { show({ error: "unavailable" }); });
    }
    /* 照意圖卡回答（docs/qa-intent-answer.js，管理員試用）：正式答案照常顯示，下面多一張「照卡回答」並排比較。
       只用按過「對」、內容沒改、沒過期的卡；閒聊、範圍外、不當請求改比非校務回覆卡（data/qa-replies/），危機不比對。學生看到的答案不變。
       開關在 data/qa-intents/config.json（admin_trial）；卡片確認紀錄從 qa_intent_confirmed 讀（匿名可讀，只有卡號、改過的欄位、雜湊）。 */
    var intentTrial = { config: null, deck: null, confirmed: null, replies: null, at: 0 };
    function intentTrialWanted() {
      var A = window.CyNewsQaIntentAnswer;
      return !!(A && isAdminAccount() && (!intentTrial.config || intentTrial.config.admin_trial));
    }
    function intentTrialSlot(target, html) {
      if (!target || typeof target.querySelector !== "function" || typeof document.createElement !== "function") return;
      var slot = target.querySelector(".intent-trial-slot");
      if (!slot) { slot = document.createElement("div"); slot.className = "intent-trial-slot"; target.appendChild(slot); }
      slot.innerHTML = html;
    }
    function intentTrialData() {
      var cfg = window.CYNEWS_ACCOUNT_CONFIG || {}, fresh = Date.now() - intentTrial.at < 5 * 60000;
      if (fresh && intentTrial.deck && intentTrial.confirmed) return Promise.resolve(intentTrial);
      var getJson = function (url) { return fetch(url, { cache: "no-cache" }).then(function (r) { if (!r.ok) throw new Error("HTTP"); return r.json(); }); };
      var confirmed = cfg.supabaseUrl && cfg.supabaseAnonKey ? fetch(cfg.supabaseUrl + "/rest/v1/rpc/qa_intent_confirmed", {
        method: "POST", headers: { apikey: cfg.supabaseAnonKey, Authorization: "Bearer " + cfg.supabaseAnonKey, "Content-Type": "application/json" },
        body: JSON.stringify({ p_school: "cysh" })
      }).then(function (r) { if (!r.ok) throw new Error("HTTP"); return r.json(); }) : Promise.reject(new Error("CONFIG"));
      /* 非校務回覆卡（閒聊、範圍外、不當請求、抱怨、問身分）：讀不到就只比校務卡。 */
      var replies = intentTrial.replies ? Promise.resolve(intentTrial.replies) : getJson("data/qa-replies/cysh.json?v=5").catch(function () { return null; });
      return Promise.all([getJson("data/qa-intents/config.json"), intentTrial.deck ? Promise.resolve(intentTrial.deck) : getJson("data/qa-intents/cysh.json?v=15"), confirmed, replies]).then(function (parts) {
        intentTrial = { config: window.CyNewsQaIntentAnswer.config(parts[0]), deck: parts[1], confirmed: Array.isArray(parts[2]) ? parts[2] : [], replies: parts[3], at: Date.now() };
        return intentTrial;
      });
    }
    /* 照卡回答的開關（data/qa-intents/config.json）：一頁只讀一次，讀不到就當作關。 */
    var intentConfigLoad = null;
    function loadIntentConfig() {
      if (!intentConfigLoad) {
        intentConfigLoad = fetch("data/qa-intents/config.json", { cache: "no-cache" }).then(function (r) { if (!r.ok) throw new Error("HTTP"); return r.json(); })
          .then(function (cfg) { return window.CyNewsQaIntentAnswer ? window.CyNewsQaIntentAnswer.config(cfg) : null; })
          .catch(function () { intentConfigLoad = null; return null; });
      }
      return intentConfigLoad;
    }
    /* 學生照卡回答：開關（students）打開時，嘉中範圍的問題在引擎答完後，用和管理員試用同一套 decide 決定要不要換成
       已確認的意圖卡或非校務回覆卡。危機、比對不到、卡片讀不到，都維持引擎的答案。不記錄問題，只在本機比對。 */
    function studentCardAnswer(question, result, ctx) {
      var A = window.CyNewsQaIntentAnswer;
      if (!A || !ctx || !ctx.scope || ctx.scope.id !== "cysh") return Promise.resolve(result);
      return loadIntentConfig().then(function (cfg) {
        if (!A.studentsOn({ config: cfg || undefined, scope: ctx.scope.id, urgent: ctx.urgent, result: result })) return result;
        return intentTrialData().then(function (data) {
          var qa = window.CyNewsAssistantQA, text = qa && qa.semanticQuery ? qa.semanticQuery(question) : question;
          var found = A.decide(text, data.deck, data.confirmed, { engine: result, replies: data.replies, semantic: ctx.found && ctx.found.cards, config: data.config, crisis: qa && qa.crisis, events: state.officialEvents && state.officialEvents.length ? state.officialEvents : null, announcements: state.data && Array.isArray(state.data.items) ? state.data.items : null });
          return A.toResult(found, result);
        });
      }).catch(function () { return result; });
    }
    function intentTrialLater(question, result, turnIndex, target, ctx) {
      var A = window.CyNewsQaIntentAnswer;
      if (!A || !ctx || !ctx.scope || ctx.scope.id !== "cysh") return;
      /* 已經照卡回答了（學生開關打開）：上面就是卡片答案，不再並排一張一樣的。 */
      if (result && result.card_answer) return;
      if (!A.shouldTry({ isAdmin: isAdminAccount(), urgent: ctx.urgent, result: result, config: intentTrial.config || undefined })) return;
      var turn = state.assistantTurns[turnIndex];
      if (!turn) return;
      var show = function (found) {
        if (state.assistantTurns[turnIndex] !== turn) return;
        turn.intentHtml = A.renderTrial(found);
        intentTrialSlot(target, turn.intentHtml);
      };
      show({ pending: true });
      intentTrialData().then(function (data) {
        if (!data.config.admin_trial) { turn.intentHtml = ""; intentTrialSlot(target, ""); return; }
        var qa = window.CyNewsAssistantQA, text = qa && qa.semanticQuery ? qa.semanticQuery(question) : question;
        show(A.decide(text, data.deck, data.confirmed, { engine: result, replies: data.replies, semantic: ctx.found && ctx.found.cards, config: data.config, events: state.officialEvents && state.officialEvents.length ? state.officialEvents : null, announcements: state.data && Array.isArray(state.data.items) ? state.data.items : null }));
      }).catch(function () { show({ error: "unavailable" }); });
    }
    function judgeLater(result, turnIndex, target) {
      var J = window.CyNewsJudge, QA = window.CyNewsAssistantQA;
      if (!J || !QA || !QA.factVerdict || !result || !result.judge || result.crisis) return;
      J.judge(result.judge.question, result.judge.facts.map(function (f) { return f.text; })).then(function (scores) {
        var turn = state.assistantTurns[turnIndex];
        if (!scores || !turn || turn.result !== result || turnIndex !== state.assistantTurns.length - 1) return;
        var fixed = QA.factVerdict(result, scores);
        if (!fixed || fixed === result) return;
        var shown = el.assistantAnswer;
        el.assistantAnswer = target;
        renderAssistantAnswer(fixed, turnIndex);
        el.assistantAnswer = shown;
      }).catch(function () { /* the first answer stands */ });
    }
    function withKnowledge(question, result, items) {
      var K = window.CyNewsKnowledge;
      if (!K || !result || result.crisis || result.mode === "chat") return Promise.resolve(result);
      var missing = result.status !== "answered";
      if (knowledgeWords.items !== items) knowledgeWords = { items: items, words: K.schoolWords(window.CyNewsSynonyms, items) };
      return loadKnowledge().then(function (index) {
        if (!index) return result;
        var found = K.answer(question, index, { strongOnly: true, schoolWords: knowledgeWords.words }) ||
          (missing ? K.answer(question, index, { schoolWords: knowledgeWords.words }) : null);
        return found || result;
      }).catch(function () { return result; });
    }
    function askAssistantAgain(asked, fix, previous) {
      var QA = window.CyNewsAssistantQA, registry = window.CyNewsSchoolRegistry;
      var keep = previous && previous.scopeId && registry && registry.find(previous.scopeId);
      var scope = keep ? { id: keep.id, label: keep.short } : assistantScopeFor(fix.query);
      startAssistantTurn(asked, fix.query);
      setupMascot();
      mascotMood("thinking");
      var turnIndex = state.assistantTurns.length - 1, target = el.assistantAnswer, current = state.assistantTurns[turnIndex];
      if (current) { current.query = fix.query; current.scopeId = scope.id; }
      if (el.assistantAsk) el.assistantAsk.disabled = true;
      var calendarReady = state.officialEvents && state.officialEvents.length ? Promise.resolve() : loadOfficialEvents();
      return Promise.all([fetchAssistantCorpus(scope.id), calendarReady]).then(function (loaded) {
        var items = loaded[0], options = assistantOptions(scope);
        options.exclude = fix.exclude; options.dropResults = fix.dropResults;
        items.forEach(function (item) { state.assistantItems[String(item.id)] = item; });
        var skip = {}; fix.exclude.forEach(function (id) { skip[id] = true; });
        var pool = items.filter(function (item) { return !skip[String(item.id)]; });
        var candidates = QA.readList(fix.query, pool, options).map(function (item) { return { item: item }; });
        return Promise.all(candidates.map(function (row) { return assistantDetail(row.item); })).then(function (records) {
          var details = {};
          records.forEach(function (record) { if (record && record.announcement_id) details[record.announcement_id] = record; });
          var result = QA.answer(fix.query, items, details, options);
          result.reply = Object.assign({}, result.reply || { text: result.summary || "", bullets: [] });
          result.reply.text = fix.apology + (result.status === "answered" ? "" : "還是沒找到更準的。") + result.reply.text;
          el.assistantAnswer = target;
          renderAssistantAnswer(result, turnIndex);
          mascotMood(result.status === "answered" ? "happy" : "sad");
          return result;
        });
      }).catch(function () {
        var result = { status: "insufficient", summary: "目前無法讀取資料，請稍後再試。", evidence: [], sources: [] };
        el.assistantAnswer = target; renderAssistantAnswer(result, turnIndex); return result;
      }).finally(function () { if (el.assistantAsk) el.assistantAsk.disabled = false; });
    }
    /* Weather from Open-Meteo (free, no key). One request per place every 30 minutes. */
    var weatherCache = {};
    function askWeather(asked, plan) {
      var Weather = window.CyNewsWeather, registry = window.CyNewsSchoolRegistry;
      var scope = assistantScopeFor(asked), school = registry && scope.id !== "all" ? registry.find(scope.id) : null;
      var where = Weather.place(school && school.county);
      startAssistantTurn(asked, "");
      setupMascot();
      mascotMood("thinking");
      var turnIndex = state.assistantTurns.length - 1, target = el.assistantAnswer;
      if (el.assistantAsk) el.assistantAsk.disabled = true;
      if (el.assistantAnswer) el.assistantAnswer.innerHTML = '<div class="assistant-loading" role="status" aria-live="polite"><span class="assistant-loading-dots" aria-hidden="true"><i></i><i></i><i></i></span><p>正在看' + esc(where.name) + '的天氣預報…</p></div>';
      var cached = weatherCache[where.name];
      var load = cached && Date.now() - cached.at < 30 * 60 * 1000 ? Promise.resolve(cached.data)
        : fetch(Weather.url(where), { cache: "no-store" }).then(function (response) { if (!response.ok) throw new Error("weather " + response.status); return response.json(); })
          .then(function (data) { weatherCache[where.name] = { at: Date.now(), data: data }; return data; });
      return load.then(function (data) { return Weather.answer(data, plan, where, asked) || Weather.failure(asked); })
        .catch(function () { return Weather.failure(asked); })
        .then(function (result) {
          rememberAssistantQuestion(asked);
          el.assistantAnswer = target;
          renderAssistantAnswer(result, turnIndex);
          mascotMood(result.status === "answered" ? "happy" : "sad");
          renderAssistantExamples();
          return result;
        }).finally(function () { if (el.assistantAsk) el.assistantAsk.disabled = false; });
    }
    /* Dates of one kind of event (段考, 寒假, 校慶…) at every school, earliest first. Uses the
       school calendars and the dates written in announcement titles; schools without a date are named. */
    function askScheduleCompare(asked, plan, named) {
      startAssistantTurn(asked, "");
      setupMascot();
      mascotMood("thinking");
      var turnIndex = state.assistantTurns.length - 1, target = el.assistantAnswer;
      if (el.assistantAsk) el.assistantAsk.disabled = true;
      if (el.assistantAnswer) el.assistantAnswer.innerHTML = '<div class="assistant-loading" role="status" aria-live="polite"><span class="assistant-loading-dots" aria-hidden="true"><i></i><i></i><i></i></span><p>正在對照各校的行事曆…</p></div>';
      var calendarReady = state.officialEvents && state.officialEvents.length ? Promise.resolve() : loadOfficialEvents();
      return Promise.all([calendarReady, crossSchoolGroups()]).then(function () {
        rememberAssistantQuestion(asked);
        var items = Object.keys(crossCache.items || {}).map(function (id) { return crossCache.items[id]; });
        items.forEach(function (item) { state.assistantItems[String(item.id)] = item; });
        var only = named.length >= 2 ? named.map(function (school) { return school.id; }) : [];
        var grade = state.profile && Number(state.profile.grade_level) ? "高" + "一二三"[Number(state.profile.grade_level) - 1] : "";
        var result = window.CyNewsScheduleCompare.compare(asked, plan, {
          calendarEvents: state.officialEvents || [], items: items, today: taipeiToday(), onlySchools: only, grade: grade,
          schools: window.CyNewsSchoolRegistry.schools().filter(function (school) { return visibleSchool(school) && assistantOpen(school.id); }),
          titleDates: window.CyNewsAssistantQA && window.CyNewsAssistantQA.titleDates
        });
        el.assistantAnswer = target;
        renderAssistantAnswer(result, turnIndex);
        mascotMood(result.status === "answered" ? "happy" : "sad");
        renderAssistantExamples();
        return result;
      }).catch(function () {
        var result = { status: "insufficient", summary: "目前無法讀取資料，請稍後再試。", evidence: [], sources: [] };
        el.assistantAnswer = target;
        renderAssistantAnswer(result, turnIndex);
        return result;
      }).finally(function () { if (el.assistantAsk) el.assistantAsk.disabled = false; });
    }
    /* One question answered for several schools, each from its own data, then laid side by side. */
    function askAssistantCompare(asked, plan) {
      var QA = window.CyNewsAssistantQA, registry = window.CyNewsSchoolRegistry;
      var schools = plan.schools.map(function (id) { return registry.find(id); }).filter(Boolean);
      startAssistantTurn(asked, "");
      setupMascot();
      mascotMood("thinking");
      var turnIndex = state.assistantTurns.length - 1, target = el.assistantAnswer, current = state.assistantTurns[turnIndex];
      if (current) { current.query = plan.topic; current.scopeId = schools[0] && schools[0].id; current.compare = plan.schools.slice(); }
      var names = schools.map(function (school) { return school.short; }).join("、");
      if (el.assistantAsk) el.assistantAsk.disabled = true;
      if (el.assistantAnswer) el.assistantAnswer.innerHTML = '<div class="assistant-loading" role="status" aria-live="polite"><span class="assistant-loading-dots" aria-hidden="true"><i></i><i></i><i></i></span><p>正在對照' + esc(names) + '的資料…</p></div>';
      state.assistantItems = {};
      var calendarReady = state.officialEvents && state.officialEvents.length ? Promise.resolve() : loadOfficialEvents();
      var work = !plan.topic ? Promise.resolve([]) : calendarReady.then(function () {
        return Promise.all(schools.map(function (school) {
          var scope = { id: school.id, label: school.short };
          return fetchAssistantCorpus(school.id).then(function (items) {
            items.forEach(function (item) { state.assistantItems[String(item.id)] = item; });
            var options = assistantOptions(scope);
            var candidates = QA.readList(plan.topic, items, options).map(function (item) { return { item: item }; });
            return Promise.all(candidates.map(function (row) { return assistantDetail(row.item); })).then(function (records) {
              var details = {};
              records.forEach(function (record) { if (record && record.announcement_id) details[record.announcement_id] = record; });
              return { school: school, result: QA.answer(plan.topic, items, details, options) };
            });
          }).catch(function () { return { school: school, result: null }; });
        }));
      });
      return work.then(function (rows) {
        if (!plan.topic) rows = schools.map(function (school) { return { school: school, result: null }; });
        rememberAssistantQuestion(asked);
        var result = QA.compareResults(plan.topic, rows);
        el.assistantAnswer = target;
        renderAssistantAnswer(result, turnIndex);
        mascotMood(result.status === "answered" ? "happy" : "sad");
        renderAssistantExamples();
        return result;
      }).finally(function () { if (el.assistantAsk) el.assistantAsk.disabled = false; });
    }
    function renderControls() {
      var schools = [{ id: "all", short: "所有學校" }].concat((state.data.schools || []).filter(visibleSchool));
      el.schoolFilter.innerHTML = schools.map(function (s) {
        return '<option value="' + esc(s.id) + '">' + esc(s.short) + "</option>";
      }).join("");
      el.schoolFilter.value = schools.some(function (s) { return s.id === state.school; }) ? state.school : "all";
      syncCalendarSchool();

      var used = {};
      state.data.items.forEach(function (it) { used[it.category] = true; });
      var cats = ["all"].concat(state.data.categories.filter(function (c) { return used[c]; }));
      el.catChips.innerHTML = cats.map(function (c) {
        var label = c === "all" ? "全部" : c;
        return '<button type="button" class="chip' + (state.cat === c ? " is-active" : "") + '" aria-pressed="' + (state.cat === c) +
          '" data-cat="' + esc(c) + '">' + esc(label) + "</button>";
      }).join("");
    }
    function renderBadge() {
      var n = newSubCount();
      el.subBadge.hidden = n === 0;
      el.subBadge.textContent = n > 99 ? "99+" : String(n);
    }
    var STALE_HOURS = 14; /* 夜間最長約 10 小時沒有排程，超過 14 小時代表抓取出問題 */
    function renderUpdatedAt() {
      if (!state.data || !state.data.generated_at) return;
      var t = state.data.generated_at.replace("T", " ").slice(5, 16);
      var hours = (Date.now() - Date.parse(state.data.generated_at)) / 3600000;
      var stale = isFinite(hours) && hours > STALE_HOURS;
      el.updatedAt.textContent = "公告 " + t.replace(/^0?(\d+)-0?(\d+)/, "$1/$2") + " 更新";
      if (el.staleBanner) {
        el.staleBanner.hidden = !stale;
        el.staleBanner.textContent = stale ? "公告資料已超過 " + Math.floor(hours) + " 小時沒有更新（最後更新 " + t + "），最新消息請以校網為準。" : "";
      }
    }
    /* 完整資料（8 千則）換進來時的重畫：拆成多個小工作，中間讓出主執行緒，
       手機上不會凍結幾秒、使用者在問校務輸入框打字也不卡；目前看得到的分頁先畫。 */
    var renderToken = 0;
    function renderAllChunked() {
      if (!state.data) return;
      var token = ++renderToken;
      var steps = [renderControls, renderLatest, renderSub, renderTasks, renderTodayLazy, renderBadge, renderUpdatedAt, renderAssistantExamples];
      if (state.tab === "assistant") steps.unshift(steps.pop());
      var index = 0;
      (function next() {
        if (token !== renderToken || !state.data) return;
        var step = steps[index++];
        if (!step) return;
        try { step(); } finally { setTimeout(next, 0); }
      })();
    }
    function renderAll() {
      if (!state.data) return;
      renderToken += 1;
      renderControls();
      renderLatest();
      renderSub();
      renderTasks();
      renderTodayLazy();
      renderBadge();
      renderUpdatedAt();
      renderAssistantExamples();
    }
    /* 「我的今日」要對每則公告算相關度（8 千則約 0.5 秒）：沒在看首頁／今天時先不算，切過去時才補畫。 */
    function renderTodayLazy() {
      if (state.tab === "home") { state.todayStale = false; renderToday(); }
      else state.todayStale = true;
    }

    /* ── 通知 ── */
    function pushSetup() {
      return window.CyNewsPushSubscription ? window.CyNewsPushSubscription.setupStep(window, window.CYNEWS_ACCOUNT_CONFIG || {}) : "off";
    }
    /* 推播設定好之後，這一塊只管推播：網站關著也收得到。文字只寫這台裝置現在真的會怎樣。 */
    function renderPushState(step) {
      var push = state.keywordPush, denied = step === "ready" && window.Notification.permission === "denied";
      el.btnNotify.hidden = step !== "ready" || denied || !push.ready;
      el.btnNotify.disabled = push.busy;
      el.btnNotify.textContent = push.active ? "關閉通知" : "開啟通知";
      if (el.notifySteps) el.notifySteps.hidden = step !== "home";
      el.notifyState.textContent = push.error ||
        (step === "home" ? "iPhone、iPad 要先把網站放到主畫面，才收得到通知：" :
        step === "old" ? "這台的系統太舊，要更新到 iOS 16.4 以上才收得到通知。" :
        step === "none" ? "這個瀏覽器收不到通知；新公告一樣會列在上面。" :
        denied ? "通知被擋住了，要到手機或瀏覽器的設定裡，允許「校訊」傳通知。" :
        !push.ready ? "登入後才能開通知。" :
        push.busy ? "設定中…" :
        push.active ? "已開啟。學校有新公告符合關鍵字，這台裝置就會跳通知，網站關著也會。晚上 10 點後的，早上 7 點多再傳。" :
        "還沒開啟。開啟後，網站關著也會收到。");
    }
    function refreshNotifyState() {
      var step = pushSetup();
      if (step !== "off") { renderPushState(step); return; }
      if (!("Notification" in window)) {
        el.btnNotify.hidden = true;
        el.notifyState.textContent = "這個瀏覽器不能跳出通知；新公告一樣會列在上面。";
        return;
      }
      if (window.Notification.permission === "granted") {
        el.btnNotify.hidden = true;
        el.notifyState.textContent = "通知已開啟，但只有打開網站時才會檢查。";
      } else if (window.Notification.permission === "denied") {
        el.btnNotify.hidden = true;
        el.notifyState.textContent = "通知被瀏覽器擋住了，要到瀏覽器設定裡打開。";
      } else {
        el.btnNotify.hidden = false;
        el.notifyState.textContent = "只有打開網站時才會檢查，關著時不會通知。";
      }
    }
    function processFreshRecentNotifications(recentItems) {
      if (!("Notification" in window) || window.Notification.permission !== "granted") return;
      var keywordCandidates = NotificationState.findCandidates(recentItems, notificationState);
      /* 關鍵字改由推播負責時，開站就不再跳一次；一樣記成通知過，之後才不會補跳。 */
      if (keywordCandidates.length && pushSetup() !== "off") { NotificationState.markNotified(notificationState, keywordCandidates); keywordCandidates = []; }
      var personalizedCandidates = [];
      if (state.personalizedNotifications && hasProfileContext(state.profile) &&
          window.CyNewsRelevance && window.CyNewsSchoolRegistry &&
          NotificationState.findPersonalizedCandidates) {
        personalizedCandidates = NotificationState.findPersonalizedCandidates(
          recentItems, notificationState, state.profile,
          function (item, profile) {
            return window.CyNewsRelevance.calculate(item, profile, window.CyNewsSchoolRegistry);
          }
        );
      }
      var byId = {};
      keywordCandidates.forEach(function (item) { byId[item.id] = { item: item, keyword: true }; });
      personalizedCandidates.forEach(function (entry) {
        if (!byId[entry.item.id]) byId[entry.item.id] = { item: entry.item };
        byId[entry.item.id].personalized = true;
        byId[entry.item.id].relevance = entry.relevance;
      });
      var combined = Object.keys(byId).map(function (id) { return byId[id]; });
      var candidates = combined.map(function (entry) { return entry.item; });
      if (!candidates.length) return;
      var personalCount = combined.filter(function (entry) { return entry.personalized; }).length;
      var body = personalCount
        ? (personalCount === 1 ? "與你相關的新公告：" + candidates.find(function (item) { return byId[item.id].personalized; }).title :
          "有 " + personalCount + " 則與你相關的新公告")
        : "有 " + candidates.length + " 則符合訂閱關鍵字的新公告";
      /* 只有通知送出成功後才寫入 IDs 與 first_seen 水位。 */
      function markDelivered() {
        var keywordOnly = combined.filter(function (entry) { return entry.keyword; }).map(function (entry) { return entry.item; });
        var personalOnly = combined.filter(function (entry) { return entry.personalized; }).map(function (entry) {
          return { item: entry.item, relevance: entry.relevance };
        });
        if (keywordOnly.length) NotificationState.markNotified(notificationState, keywordOnly);
        if (personalOnly.length && NotificationState.markPersonalizedNotified) {
          NotificationState.markPersonalizedNotified(notificationState, personalOnly);
        }
      }
      showLocalNotification("校訊", { body: body, icon: "icons/icon-192.png", tag: "cynews-keyword" }, markDelivered);
    }
    /* 手機瀏覽器（Android Chrome、iPhone 主畫面 App）不允許 new Notification()，
       必須透過 Service Worker 的 showNotification 送出；桌機與測試環境才退回建構子。 */
    function showLocalNotification(title, options, onDelivered) {
      function viaConstructor() {
        try { new window.Notification(title, options); onDelivered(); }
        catch (e) { /* 通知建立失敗時不可寫入 notifiedIds */ }
      }
      var sw = navigator.serviceWorker;
      if (sw && sw.controller && sw.ready && typeof sw.ready.then === "function") {
        sw.ready.then(function (registration) {
          if (!registration || typeof registration.showNotification !== "function") return viaConstructor();
          return registration.showNotification(title, options).then(onDelivered, viaConstructor);
        }).catch(viaConstructor);
        return;
      }
      viaConstructor();
    }

    /* ── 事件 ── */
    el.q.addEventListener("input", function () {
      state.q = el.q.value.trim();
      if (searchTimer) clearTimeout(searchTimer);
      if (!state.q) { resetPaging(); renderLatest(); return; }
      searchTimer = setTimeout(function () {
        resetPaging();
        if (state.archive === "none") ensureArchive();
        else renderLatest();
      }, 200);
    });
    var taskIcs = $("taskIcsExport");
    if (taskIcs) taskIcs.addEventListener("click", function () {
      var Cal = window.CyNewsGoogleCalendar, today = taipeiToday();
      var open = (window.CyNewsTaskState ? window.CyNewsTaskState.visible(state.tasks || []) : state.tasks || []).filter(function (task) {
        return task && task.status !== "completed" && /^\d{4}-\d{2}-\d{2}$/.test(String(task.due_date || "")) && task.due_date >= today;
      });
      if (!Cal || !open.length) { if (el.taskStatus) el.taskStatus.textContent = "沒有今天以後、有截止日期的待辦可以匯出。"; return; }
      var text = Cal.ics(open.map(function (task) { return { id: task.id, title: task.title, date: task.due_date, details: task.notes || "" }; }));
      var link = document.createElement("a");
      link.href = URL.createObjectURL(new Blob([text], { type: "text/calendar;charset=utf-8" }));
      link.download = "校訊待辦-" + today + ".ics";
      document.body.appendChild(link); link.click(); link.remove();
      setTimeout(function () { URL.revokeObjectURL(link.href); }, 4000);
    });
    /* 記住哪些系列展開著，重新排版（載入更多、標已讀）時不會自己收起來 */
    if (el.list) el.list.addEventListener("toggle", function (event) {
      var node = event.target;
      if (node && node.classList && node.classList.contains("series-item")) seriesState.open[node.getAttribute("data-series")] = node.open;
    }, true);
    if (el.list) el.list.addEventListener("click", function (event) {
      var button = event.target.closest && event.target.closest("button[data-office]");
      if (!button) return;
      state.office = button.getAttribute("data-office") || "";
      resetPaging();
      renderLatest();
      var top = $("sortSelect");
      if (top && top.scrollIntoView) top.scrollIntoView({ block: "start" });
    });
    var sortSelect = $("sortSelect");
    if (sortSelect) {
      sortSelect.value = state.sort;
      sortSelect.addEventListener("change", function () {
        state.sort = /^(?:newest|oldest|office|urgent)$/.test(sortSelect.value) ? sortSelect.value : "newest";
        state.office = "";
        try { localStorage.setItem("cy-news-sort", state.sort); } catch (_) {}
        resetPaging();
        renderLatest();
      });
    }
    el.schoolFilter.addEventListener("change", function () {
      var selected = String(el.schoolFilter.value || "all");
      if (selected !== "all" && (!window.CyNewsSchoolRegistry || !window.CyNewsSchoolRegistry.find(selected))) {
        selected = "all";
      }
      state.school = selected;
      localStorage.setItem(LS_SCHOOL, state.school);
      state.archive = "none";
      state.archivePromise = null;
      resetPaging();
      fetchData(true).then(function () {
        if (state.q || state.cat !== "all") ensureArchive();
        if (state.tab === "today" || state.tab === "calendar") { loadOfficialEvents(); loadCalendarStatus(); }
      });
    });
    el.catChips.addEventListener("click", function (e) {
      var b = e.target.closest("button[data-cat]");
      if (!b) return;
      state.cat = b.dataset.cat;
      seriesState.all = false;
      if (state.cat !== "all") ensureArchive(); /* 分類瀏覽超出近一年範圍時需要完整資料 */
      resetPaging(); renderControls(); renderLatest();
    });
    function markRead(id) {
      var readAt = new Date().toISOString();
      state.reads[id] = readAt;
      saveReads();
      queueAccountMutation("read.upsert", { announcement_id: id, read_at: readAt });
      renderLatest(); renderSub();
    }
    function toast(text) {
      if (!el.toast) return;
      el.toast.textContent = text; el.toast.hidden = false;
      clearTimeout(toast.timer);
      toast.timer = setTimeout(function () { el.toast.hidden = true; }, 3200);
    }
    function applyTask(type, payload) {
      var result = queueAccountMutation(type, payload);
      if (!result) { var wait = state.provisional ? "正在確認登入，等一下再按一次" : "請先完成登入同步"; if (el.taskStatus) el.taskStatus.textContent = wait; toast(wait); return null; }
      state.tasks = window.CyNewsTaskState ? window.CyNewsTaskState.visible(result.tasks || []) : [];
      renderTasks(); renderToday();
      return result;
    }
    function editTask(id) {
      var task = (state.tasks || []).find(function (row) { return row.id === String(id); });
      if (!task || !el.taskForm) return;
      el.taskForm.dataset.editingId = task.id; el.taskTitle.value = task.title; el.taskDue.value = task.due_date || "";
      el.taskPriority.value = task.priority == null ? "" : String(task.priority); el.taskNotes.value = task.notes || "";
      setTaskComposer(true); el.taskSave.textContent = "儲存待辦"; el.taskTitle.focus();
    }
    function setTaskComposer(open) {
      if (!el.taskForm) return;
      el.taskForm.hidden = !open;
      if (el.taskComposerToggle) {
        el.taskComposerToggle.setAttribute("aria-expanded", open ? "true" : "false");
        el.taskComposerToggle.textContent = open ? "收起" : "新增待辦";
      }
      if (open) el.taskTitle.focus();
    }
    function resetTaskForm() {
      if (!el.taskForm) return;
      el.taskForm.reset(); el.taskForm.dataset.editingId = ""; el.taskSave.textContent = "新增待辦"; setTaskComposer(false);
    }
    function addAnnouncementTask(id) {
      var item = state.data && state.data.items.find(function (row) { return String(row.id) === String(id); });
      if (!item || !window.CyNewsTaskState) return;
      var task = window.CyNewsTaskState.fromAnnouncement(item);
      if (!task) return;
      var ok = typeof window.confirm === "function" ? window.confirm("要把「" + item.title + "」加入待辦嗎？") : true;
      if (!ok) return;
      if (applyTask("task.create", task)) {
        recordAssistantFeedback(item.id, "add_task");
        toast(task.due_date ? "已加入今天的待辦，截止日也帶進去了" : "已加入今天的待辦");
        if (el.detailActions && el.detailDialog && el.detailDialog.open) el.detailActions.innerHTML = detailActionsHTML(item);
      }
    }
    el.list.addEventListener("click", function (e) {
      var detailButton = e.target.closest("button[data-detail-id]");
      if (detailButton) { openDetail(detailButton.dataset.detailId); return; }
      var addTaskButton = e.target.closest("button[data-add-task]");
      if (addTaskButton) { addAnnouncementTask(addTaskButton.dataset.addTask); return; }
      var readButton = e.target.closest("button[data-read-id]");
      if (readButton) {
        markRead(readButton.dataset.readId);
        return;
      }
      if (e.target.closest("button[data-series-more]")) { seriesState.all = true; renderLatest(); return; }
      if (!e.target.closest("#btnMore")) return;
      state.shown += PAGE_SIZE;
      renderLatest();
      // 重新渲染後按鈕是新的節點,把焦點移回去,鍵盤操作才不會跳掉
      var next = document.getElementById("btnMore");
      if (next) next.focus();
    });
    el.subList.addEventListener("click", function (e) {
      var detailButton = e.target.closest("button[data-detail-id]");
      if (detailButton) { openDetail(detailButton.dataset.detailId); return; }
      var readButton = e.target.closest("button[data-read-id]");
      if (readButton) markRead(readButton.dataset.readId);
    });
    el.calendarSchoolFilter.addEventListener("change", function () {
      var value = el.calendarSchoolFilter.value;
      // 選回自己的學校就不再記錄，之後改個人設定的學校時行事曆會跟著換。
      state.calendarSchoolChoice = value === preferredCalendarSchool() ? "" : value;
      if (state.calendarSchoolChoice) localStorage.setItem(LS_CALENDAR_SCHOOL, state.calendarSchoolChoice);
      else localStorage.removeItem(LS_CALENDAR_SCHOOL);
      syncCalendarSchool();
      renderCalendar();
      loadCalendarStatus();
    });
    if (el.detailClose) el.detailClose.addEventListener("click", closeDetailDialog);
    if (el.detailDialog) el.detailDialog.addEventListener("click", function (e) {
      if (e.target === el.detailDialog) closeDetailDialog();
    });
    if (el.assistantForm) el.assistantForm.addEventListener("submit", function (e) {
      e.preventDefault(); sendAssistant(el.assistantQuestion.value);
    });
    if (el.assistantQuestion) {
      el.assistantQuestion.addEventListener("input", resizeAssistantInput);
      el.assistantQuestion.addEventListener("keydown", function (e) {
        if (e.key === "Enter" && !e.shiftKey && !e.isComposing) { e.preventDefault(); sendAssistant(el.assistantQuestion.value); }
      });
    }
    if (el.viewAssistant) el.viewAssistant.addEventListener("click", function (e) {
      var example = e.target.closest("button[data-assistant-example]");
      if (example) { sendAssistant(example.dataset.assistantExample); return; }
      var coach = e.target.closest("button[data-coach-open]");
      if (coach) { openRuleCoach(coach.dataset.coachOpen); return; }
      if (e.target.closest("#assistantNewChat")) { resetAssistantChatWithUndo(); return; }
      if (e.target.closest("#assistantToastUndo")) { undoAssistantReset(); return; }
      if (e.target.closest("#assistantSourcesToggle")) { toggleAssistantSources(); return; }
      if (e.target.closest("#assistantSourcesClose")) { toggleAssistantSources(false); return; }
      var source = e.target.closest("button[data-detail-id]");
      if (source) openDetail(source.dataset.detailId);
    });
    function taskButtonHandler(e) {
      var button = e.target.closest("button"); if (!button) return;
      var id = button.dataset.taskComplete || button.dataset.taskReopen || button.dataset.taskEdit || button.dataset.taskDelete || button.dataset.taskReminder;
      if (!id) return;
      if (button.dataset.taskComplete) {
        var completing = (state.tasks || []).find(function (row) { return row.id === String(id); });
        if (applyTask("task.complete", { id: id }) && completing && completing.source_announcement_id) recordAssistantFeedback(completing.source_announcement_id, "complete");
      }
      else if (button.dataset.taskReopen) applyTask("task.reopen", { id: id });
      else if (button.dataset.taskEdit) editTask(id);
      else if (button.dataset.taskDelete) applyTask("task.delete", { id: id });
      else if (button.dataset.taskReminder) {
        var task = (state.tasks || []).find(function (row) { return row.id === String(id); });
        if (!task) return;
        if (el.taskStatus) el.taskStatus.textContent = "建立提醒中";
        createTaskReminder(task).then(function (result) {
          var next = result.next ? result.next.toLocaleString("zh-TW", { timeZone: "Asia/Taipei" }) : "沒有尚未到達的提醒時間";
          if (el.taskStatus) el.taskStatus.textContent = "提醒已設定 · 下一次 " + next;
          if (el.nextReminder) el.nextReminder.textContent = "下一次提醒：" + next;
        }).catch(function (error) {
          if (el.taskStatus) el.taskStatus.textContent = /custom offsets/.test(String(error && error.message)) ? "請輸入 1–8 個有效提前天數" : "提醒設定失敗，請確認日期與登入狀態";
        });
      }
    }
    if (el.taskOpenList) el.taskOpenList.addEventListener("click", taskButtonHandler);
    if (el.taskDoneList) el.taskDoneList.addEventListener("click", taskButtonHandler);
    if (el.detailActions) el.detailActions.addEventListener("click", function (e) {
      var add = e.target.closest("button[data-add-task]");
      if (add) addAnnouncementTask(add.dataset.addTask);
    });
    if (el.readAll) el.readAll.addEventListener("click", function () {
      /* 把「新」的基準點往前推到現在，不必一則一則送到雲端 */
      state.lastSeen = new Date().toISOString();
      localStorage.setItem(LS_SEEN, state.lastSeen);
      renderLatest(); renderSub(); renderBadge(); renderTodayLazy();
      toast("都標成已讀了");
    });
    if (el.viewHome) el.viewHome.addEventListener("click", function (e) {
      if (e.target.closest("#tasksBox")) return; /* 待辦有自己的處理 */
      var detailButton = e.target.closest("button[data-detail-id]");
      if (detailButton) { recordAssistantFeedback(detailButton.dataset.detailId, "view"); openDetail(detailButton.dataset.detailId); return; }
      var addTaskButton = e.target.closest("button[data-add-task]");
      if (addTaskButton) { addAnnouncementTask(addTaskButton.dataset.addTask); return; }
      var dismissButton = e.target.closest("button[data-focus-dismiss]");
      if (dismissButton) { recordAssistantFeedback(dismissButton.dataset.focusDismiss, "dismiss"); return; }
      taskButtonHandler(e);
    });
    if (el.taskForm) el.taskForm.addEventListener("submit", function (e) {
      e.preventDefault();
      var id = el.taskForm.dataset.editingId || (window.CyNewsTaskState ? window.CyNewsTaskState.idFor("task:" + Date.now().toString(36) + ":" + Math.random()) : "task:" + Date.now().toString(36));
      var payload = { id: id, title: el.taskTitle.value.trim(), due_date: el.taskDue.value || null,
        priority: el.taskPriority.value === "" ? null : Number(el.taskPriority.value), notes: el.taskNotes.value.trim() };
      if (!payload.title) return;
      if (applyTask(el.taskForm.dataset.editingId ? "task.update" : "task.create", payload)) {
        if (el.taskStatus) el.taskStatus.textContent = "已儲存";
        resetTaskForm();
      }
    });
    if (el.taskCancel) el.taskCancel.addEventListener("click", resetTaskForm);
    if (el.taskComposerToggle) el.taskComposerToggle.addEventListener("click", function () { setTaskComposer(el.taskForm.hidden); });
    el.kwForm.addEventListener("submit", function (e) {
      e.preventDefault();
      var kw = el.kwInput.value.trim();
      var added = NotificationState.addSubscription(notificationState, kw);
      if (!added) { el.kwInput.value = ""; return; }
      NotificationState.save(notificationState);
      queueAccountMutation("subscription.upsert", added);
      syncSubscriptions();
      el.kwInput.value = "";
      renderSub(); renderBadge();
    });
    el.kwChips.addEventListener("click", function (e) {
      var b = e.target.closest("button[data-id]");
      if (!b) return;
      /* 刪除是用關鍵字本身同步的，所以要用存著的字，不能拿畫面上的文字（以前夾了別的說明，伺服器刪不到，按 × 之後又跑回來）。 */
      var removed = notificationState.subscriptions.filter(function (sub) { return sub.id === b.dataset.id; })[0];
      if (removed && NotificationState.removeSubscription(notificationState, removed.id)) {
        NotificationState.save(notificationState);
        queueAccountMutation("subscription.delete", { id: b.dataset.id, keyword: removed.keyword, deleted_at: new Date().toISOString(), updated_at: new Date().toISOString() });
      }
      syncSubscriptions();
      renderSub(); renderBadge();
    });
    el.btnNotify.addEventListener("click", function () {
      if (pushSetup() !== "off") { toggleKeywordPush(); return; }
      if (!("Notification" in window)) return;
      var permission = window.Notification.requestPermission();
      Promise.resolve(permission).then(function () {
        refreshNotifyState();
        /* 等待下一次成功的近期資料網路載入,此處不觸發通知。 */
      });
    });
    function setRefreshState(kind, text) {
      el.btnRefresh.disabled = kind === "loading";
      el.btnRefresh.setAttribute("aria-busy", kind === "loading" ? "true" : "false");
      el.btnRefresh.classList.toggle("is-refreshing", kind === "loading");
      if (el.refreshState) {
        el.refreshState.textContent = text || "";
        el.refreshState.dataset.state = kind || "idle";
      }
    }
    el.btnRefresh.addEventListener("click", function () {
      if (el.btnRefresh.disabled) return;
      var before = state.data && state.data.generated_at;
      setRefreshState("loading", "正在取得雲端已發布資料…");
      fetchData().then(function (result) {
        if (!result || !result.ok) {
          setRefreshState("error", "無法取得雲端資料，已保留目前畫面");
        } else if (!result.freshNetwork) {
          setRefreshState("cached", "目前顯示離線快取，未取得雲端新資料");
        } else if (before && result.generatedAt === before) {
          setRefreshState("current", "同步完成；雲端尚未發布新版本");
        } else {
          setRefreshState("updated", "已載入最新雲端資料");
        }
      });
    });

    function hasSignedInAccount() {
      return !!(state.accountUser && typeof state.accountUser.id === "string" && state.accountUser.id && state.accountAccess && state.accountAccess.status === "approved");
    }
    /* 公告內文：核准會員，或主要管理員開了公開「會員摘要」時的訪客（2026-12-10 擁有者決定開放嘉中）。
       哪些學校的內文讀得到由資料庫決定：訪客只拿得到嘉中（can_view_school_content），其他學校維持封鎖。 */
    /* 訪客看到的說明跟著公開開關走（開關在畫面出來之後才載到，所以載到時再更新一次）。 */
    function refreshGuestNotice() {
      if (!el.publicAccountEntry || el.publicAccountEntry.dataset.state !== "anonymous") return;
      var open = canReadContent();
      if (el.publicAccessTitle) el.publicAccessTitle.textContent = open ? "免登入閱讀嘉中公告" : "未登入可查看公告索引";
      if (el.publicAccessLead) el.publicAccessLead.textContent = open
        ? "嘉中公告的內文不用登入就能看，內容以校網原文為準；登入後可使用行事曆、提醒等個人功能。"
        : "公告內文目前未開放，登入後即可閱讀。";
    }
    function canReadContent() {
      if (hasSignedInAccount()) return true;
      var capabilities = window.CyNewsCapabilities;
      return !!(capabilities && typeof capabilities.has === "function" && capabilities.has("member_content"));
    }
    function canEditCalendar() {
      return hasSignedInAccount() && (!window.CyNewsCapabilities || window.CyNewsCapabilities.has("calendar"));
    }
    function isAdminAccount() {
      return hasSignedInAccount() && !!state.accountAccess.is_admin;
    }
    function isTimetableOnly() {
      return !!(state.accountAccess && state.accountAccess.status === "approved" && state.accountAccess.service_level === "timetable_only");
    }
    /* 訪客能不能讀內文、有哪些功能，要等公開開關載到才知道：載到時把說明和「今天」重畫一次。 */
    if (typeof document !== "undefined" && document.addEventListener) document.addEventListener("cy-capabilities-applied", function () { try { refreshGuestNotice(); if (state.tab === "home") renderHome(); } catch (_) {} });
    function pickTab(tab) { state.userPickedTab = true; switchTab(tab); }
    /* 電腦左側欄最下方的帳號列，跟「我的」頁的帳號區同步（登入狀態由那裡的按鈕決定）。 */
    function renderSideAccount() {
      var name = $("sideAccountName"), role = $("sideAccountRole");
      if (!name || !role) return;
      var logout = $("accountLogout"), signedIn = !!(logout && !logout.hidden);
      var access = state.accountAccess || {};
      var email = signedIn && window.CyNewsAccountAuth && state.accountUser ? window.CyNewsAccountAuth.displayEmail(state.accountUser) : "";
      var label = signedIn ? (state.nickname || email || "已登入") : state.who === "checking" ? "正在確認" : "訪客";
      var roleText = !signedIn ? "未登入" : access.admin_role === "owner" ? "主要管理員" : access.admin_role === "co_admin" ? "聯席管理員" :
        access.status === "pending" ? "等待審核" : access.status === "approved" ? "一般使用者" : "已登入";
      if (name.textContent !== label) name.textContent = label;
      if (role.textContent !== roleText) role.textContent = roleText;
      var login = $("sideLogin"), out = $("sideLogout");
      if (login && login.hidden !== signedIn) login.hidden = signedIn;
      if (out && out.hidden !== !signedIn) out.hidden = !signedIn;
    }
    function setupSideAccount() {
      var box = $("accountBox");
      if (box && typeof MutationObserver === "function") new MutationObserver(renderSideAccount).observe(box, { attributes: true, childList: true, subtree: true, characterData: true });
      var info = $("sideAccountInfo"), login = $("sideLogin"), out = $("sideLogout");
      if (info) info.addEventListener("click", function () { pickTab("sub"); });
      if (login) login.addEventListener("click", function () { var signIn = $("publicAccountLogin") || $("accountLogin"); if (signIn) signIn.click(); });
      if (out) out.addEventListener("click", function () { var real = $("accountLogout"); if (real) real.click(); });
      renderSideAccount();
    }
    function switchTab(tab) {
      var capabilities = window.CyNewsCapabilities;
      var publicOrAccountAllowed = tab === "latest" || tab === "cross" || tab === "activities" || tab === "home" || tab === "sub" || tab === "admin";
      if (!publicOrAccountAllowed && capabilities) {
        publicOrAccountAllowed = tab === "assistant" && capabilities.has("assistant") ||
          tab === "timetable" && capabilities.has("timetable") ||
          tab === "calendar" && capabilities.has("calendar") ||
          ["home", "today", "sub"].indexOf(tab) !== -1 && capabilities.anyPersonal();
      } else if (!publicOrAccountAllowed) {
        publicOrAccountAllowed = hasSignedInAccount();
      }
      if (tab !== "latest" && tab !== "cross" && tab !== "activities" && tab !== "admin" && !publicOrAccountAllowed) {
        tab = "home";
        toast("此功能目前未開放。");
      }
      if (tab === "admin" && !isAdminAccount()) tab = "home";
      if (tab === "cross" && (!el.viewCross || SCHOOL_REGISTRY && SCHOOL_REGISTRY.schools().length < 2)) tab = "latest";
      if (isTimetableOnly() && ["assistant", "calendar"].indexOf(tab) !== -1) {
        tab = "timetable";
        toast("此帳號目前只有課表服務。");
      }
      state.tab = tab;
      if (tab !== "latest" && tab !== "assistant" && needsFullData()) loadFullData();
      var home = tab === "home", latest = tab === "latest", assistant = tab === "assistant", timetable = tab === "timetable";
      if (el.viewHome) el.viewHome.hidden = !home;
      if (home) { loadHomeData(); if (state.todayStale) { state.todayStale = false; renderToday(); } else renderHome(); }
      el.viewLatest.hidden = !latest;
      if (el.viewAssistant) el.viewAssistant.hidden = !assistant;
      if (document.body && document.body.classList) document.body.classList.toggle("is-chat", assistant);
      if (el.viewTimetable) el.viewTimetable.hidden = !timetable;
      if (el.viewCalendar) el.viewCalendar.hidden = tab !== "calendar";
      if (el.viewCross) el.viewCross.hidden = tab !== "cross";
      if (el.viewActivities) el.viewActivities.hidden = tab !== "activities";
      if (tab === "activities") renderActivities();
      if (tab === "cross") renderCrossSchool();
      el.viewSub.hidden = tab !== "sub";
      if (el.viewAdmin) el.viewAdmin.hidden = tab !== "admin";
      /* 導覽列標出目前在哪：活動算在公告裡，課表算在行事曆裡（看得到行事曆的話），管理員從「我的」進去 */
      var calendarAvailable = !!(el.tabCalendar && !el.tabCalendar.hidden), timetableAvailable = !!(window.CyNewsCapabilities ? window.CyNewsCapabilities.has("timetable") : el.tabTimetable && !el.tabTimetable.hidden);
      function mark(node, on) {
        if (!node) return;
        node.classList.toggle("is-active", !!on);
        if (on) node.setAttribute("aria-current", "page"); else if (node.removeAttribute) node.removeAttribute("aria-current");
      }
      mark(el.tabHome, home);
      mark(el.tabLatest, latest || tab === "activities" || tab === "cross");
      mark(el.tabAssistant, assistant);
      mark(el.tabCalendar, tab === "calendar" || timetable && calendarAvailable);
      mark(el.tabTimetable, timetable);
      mark(el.tabSub, tab === "sub" || tab === "admin" && !(el.sideAdmin && el.sideAdmin.offsetParent));
      mark(el.sideAdmin, tab === "admin");
      if (document.querySelectorAll) {
        Array.prototype.forEach.call(document.querySelectorAll(".view-switch"), function (node) { node.hidden = !(calendarAvailable && timetableAvailable); });
        Array.prototype.forEach.call(document.querySelectorAll("button[data-view-switch], button[data-news-switch]"), function (button) {
          button.setAttribute("aria-pressed", (button.dataset.viewSwitch || button.dataset.newsSwitch) === tab ? "true" : "false");
        });
      }
      if (el.detailDialog && el.detailDialog.open && el.detailDialog.classList.contains("is-docked") && !latest) closeDetailDialog();
      if (assistant) { startSemantic(); renderAssistantGreeting(); if (window.CyNewsJudge) window.CyNewsJudge.wake(); if (el.assistantQuestion && !("ontouchstart" in window)) el.assistantQuestion.focus(); }
      if (timetable && el.standaloneTimetable) {
        el.standaloneTimetable.innerHTML = '<p class="empty">正在讀取課表…</p>';
        loadTimetables().then(function () { el.standaloneTimetable.innerHTML = timetableHTML(); });
      }
      if (tab === "calendar" && el.viewCalendar) { loadOfficialEvents(); renderCalendar(); }
      if (tab === "sub") {
        renderSub();
        // 只有真正具備通知 capability 時，才把「新」的 UI 基準點推進。
        // 匿名訪客可進入此頁儲存 device-local context，但不能取得通知狀態。
        if (hasSignedInAccount() && (!capabilities || capabilities.has("notifications"))) {
          state.lastSeen = new Date().toISOString();
          localStorage.setItem(LS_SEEN, state.lastSeen);
          setTimeout(renderBadge, 400);
        }
      }
      window.scrollTo(0, 0);
    }
    // 管理介面的學校下拉選單由登錄表產生，學校變多也不必改 HTML
    ["adminClassificationSchool", "adminArchiveSchool"].forEach(function (id) {
      var select = document.getElementById(id);
      if (!select || !window.CyNewsSchoolRegistry) return;
      window.CyNewsSchoolRegistry.schools().forEach(function (school) {
        var option = document.createElement("option");
        option.value = school.id;
        option.textContent = school.name.replace(/^(國立|.{2}[市縣]立|.{2}[市縣]私立)/, "").replace("高級中學", "高中");
        select.appendChild(option);
      });
    });
    if (el.tabHome) el.tabHome.addEventListener("click", function () { pickTab("home"); });
    if (el.brandHome) el.brandHome.addEventListener("click", function () {
      pickTab("home");
    });
    if (el.mastSearch) el.mastSearch.addEventListener("click", function () { pickTab("latest"); el.q.focus(); });
    /* 追蹤的關鍵字有哪些公告：鈴鐺和推播通知都來這裡；訪客帶到「我的」登入 */
    function openTracked() {
      pickTab("sub");
      var box = document.querySelector(".matched-card");
      if (!box) return;
      box.open = true;
      if (hasSignedInAccount() && box.scrollIntoView) box.scrollIntoView({ block: "center" });
    }
    if (el.mastBell) el.mastBell.addEventListener("click", openTracked);
    if (el.sideAdmin) el.sideAdmin.addEventListener("click", function () { pickTab("admin"); });
    /* 左側欄的管理員入口跟「我的」裡那一列同進退 */
    if (el.sideAdmin && el.tabAdmin && typeof MutationObserver === "function") {
      var syncSideAdmin = function () { el.sideAdmin.hidden = el.tabAdmin.hidden; };
      new MutationObserver(syncSideAdmin).observe(el.tabAdmin, { attributes: true, attributeFilter: ["hidden"] });
      syncSideAdmin();
    }
    try { setupSideAccount(); } catch (_) {}
    el.tabLatest.addEventListener("click", function () { pickTab("latest"); });
    /* 只看得到一間學校（一般使用者只有嘉中）時，跨校比對沒有意義：不顯示。 */
    var CROSS_SCHOOL_OFF = !!(SCHOOL_REGISTRY && SCHOOL_REGISTRY.schools().length < 2);
    if (el.tabCross) el.tabCross.hidden = CROSS_SCHOOL_OFF;
    if (el.tabCross) el.tabCross.addEventListener("click", function () { pickTab("cross"); });
    if (el.tabActivities) el.tabActivities.addEventListener("click", function () { pickTab("activities"); });
    if (el.activitySort) el.activitySort.addEventListener("change", function () { activityView.shown = 40; renderActivities(); });
    if (el.activityQ) { var activityTyping = null; el.activityQ.addEventListener("input", function () { clearTimeout(activityTyping); activityTyping = setTimeout(function () { activityView.shown = 40; renderActivities(); }, 250); }); }
    if (el.activityMore) el.activityMore.addEventListener("click", function () { activityView.shown += 40; renderActivities(); });
    if (el.activityChips) el.activityChips.addEventListener("click", function (e) {
      var chip = e.target.closest("[data-activity-category]");
      if (!chip || chip.disabled) return;
      activityView.category = chip.getAttribute("data-activity-category"); activityView.shown = 40; renderActivities();
    });
    if (el.activityList) el.activityList.addEventListener("click", function (e) {
      var seeAll = e.target.closest("[data-activity-category]");
      if (seeAll) { activityView.category = seeAll.getAttribute("data-activity-category"); activityView.shown = 40; renderActivities(); if (el.viewActivities && el.viewActivities.scrollIntoView) el.viewActivities.scrollIntoView({ block: "start" }); return; }
      var stop = e.target.closest("[data-cross-open]");
      if (stop) openDetail(stop.getAttribute("data-cross-open"));
    });
    [el.crossSchool, el.crossSort, el.crossMissing].forEach(function (node) { if (node) node.addEventListener("change", function () { crossView.shown = 30; renderCrossSchool(); }); });
    if (el.crossQ) { var crossTyping = null; el.crossQ.addEventListener("input", function () { clearTimeout(crossTyping); crossTyping = setTimeout(function () { crossView.shown = 30; renderCrossSchool(); }, 250); }); }
    if (el.crossMore) el.crossMore.addEventListener("click", function () { crossView.shown += 30; renderCrossSchool(); });
    if (el.crossList) el.crossList.addEventListener("click", function (e) {
      var stop = e.target.closest("[data-cross-open]");
      if (stop) openDetail(stop.getAttribute("data-cross-open"));
    });
    if (el.tabAssistant) el.tabAssistant.addEventListener("click", function () { pickTab("assistant"); });
    if (el.tabTimetable) el.tabTimetable.addEventListener("click", function () { pickTab("timetable"); });
    el.tabSub.addEventListener("click", function () { pickTab("sub"); });
    if (el.tabAdmin) el.tabAdmin.addEventListener("click", function () { pickTab("admin"); });
    if (document.querySelectorAll) Array.prototype.forEach.call(document.querySelectorAll("button[data-view-switch]"), function (button) {
      button.addEventListener("click", function () { pickTab(button.dataset.viewSwitch); });
    });
    if (document.querySelectorAll) Array.prototype.forEach.call(document.querySelectorAll("button[data-news-switch]"), function (button) {
      button.addEventListener("click", function () { pickTab(button.dataset.newsSwitch); });
    });
    if (el.calendarMine) el.calendarMine.addEventListener("change", function () {
      state.calendarMine = !!el.calendarMine.checked;
      try { localStorage.setItem("cyNews.calendarMine.v1", state.calendarMine ? "1" : "0"); } catch (_) {}
      renderCalendar();
    });
    /* 「填班級」「換班級」：打開個人設定並把游標放在班級欄 */
    if (document.addEventListener) document.addEventListener("click", function (event) {
      if (!event.target.closest || !event.target.closest("[data-home-class]")) return;
      pickTab("sub");
      if (el.profileBox) el.profileBox.open = true;
      if (el.profileClass) { el.profileClass.focus(); if (el.profileClass.scrollIntoView) el.profileClass.scrollIntoView({ block: "center" }); }
    });
    if (el.tabCalendar) {
      el.tabCalendar.addEventListener("click", function () { pickTab("calendar"); });
      el.calendarGrid.addEventListener("click", function (e) {
        var b = e.target.closest("button[data-day]"); if (!b) return;
        state.calendarSelected = b.dataset.day; renderCalendar();
      });
      el.prevMonth.addEventListener("click", function () { state.calendarMonth.setMonth(state.calendarMonth.getMonth() - 1); renderCalendar(); });
      el.nextMonth.addEventListener("click", function () { state.calendarMonth.setMonth(state.calendarMonth.getMonth() + 1); renderCalendar(); });
      el.todayCalendar.addEventListener("click", function () { var now = new Date(); state.calendarMonth = new Date(now.getFullYear(), now.getMonth(), 1); state.calendarSelected = taipeiToday(); renderCalendar(); });
    el.addEvent.addEventListener("click", function () { if (!canEditCalendar()) return; state.eventEditingId = null; el.eventFormTitle.textContent = "新增自己的事件"; el.eventDate.value = state.calendarSelected; el.eventFormWrap.hidden = false; el.eventTitle.focus(); });
      el.cancelEvent.addEventListener("click", function () { el.eventFormWrap.hidden = true; });
      el.eventFormWrap.addEventListener("click", function (e) { if (e.target === el.eventFormWrap) el.eventFormWrap.hidden = true; });
      el.eventForm.addEventListener("submit", function (e) {
        e.preventDefault();
        if (!canEditCalendar()) return;
        var title = el.eventTitle.value.trim(), date = el.eventDate.value || el.eventForm.dataset.editingDate;
        if (!title || !/^\d{4}-\d{2}-\d{2}$/.test(date)) return;
        var editingId = state.eventEditingId || el.eventForm.dataset.editingId;
        var current = editingId && state.userEvents.find(function (event) { return event.id === editingId; });
        var payload = { id: editingId || CalendarState.randomUuid(), title: title, event_date: date,
          notes: el.eventNotes.value.trim(), expected_version: current ? current.version : 0,
          mutation_id: CalendarState.randomUuid() };
        var next = queueAccountMutation(current ? "calendar.update" : "calendar.create", payload);
        if (!next) return;
        state.userEvents = CalendarState.visible(next.calendar_events || []);
        state.eventEditingId = null; el.eventForm.dataset.editingId = ""; el.eventForm.dataset.editingDate = "";
        saveUserEvents(); state.calendarSelected = date; state.calendarMonth = new Date(Number(date.slice(0, 4)), Number(date.slice(5, 7)) - 1, 1);
        el.eventForm.reset(); el.eventFormWrap.hidden = true; renderCalendar();
      });
    }
    if (el.viewHome) el.viewHome.addEventListener("click", function (event) {
      if (event.target.closest("[data-home-login]")) { var signIn = $("publicAccountLogin") || el.accountLogin; if (signIn) signIn.click(); return; }
      var target = event.target.closest("button[data-home-tab]");
      if (!target) return;
      if (target.dataset.homeTab !== "deadlines") { pickTab(target.dataset.homeTab); return; }
      /* 「全部期限」：公告照急迫性排 */
      state.sort = "urgent"; state.cat = "all"; state.q = ""; el.q.value = "";
      if ($("sortSelect")) $("sortSelect").value = "urgent";
      resetPaging(); if (state.data) renderControls(); pickTab("latest"); renderLatest();
    });

    populateProfileSchools();
    renderAssistantScope();
    if (el.assistantScope) el.assistantScope.addEventListener("change", function () { try { localStorage.setItem(LS_ASK_SCOPE, el.assistantScope.value); } catch (_) {} });
    renderProfile();
    if (el.profileForm) el.profileForm.addEventListener("submit", function (e) {
      e.preventDefault();
      if (!window.CyNewsProfile) return;
      var profile = profileFromForm();
      if (!profile.school_id) {
        el.profileStatus.textContent = "請先選擇你關心的學校";
        return;
      }
      if (!hasSignedInAccount()) {
        state.profile = saveVisitorContext(profile);
        applyPreferredSchool(profile.school_id, true);
        el.profileStatus.textContent = "已儲存在此裝置";
        renderProfile();
        renderLatest();
        renderToday();
        return;
      }
      var result = queueAccountMutation("preferences.upsert", preferencePayload({ profile: profile }));
      if (!result) {
        el.profileStatus.textContent = "請先登入並完成同步";
        return;
      }
      state.profile = profile;
      applyPreferredSchool(profile.school_id, true);
      establishPersonalizedBaseline(state.activeAccountId);
      var requestedNickname = window.CyNewsAccountAuth.normalizeNickname(el.profileNickname && el.profileNickname.value);
      if (!requestedNickname || !accountAuth || typeof accountAuth.updateNickname !== "function") {
        el.profileStatus.textContent = requestedNickname ? "暱稱服務暫時不可用" : "請填寫暱稱";
        return;
      }
      el.profileStatus.textContent = "儲存中";
      accountAuth.updateNickname(requestedNickname).then(function (user) {
        state.accountUser = user || state.accountUser;
        state.nickname = window.CyNewsAccountAuth.displayName(user || { user_metadata: { nickname: requestedNickname } });
        renderGreeting(); renderProfile();
        el.profileStatus.textContent = "已儲存";
      }).catch(function () { el.profileStatus.textContent = "校務設定已儲存，但暱稱同步失敗"; });
      renderProfile();
      renderLatest();
    });
    if (el.nicknameForm) el.nicknameForm.addEventListener("submit", function (e) {
      e.preventDefault();
      var nickname = window.CyNewsAccountAuth && window.CyNewsAccountAuth.normalizeNickname(el.nicknameInput.value);
      var schoolId = String(el.nicknameSchool && el.nicknameSchool.value || "");
      if (!nickname || !accountAuth || !state.accountUser) { el.nicknameStatus.textContent = "請輸入暱稱"; return; }
      if (!window.CyNewsSchoolRegistry || !window.CyNewsSchoolRegistry.find(schoolId)) { el.nicknameStatus.textContent = "請選擇你關心的學校"; return; }
      var profile = window.CyNewsProfile.normalize(Object.assign({}, state.profile || {}, { school_id: schoolId }));
      if (!queueAccountMutation("preferences.upsert", preferencePayload({ profile: profile }))) { el.nicknameStatus.textContent = "請先完成登入同步"; return; }
      state.profile = profile;
      applyPreferredSchool(schoolId, true);
      el.nicknameStatus.textContent = "儲存中";
      accountAuth.updateNickname(nickname).then(function (user) {
        state.accountUser = user || state.accountUser;
        state.nickname = window.CyNewsAccountAuth.displayName(user || { user_metadata: { nickname: nickname } });
        localStorage.removeItem("cyNews.onboardingLater.v2:" + state.accountUser.id);
        renderGreeting(); renderProfile();
        el.nicknameStatus.textContent = "已儲存";
        if (el.nicknameDialog.open) el.nicknameDialog.close();
      }).catch(function () { el.nicknameStatus.textContent = "暱稱儲存失敗，請稍後再試"; });
    });
    if (el.nicknameLater) el.nicknameLater.addEventListener("click", function () {
      if (state.accountUser && state.accountUser.id) localStorage.setItem("cyNews.onboardingLater.v2:" + state.accountUser.id, "true");
      if (el.nicknameDialog && el.nicknameDialog.open) el.nicknameDialog.close();
    });
    if (el.personalizedToggle) el.personalizedToggle.addEventListener("change", function () {
      var enabled = !!el.personalizedToggle.checked;
      if (enabled && !hasProfileContext(state.profile)) {
        el.personalizedToggle.checked = false;
        el.profileStatus.textContent = "請先設定學校、年級或關注內容";
        return;
      }
      var result = queueAccountMutation("preferences.upsert", preferencePayload({ personalized: enabled }));
      if (!result) {
        el.personalizedToggle.checked = !enabled;
        el.profileStatus.textContent = "請先登入並完成同步";
        return;
      }
      state.personalizedNotifications = enabled;
      establishPersonalizedBaseline(state.activeAccountId);
      el.profileStatus.textContent = enabled ? "個人化通知已開啟" : "個人化通知已關閉";
    });
    function saveReminderPreference() {
      var preset = el.reminderPreset.value;
      if (["single", "standard", "dense", "custom"].indexOf(preset) === -1) preset = "single";
      var previous = state.reminderPreset;
      var previousCustom = state.reminderCustomOffsets;
      state.reminderPreset = preset;
      state.reminderCustomOffsets = el.reminderCustomOffsets ? el.reminderCustomOffsets.value.trim() : "1";
      if (el.reminderCustomWrap) el.reminderCustomWrap.hidden = preset !== "custom";
      if (preset === "custom" && window.CyNewsReminderRules) {
        try { window.CyNewsReminderRules.offsetsFor(preset, state.reminderCustomOffsets); }
        catch (_) {
          state.reminderPreset = previous; state.reminderCustomOffsets = previousCustom;
          el.reminderPreset.value = previous;
          if (el.reminderCustomOffsets) el.reminderCustomOffsets.value = previousCustom;
          if (el.reminderPushState) el.reminderPushState.textContent = "請輸入 1–8 個有效提前天數";
          return;
        }
      }
      var result = queueAccountMutation("preferences.upsert", preferencePayload({ reminderPreset: preset, reminderCustomOffsets: state.reminderCustomOffsets }));
      if (!result) {
        state.reminderPreset = previous;
        state.reminderCustomOffsets = previousCustom;
        el.reminderPreset.value = previous;
        if (el.reminderPushState) el.reminderPushState.textContent = "請先登入並完成同步";
      } else if (el.reminderPushState) {
        el.reminderPushState.textContent = "預設頻率已儲存";
      }
    }
    if (el.reminderPreset) el.reminderPreset.addEventListener("change", saveReminderPreference);
    if (el.reminderCustomOffsets) el.reminderCustomOffsets.addEventListener("change", saveReminderPreference);

    /* ── PWA ── */
    if ("serviceWorker" in navigator) {
      /* 新版上線後重新整理一次，免得已開著的頁面繼續跑舊程式（首次安裝不重整） */
      var hadController = !!navigator.serviceWorker.controller, reloadedForUpdate = false;
      if (typeof navigator.serviceWorker.addEventListener === "function") navigator.serviceWorker.addEventListener("controllerchange", function () {
        if (!hadController || reloadedForUpdate) return;
        reloadedForUpdate = true;
        window.location.reload();
      });
      /* 等第一份公告畫出來（或載入失敗）才註冊：Service Worker 安裝時會預載整批殼層檔案，
         不要和公告資料搶頻寬。 */
      var swRegistered = false, swLoaded = document.readyState === "complete";
      window.__cyNewsRegisterSW = function () {
        if (swRegistered || !swLoaded || !window.__cyNewsFirstPaintDone) return;
        swRegistered = true;
        navigator.serviceWorker.register("sw.js?v=82").catch(function () {});
      };
      if (!swLoaded) window.addEventListener("load", function () { swLoaded = true; window.__cyNewsRegisterSW(); });
    }

    if (window.__CYNEWS_TEST__) {
      window.__cyNewsAppTest = {
        fetchData: fetchData,
        loadFullData: loadFullData,
        ensureArchive: ensureArchive,
        renderAll: renderAll,
        processFreshRecentNotifications: processFreshRecentNotifications,
        getState: function () { return state; },
        getNotificationState: function () { return notificationState; },
      };
    }

    /* 從推播通知點進來：#notice=編號 打開那則公告，#tracked 打開符合追蹤的列表。
       手機上開著的可能是舊資料，找不到就重抓一次；還是沒有就給列表。 */
    function openFromNotification(retried) {
      var hash = String(window.location && window.location.hash || ""), match = /^#notice=([^&]+)$/.exec(hash);
      if (!match && hash !== "#tracked") return;
      var id = "";
      try { id = match ? decodeURIComponent(match[1]) : ""; } catch (_) {}
      if (id && !detailItem(id) && !retried) { fetchData(true).then(function () { openFromNotification(true); }); return; }
      try { window.history.replaceState(null, "", window.location.pathname + window.location.search); } catch (_) {}
      if (id && detailItem(id)) { openDetail(id); return; }
      openTracked();
    }
    if (window.addEventListener) window.addEventListener("hashchange", function () { openFromNotification(false); });

    refreshNotifyState();
    setupAccountSync();
    fetchData(false, { revalidate: true }).then(finishInitialLoading).then(function () {
      window.__cyNewsFirstPaintDone = true;
      if (state.tab === "home") loadHomeData();
      openFromNotification(false);
      if (window.CyNewsCategoryLabels) window.CyNewsCategoryLabels.load().then(function () { if (state.data) renderAll(); });
      if (window.__cyNewsRegisterSW) window.__cyNewsRegisterSW();
      /* 問校務引擎先載（它比完整資料小很多，且先到才能回答），完成後在背景補齊完整公告。 */
      var loadRest = function () {
        var go = function () {
          var open = function () { memberGateOpen(); };
          try { loadFullData().then(open, open); } catch (_) { open(); }
        };
        if (typeof window.requestIdleCallback === "function") window.requestIdleCallback(go, { timeout: 2500 }); else setTimeout(go, 800);
      };
      try { ensureAssistant().then(loadRest, loadRest); } catch (_) { loadRest(); }
    });
  }

  loadNotificationStateScript(startApp);
})();

