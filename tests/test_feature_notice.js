"use strict";
/* 功能關閉說明：主要管理員關掉問校務時寫的一句話，訪客和一般使用者看得到；
   還沒登入完、帳號審核中、管理員本人，或問校務開著時都不顯示。 */
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

const docs = path.join(__dirname, "..", "docs");
const read = (name) => fs.readFileSync(path.join(docs, name), "utf8");

function makeNode() { return { hidden: true, textContent: "" }; }

function load(options) {
  const banner = makeNode();
  const calls = [];
  const document = {
    readyState: "loading",
    addEventListener() {},
    getElementById(id) { return id === "featureNotice" ? banner : null; },
    querySelector() { return null; },
    querySelectorAll() { return []; },
  };
  const client = { rpc(name) {
    calls.push(name);
    if (name === "current_public_capabilities") return Promise.resolve({ data: [{ capability: "assistant", enabled: options.publicAssistant }] });
    if (name === "current_account_capabilities") return Promise.resolve({ data: [{ capability: "assistant", enabled: options.memberAssistant }] });
    if (name === "current_feature_notices") {
      if (options.noticeError) return Promise.resolve({ error: { code: "PGRST202", message: "function not found" } });
      return Promise.resolve({ data: options.notices || [] });
    }
    throw new Error("Unexpected RPC: " + name);
  } };
  const root = { document, setTimeout: (fn) => fn(), Promise, Object };
  root.window = root;
  root.CyNewsAccountAuth = { createController() { return {
    getClient: () => Promise.resolve(client),
    getAccountAccess: () => Promise.resolve(options.access || { status: "approved", admin_role: "none" }),
  }; } };
  vm.runInNewContext(read("capability-layer.js"), root);
  return { root, banner, calls, controller: root.CyNewsAccountAuth.createController() };
}
const settle = () => new Promise((resolve) => setImmediate(resolve));
const NOTICE = [{ capability: "assistant", message: "  問校務維護中，\n預計週五恢復。 " }];

(async () => {
  // 訪客：PUBLIC 問校務關閉 → 顯示說明（換行與多餘空白收成一行）
  let t = load({ publicAssistant: false, notices: NOTICE });
  await t.controller.getPublicCapabilities(); await settle();
  assert.equal(t.banner.hidden, false, "visitor sees the notice when PUBLIC 問校務 is off");
  assert.equal(t.banner.textContent, "問校務暫時關閉：問校務維護中， 預計週五恢復。");

  // 訪客：問校務開著 → 不讀說明、不顯示
  t = load({ publicAssistant: true, notices: NOTICE });
  await t.controller.getPublicCapabilities(); await settle();
  assert.equal(t.banner.hidden, true, "no notice while 問校務 is open");
  assert.ok(!t.calls.includes("current_feature_notices"), "notices are not read when nothing is closed");

  // 沒寫說明 → 不顯示空白橫幅
  t = load({ publicAssistant: false, notices: [] });
  await t.controller.getPublicCapabilities(); await settle();
  assert.equal(t.banner.hidden, true, "empty notice shows nothing");

  // 資料庫還沒套用 migration → 不出錯、不顯示
  t = load({ publicAssistant: false, noticeError: true });
  await t.controller.getPublicCapabilities(); await settle();
  assert.equal(t.banner.hidden, true, "missing RPC is harmless");

  // 一般使用者：問校務被「一般使用者功能」關掉 → 顯示
  t = load({ memberAssistant: false, notices: NOTICE });
  t.root.CyNewsCapabilities.setAuthenticated(true);
  await t.controller.getAccountAccess(); await settle();
  assert.equal(t.banner.hidden, false, "approved member sees the notice when member 問校務 is off");

  // 一般使用者：問校務開著 → 不顯示
  t = load({ memberAssistant: true, notices: NOTICE });
  t.root.CyNewsCapabilities.setAuthenticated(true);
  await t.controller.getAccountAccess(); await settle();
  assert.equal(t.banner.hidden, true, "member with 問校務 sees no notice");

  // 審核中的帳號：用不到是因為還沒核准，不是管理員關的 → 不顯示
  t = load({ memberAssistant: false, notices: NOTICE, access: { status: "pending", admin_role: "none" } });
  t.root.CyNewsCapabilities.setAuthenticated(true);
  await t.controller.getAccountAccess(); await t.controller.getFeatureNotices(); await settle();
  assert.equal(t.banner.hidden, true, "pending account is not told the feature was closed");

  // 登出 → 回到訪客的判斷
  t = load({ memberAssistant: false, publicAssistant: true, notices: NOTICE });
  t.root.CyNewsCapabilities.setAuthenticated(true);
  await t.controller.getAccountAccess(); await settle();
  assert.equal(t.banner.hidden, false);
  t.root.CyNewsCapabilities.setAuthenticated(false);
  await t.controller.getPublicCapabilities(); await settle();
  assert.equal(t.banner.hidden, true, "signed-out visitor with PUBLIC 問校務 open sees no notice");

  // 管理員寫的字只用 textContent / value 放進畫面，不經過 innerHTML
  const layer = read("capability-layer.js");
  assert.match(layer, /node\.textContent = text/);
  assert.match(layer, /\.value = notices\[key\] \|\| ""/);
  const code = layer.replace(/\/\*[\s\S]*?\*\//g, "");
  assert.doesNotMatch(code, /innerHTML[^;]*notices\[/, "notice text never goes through innerHTML");
  assert.match(layer, /owner_set_feature_notice/);

  const html = read("index.html");
  assert.match(html, /<p id="featureNotice" class="feature-notice" role="status" hidden><\/p>/);

  const sql = fs.readFileSync(path.join(__dirname, "..", "supabase", "migrations", "20261209120000_feature_closed_notices.sql"), "utf8");
  assert.match(sql, /grant execute on function public\.current_feature_notices\(\) to anon, authenticated/);
  assert.match(sql, /revoke all on function public\.owner_set_feature_notice\(text, text\) from public, anon/);
  assert.match(sql, /not public\.is_app_owner\(\)/);
  assert.match(sql, /revoke all on table public\.feature_notices from public, anon, authenticated/);
  const ci = fs.readFileSync(path.join(__dirname, "..", ".github", "workflows", "rls-local.yml"), "utf8");
  assert.match(ci, /supabase\/tests\/database\/feature_notice\.test\.sql/, "pgTAP matrix runs in CI");
  console.log("FEATURE_NOTICE_PASS");
})().catch((error) => { console.error(error); process.exitCode = 1; });
