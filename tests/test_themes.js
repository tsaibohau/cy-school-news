const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

/* 外觀風格：每個風格都定義完整的顏色，文字對比夠，設定頁有選擇器，index.html 先套用避免閃爍。 */
const docs = path.join(__dirname, "..", "docs");
const css = fs.readFileSync(path.join(docs, "themes.css"), "utf8");
const base = fs.readFileSync(path.join(docs, "style.css"), "utf8");
const html = fs.readFileSync(path.join(docs, "index.html"), "utf8");
const sw = fs.readFileSync(path.join(docs, "sw.js"), "utf8");
const Theme = require(path.join(docs, "theme-picker.js"));

function block(source, selector) {
  const start = source.indexOf(selector + " {");
  assert.notEqual(start, -1, selector);
  const body = source.slice(start, source.indexOf("\n}", start));
  const vars = {};
  for (const m of body.matchAll(/--([a-z0-9-]+):\s*([^;]+);/g)) vars[m[1]] = m[2].trim();
  return vars;
}
function lum(hex) {
  const h = hex.replace("#", "");
  const c = [0, 2, 4].map((i) => parseInt(h.slice(i, i + 2), 16) / 255).map((v) => (v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4));
  return 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2];
}
function ratio(a, b) { const [x, y] = [lum(a), lum(b)].sort((p, q) => q - p); return (x + 0.05) / (y + 0.05); }

const root = block(base, ":root");
const colorVars = Object.keys(root).filter((k) => /^#[0-9A-Fa-f]{6}$/.test(root[k]));
const ids = Theme.THEMES.map((t) => t.id);
assert.deepEqual(ids, ["auto", "ink", "fresh", "campus", "contrast"]);

for (const id of ids.filter((x) => x !== "auto")) {
  const v = block(css, `html[data-theme="${id}"]`);
  for (const k of colorVars) assert.ok(v[k], `${id} is missing --${k}`);
  for (const [fg, bg, min] of [["ink", "paper", 7], ["ink", "card", 7], ["muted", "card", 4.5], ["muted", "paper", 4.5],
    ["seal", "card", 4.5], ["accent", "card", 4.5], ["sun-ink", "sun-soft", 4.5], ["cysh", "cysh-bg", 4.5], ["cygsh", "cygsh-bg", 4.5],
    ["on-seal", "seal-fill", 4.5], ["ink", "seal-soft", 4.5], ["ink", "accent-soft", 4.5], ["ink", "chip-bg", 4.5]]) {
    const r = ratio(v[fg], v[bg]);
    assert.ok(r >= min, `${id}: --${fg} on --${bg} is ${r.toFixed(2)}:1 (needs ${min})`);
  }
  /* Primary button: light themes put white text on the accent gradient; the dark theme puts --card on it. */
  const onPrimary = id === "ink" ? v.card : "#FFFFFF";
  for (const k of ["accent", "accent-2"]) assert.ok(ratio(onPrimary, v[k]) >= 4.5, `${id}: primary button text on --${k}`);
  assert.ok(html.includes(`${id}: "`), `early script sets the bar colour for ${id}`);
  assert.ok(new RegExp(`\\(\\?:[^)]*\\b${id}\\b`).test(html), `early script accepts ${id}`);
}

/* 大字清晰 must not zoom the whole page (it pushes the phone layout sideways). */
assert.doesNotMatch(css, /zoom\s*:/);
assert.match(html, /<link rel="stylesheet" href="themes\.css\?v=\d+">/);
assert.match(html, /<script src="theme-picker\.js\?v=\d+" defer><\/script>/);
assert.match(html, /id="themePicker"[^>]*role="radiogroup"/);
assert.ok(html.indexOf("cyNews.theme.v1") < html.indexOf("style.css"), "theme applied before the stylesheet paints");
assert.match(sw, /"\.\/themes\.css\?v=\d+"/);
assert.match(sw, /"\.\/theme-picker\.js\?v=\d+"/);

/* Picker logic with a fake page. */
{
  const store = {}; const attrs = {}; let bar = "";
  const fakeDoc = {
    readyState: "complete",
    documentElement: { setAttribute: (k, v) => { attrs[k] = v; }, removeAttribute: (k) => { delete attrs[k]; } },
    querySelector: () => ({ setAttribute: (k, v) => { bar = v; } }),
    getElementById: () => null,
  };
  const win = { document: fakeDoc, localStorage: { getItem: (k) => store[k] ?? null, setItem: (k, v) => { store[k] = v; }, removeItem: (k) => { delete store[k]; } },
    matchMedia: () => ({ matches: false }) };
  const src = fs.readFileSync(path.join(docs, "theme-picker.js"), "utf8");
  new Function("window", "globalThis", "module", src)(win, win, undefined);
  const api = win.CyNewsTheme;
  assert.equal(api.current(), "auto");
  api.choose("campus");
  assert.equal(attrs["data-theme"], "campus"); assert.equal(store["cyNews.theme.v1"], "campus"); assert.equal(bar, "#EEF2F7");
  api.choose("nonsense");
  assert.equal(attrs["data-theme"], undefined, "unknown names fall back to the default"); assert.equal(store["cyNews.theme.v1"], undefined);
}

console.log("PASS: themes are complete, readable, and switchable");
