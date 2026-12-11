/* 外觀風格：設定頁的選擇器。選好的風格存在這台裝置（localStorage），index.html 開頭的小程式
   在畫面出來前就套用，不會先閃一下預設樣式。顏色定義在 themes.css。 */
(function (root) {
  "use strict";
  var KEY = "cyNews.theme.v1";
  var THEMES = [
    { id: "auto", name: "經典紙本", note: "預設，跟著手機深淺色", color: "#F3ECDD", swatch: ["#F3ECDD", "#B5372A", "#1D6B64"] },
    { id: "ink", name: "夜讀", note: "深色，晚上看不刺眼", color: "#1A1714", swatch: ["#1A1714", "#E2735F", "#7FCDBF"] },
    { id: "fresh", name: "清新白", note: "白底、無襯線字", color: "#F6F7F9", swatch: ["#FFFFFF", "#C23B2E", "#0E7385"] },
    { id: "campus", name: "嘉中藍", note: "藍白校色", color: "#EEF2F7", swatch: ["#EEF2F7", "#1F4E79", "#1D6A86"] },
    { id: "contrast", name: "大字清晰", note: "字放大、高對比", color: "#FFFFFF", swatch: ["#FFFFFF", "#000000", "#A3001B"] }
  ];
  function find(id) { for (var i = 0; i < THEMES.length; i++) if (THEMES[i].id === id) return THEMES[i]; return THEMES[0]; }
  function current() {
    try { return find(String(root.localStorage.getItem(KEY) || "auto")).id; } catch (_) { return "auto"; }
  }
  function apply(id) {
    var theme = find(id), doc = root.document && root.document.documentElement;
    if (!doc) return theme.id;
    if (theme.id === "auto") doc.removeAttribute("data-theme"); else doc.setAttribute("data-theme", theme.id);
    var meta = root.document.querySelector('meta[name="theme-color"]');
    /* 預設風格的頂欄顏色交回給手機深淺色（style.css 的配色）。 */
    if (meta) meta.setAttribute("content", theme.id === "auto" && root.matchMedia && root.matchMedia("(prefers-color-scheme: dark)").matches ? "#1A1714" : theme.color);
    return theme.id;
  }
  function choose(id) {
    var chosen = apply(id);
    try { if (chosen === "auto") root.localStorage.removeItem(KEY); else root.localStorage.setItem(KEY, chosen); } catch (_) { /* private mode: this visit only */ }
    render();
    return chosen;
  }
  function esc(text) { return String(text).replace(/[&<>"]/g, function (c) { return { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]; }); }
  function render() {
    var box = root.document && root.document.getElementById("themePicker");
    if (!box) return;
    var now = current();
    /* Already drawn: only move the check, so keyboard focus stays on the button just pressed. */
    if (box.children.length === THEMES.length) {
      Array.prototype.forEach.call(box.children, function (button) { button.setAttribute("aria-checked", String(button.getAttribute("data-theme-id") === now)); });
      return;
    }
    box.innerHTML = THEMES.map(function (theme) {
      return '<button type="button" class="theme-option" role="radio" aria-checked="' + (theme.id === now) + '" data-theme-id="' + theme.id + '">' +
        '<span class="theme-swatch" aria-hidden="true">' + theme.swatch.map(function (c) { return '<i style="background:' + c + '"></i>'; }).join("") + '</span>' +
        '<strong>' + esc(theme.name) + '</strong><small>' + esc(theme.note) + '</small></button>';
    }).join("");
  }
  function init() {
    apply(current());
    render();
    var box = root.document.getElementById("themePicker");
    if (box) box.addEventListener("click", function (event) {
      var button = event.target.closest && event.target.closest("[data-theme-id]");
      if (button) choose(button.getAttribute("data-theme-id"));
    });
  }
  var api = { THEMES: THEMES, current: current, apply: apply, choose: choose, render: render };
  if (typeof module !== "undefined" && module.exports) module.exports = api;
  root.CyNewsTheme = api;
  if (root.document) {
    if (root.document.readyState === "loading") root.document.addEventListener("DOMContentLoaded", init); else init();
  }
})(typeof window !== "undefined" ? window : globalThis);
