/* 問校務答案裁判的網頁端（2026-12-16）。
   資訊條給出答案後，在背景把「問題＋那幾條資訊條」送到 Hugging Face Space（ZeroGPU 上的 Qwen3-4B），
   拿回每條一個分數（「是」減「否」），交給 CyNewsAssistantQA.factVerdict 更正答案。
   先回答、再更正：學生不用等；Space 在睡覺、排隊太久、額度用完或離線時（timeout 內沒回來）就什麼都不改。
   送出去的只有問題文字和資訊條，不帶帳號或任何識別資料；Space 不記錄輸入。 */
(function (root, factory) {
  var api = factory();
  if (typeof module === "object" && module.exports) module.exports = api;
  if (root) root.CyNewsJudge = api;
})(typeof window !== "undefined" ? window : null, function () {
  "use strict";
  var BASE = "https://hauhau2010-cy-qa-judge.hf.space";
  var TIMEOUT = 8000;
  var woke = false;

  function withTimeout(fetcher, url, init, ms) {
    var ctrl = typeof AbortController === "function" ? new AbortController() : null;
    var timer = ctrl ? setTimeout(function () { ctrl.abort(); }, ms) : null;
    return fetcher(url, Object.assign({}, init || {}, ctrl ? { signal: ctrl.signal } : {}))
      .finally(function () { if (timer) clearTimeout(timer); });
  }
  /* Gradio's streamed reply: the last 「event: complete」 block's data line is a JSON array of outputs. */
  function parseStream(text) {
    var blocks = String(text || "").split(/\n\n+/), out = null;
    blocks.forEach(function (block) {
      var event = /^event:\s*(\S+)/m.exec(block), data = /^data:\s*(.*)$/m.exec(block);
      if (!event || !data || event[1] !== "complete") return;
      try { var parsed = JSON.parse(data[1]); out = Array.isArray(parsed) && parsed[0] && Array.isArray(parsed[0].scores) ? parsed[0].scores : null; } catch (_) { out = null; }
    });
    return out;
  }
  /* Opening 問校務 wakes a sleeping Space so the first question does not wait for it. */
  function wake(fetcher) {
    fetcher = fetcher || (typeof fetch === "function" ? fetch : null);
    if (woke || !fetcher) return;
    woke = true;
    withTimeout(fetcher, BASE + "/gradio_api/info", { cache: "no-store" }, 60000).catch(function () { woke = false; });
  }
  /* Resolves to the scores, or null (never rejects). */
  function judge(question, facts, opts) {
    opts = opts || {};
    var fetcher = opts.fetch || (typeof fetch === "function" ? fetch : null), ms = opts.timeout || TIMEOUT, started = Date.now();
    if (!fetcher || !question || !Array.isArray(facts) || !facts.length) return Promise.resolve(null);
    var body = JSON.stringify({ data: [String(question).slice(0, 300), facts.slice(0, 3).map(function (f) { return String(f).replace(/\s+/g, " ").slice(0, 300); }).join("\n")] });
    return withTimeout(fetcher, BASE + "/gradio_api/call/judge", { method: "POST", headers: { "content-type": "application/json" }, body: body }, ms)
      .then(function (r) { if (!r.ok) throw new Error("judge " + r.status); return r.json(); })
      .then(function (j) {
        if (!j || !j.event_id) throw new Error("judge event");
        var left = Math.max(500, ms - (Date.now() - started));
        return withTimeout(fetcher, BASE + "/gradio_api/call/judge/" + encodeURIComponent(j.event_id), {}, left);
      })
      .then(function (r) { if (!r.ok) throw new Error("judge result " + r.status); return r.text(); })
      .then(function (text) { var scores = parseStream(text); return scores && scores.length === Math.min(facts.length, 3) ? scores : null; })
      .catch(function () { return null; });
  }
  return { judge: judge, wake: wake, parseStream: parseStream, BASE: BASE };
});
