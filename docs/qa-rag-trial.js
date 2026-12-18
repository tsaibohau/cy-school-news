/* 問校務「AI 試寫版」（管理員試用，測試中）。
   只有管理員看得到：一般答案照常顯示，下面多一張卡片，放 Cloudflare Workers AI 依照查到的學校資料寫的答案，方便並排比較。
   - 危機訊息不送出（照舊走規則層）。
   - 只送「問題」和瀏覽器已經查到的學校資料（資訊條、規定或公告的幾段原文、系統初步答案）；不送帳號、歷史對話或其他個資。
   - 金鑰在 Supabase 邊緣函式 qa-rag，網頁拿不到；每位管理員每天最多 50 次，額度用完或出錯就只留原本的答案。 */
(function (root, factory) {
  var api = factory();
  if (typeof module === "object" && module.exports) module.exports = api;
  if (root) root.CyNewsRagTrial = api;
})(typeof window !== "undefined" ? window : null, function () {
  "use strict";

  var FACT_MIN_SCORE = 0.45, MAX_FACTS = 8, MAX_DOCS = 5, DOC_CHARS = 500, TOTAL_CHARS = 3500;
  var WEEKDAYS = "日一二三四五六";

  function grams(text) {
    var s = String(text || "").replace(/[\s，。、！？；：,.!?;:「」『』（）()【】]/g, ""), out = {};
    for (var i = 0; i + 1 < s.length; i++) out[s.slice(i, i + 2)] = true;
    return out;
  }
  function overlap(q, text) {
    var g = grams(text), n = 0;
    for (var k in q) if (g[k]) n++;
    return n;
  }
  /* 規定、公告的原文：先用會員內文（blocks、附件文字），沒有就用摘要。 */
  function docText(item, record) {
    var parts = [];
    if (record) {
      (record.attachments || []).forEach(function (a) { if (a && a.embedded_text) parts.push(a.embedded_text); });
      (record.blocks || []).forEach(function (b) {
        if (!b) return;
        parts.push(b.text || (b.items || []).join("\n") || (b.rows || []).map(function (r) { return (r || []).join(" "); }).join("\n") || "");
      });
    }
    if (!parts.join("").trim() && item) parts.push(item.summary || "", item.snippet || "");
    return parts.join("\n");
  }
  /* 跟問題最像的兩段（照原文順序），最多 500 字。 */
  function bestPassages(question, title, text) {
    var q = grams(question), paras = String(text || "").split(/\n+/).map(function (p) { return p.replace(title, "").trim(); }).filter(function (p) { return p.length > 1; });
    if (!paras.length) return "";
    var ranked = paras.map(function (p, i) { return { i: i, s: overlap(q, p) }; }).sort(function (a, b) { return b.s - a.s || a.i - b.i; }).slice(0, 2);
    ranked.sort(function (a, b) { return a.i - b.i; });
    return ranked.map(function (r) { return paras[r.i]; }).join("\n").slice(0, DOC_CHARS);
  }

  /* 跟一般學生的校園生活問題無關、卻常被語意檢索撈上來的公告：校外營隊與活動轉知、資安預警、歷屆試題、
     教職員研習與公務宣導、榜單名單、招生簡章。學生的問題本身提到這類事（營隊、比賽、名單、最近、明天…）就不濾。 */
  var NOISE = /漏洞預警|資安|試題|參考答案|解答|公務人員|公務員|研習|增能|工作坊|職缺|轉知|營隊|冬令營|夏令營|講座|徵稿|徵件|招生|簡章|榮獲|賀|榜單|名單|錄取|比賽|競賽|大賽|成果展|畢業展|課程表|選課|【活動】|【宣導】|防貪|出差|加班|政府|教育部|國教署/;
  /* 公告本身的分類（爬蟲給的 category）：這幾類是給教職員、或是校外活動、榮譽與升學消息。 */
  var NOISE_CATEGORY = /^(教職員|研習活動|競賽|榮譽榜|升學|招生編班)$/;
  var ASKS_NOISE = /營|活動|比賽|競賽|講座|研習|招生|甄選|考題|試題|名單|榜|錄取|得獎|課表|課程|選課|宣導|最近|今天|明天|後天|這週|下週|本週|任務|行程|老師|教師|升學|大學|學測|分科|申請入學|繁星|校長|主任|員工|職員/;
  /* 進修部（夜間部）的規定只適用進修部學生；學生沒提到進修部，就不送。 */
  var NIGHT = /進修部/, ASKS_NIGHT = /進修部|夜間部|夜校|夜間/;
  function relevantDoc(question, title, item) {
    if (NIGHT.test(title) && !ASKS_NIGHT.test(question)) return false;
    if ((NOISE.test(title) || NOISE_CATEGORY.test(String(item && item.category || ""))) && !ASKS_NOISE.test(question)) return false;
    return true;
  }
  /* 公告標上日期（「這學期」「最近」才分得出新舊）；手冊章節與學校網頁不標。 */
  function labelTitle(title, item) {
    var date = item && item.kind !== "school_handbook" && item.kind !== "school_info" && /^\d{4}-\d{2}-\d{2}$/.test(String(item.date || "")) ? item.date : "";
    return date ? title + "（" + date + " 公告）" : title;
  }

  /* ctx = { facts: [{text, score}], docIds: [語意排序的文件 id], candidateIds: [關鍵字引擎的文件 id], items: {id: item}, details: {id: record}, engine: 主引擎的答案 } */
  function buildMaterials(question, ctx) {
    ctx = ctx || {};
    var out = [], total = 0;
    var facts = (ctx.facts || []).filter(function (f) { return f && f.text && Number(f.score) > FACT_MIN_SCORE; }).slice(0, MAX_FACTS);
    if (facts.length) out.push({ title: "資訊條", text: facts.map(function (f) { return "- " + f.text; }).join("\n") });
    var seen = {};
    function take(list, limit) {
      var n = 0;
      (list || []).forEach(function (id) {
        id = String(id || "");
        if (n >= limit || !id || seen[id]) return;
        var item = ctx.items && ctx.items[id], record = ctx.details && ctx.details[id];
        var title = String(item && item.title || record && record.title || "").trim();
        if (!title || !relevantDoc(question, title, item)) return;
        var text = bestPassages(question, title, docText(item, record));
        if (!text) return;
        seen[id] = true; n++;
        out.push({ title: labelTitle(title, item), text: text });
      });
    }
    take(ctx.docIds, MAX_DOCS);
    take(ctx.candidateIds, 3);
    for (var i = 0; i < out.length; i++) {
      total += out[i].text.length;
      if (total > TOTAL_CHARS && i > 0) { out.length = i; break; }
    }
    var engine = ctx.engine;
    var reply = engine && engine.reply;
    var answer = engine && engine.mode !== "chat" && String(reply && (reply.text || "") + ((reply.bullets || []).length ? "\n" + reply.bullets.join("\n") : "") || engine.summary || "").trim();
    if (answer) {
      var src = (engine.sources || []).slice(0, 2).map(function (s) { return s && (s.title || s) || ""; }).filter(Boolean);
      out.push({ title: "系統初步答案（可能不正確）", text: answer.slice(0, 600) + (src.length ? "\n（出處：" + src.join("、") + "）" : "") });
    }
    return out;
  }

  /* 學生口語 → 正式用語（docs/qa-synonyms.js 的 RETRIEVAL）：多查一次用。 */
  function retrievalTerms(question, keepPresent) {
    var S = typeof window !== "undefined" && window.CyNewsSynonyms || (typeof require === "function" ? require("./qa-synonyms.js") : null);
    return S && S.retrievalTerms ? S.retrievalTerms(question, keepPresent) : [];
  }
  /* 兩份排序交錯合併（first 的先），去掉重複。 */
  function mergeIds(first, second) {
    var out = [], seen = {}, a = first || [], b = second || [];
    for (var i = 0; i < Math.max(a.length, b.length); i++) {
      [a[i], b[i]].forEach(function (id) { id = id == null ? "" : String(id); if (id && !seen[id]) { seen[id] = true; out.push(id); } });
    }
    return out;
  }

  function todayText(now) {
    var d = new Date((now || Date.now()) + 8 * 3600000);
    return d.getUTCFullYear() + " 年 " + (d.getUTCMonth() + 1) + " 月 " + d.getUTCDate() + " 日（週" + WEEKDAYS[d.getUTCDay()] + "）";
  }

  /* 送出條件：管理員、不是危機訊息、有問題。 */
  function shouldAsk(opts) {
    return !!(opts && opts.isAdmin && !opts.urgent && String(opts.question || "").trim());
  }

  /* deps = { fetch, url（Supabase 專案網址）, anonKey, accessToken } → { answer, sources, remaining } 或 { error } */
  function ask(question, materials, deps) {
    if (!deps || !deps.fetch || !deps.url || !deps.accessToken) return Promise.resolve({ error: "unavailable" });
    return deps.fetch(String(deps.url).replace(/\/$/, "") + "/functions/v1/qa-rag", {
      method: "POST",
      headers: { "apikey": deps.anonKey || "", "authorization": "Bearer " + deps.accessToken, "content-type": "application/json" },
      /* terms：學生口語對應的正式用語，伺服器拿去比對學校文件全文（瀏覽器手上沒有全文）。 */
      body: JSON.stringify({ question: String(question || "").slice(0, 160), materials: materials || [], today: todayText(deps.now), terms: retrievalTerms(question, true) }),
    }).then(function (response) {
      return response.json().catch(function () { return {}; }).then(function (body) {
        if (!response.ok || !body || typeof body.answer !== "string" || !body.answer.trim()) return { error: (body && body.error) || "unavailable" };
        return { answer: body.answer, sources: Array.isArray(body.sources) ? body.sources : [], remaining: body.remaining };
      });
    }).catch(function () { return { error: "unavailable" }; });
  }

  function esc(s) {
    return String(s == null ? "" : s).replace(/[&<>"']/g, function (c) { return { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]; });
  }
  var ERRORS = {
    quota_exceeded: "今天的試用次數用完了，明天再試。",
    model_quota: "Cloudflare 今天的免費額度用完了（台灣時間早上 8 點重置）。",
    admin_only: "只有管理員能使用試寫版。",
  };
  /* 卡片：答案（純文字分段）、出處、今天還剩幾次。出錯時只顯示一行說明，不影響上面的正式答案。 */
  function renderCard(result) {
    var head = '<div class="rag-trial-head"><strong>AI 試寫版（測試中）</strong><span>只有管理員看得到，僅供比較</span></div>';
    if (!result || result.pending) return '<section class="rag-trial is-pending" aria-live="polite">' + head + '<p>AI 正在依照查到的資料試寫…</p></section>';
    if (result.error) return '<section class="rag-trial is-error">' + head + '<p>' + esc(ERRORS[result.error] || "這次沒有寫出來，請看上面的正式答案。") + '</p></section>';
    var body = String(result.answer).split(/\n+/).filter(Boolean).map(function (line) { return "<p>" + esc(line) + "</p>"; }).join("");
    var src = result.sources && result.sources.length ? '<p class="rag-trial-src">出處：' + esc(result.sources.join("、")) + "</p>" : "";
    var left = typeof result.remaining === "number" ? '<p class="rag-trial-left">今天還可以試 ' + esc(result.remaining) + " 次</p>" : "";
    return '<section class="rag-trial" aria-live="polite">' + head + body + src + left + "</section>";
  }

  return { retrievalTerms: retrievalTerms, mergeIds: mergeIds, buildMaterials: buildMaterials, relevantDoc: relevantDoc, labelTitle: labelTitle, shouldAsk: shouldAsk, ask: ask, renderCard: renderCard, todayText: todayText, _bestPassages: bestPassages };
});
