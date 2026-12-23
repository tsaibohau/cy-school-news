/* 外觀：深淺色和大字，只存在這台裝置。index.html 開頭的小程式在畫面出來前就套用，不會先閃一下。
   顏色定義在 style.css（淺色）和 themes.css（深色）。
   以前有五種風格：夜讀 → 深色；清新白、嘉中藍 → 淺色；大字清晰 → 淺色加大字；經典紙本 → 跟著手機。 */
(function (root) {
  "use strict";
  var KEY = "cyNews.theme.v1", BIG_KEY = "cyNews.big.v1";
  var THEMES = [
    { id: "auto", name: "跟著手機" },
    { id: "light", name: "淺色" },
    { id: "dark", name: "深色" }
  ];
  var FORMER = { ink: "dark", fresh: "light", campus: "light", contrast: "light" };
  var BAR = { light: "#174A7C", dark: "#123557" };
  function get(key) { try { return root.localStorage.getItem(key); } catch (_) { return null; } }
  function put(key, value) { try { if (value === null) root.localStorage.removeItem(key); else root.localStorage.setItem(key, value); } catch (_) { /* 無痕模式：只有這次有效 */ } }
  function find(id) { id = FORMER[id] || id; for (var i = 0; i < THEMES.length; i++) if (THEMES[i].id === id) return THEMES[i]; return THEMES[0]; }
  function current() { return find(String(get(KEY) || "auto")).id; }
  function bigText() { var saved = get(BIG_KEY); return saved === null ? get(KEY) === "contrast" : saved === "1"; }
  function apply(id, big) {
    var theme = find(id), doc = root.document && root.document.documentElement;
    if (!doc) return theme.id;
    if (theme.id === "auto") doc.removeAttribute("data-theme"); else doc.setAttribute("data-theme", theme.id);
    if (big) doc.setAttribute("data-size", "big"); else doc.removeAttribute("data-size");
    var meta = root.document.querySelector('meta[name="theme-color"]');
    var dark = theme.id === "dark" || theme.id === "auto" && !!(root.matchMedia && root.matchMedia("(prefers-color-scheme: dark)").matches);
    if (meta) meta.setAttribute("content", dark ? BAR.dark : BAR.light);
    return theme.id;
  }
  function choose(id) {
    var big = bigText(), chosen = apply(id, big);
    put(BIG_KEY, big ? "1" : "0");
    put(KEY, chosen === "auto" ? null : chosen);
    render();
    return chosen;
  }
  function setBig(on) {
    put(BIG_KEY, on ? "1" : "0");
    apply(current(), !!on);
    render();
  }
  function render() {
    var box = root.document && root.document.getElementById("themePicker"), big = root.document && root.document.getElementById("bigText");
    if (big) big.checked = bigText();
    if (!box) return;
    var now = current();
    /* 已經畫過就只換選中的那個，鍵盤焦點留在剛按的按鈕上 */
    if (box.children.length === THEMES.length) {
      Array.prototype.forEach.call(box.children, function (button) { button.setAttribute("aria-checked", String(button.getAttribute("data-theme-id") === now)); });
      return;
    }
    box.innerHTML = THEMES.map(function (theme) {
      return '<button type="button" role="radio" aria-checked="' + (theme.id === now) + '" data-theme-id="' + theme.id + '">' + theme.name + '</button>';
    }).join("");
  }
  function init() {
    apply(current(), bigText());
    render();
    var box = root.document.getElementById("themePicker"), big = root.document.getElementById("bigText");
    if (box) box.addEventListener("click", function (event) {
      var button = event.target.closest && event.target.closest("[data-theme-id]");
      if (button) choose(button.getAttribute("data-theme-id"));
    });
    if (big) big.addEventListener("change", function () { setBig(big.checked); });
  }
  var api = { THEMES: THEMES, current: current, apply: apply, choose: choose, bigText: bigText, setBig: setBig, render: render };
  if (typeof module !== "undefined" && module.exports) module.exports = api;
  root.CyNewsTheme = api;
  if (root.document) {
    if (root.document.readyState === "loading") root.document.addEventListener("DOMContentLoaded", init); else init();
  }
})(typeof window !== "undefined" ? window : globalThis);
