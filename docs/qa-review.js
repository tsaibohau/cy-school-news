/* 問校務人工抽檢的純邏輯：每輪狀態、連續通過幾輪、錯誤訊息。畫面在 admin-qa-review-ui.js。
   規則（PROJECT_LEDGER.md 2026-12-16「問校務 85% 計畫」）：每輪從 holdout 抽 20 題，至少 14 題答對（70%，2026-12-18 由 17 題下修）算通過；
   連續 3 輪通過才過關。還沒審完的輪次不算通過也不算失敗，不會打斷連續紀錄。 */
(function (root, factory) {
  var api = factory();
  if (typeof module === "object" && module.exports) module.exports = api;
  else root.CyNewsQaReview = api;
})(typeof self !== "undefined" ? self : this, function () {
  "use strict";
  var PASS_RATE = 0.70, REQUIRED_STREAK = 3;

  function num(v) { var x = Number(v); return isFinite(x) && x > 0 ? Math.floor(x) : 0; }

  /* 一輪至少要幾題答對：20 題 → 14 題。 */
  function passMark(total) { var n = num(total); return n ? Math.ceil(n * PASS_RATE - 1e-9) : 0; }

  /* 一輪的狀態：empty（沒有題目）、open（還沒審完）、pass、fail。 */
  function roundState(r) {
    var total = num(r && r.total), reviewed = num(r && r.reviewed), correct = num(r && r.correct);
    if (!total) return "empty";
    if (reviewed < total) return "open";
    return correct >= passMark(total) ? "pass" : "fail";
  }

  function byTime(a, b) {
    var ta = String(a.created_at || ""), tb = String(b.created_at || "");
    return ta < tb ? -1 : ta > tb ? 1 : num(a.id) - num(b.id);
  }
  function shape(r, i, calibration) {
    var total = num(r.total);
    var state = roundState(r);
    if (calibration && (state === "pass" || state === "fail")) state = "done";
    return {
      id: r.id, no: i + 1, kind: calibration ? "calibration" : "gate", seed: r.seed, engine_version: r.engine_version || "", draw_method: r.draw_method || "",
      note: r.note || "", created_at: r.created_at || "", total: total, reviewed: num(r.reviewed), correct: num(r.correct),
      pass_mark: calibration ? 0 : passMark(total), state: state
    };
  }

  /* rounds：qa_review_list_rounds 的結果（任何順序）。回傳由舊到新的過關輪次（加上第幾輪、狀態），
     以及從最新一輪往回數、連續通過幾輪（審完的才算；遇到失敗就停）。
     校準輪（kind = calibration，從 dev 抽，用來比對代理評分和人工評分）另外列在 calibration，不計入過關。 */
  function summarize(rounds) {
    var all = (Array.isArray(rounds) ? rounds : []).filter(Boolean).slice().sort(byTime);
    var list = all.filter(function (r) { return r.kind !== "calibration"; }).map(function (r, i) { return shape(r, i, false); });
    var calibration = all.filter(function (r) { return r.kind === "calibration"; }).map(function (r, i) { return shape(r, i, true); });
    var streak = 0;
    for (var i = list.length - 1; i >= 0; i--) {
      var s = list[i].state;
      if (s === "open" || s === "empty") continue;
      if (s === "pass") streak++; else break;
    }
    return { rounds: list, calibration: calibration, streak: streak, required: REQUIRED_STREAK, cleared: streak >= REQUIRED_STREAK };
  }

  /* 給畫面用的輪次名稱。 */
  function roundName(r) { return (r && r.kind === "calibration" ? "校準第 " : "第 ") + (r ? r.no : "") + " 輪"; }

  function stateLabel(state) {
    return { empty: "沒有題目", open: "審核中", pass: "通過", fail: "未通過", done: "已審完" }[state] || "";
  }

  /* 出處：字串，或 {title, url}。 */
  function sourceList(sources) {
    return (Array.isArray(sources) ? sources : []).map(function (s) {
      if (typeof s === "string") return { title: s, url: "" };
      if (!s || typeof s !== "object") return null;
      var url = String(s.url || "");
      return { title: String(s.title || s.id || url || ""), url: /^https:\/\//.test(url) ? url : "" };
    }).filter(function (s) { return s && s.title; });
  }

  function friendly(error) {
    var msg = String((error && (error.message || error.code)) || error || "");
    if (/reviewer_only/.test(msg)) return "這個帳號沒有審核權，請主要管理員授予。";
    if (/owner_only/.test(msg)) return "只有主要管理員可以管理審核員。";
    if (/reviewer_must_be_co_admin/.test(msg)) return "審核權只能給有效的聯席管理員。";
    if (/calibration_items_must_be_dev/.test(msg)) return "校準輪只能用 dev 的題目。";
    if (/review_item_not_found/.test(msg)) return "找不到這一題，可能這一輪已被移除；請重新整理。";
    if (/PGRST202|42883|qa_review_|owner_(list|set)_qa_reviewer|is_qa_reviewer|does not exist/.test(msg)) return "資料庫還沒套用審核功能（migration 20261216120000），請先在 Supabase 執行。";
    if (/42501/.test(msg)) return "沒有權限。";
    return "存取失敗，請稍後再試。";
  }

  return { PASS_RATE: PASS_RATE, REQUIRED_STREAK: REQUIRED_STREAK, passMark: passMark, roundState: roundState, summarize: summarize, roundName: roundName,
    stateLabel: stateLabel, sourceList: sourceList, friendly: friendly };
});
