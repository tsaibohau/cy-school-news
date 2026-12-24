/* Public production configuration. Never put service_role, passwords, or tokens here. */
window.CYNEWS_ACCOUNT_CONFIG = {
  supabaseUrl: "https://oppdhtnepjagdwovndra.supabase.co",
  supabaseAnonKey: "sb_publishable_Pgq4FNPvMwnKCWdm4rSWnw_BL9r1CHt",
  /* Public VAPID key only. The matching private key is a server secret. */
  /* 關鍵字推播的總開關：空的就完全不出現、也不寄。填上去之前要先照 docs/keyword-push.md 的步驟做完。 */
  vapidPublicKey: "",
  /* 行事曆的日期提醒是另一個功能，後台排程還沒啟用；啟用前保持 false，畫面就不會出現。 */
  reminderPush: false,
  productionRedirectUrl: "https://tsaibohau.github.io/cy-school-news/",
  localhostRedirectUrl: "http://127.0.0.1:8266/",
  stagingRedirectUrl: "",
  callbackRedirects: {},
  allowedRedirectUrls: [
    "https://tsaibohau.github.io/cy-school-news/",
  ],
  /* Keep true until owner_auth_cutover_readiness() is true in Production and
     Google Provider shutdown is separately authorized. */
  googleLoginUiEnabled: true,
};
/* Capability layer must load before account-auth.js so the auth controller is capability-aware. */
if (typeof document !== "undefined" && document.readyState === "loading") {
  document.write('<script src="capability-layer.js?v=15"></' + 'script>');
}
