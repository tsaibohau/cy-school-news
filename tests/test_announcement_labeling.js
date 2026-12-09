/* 公告分類標記：出題邏輯、只有主要管理員、資料庫契約。標題全部是虛構的。 */
const assert = require("assert");
const fs = require("fs");
const path = require("path");

const repo = path.join(__dirname, "..");
const L = require("../docs/announcement-labeling.js");

// 13 類與規則分類器一致
const scorer = fs.readFileSync(path.join(repo, "scraper", "category_scorer.py"), "utf8");
assert.strictEqual(L.IDS.length, 13);
// 訓練資料目標：2026-12-09 依使用者要求由 2,000 降為 600（另有原本 594 則人工標記）
assert.strictEqual(L.TRAIN_TARGET, 600);
L.IDS.forEach((id) => assert.ok(id === "一般" || scorer.includes('"' + id + '"') || id === "教職員", "scorer knows " + id));

// 雜湊固定、盲測集約 1/33，凍結日以後的公告不進盲測集
assert.strictEqual(L.fnv1a("abc"), L.fnv1a("abc"));
const fake = Array.from({ length: 6600 }, (_, i) => ({ id: "cysh-" + (100000 + i), title: "虛構公告 " + i, date: "2026-10-01", category: i % 7 ? "研習活動" : "一般" }));
const blind = fake.filter(L.isBlind).length;
assert.ok(blind > 150 && blind < 260, "about 1/33 are blind: " + blind);
assert.strictEqual(L.isBlind({ id: fake.find(L.isBlind).id, title: "x", date: "2026-12-09" }), false, "after the freeze date nothing is blind");
assert.strictEqual(L.isBlind({ id: "bad id", title: "x", date: "2026-10-01" }), false);

// 出題：盲測集與訓練資料不重疊；訓練資料先出規則看不出來的（一般）；已標的不再出
const train = L.queue(fake, [], "train");
const blindQ = L.queue(fake, [], "blind");
assert.strictEqual(train.length + blindQ.length, fake.length);
assert.ok(!train.some(L.isBlind) && blindQ.every(L.isBlind));
assert.strictEqual(train[0].category, "一般", "unsure items first");
assert.ok(!L.queue(fake, new Set([train[0].id]), "train").some((it) => it.id === train[0].id), "labelled items leave the queue");
assert.deepStrictEqual(L.queue(fake, [], "train").map((x) => x.id), train.map((x) => x.id), "order is stable");

// 合併公告與歷史公告：依編號去重、去掉沒標題的
assert.strictEqual(L.catalog([[{ id: "cysh-1", title: "a" }, { id: "cysh-2", title: "" }], [{ id: "cysh-1", title: "b" }, { id: "xxsh-3", title: "c" }]]).length, 2);

// 存檔內容：只帶分類需要的欄位；分類與編號要驗證
const rec = L.record({ id: "cysh-123", school: "cysh", title: " 虛構比賽 ", source_category: "教務處", date: "2026-11-02T00:00:00", category: "研習活動", url: "https://example.test/x" }, "競賽", "blind");
assert.deepStrictEqual(Object.keys(rec).sort(), ["p_announcement_id", "p_label", "p_label_set", "p_office", "p_published_on", "p_rule_category", "p_school", "p_title"]);
assert.strictEqual(rec.p_title, "虛構比賽");
assert.strictEqual(rec.p_published_on, "2026-11-02");
assert.strictEqual(rec.p_label_set, "blind");
assert.throws(() => L.record({ id: "cysh-1", title: "x" }, "不存在", "train"));
assert.throws(() => L.record({ id: "../x", title: "x" }, "競賽", "train"));

// 一致率與統計
const labels = [
  { announcement_id: "cysh-1", labeler: "a", label: "競賽", label_set: "blind", updated_at: "2026-12-08T01:00:00Z" },
  { announcement_id: "cysh-1", labeler: "b", label: "競賽", label_set: "blind", updated_at: "2026-12-08T01:00:00Z" },
  { announcement_id: "cysh-2", labeler: "a", label: "升學", label_set: "train", updated_at: "2026-12-07T01:00:00Z" },
  { announcement_id: "cysh-2", labeler: "b", label: "選課", label_set: "train", updated_at: "2026-12-07T01:00:00Z" },
];
assert.deepStrictEqual(L.agreement(labels), { overlap: 2, agree: 1, rate: 0.5 });
const s = L.stats(fake, labels, "a", "2026-12-08");
assert.strictEqual(s.blindDone, 1); assert.strictEqual(s.trainDone, 1); assert.strictEqual(s.today, 1);
const file = L.exportFile(labels, "2026-12-08T00:00:00Z");
assert.strictEqual(file.format, "cy-news-classification-labels");
assert.strictEqual(file.labels.length, 4);

// 頁面：只給主要管理員、不顯示規則猜測、不用 innerHTML 放資料
const ui = fs.readFileSync(path.join(repo, "docs", "admin-labeling-ui.js"), "utf8");
assert.match(ui, /access\.admin_role === "owner"/, "owner only");
assert.match(ui, /panel\.hidden = !owner/);
assert.match(ui, /owner_save_announcement_label/);
assert.match(ui, /owner_list_announcement_labels/);
assert.match(ui, /owner_delete_announcement_label/);
assert.match(ui, /CyNewsRestricted/, "all schools for the owner come from the private data");
assert.doesNotMatch(ui, /rule_category\)?\s*;?\s*node\("labelItemTitle"\)/);
assert.doesNotMatch(ui, /item\.category/, "the rule's guess is never shown");
assert.doesNotMatch(ui, /innerHTML\s*=\s*(?=[^\s'"])/, "no data in innerHTML");
const index = fs.readFileSync(path.join(repo, "docs", "index.html"), "utf8");
assert.match(index, /<script src="announcement-labeling\.js\?v=4" defer><\/script>\n<script src="admin-labeling-ui\.js\?v=3" defer><\/script>/);
const sw = fs.readFileSync(path.join(repo, "docs", "sw.js"), "utf8");
assert.match(sw, /"\.\/announcement-labeling\.js\?v=4", "\.\/admin-labeling-ui\.js\?v=3"/);

// 資料庫：private 表、RLS、三個函式只給 owner；anon 沒有執行權
const sql = fs.readFileSync(path.join(repo, "supabase", "migrations", "20261208100000_announcement_training_labels.sql"), "utf8");
assert.match(sql, /create table if not exists private\.announcement_training_label/);
assert.match(sql, /enable row level security/);
assert.match(sql, /revoke all on table private\.announcement_training_label from public, anon, authenticated/);
assert.strictEqual((sql.match(/not public\.is_app_owner\(\)/g) || []).length, 3, "every function checks owner");
assert.strictEqual((sql.match(/security definer/g) || []).length, 3);
assert.strictEqual((sql.match(/from public, anon;/g) || []).length, 3);
assert.doesNotMatch(sql, /to anon/);
L.IDS.forEach((id) => assert.ok(sql.includes("'" + id + "'"), "migration allows " + id));
const pgtap = fs.readFileSync(path.join(repo, ".github", "workflows", "rls-local.yml"), "utf8");
assert.match(pgtap, /announcement_training_label\.test\.sql/);

console.log("✓ 公告分類標記");

// Qwen 確認：讀猜測檔、只出盲測集以外且 Qwen 猜過的、意見和規則不同的先出、存檔帶 Qwen 的猜測（盲測集不帶）
{
  const sample = fake.slice(0, 400);
  const nonBlind = sample.filter((it) => !L.isBlind(it));
  const blindOne = sample.find(L.isBlind);
  const doc = { schema_version: 1, model: "qwen3-4b-q4km", prompt_version: "91423427a209", items: [
    { id: nonBlind[0].id, category: nonBlind[0].category },            // 和規則一樣
    { id: nonBlind[1].id, category: "競賽" },                            // 和規則不同
    { id: nonBlind[2].id, category: "天氣" },                            // 不在 13 類 → 忽略
    { id: "../x", category: "競賽" },                                    // 編號不對 → 忽略
    blindOne ? { id: blindOne.id, category: "競賽" } : null,            // 盲測集 → 不出題
  ] };
  const g = L.guesses(doc);
  assert.strictEqual(g.size, blindOne ? 3 : 2);
  assert.deepStrictEqual(g.get(nonBlind[1].id), { label: "競賽", version: "qwen3-4b-q4km:91423427a209" });
  assert.strictEqual(L.guesses(Object.assign({}, doc, { rules: "h1" })).get(nonBlind[1].id).version, "qwen3-4b-q4km:91423427a209.h1");
  assert.strictEqual(L.guesses(Object.assign({}, doc, { rules: "bad rules!" })).size, 0, "odd version strings are refused");
  assert.strictEqual(L.guesses(null).size, 0);
  assert.strictEqual(L.guesses({ schema_version: 2, items: doc.items }).size, 0, "unknown format is ignored");
  const q = L.queue(sample, [], "qwen", g);
  assert.deepStrictEqual(q.map((it) => it.id), [nonBlind[1].id, nonBlind[0].id], "disagreements first, never blind");
  assert.deepStrictEqual(L.queue(sample, [nonBlind[1].id], "qwen", g).map((it) => it.id), [nonBlind[0].id]);
  assert.deepStrictEqual(L.queue(sample, [], "qwen"), [], "no guesses, no questions");

  const yes = L.record(nonBlind[1], "競賽", "qwen", g.get(nonBlind[1].id));
  assert.strictEqual(yes.p_label_set, "train");
  assert.strictEqual(yes.p_model_label, "競賽");
  assert.strictEqual(yes.p_model_version, "qwen3-4b-q4km:91423427a209");
  const no = L.record(nonBlind[1], "榮譽榜", "qwen", g.get(nonBlind[1].id));
  assert.strictEqual(no.p_label, "榮譽榜"); assert.strictEqual(no.p_model_label, "競賽");
  const plain = L.record(nonBlind[1], "競賽", "blind", g.get(nonBlind[1].id));
  assert.ok(!("p_model_label" in plain) && !("p_model_version" in plain), "blind labels never carry a guess");
  assert.ok(!("p_model_label" in L.record(nonBlind[1], "競賽", "train")), "old modes keep the old 8-argument call");

  const rows = [
    { announcement_id: "cysh-1", labeler: "a", label: "競賽", label_set: "train", model_label: "競賽", updated_at: "2026-12-09T01:00:00Z" },
    { announcement_id: "cysh-2", labeler: "a", label: "榮譽榜", label_set: "train", model_label: "競賽", updated_at: "2026-12-09T01:00:00Z" },
    { announcement_id: "cysh-3", labeler: "a", label: "升學", label_set: "train", updated_at: "2026-12-09T01:00:00Z" },
  ];
  const st = L.stats([], rows, "a", "2026-12-09");
  assert.strictEqual(st.qwenChecked, 2); assert.strictEqual(st.qwenRight, 1);
  assert.strictEqual(L.exportFile(rows, "x").labels[1].model_label, "競賽");
  assert.strictEqual(L.exportFile(rows, "x").labels[2].model_label, null);

  // 頁面：Qwen 模式有對／不對；猜測從私有儲存讀；不對才出分類按鈕
  assert.match(ui, /qwen\/annotations\.json\.gz/);
  assert.match(ui, /fetchBlob\(QWEN_OBJECT/);
  assert.match(ui, /id="labelYes"[^>]*>對</);
  assert.match(ui, /id="labelNo"[^>]*>不對</);
  assert.match(ui, /grid\.hidden = !!guess && !picking/);
  assert.match(ui, /guess = mode === "qwen" \?/, "guesses only appear in Qwen mode");

  // 資料庫：多兩欄、盲測集不能帶猜測、舊的八參數版本刪掉（避免同名函式）、權限不變
  const sql2 = fs.readFileSync(path.join(repo, "supabase", "migrations", "20261209150000_training_label_model_guess.sql"), "utf8");
  assert.match(sql2, /add column if not exists model_label text/);
  assert.match(sql2, /training_label_blind_without_model check \(\s*label_set <> 'blind' or \(model_label is null and model_version is null\)\)/);
  assert.match(sql2, /drop function if exists public\.owner_save_announcement_label\(text, text, text, text, text, text, date, text\);/);
  assert.strictEqual((sql2.match(/not public\.is_app_owner\(\)/g) || []).length, 2);
  assert.strictEqual((sql2.match(/security definer/g) || []).length, 2);
  assert.strictEqual((sql2.match(/from public, anon;/g) || []).length, 2);
  assert.doesNotMatch(sql2, /to anon/);
  L.IDS.forEach((id) => assert.ok(sql2.includes("'" + id + "'"), "model guess allows " + id));
  assert.match(pgtap, /announcement_training_label_model\.test\.sql/);
}
console.log("✓ Qwen 確認模式");


// 「今天標了幾則」用本地日期：台灣早上 7 點（UTC 前一天 23:00）存的標記算今天
{
  const { execFileSync } = require("child_process");
  const out = execFileSync(process.execPath, ["-e", `
    const L = require(${JSON.stringify(path.join(repo, "docs", "announcement-labeling.js"))});
    const s = L.stats([], [{ announcement_id: "cysh-9", labeler: "a", label: "競賽", label_set: "train", updated_at: "2026-12-08T23:00:00Z" }], "a", "2026-12-09");
    process.stdout.write(String(s.today));`], { env: Object.assign({}, process.env, { TZ: "Asia/Taipei" }) }).toString();
  assert.strictEqual(out, "1", "UTC 前一天晚上存的標記，在台灣是今天");
}
console.log("✓ 今天的標記數用本地日期");
