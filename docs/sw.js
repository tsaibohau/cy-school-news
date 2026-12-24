/* 嘉義校訊 Service Worker:離線快取殼層,資料採網路優先 */
/* ⚠ 殼層是快取優先:只要改了 app.js / style.css / index.html,就必須把
   下面的版本號 +1,否則已安裝 PWA 的使用者會一直用舊版檔案。 */
var CACHE = "cy-news-v239";
/* 大型資料檔（calendar-events 324KB、class-timetables 846KB 等）不在安裝時預載：用到時由下面的 /data/ 規則抓取並快取，
   免得第一次開站在背景多下載 1.1MB。 */
var SHELL = ["./", "./index.html", "./announcement-csv.js?v=1", "./admin-announcement-export-source.js?v=1", "./admin-announcement-csv-ui.js?v=1", "./admin-announcement-export.css?v=1", "./announcement-labeling.js?v=4", "./admin-labeling-ui.js?v=3", "./question-bank.js?v=1", "./admin-question-bank-ui.js?v=1", "./qa-review.js?v=3", "./admin-qa-review-ui.js?v=4", "./qa-intent-review.js?v=4", "./admin-qa-intent-ui.js?v=4", "./admin-shell.js?v=3", "./visit-counter.js?v=1", "./legal.html", "./schools.html", "./learn.html", "./legal-compliance.json", "./style.css?v=132", "./themes.css?v=2", "./theme-picker.js?v=2", "./category-labels.js?v=1", "./today-view.js?v=1", "./session-shell.js?v=1", "./app.js?v=181", "./notification-state.js?v=2", "./calendar-state.js?v=44", "./account-config.js?v=49", "./supabase-sync.js?v=58", "./account-auth.js?v=80", "./capability-layer.js?v=15", "./push-subscription.js?v=42", "./reminder-rules.js?v=41", "./task-state.js?v=41", "./account-sync.js?v=56", "./school-registry.js?v=52", "./restricted-data.js?v=2", "./profile.js?v=41", "./relevance.js?v=44", "./assistant-feedback.js?v=41", "./today.js?v=43", "./daily-brief.js?v=3", "./search-taxonomy.js?v=56", "./qa-synonyms.js?v=18", "./qa-typo.js?v=5", "./search-query.js?v=65", "./announcement-validity-reviewed.js?v=52", "./announcement-validity.js?v=53", "./announcement-cleanup.js?v=82", "./mascot.js?v=8", "./announcement-tokens.js?v=2", "./answer-composer.js?v=8", "./assistant-qa.js?v=118", "./qa-judge.js?v=1", "./qa-rag-trial.js?v=1", "./qa-intent-answer.js?v=13", "./rule-coach.js?v=1", "./rule-coach-content.js?v=1", "./rule-coach.css?v=1", "./weather.js?v=1", "./qa-knowledge.js?v=1", "./announcement-sort.js?v=1", "./series-view.js?v=1", "./google-calendar.js?v=1", "./cross-school.js?v=2", "./schedule-compare.js?v=1", "./activity-overview.js?v=1", "./detail-ui.js?v=43", "./manifest.webmanifest",
             "./icons/brand.png?v=1", "./icons/icon-192.png", "./icons/icon-512.png"];

self.addEventListener("install", function (e) {
  e.waitUntil(caches.open(CACHE).then(function (c) { return c.addAll(SHELL); }));
  self.skipWaiting();
});

self.addEventListener("activate", function (e) {
  e.waitUntil(
    caches.keys().then(function (keys) {
      return Promise.all(keys.filter(function (k) { return k !== CACHE; })
        .map(function (k) { return caches.delete(k); }));
    })
  );
  self.clients.claim();
});

self.addEventListener("push", function (e) {
  var payload = {};
  try { payload = e.data ? e.data.json() : {}; } catch (_) { payload = {}; }
  var title = typeof payload.title === "string" && payload.title.trim() ? payload.title.trim() : "校訊";
  var body = typeof payload.body === "string" && payload.body.trim() ? payload.body.trim() : "你有一則新的提醒";
  var target = safeNotificationTarget(payload.url);
  e.waitUntil(self.registration.showNotification(title, { body: body.slice(0, 160), data: { url: target }, tag: typeof payload.tag === "string" ? payload.tag.slice(0, 120) : "cynews-reminder" }));
});

self.addEventListener("notificationclick", function (e) {
  e.notification.close();
  var target = safeNotificationTarget(e.notification.data && e.notification.data.url);
  e.waitUntil(self.clients.matchAll({ type: "window", includeUncontrolled: true }).then(function (list) {
    var existing = list[0];
    if (existing && "navigate" in existing) {
      return existing.navigate(target)
        .then(function (navigated) { return (navigated || existing).focus(); })
        .catch(function () { return self.clients.openWindow(target); });
    }
    return self.clients.openWindow(target);
  }));
});

function safeNotificationTarget(value) {
  var scope = new URL(self.registration.scope);
  try {
    var target = new URL(typeof value === "string" ? value : "", scope);
    var inScope = target.origin === scope.origin && target.pathname.indexOf(scope.pathname) === 0;
    var hasToken = target.searchParams.has("access_token") || target.searchParams.has("refresh_token") || target.searchParams.has("code");
    return inScope && !target.username && !target.password && !hasToken ? target.href : scope.href;
  } catch (_) { return scope.href; }
}

self.addEventListener("fetch", function (e) {
  var req = e.request;
  if (req.method !== "GET") return;
  var url = new URL(req.url);
  if (url.origin !== location.origin) return;
  /* Never cache auth callback URLs or token-bearing query strings. */
  if (url.pathname.indexOf("/auth/") !== -1 || url.searchParams.has("code") ||
      url.searchParams.has("access_token") || url.searchParams.has("refresh_token")) return;

  /* 問校務的語意模型（約 24 MB）、WASM 與向量檔不進 Service Worker 快取：不預載、也不複製一份。
     模型由 transformers.js 自己存在瀏覽器快取（只有打開問校務才下載），向量檔走一般 HTTP 快取。 */
  if (url.pathname.indexOf("/models/") !== -1 || url.pathname.indexOf("/data/qa-vectors/") !== -1) return;

  if (url.pathname.indexOf("/data/") !== -1) {
    // 資料(announcements / archive):網路優先,離線時退回快取。
    // 以 pathname 當快取鍵,避免 ?_=時間戳 的破快取參數讓快取無限增生。
    var key = url.pathname;
    e.respondWith(
      fetch(req).then(function (res) {
        var copy = res.clone();
        caches.open(CACHE).then(function (c) { c.put(key, copy); });
        return markDataSource(res, "network");
      }).catch(function () {
        return caches.match(key).then(function (hit) {
          return hit ? markDataSource(hit, "cache") : hit;
        });
      })
    );
    return;
  }

  /* Bootstrap and policy files are network-first so a successful deploy cannot be masked by an older shell cache. */
  if (/\/(account-config|capability-layer|supabase-sync)\.js$/.test(url.pathname) || /\/legal\.html$/.test(url.pathname)) {
    e.respondWith(
      fetch(req).then(function (res) {
        var copy = res.clone();
        caches.open(CACHE).then(function (c) { c.put(req, copy); });
        return res;
      }).catch(function () { return caches.match(req); })
    );
    return;
  }

  // 殼層:快取優先
  e.respondWith(
    caches.match(req).then(function (hit) {
      return hit || fetch(req).then(function (res) {
        var copy = res.clone();
        caches.open(CACHE).then(function (c) { c.put(req, copy); });
        return res;
      });
    })
  );
});

function markDataSource(response, source) {
  var headers = new Headers(response.headers);
  headers.set("X-CyNews-Data-Source", source);
  return new Response(response.body, {
    status: response.status,
    statusText: response.statusText,
    headers: headers
  });
}
