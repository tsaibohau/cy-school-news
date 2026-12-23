/* Fine-grained capability compatibility layer. Loaded before account-auth.js. */
(function (root) {
  "use strict";

  var KEYS = ["member_content", "assistant", "timetable", "calendar", "notifications"];
  var PUBLIC_KEYS = ["member_content", "assistant", "timetable", "calendar"];
  var LABELS = { member_content: "會員摘要", assistant: "問校務", timetable: "課表", calendar: "行事曆", notifications: "訂閱通知" };
  var current = emptyMap();
  var publicCurrent = emptyMap();
  var memberPolicy = null;
  /* Features the user's school cannot offer (no class timetable for that school, …) are hidden
     whatever the policy says. Set by the app from its data: { timetable: false }. */
  var schoolSupport = {};
  var approved = false;
  var authenticated = false;
  var owner = false;
  var observerStarted = false;
  /* 功能關閉說明：主要管理員關掉功能時寫給大家看的一句話（{ assistant: "…" }）。 */
  var NOTICE_KEYS = ["assistant"];
  var NOTICE_MAX = 200;
  var notices = {};

  function emptyMap() {
    return { member_content: false, assistant: false, timetable: false, calendar: false, notifications: false };
  }
  function normalizeFor(rows, allowedKeys) {
    var out = emptyMap();
    if (rows && !Array.isArray(rows) && typeof rows === "object") {
      allowedKeys.forEach(function (key) { out[key] = rows[key] === true; });
      return out;
    }
    (Array.isArray(rows) ? rows : []).forEach(function (row) {
      if (row && allowedKeys.indexOf(row.capability) !== -1) out[row.capability] = row.enabled === true;
    });
    return out;
  }
  function normalize(rows) { return normalizeFor(rows, KEYS); }
  function normalizePublic(rows) { return normalizeFor(rows, PUBLIC_KEYS); }
  function snapshot() { return normalize(current); }
  function has(key) {
    if (schoolSupport[key] === false) return false;
    return (approved ? current[key] : !authenticated && publicCurrent[key]) === true;
  }
  function any(keys) { return keys.some(function (key) { return has(key); }); }
  function anyPersonal() { return any(["assistant", "timetable", "calendar", "notifications"]); }
  function setHidden(node, hidden) {
    if (node && node.hidden !== !!hidden) node.hidden = !!hidden;
  }
  function closest(node, selector) { return node && typeof node.closest === "function" ? node.closest(selector) : null; }
  function statusMessage(text) {
    var node = document.getElementById("publicAccessStatus");
    if (node) node.textContent = text;
  }
  /* 這個功能是被管理員關掉的（不是還沒登入、帳號還在審核或學校沒有）。 */
  function closedByPolicy(key) {
    if (schoolSupport[key] === false) return false;
    return approved ? current[key] !== true : !authenticated && publicCurrent[key] !== true;
  }
  function applyNotice() {
    var node = document.getElementById("featureNotice");
    if (!node) return;
    var key = NOTICE_KEYS.filter(function (k) { return notices[k] && closedByPolicy(k); })[0];
    var text = key ? LABELS[key] + "暫時關閉：" + notices[key] : "";
    if (node.textContent !== text) node.textContent = text;
    setHidden(node, !text);
  }
  function normalizeNotices(rows) {
    var out = {};
    (Array.isArray(rows) ? rows : []).forEach(function (row) {
      var text = row && typeof row.message === "string" ? row.message.replace(/\s+/g, " ").trim().slice(0, NOTICE_MAX) : "";
      if (row && NOTICE_KEYS.indexOf(row.capability) !== -1 && text) out[row.capability] = text;
    });
    return out;
  }

  function applyVisibility() {
    if (typeof document === "undefined") return;
    applyNotice();
    /* 今天、公告、我的三個分頁人人都有（訪客在「我的」登入）；其他分頁跟著權限出現。 */
    var map = {
      tabAssistant: has("assistant"),
      tabTimetable: has("timetable"),
      tabCalendar: has("calendar"),
    };
    Object.keys(map).forEach(function (id) { setHidden(document.getElementById(id), !map[id]); });
    /* 看得到行事曆時，課表從行事曆頁切換；只有課表的人才在導覽列看到課表 */
    if (map.tabCalendar) setHidden(document.getElementById("tabTimetable"), true);
    setHidden(document.getElementById("profileSection"), !authenticated && !anyPersonal());
    setHidden(document.getElementById("addEvent"), !(authenticated && approved && current.calendar));

    document.querySelectorAll("[data-home-tab]").forEach(function (button) {
      var tab = button.getAttribute("data-home-tab");
      setHidden(button, (tab === "calendar" || tab === "timetable" || tab === "assistant") && !has(tab));
    });

    var kwForm = document.getElementById("kwForm");
    setHidden(closest(kwForm, "section"), !has("notifications"));
    var reminder = document.getElementById("reminderPushToggle");
    setHidden(closest(reminder, "details"), !has("notifications"));
    setHidden(document.getElementById("tasksBox"), !(authenticated && approved && current.calendar));
    document.querySelectorAll(".matched-card").forEach(function (node) { setHidden(node, !has("notifications")); });
    var personalized = document.getElementById("personalizedToggle");
    setHidden(closest(personalized, "label"), !has("notifications"));
    var profileExtra = document.querySelector("#profileForm fieldset.full-service-only");
    setHidden(profileExtra, !(has("assistant") || has("notifications")));

    document.querySelectorAll("button[data-detail-id], button[data-read-id], .read-state, .mark-read").forEach(function (node) {
      /* 問校務列出的公告和依據人人都看得到（訪客點了會看到標題並連到校網原文）。 */
      if (closest(node, "#viewAssistant")) return;
      setHidden(node, !has("member_content"));
    });
    document.querySelectorAll("button[data-add-task]").forEach(function (node) { setHidden(node, !has("calendar")); });
    /* Lets the app react (for example, open 問校務 once it becomes available). */
    if (typeof CustomEvent === "function" && document.dispatchEvent) document.dispatchEvent(new CustomEvent("cy-capabilities-applied"));
  }

  function editorHost() {
    var admin = document.getElementById("viewAdmin"), heading = admin && admin.querySelector(".admin-subheading");
    return admin ? { insert: function (box) { admin.insertBefore(box, heading ? heading.nextSibling : admin.firstChild); } } : null;
  }
  /* 權限表：一列一個功能，左邊是訪客、右邊是一般使用者。主要管理員可以改；聯席管理員只看得到一般使用者那一欄。 */
  function permissionTable(columns) {
    return '<table class="permission-table"><thead><tr><th scope="col">功能</th>' + columns.map(function (column) { return '<th scope="col">' + column.name + '</th>'; }).join("") + '</tr></thead><tbody>' + KEYS.map(function (key) {
      return '<tr><th scope="row">' + LABELS[key] + '</th>' + columns.map(function (column) {
        if (column.keys.indexOf(key) === -1) return '<td><span class="hint">要登入</span></td>';
        return '<td><input type="checkbox" role="switch" ' + column.attribute + '="' + key + '" aria-label="' + LABELS[key] + '，' + column.name + '"' + (column.map[key] ? " checked" : "") + (column.readOnly ? " disabled" : "") + '></td>';
      }).join("") + '</tr>';
    }).join("") + '</tbody></table>';
  }
  var MEMBER_HINT = "所有已核准的一般使用者都用同一組功能；管理員永遠擁有全部功能。使用者的學校沒有的功能（例如沒有班級課表）會自動隱藏。";
  function memberColumn(readOnly) { return { name: "一般使用者", keys: KEYS, map: memberPolicy, attribute: "data-member-capability", readOnly: readOnly }; }

  /* 聯席管理員：只能看，不能改 */
  function renderMemberPolicy() {
    if (typeof document === "undefined") return;
    var existing = document.getElementById("memberCapabilityEditor");
    var host = editorHost();
    if (!memberPolicy || !host || owner) { if (existing) existing.remove(); return; }
    if (existing) return;
    var box = document.createElement("fieldset");
    box.id = "memberCapabilityEditor";
    box.className = "capability-editor";
    box.innerHTML = '<legend>功能開關</legend><p class="hint">' + MEMBER_HINT + '只有主要管理員可以修改。</p>' + permissionTable([memberColumn(true)]);
    host.insert(box);
  }

  var publicVersion = 0;
  function renderPublicCapabilities() {
    if (typeof document === "undefined") return;
    var existing = document.getElementById("publicCapabilityEditor");
    if (!owner) {
      if (existing) existing.remove();
      return;
    }
    var host = editorHost();
    if (!host) return;
    /* Rebuild only when newer values came from the server (the old editor kept its first values).
       The DOM observer calls this on every change, so an unchanged editor is left alone. */
    if (existing && existing.getAttribute("data-version") === String(publicVersion)) return;
    if (existing) existing.remove();
    var box = document.createElement("fieldset"), withMembers = !!memberPolicy;
    box.id = "publicCapabilityEditor";
    box.setAttribute("data-version", String(publicVersion));
    box.className = "capability-editor";
    var columns = [{ name: "訪客", keys: PUBLIC_KEYS, map: publicCurrent, attribute: "data-public-capability" }];
    if (withMembers) columns.push(memberColumn(false));
    box.innerHTML = '<legend>功能開關</legend><p class="hint">訪客是還沒登入的人。' + (withMembers ? MEMBER_HINT : "") + '通知要登入才能用。</p>' + permissionTable(columns) + NOTICE_KEYS.map(function (key) {
      return '<label class="feature-notice-field">' + LABELS[key] + '關閉時顯示的說明<textarea data-feature-notice="' + key + '" rows="2" maxlength="' + NOTICE_MAX + '" placeholder="例：正在更新資料，預計週五恢復。留空就不顯示。"></textarea>' +
        '<small class="hint">訪客或一般使用者的' + LABELS[key] + '被關掉時，畫面最上方會顯示「' + LABELS[key] + '暫時關閉：」加上這句話。</small></label>';
    }).join("") + '<button type="button" class="btn-primary">儲存功能開關</button><span class="capability-save-state" aria-live="polite"></span>';
    /* 說明用 value 填入（不經過 innerHTML），管理員寫的字不會被當成 HTML。 */
    NOTICE_KEYS.forEach(function (key) { box.querySelector('[data-feature-notice="' + key + '"]').value = notices[key] || ""; });
    box.querySelector("button").addEventListener("click", function () {
      var state = box.querySelector(".capability-save-state"), nextPublic = emptyMap(), nextMember = emptyMap(), nextNotices = {};
      PUBLIC_KEYS.forEach(function (key) { nextPublic[key] = box.querySelector('[data-public-capability="' + key + '"]').checked; });
      if (withMembers) KEYS.forEach(function (key) { nextMember[key] = box.querySelector('[data-member-capability="' + key + '"]').checked; });
      NOTICE_KEYS.forEach(function (key) { nextNotices[key] = box.querySelector('[data-feature-notice="' + key + '"]').value.replace(/\s+/g, " ").trim(); });
      function differs(next, now, keys) { return keys.some(function (key) { return next[key] !== now[key]; }); }
      /* 三種設定各存各的，只送有改的；哪一種沒存到就照實說 */
      var jobs = [], failed = [];
      function job(name, promise, done) { jobs.push(promise.then(done, function () { failed.push(name); })); }
      if (differs(nextPublic, publicCurrent, PUBLIC_KEYS)) job("訪客的開關", root.__CYNEWS_SET_PUBLIC_CAPABILITIES(nextPublic), function () { publicCurrent = normalizePublic(nextPublic); });
      if (withMembers && differs(nextMember, memberPolicy, KEYS)) job("一般使用者的開關", root.__CYNEWS_SET_MEMBER_CAPABILITIES(nextMember), function () { memberPolicy = normalize(nextMember); });
      NOTICE_KEYS.forEach(function (key) {
        if ((notices[key] || "") === nextNotices[key]) return;
        job(LABELS[key] + "的關閉說明", root.__CYNEWS_SET_FEATURE_NOTICE(key, nextNotices[key]), function () { if (nextNotices[key]) notices[key] = nextNotices[key]; else delete notices[key]; });
      });
      if (!jobs.length) { state.textContent = "沒有要存的變更"; return; }
      box.disabled = true; state.textContent = "儲存中";
      Promise.all(jobs).then(function () {
        state.textContent = failed.length ? "沒存到：" + failed.join("、") + "。只有主要管理員可以修改，請再試一次。" : "已儲存，大家下次打開網站時生效";
        box.disabled = false;
        applyVisibility();
      });
    });
    host.insert(box);
  }

  function requiredForTarget(target) {
    if (!target || typeof target.closest !== "function") return null;
    if (target.closest("#tabAssistant,[data-home-tab='assistant']")) return "assistant";
    if (target.closest("#tabTimetable")) return "timetable";
    if (target.closest("#tabCalendar,[data-home-tab='calendar']")) return "calendar";
    if (target.closest("#addEvent,#eventForm,[data-edit-event],[data-delete-event]")) return "member_calendar";
    if (target.closest("button[data-add-task]")) return "calendar";
    if (target.closest("button[data-detail-id],button[data-read-id],.mark-read")) return "member_content";
    return null;
  }
  function allowedRequirement(requirement) {
    if (requirement === "member_calendar") return authenticated && approved && current.calendar;
    return !requirement || has(requirement);
  }

  function startDomGuards() {
    if (observerStarted || typeof document === "undefined") return;
    observerStarted = true;
    document.addEventListener("click", function (event) {
      var requirement = requiredForTarget(event.target);
      if (!allowedRequirement(requirement)) {
        event.preventDefault();
        event.stopImmediatePropagation();
        statusMessage("此帳號尚未開放這項功能。");
      }
    }, true);
    /* 小訊每個影格都改自己的 DOM、一頁公告也是一次塞進幾百個節點：合併成每個影格最多處理一次
       （影格繪製前執行，新插入的按鈕不會閃現），並略過只動到小訊的變動。 */
    var guardScheduled = false;
    function runGuards() {
      guardScheduled = false;
      applyVisibility();
      renderMemberPolicy();
      renderPublicCapabilities();
    }
    function mascotOnly(records) {
      return records.every(function (record) {
        var node = record.target;
        var element = node && node.nodeType === 1 ? node : node && node.parentElement;
        return !!(element && typeof element.closest === "function" && element.closest(".mascot, .mascot-stage, #mascotStage, #mascotPerch"));
      });
    }
    new MutationObserver(function (records) {
      if (guardScheduled || mascotOnly(records)) return;
      guardScheduled = true;
      if (typeof requestAnimationFrame === "function") requestAnimationFrame(runGuards); else setTimeout(runGuards, 0);
    }).observe(document.documentElement, { childList: true, subtree: true });
    applyVisibility();
    renderMemberPolicy();
  }

  function wrapAuth(api) {
    if (!api || typeof api.createController !== "function" || api.__capabilityWrapped) return;
    var originalCreate = api.createController;
    api.createController = function (options) {
      var controller = originalCreate(options);
      var originalAccess = controller.getAccountAccess;
      var originalAdmin = controller.getAdminAccounts;
      controller.getAccountAccess = function () {
        /* 權限清單和帳號狀態同時詢問（原本先後兩趟網路往返）；帳號狀態失敗時這個請求的結果直接丟掉。 */
        var capabilityRequest = controller.getClient().then(function (client) { return client.rpc("current_account_capabilities"); });
        capabilityRequest.catch(function () {});
        return originalAccess.call(controller).then(function (access) {
          return capabilityRequest.then(function (result) {
            if (result.error) throw result.error;
            current = normalize(result.data);
            approved = access.status === "approved";
            authenticated = true;
            owner = access.admin_role === "owner";
            access.capabilities = snapshot();
            setTimeout(applyVisibility, 0);
            /* A signed-in owner edits PUBLIC settings: read them as they are on the server now. */
            if (owner) controller.getPublicCapabilities().catch(function () {});
            else if (approved && NOTICE_KEYS.some(function (key) { return !current[key]; })) controller.getFeatureNotices().catch(function () {});
            return access;
          });
        });
      };
      controller.getPublicCapabilities = function () {
        return controller.getClient().then(function (client) { return client.rpc("current_public_capabilities"); }).then(function (result) {
          if (result.error) throw result.error;
          publicCurrent = normalizePublic(result.data);
          /* 說明只在用得到時才讀：訪客碰到關掉的功能，或主要管理員要編輯說明。 */
          var needNotices = owner || !authenticated && NOTICE_KEYS.some(function (key) { return !publicCurrent[key]; });
          setTimeout(applyVisibility, 0);
          var noticesRead = needNotices ? controller.getFeatureNotices().catch(function () {}) : Promise.resolve();
          /* 分頁照舊馬上顯示；主要管理員的編輯器等說明讀完再重畫，才不會先出現空白說明。 */
          noticesRead.then(function () { publicVersion += 1; setTimeout(renderPublicCapabilities, 0); });
          return normalizePublic(publicCurrent);
        });
      };
      controller.getFeatureNotices = function () {
        return controller.getClient().then(function (client) { return client.rpc("current_feature_notices"); }).then(function (result) {
          if (result.error) throw result.error;
          notices = normalizeNotices(result.data);
          setTimeout(applyVisibility, 0);
          return Object.assign({}, notices);
        });
      };
      controller.setFeatureNotice = function (capability, message) {
        return controller.getClient().then(function (client) { return client.rpc("owner_set_feature_notice", { p_capability: capability, p_message: message || "" }); }).then(function (result) { if (result.error) throw result.error; });
      };
      controller.setPublicCapabilities = function (capabilities) {
        return controller.getClient().then(function (client) { return client.rpc("owner_set_public_capabilities", { next_capabilities: normalizePublic(capabilities) }); }).then(function (result) { if (result.error) throw result.error; });
      };
      controller.getAuthCutoverReadiness = function () {
        return controller.getClient().then(function (client) { return client.rpc("owner_auth_cutover_readiness"); }).then(function (result) { if (result.error) throw result.error; return result.data && result.data[0]; });
      };
      controller.getMemberCapabilities = function () {
        return controller.getClient().then(function (client) { return client.rpc("current_member_capabilities"); }).then(function (result) {
          if (result.error) throw result.error;
          memberPolicy = normalize(result.data);
          publicVersion += 1;
          setTimeout(renderPublicCapabilities, 0);
          var stale = typeof document !== "undefined" && document.getElementById("memberCapabilityEditor");
          if (stale) stale.remove();
          setTimeout(renderMemberPolicy, 0);
          return normalize(memberPolicy);
        });
      };
      controller.setMemberCapabilities = function (capabilities) {
        return controller.getClient().then(function (client) { return client.rpc("owner_set_member_capabilities", { next_capabilities: normalize(capabilities) }); }).then(function (result) { if (result.error) throw result.error; });
      };
      controller.getAdminAccounts = function (filters) {
        return originalAdmin.call(controller, filters).then(function (rows) {
          /* The policy editor sits above the account list; a database without the policy yet is skipped. */
          controller.getMemberCapabilities().catch(function () {});
          return rows;
        });
      };
      root.__CYNEWS_SET_MEMBER_CAPABILITIES = controller.setMemberCapabilities;
      root.__CYNEWS_SET_PUBLIC_CAPABILITIES = controller.setPublicCapabilities;
      root.__CYNEWS_SET_FEATURE_NOTICE = controller.setFeatureNotice;
      return controller;
    };
    api.__capabilityWrapped = true;
  }

  root.CyNewsCapabilities = {
    KEYS: KEYS.slice(),
    PUBLIC_KEYS: PUBLIC_KEYS.slice(),
    LABELS: Object.assign({}, LABELS),
    current: snapshot,
    has: has,
    anyPersonal: anyPersonal,
    applyVisibility: applyVisibility,
    /* 開站先畫上次的畫面（session-shell.js）：先照上次的權限顯示分頁，伺服器回答後以伺服器為準。
       只影響畫面；資料讀寫一律由資料庫判斷。主要管理員的編輯權不還原。 */
    restore: function (map, isApproved) { current = isApproved ? normalize(map) : emptyMap(); approved = !!isApproved; authenticated = true; owner = false; applyVisibility(); },
    restorePublic: function (map) { if (!authenticated && map) { publicCurrent = normalizePublic(map); applyVisibility(); } },
    /* { timetable: false } hides features the user's school does not have. */
    setSchoolSupport: function (map) {
      var next = {};
      Object.keys(map || {}).forEach(function (key) { if (KEYS.indexOf(key) !== -1 && map[key] === false) next[key] = false; });
      if (JSON.stringify(next) === JSON.stringify(schoolSupport)) return;
      schoolSupport = next;
      applyVisibility();
    },
    setAuthenticated: function (value) { authenticated = value === true; if (!authenticated) { approved = false; owner = false; current = emptyMap(); memberPolicy = null; } applyVisibility(); },
  };

  var assignedAuth = root.CyNewsAccountAuth;
  try {
    Object.defineProperty(root, "CyNewsAccountAuth", {
      configurable: true,
      get: function () { return assignedAuth; },
      set: function (api) { assignedAuth = api; wrapAuth(api); },
    });
  } catch (_) {}
  if (assignedAuth) wrapAuth(assignedAuth);
  if (typeof document !== "undefined") {
    if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", startDomGuards);
    else startDomGuards();
  }
})(typeof window !== "undefined" ? window : this);
