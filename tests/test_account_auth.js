const assert = require("assert");
const fs = require("fs");
const path = require("path");
const Auth = require("../docs/account-auth.js");

const production = "https://tsaibohau.github.io/cy-school-news/";
const localhost = "http://127.0.0.1:8266/";
const staging = "https://cy-school-news-staging.vercel.app/";
let oauthRequest = null;
let userUpdateRequest = null;
let passwordSignInRequest = null;
let passwordSignUpRequest = null;
let passwordResetRequest = null;
let usernameSessionRequest = null;
const originalFetch = global.fetch;
const client = {
  auth: {
    getSession() {
      return Promise.resolve({
        data: { session: { access_token: "test-access-token", user: { id: "verified-session-id", email: "ignored@example.test" } } },
        error: null,
      });
    },
    getUser(token) {
      assert.equal(token, "test-access-token");
      return Promise.resolve({ data: { user: { id: "verified-session-id", email: "student@example.test" } }, error: null });
    },
    signInWithOAuth(request) {
      oauthRequest = request;
      return Promise.resolve({ data: { provider: request.provider }, error: null });
    },
    signInWithPassword(request) {
      passwordSignInRequest = request;
      return Promise.resolve({ data: { session: { access_token: "password-session" } }, error: null });
    },
    signUp(request) {
      passwordSignUpRequest = request;
      if (request.email === "existing@example.test") return Promise.resolve({ data: { user: { id: "existing", identities: [] }, session: null }, error: null });
      return Promise.resolve({ data: { user: { id: "new-user", identities: [{ id: "password-identity" }] }, session: null }, error: null });
    },
    resetPasswordForEmail(email, options) {
      passwordResetRequest = { email, options };
      return Promise.resolve({ data: {}, error: null });
    },
    setSession(request) {
      usernameSessionRequest = request;
      return Promise.resolve({ data: { session: { access_token: request.access_token } }, error: null });
    },
    updateUser(request) {
      userUpdateRequest = request;
      return Promise.resolve({ data: { user: { id: "verified-session-id", user_metadata: request.data || {} } }, error: null });
    },
  },
};

const controller = Auth.createController({
  client,
  config: {
    supabaseUrl: "https://example.supabase.co",
    supabaseAnonKey: "publishable-test-key",
    productionRedirectUrl: production,
    localhostRedirectUrl: localhost,
    stagingRedirectUrl: staging,
    allowedRedirectUrls: [production, localhost, staging],
  },
  location: { href: localhost },
});

async function singletonAndRetryChecks() {
  let loaderCalls = 0;
  let createCalls = 0;
  const singletonClient = { auth: { getSession: () => Promise.resolve({ data: { session: null }, error: null }) } };
  const singleton = Auth.createController({
    config: { supabaseUrl: "https://example.supabase.co", supabaseAnonKey: "publishable-test-key" },
    loader: () => { loaderCalls += 1; return new Promise(resolve => setTimeout(() => resolve({ createClient: () => { createCalls += 1; return singletonClient; } }), 5)); },
  });
  const clients = await Promise.all([singleton.getClient(), singleton.getClient(), singleton.getClient()]);
  assert.equal(loaderCalls, 1, "concurrent getClient calls invoke the loader once");
  assert.equal(createCalls, 1, "concurrent getClient calls create one client");
  assert.strictEqual(clients[0], clients[1]);
  assert.strictEqual(clients[1], clients[2]);

  let failures = 0;
  let retryLoaderCalls = 0;
  const retryClient = Auth.createController({
    config: { supabaseUrl: "https://example.supabase.co", supabaseAnonKey: "publishable-test-key" },
    loader: () => {
      retryLoaderCalls += 1;
      if (retryLoaderCalls === 1) return Promise.reject(new Error("temporary loader failure"));
      return Promise.resolve({ auth: { getSession: () => Promise.resolve({ data: { session: null }, error: null }) } });
    },
    updateUser(request) {
      userUpdateRequest = request;
      return Promise.resolve({ data: { user: { id: "verified-session-id", user_metadata: request.data } }, error: null });
    },
  });
  await assert.rejects(retryClient.getClient(), error => { failures += 1; return /temporary/.test(error.message); });
  assert.ok(await retryClient.getClient());
  assert.equal(failures, 1);
  assert.equal(retryLoaderCalls, 2, "failed initialization resets the memoized promise for one retry");
}

assert.equal(controller.getApprovedRedirectTo(), localhost);
assert.equal(Auth.normalizeAppUrl(localhost + "?code=oauth"), null);
assert.equal(Auth.normalizeAppUrl("https://tsaibohau.github.io/cy-school-news.evil/"), "https://tsaibohau.github.io/cy-school-news.evil/");
assert.equal(Auth.normalizeAppUrl("not a URL"), null);
const productionController = Auth.createController({
  client,
  config: { supabaseUrl: "x", supabaseAnonKey: "y", productionRedirectUrl: production, localhostRedirectUrl: localhost },
  location: { href: production },
});
assert.equal(productionController.getApprovedRedirectTo(), production);
const stagingController = Auth.createController({
  client,
  config: { supabaseUrl: "x", supabaseAnonKey: "y", allowedRedirectUrls: [production, staging] },
  location: { href: staging + "?acceptance=user-tasks&code=oauth" },
});
assert.equal(stagingController.getApprovedRedirectTo(), staging, "staging callback parameters normalize to exact staging root");
const unlistedVercel = Auth.createController({
  client,
  config: { supabaseUrl: "x", supabaseAnonKey: "y", allowedRedirectUrls: [staging] },
  location: { href: "https://cy-school-news-staging-git-work.example.vercel.app/" },
});
assert.equal(unlistedVercel.getApprovedRedirectTo(), null, "per-commit preview domains are not OAuth allow-listed");
const knownPreview = Auth.createController({
  client,
  config: {
    supabaseUrl: "x", supabaseAnonKey: "y", stagingRedirectUrl: staging,
    allowedRedirectUrls: [staging],
    previewHostnamePrefix: "cy-school-news-staging-git-",
    previewHostnameSuffix: "-tsaibohau-9644s-projects.vercel.app",
  },
  location: { href: "https://cy-school-news-staging-git-codex-account-roles-e-f19678-tsaibohau-9644s-projects.vercel.app/" },
});
assert.equal(knownPreview.getApprovedRedirectTo(), staging, "known Preview hosts return recovery links to the fixed staging site");
assert.equal(typeof controller.getVerifiedSession, "function");
assert.equal(controller.sendMagicLink, undefined, "Magic Link is deferred and cannot bypass redirect allowlist");

singletonAndRetryChecks().then(() => controller.signInWithGoogle()).then(async () => {
  assert.deepEqual(oauthRequest, {
    provider: "google",
    options: { redirectTo: localhost },
  });

  await controller.signInWithGoogle({ forceAccountChooser: true });
  assert.deepEqual(oauthRequest, {
    provider: "google",
    options: { redirectTo: localhost, queryParams: { prompt: "select_account" } },
  });

  await stagingController.signInWithGoogle({ forceAccountChooser: true });
  assert.deepEqual(oauthRequest, {
    provider: "google",
    options: { redirectTo: staging, queryParams: { prompt: "select_account" } },
  });

  const session = await Auth.verifiedSession(client);
  assert.equal(session.user.id, "verified-session-id");
  assert.equal(await controller.getVerifiedUid(), "verified-session-id");
  assert.equal(Auth.normalizeNickname("  Hau\nTest  "), "Hau Test");
  assert.equal(Auth.displayName({ user_metadata: { nickname: "Hau" }, email: "ignored@example.test" }), "Hau");
  assert.equal(Auth.displayName({ user_metadata: { given_name: "Bo" }, email: "ignored@example.test" }), "Bo");
  assert.equal(Auth.displayEmail({ email: " student@example.test\n" }), "student@example.test");
  assert.equal(Auth.displayEmail({ email: "not-an-email" }), "");
  assert.equal(Auth.normalizeEmail(" Student@Example.TEST\n"), "student@example.test");
  assert.equal(Auth.normalizeEmail("not-an-email"), "");
  assert.equal(Auth.validPassword("short"), false);
  assert.equal(Auth.validPassword("123456"), true);
  assert.equal(Auth.validPassword("a".repeat(73)), false);
  await controller.signUpWithPassword("test@example.test", "abc123", "", "test_new");
  assert.equal(passwordSignUpRequest.password, "abc123");
  await controller.updatePassword("abc123");
  assert.equal(userUpdateRequest.password, "abc123");
  await assert.rejects(controller.signUpWithPassword("test@example.test", "abc123", "", "123456"), e => e.code === "invalid_username");
  await assert.rejects(controller.signUpWithPassword("bad", "abc123", "", "test_new"), e => e.code === "invalid_email");
  await assert.rejects(controller.signUpWithPassword("test@example.test", "short", "", "test_new"), e => e.code === "invalid_password");
  await assert.rejects(controller.signUpWithPassword("existing@example.test", "abc123", "", "test_new"), e => e.code === "email_exists");
  assert.match(Auth.signUpErrorMessage({ code: "invalid_username" }), /英文字母/);
  assert.match(Auth.signUpErrorMessage({ code: "invalid_password" }), /6～72/);
  assert.match(Auth.signUpErrorMessage({ code: "over_email_send_rate_limit" }), /不必更換帳號/);
  assert.match(Auth.signUpErrorMessage({ code: "email_address_not_authorized" }), /驗證信服務/);

  assert.equal(Auth.validPassword("0123456789ab"), true);
  await controller.signInWithPassword("Student@Example.TEST", "0123456789ab");
  assert.deepEqual(passwordSignInRequest, { email: "student@example.test", password: "0123456789ab" });
  await controller.signInWithIdentifier("Student@Example.TEST", "0123456789ab");
  assert.deepEqual(passwordSignInRequest, { email: "student@example.test", password: "0123456789ab" });
  await controller.resetPasswordForEmail("Student@Example.TEST");
  assert.deepEqual(passwordResetRequest, { email: "student@example.test", options: { redirectTo: localhost } });
  await assert.rejects(controller.resetPasswordForEmail("bad"), error => error.code === "invalid_email");
  await knownPreview.resetPasswordForEmail("student@example.test");
  assert.deepEqual(passwordResetRequest, { email: "student@example.test", options: { redirectTo: staging } });
  await assert.rejects(unlistedVercel.resetPasswordForEmail("student@example.test"), error => error.code === "redirect_not_allowed");
  await controller.updatePassword("0123456789ab");
  assert.deepEqual(userUpdateRequest, { password: "0123456789ab" });
  await assert.rejects(controller.updatePassword("short"), /invalid/);
  await controller.signUpWithPassword("Student@Example.TEST", "0123456789ab", " Hau ", "Hau_115");
  assert.deepEqual(passwordSignUpRequest, { email: "student@example.test", password: "0123456789ab", options: { emailRedirectTo: localhost, data: { pending_username: "hau_115", nickname: "Hau" } } });
  await assert.rejects(controller.signInWithPassword("bad", "0123456789ab"), /invalid/);
  await assert.rejects(controller.signUpWithPassword("student@example.test", "short", "Hau", "hau_115"), /invalid/);
  assert.equal(Auth.normalizeUsername(" Hau_115 "), "hau_115");
  assert.equal(Auth.normalizeUsername("12bad"), "");
  global.fetch = (url, request) => {
    assert.equal(url, "https://example.supabase.co/functions/v1/username-auth");
    assert.deepEqual(JSON.parse(request.body), { action: "sign_in", username: "hau_115", password: "0123456789ab" });
    return Promise.resolve({ ok: true, json: () => Promise.resolve({ access_token: "username-access", refresh_token: "username-refresh" }) });
  };
  await controller.signInWithUsername("Hau_115", "0123456789ab");
  assert.deepEqual(usernameSessionRequest, { access_token: "username-access", refresh_token: "username-refresh" });
  await controller.signInWithIdentifier("Hau_115", "0123456789ab");
  assert.deepEqual(usernameSessionRequest, { access_token: "username-access", refresh_token: "username-refresh" });
  global.fetch = originalFetch;
  const updatedUser = await controller.updateNickname("  Hau  ");
  assert.deepEqual(userUpdateRequest, { data: { nickname: "Hau" } });
  assert.equal(updatedUser.user_metadata.nickname, "Hau");
  await assert.rejects(controller.updateNickname("   "), /nickname required/);
  const emailOnlyClient = { auth: { getSession: () => Promise.resolve({ data: { session: { access_token: "test-access-token", user: { email: "email-only@example.test" } } }, error: null }), getUser: () => Promise.resolve({ data: { user: null }, error: null }) } };
  assert.equal(await Auth.verifiedUid(emailOnlyClient), null, "email cannot determine account ownership");

  const mismatchedIdentityClient = { auth: { getSession: () => Promise.resolve({ data: { session: { access_token: "test-access-token", user: { id: "claimed-id" } } }, error: null }), getUser: () => Promise.resolve({ data: { user: { id: "different-verified-id" } }, error: null }) } };
  await assert.rejects(Auth.verifiedSession(mismatchedIdentityClient), /identity changed/);

  const callbackWithClaimedUuid = Auth.createController({
    client,
    config: { supabaseUrl: "x", supabaseAnonKey: "y", localhostRedirectUrl: localhost },
    location: { href: localhost + "?user_id=attacker-claimed-id" },
  });
  const verified = await callbackWithClaimedUuid.getVerifiedSession();
  assert.equal(verified.user.id, "verified-session-id", "callback URL UUID cannot become account identity");
  assert.notEqual(verified.user.id, "attacker-claimed-id");
  const callbackRedirect = Auth.createController({
    client,
    config: { supabaseUrl: "x", supabaseAnonKey: "y", localhostRedirectUrl: localhost },
    location: { href: localhost + "?code=oauth" },
  });
  assert.equal(callbackRedirect.getApprovedRedirectTo(), localhost, "OAuth callback parameters normalize to the app root");

  const unapproved = Auth.createController({
    client,
    config: { supabaseUrl: "x", supabaseAnonKey: "y", localhostRedirectUrl: localhost },
    location: { href: "https://evil.example/" },
  });
  assert.equal(unapproved.getApprovedRedirectTo(), null);
  await assert.rejects(unapproved.signInWithGoogle(), /allow-listed/);
  const lookalike = Auth.createController({
    client,
    config: { supabaseUrl: "x", supabaseAnonKey: "y", localhostRedirectUrl: localhost },
    location: { href: "http://127.0.0.1:8266.evil.example/" },
  });
  assert.equal(lookalike.getApprovedRedirectTo(), null);
  const malformed = Auth.createController({
    client,
    config: { supabaseUrl: "x", supabaseAnonKey: "y", localhostRedirectUrl: localhost },
    location: { href: "%%%" },
  });
  assert.equal(malformed.getApprovedRedirectTo(), null);

  const index = fs.readFileSync(path.join(__dirname, "..", "docs", "index.html"), "utf8");
  const sw = fs.readFileSync(path.join(__dirname, "..", "docs", "sw.js"), "utf8");
  const app = fs.readFileSync(path.join(__dirname, "..", "docs", "app.js"), "utf8");
  const css = fs.readFileSync(path.join(__dirname, "..", "docs", "style.css"), "utf8");
  assert(index.includes("登入或註冊"));
  assert(index.includes('id="passwordAuthDialog"'));
  assert(index.includes('autocomplete="current-password"'));
  assert(index.includes('src="calendar-state.js?v=44"'), "index must load current Calendar State");
  assert(index.includes('src="account-sync.js?v=56"'), "index must load versioned Account Sync before app.js");
  assert(index.indexOf('src="calendar-state.js?v=44"') < index.indexOf('src="account-sync.js?v=56"'), "Calendar State must load before Account Sync");
  assert(index.includes('src="account-config.js?v=49"'), "index must load versioned account config");
  assert(index.includes('src="account-auth.js?v=80"'), "index must load current account auth");
  assert(index.includes('src="app.js?v=181"'), "index must load current app shell");
  assert(sw.includes('"./calendar-state.js?v=44"'), "Service Worker shell must cache current Calendar State");
  assert(sw.includes('"./account-sync.js?v=56"'), "Service Worker shell must cache versioned Account Sync");
  assert(sw.includes('"./account-auth.js?v=80"'), "Service Worker shell must cache current account auth");
  assert(index.includes('id="accountEmail"'));
  assert(app.includes('"登入信箱：" + email'));
  assert(!app.includes("sendMagicLink"));
  assert(app.includes("getVerifiedSession"));
  assert(app.indexOf("auth.onAuthStateChange") < app.indexOf("auth.getClient().then(function () { return handleVerifiedSession(); })"), "OAuth listener subscribes before the initial session read");
  assert(app.includes("authRetry === 0"), "OAuth callback sync has one bounded credential-hydration retry");
  assert(app.includes("auth.signOut()"));
  assert(app.includes("restoreAnonymous();"));
  assert(app.includes("syncGeneration += 1;"));
  assert(app.includes("accountSwitch"));
  assert(app.includes("同步待完成"));
  assert(app.includes("已登入・同步中"));
  assert(app.includes("已登入・同步待完成"));
  assert(sw.includes("cy-news-v239"), "Service Worker cache must advance for the current app shell");
  assert(app.includes('register("sw.js?v=82")'), "App must register the current Service Worker script");
  assert(app.includes("if (!auth.isConfigured())"));
  assert.equal(Auth.createController({ config: {} }).isConfigured(), false);
  assert(app.includes("signUpWithPassword"));
  assert(app.includes("signInWithIdentifier"));
  assert(index.includes('id="passwordAuthUsername"'));
  assert(index.includes('id="passwordAuthUsernameField"'));
  assert(index.includes('id="passwordAuthPasswordField" hidden'));
  assert(index.includes('id="passwordAuthChangeIdentifier"'));
  assert(index.includes('沒有帳號？'));
  assert(app.includes('setPasswordSignInStep("password")'));
  assert(index.includes("Email 或帳號名稱"));
  assert(index.includes('id="viewAdmin"'));
  assert(index.includes('id="tabAdmin"'));
  assert(app.includes("getAdminAccounts"));
  assert(app.includes("updateAccountAccess"));
  assert(app.includes("setAdminRole"));
  assert(app.includes("requestAccountAccess"));
  assert(app.includes("getAccountAccess"));
  assert(app.includes("等待管理員核准後才能使用個人功能"));
  assert(index.includes('id="publicAccountEntry"'));
  assert(index.includes('id="functionDock"'));
  assert(index.includes('id="functionDock" class="function-dock"'));
  assert(/<section id="viewHome" class="home-view" aria-labelledby="homeTitle">/.test(index), "2026-12-23: 今天 is the first screen for everyone");
  assert(index.includes('id="publicAccessStatus"'));
  assert(index.includes('id="passwordAuthEmailField" hidden'));
  assert(!index.includes('id="passwordAuthNickname"'));
  assert(/<section id="viewLatest"[^>]* hidden/.test(index));
  assert(index.includes('id="passwordResetRequest"'));
  assert(index.includes('id="passwordRecoveryDialog"'));
  assert(app.includes('switchTab("home")'));
  assert(app.includes('tab: "home"'));
  assert(app.includes("function hasSignedInAccount()"));
  assert(app.includes('tab === "assistant" && capabilities.has("assistant")'));
  assert(app.includes('tab === "timetable" && capabilities.has("timetable")'));
  assert(app.includes('tab === "calendar" && capabilities.has("calendar")'));
  assert(app.includes("setPasswordAuthMode"));
  assert(app.includes("resetPasswordForEmail"));
  assert(app.includes("這個網址尚未開放寄送重設信"));
  assert(app.includes("請輸入有效的救援 Email"));
  assert(css.includes(".nickname-sheet label[hidden] { display: none !important; }"));
  assert(app.includes("updatePassword"));
  assert(!app.includes("passwordAuthPassword.value = password"));
  console.log("OAuth and password account auth tests passed");
}).catch(error => {
  console.error(error);
  process.exitCode = 1;
});
