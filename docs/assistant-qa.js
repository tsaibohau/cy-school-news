/* Deterministic, evidence-first school information question answering. */
(function (root, factory) {
  var api = factory();
  if (typeof module !== "undefined" && module.exports) module.exports = api;
  root.CyNewsAssistantQA = api;
})(typeof window !== "undefined" ? window : this, function () {
  "use strict";

  var SearchQuery = typeof window !== "undefined" ? window.CyNewsSearchQuery : null;
  if (!SearchQuery && typeof module !== "undefined" && module.exports) SearchQuery = require("./search-query.js");
  var Validity = typeof window !== "undefined" ? window.CyNewsAnnouncementValidity : null;
  if (!Validity && typeof module !== "undefined" && module.exports) Validity = require("./announcement-validity.js");
  var Composer = typeof window !== "undefined" ? window.CyNewsAnswerComposer : null;
  if (!Composer && typeof module !== "undefined" && module.exports) Composer = require("./answer-composer.js");
  var Tokens = typeof window !== "undefined" ? window.CyNewsTokens : null;
  if (!Tokens && typeof module !== "undefined" && module.exports) Tokens = require("./announcement-tokens.js");
  var Typo = typeof window !== "undefined" ? window.CyNewsTypo : null;
  if (!Typo && typeof module !== "undefined" && module.exports) Typo = require("./qa-typo.js");
  var Synonyms = typeof window !== "undefined" ? window.CyNewsSynonyms : null;
  if (!Synonyms && typeof module !== "undefined" && module.exports) Synonyms = require("./qa-synonyms.js");
  /* All the ways to write a term (synonym database), or just the term. */
  function synonymsOf(term) { return Synonyms ? Synonyms.expand(term) : [compact(term)]; }

  var INTENTS = {
    date: ["何時", "什麼時候", "日期", "截止", "幾點", "時間", "多久", "哪天", "哪一天", "哪幾天", "幾號", "幾月"],
    place: ["哪裡", "地點", "在哪", "會場", "教室", "去哪", "哪上"],
    method: ["怎麼", "如何", "辦法", "流程", "報名", "申請", "要帶", "繳交", "送交", "交到"],
    person: ["誰", "對象", "資格", "哪些人", "學生", "年級"],
    status: ["現在", "目前", "已經", "還有", "最新", "公告了嗎"],
    yesno: ["是否", "有沒有", "需不需要", "需要", "可以嗎", "能不能", "會不會", "一定要", "強制", "嗎"],
  };
  var STOP = ["請問", "我想知道", "想知道", "可以幫我", "幫我", "有沒有", "是否", "可以", "目前", "學校", "公告", "相關", "一下", "嗎", "呢", "啊", "的", "了", "是", "有幾", "幾位", "幾個", "幾所", "幾間", "幾名", "幾人", "多少"];
  var GENERIC = ["有什麼", "什麼", "哪些", "最近", "目前", "相關", "規定", "辦法", "如何", "怎麼", "何時", "時間", "日期", "截止", "活動", "資訊", "資料", "請問", "快", "或"];
  var PERSONAL_DATA_QUERY = /名單|姓名|學號|座號|身分證|電話|地址|成績|獎懲|缺曠|請假紀錄|健康檢查結果|病歷|診斷證明|病情診斷|低收入|補助名冊|誰錄取|誰得獎/;
  /* Asking when or how to check grades is a schedule question, not a request for records. */
  var PROCEDURE_QUESTION = /規定|辦法|要點|規範|準則|標準表|要注意|注意事項|重點|什麼時候|何時|哪天|哪一天|期程|時間|日期|怎麼查|如何查|在哪查|哪裡查|怎麼申請|如何申請|校對/;
  var RECORD_ONLY = /名單|姓名|學號|座號|身分證|電話|地址|病歷|診斷證明|病情診斷|誰錄取|誰得獎/;
  /* Asking when or where the results are published, or how to look them up, is a schedule question;
     asking for the list or someone's record itself is not. */
  var SCHEDULE_ASK = /什麼時候|何時|哪天|哪一天|幾號|哪裡|在哪|去哪|怎麼查|如何查|怎麼看|如何看|查詢方式|網址|期限|截止|公布時間|放榜/;
  var ASKS_RECORD_ITSELF = /誰|有哪些人|哪些人|有誰|幾分|多少分|排名|名次|我的|他的|她的|同學的|[\u4e00-\u9fff]{2,3}的(?:成績|電話|名字|姓名)|學號|座號|身分證|電話|地址|病歷|診斷證明|病情診斷|姓名/;
  var EXAM_RESULTS = /(?:期中考|期末考|段考|模擬考|複習考|補考|重修|重補修|學期|學測|統測|分科|英檢|會考|英聽|競賽|比賽)(?:的)?成績/;
  var PERSON_TARGET = /我的|他的|她的|同學的|[\u4e00-\u9fff]{2,3}的成績|幾分|多少分|排名|名次/;
  /* 「教務處電話」「圖書館分機」 ask for an office number, not a person's. */
  var OFFICE_CONTACT = /(?:處|室|組|館|中心|總機|學校|宿舍|合作社|校門|傳達室)(?:的)?(?:電話|分機|專線|傳真|地址)|(?:電話|分機|專線)(?:是|多少|幾號)|校址/;
  function personalDataQuery(query) {
    /* 行動電話 is a phone the student carries, not someone's phone number. */
    query = clean(query).replace(/行動電話/g, "手機");
    if (OFFICE_CONTACT.test(query) && !/學生|同學|老師的|[\u4e00-\u9fff]{2,3}的電話/.test(query.replace(/(?:處|室|組|館|中心)的電話/, ""))) return false;
    if (!PERSONAL_DATA_QUERY.test(query)) return false;
    if (SCHEDULE_ASK.test(query) && !ASKS_RECORD_ITSELF.test(query)) return false;
    /* 「重修第三梯次成績」: grades named without asking for anyone's own record point to the notice about them. */
    if (!ASKS_RECORD_ITSELF.test(query) && !PERSONAL_DATA_QUERY.test(query.replace(/成績/g, ""))) return false;
    if (RECORD_ONLY.test(query)) return true;
    /* 「期中考成績」「模擬考成績」 ask when results come out, not for someone's record. */
    if (EXAM_RESULTS.test(query) && !PERSON_TARGET.test(query.replace(EXAM_RESULTS, "成績"))) return false;
    return !PROCEDURE_QUESTION.test(query);
  }

  var SLOT_CUES = {
    destination: ["送交", "繳交", "交至", "繳至", "送至", "交到", "繳到", "送到", "交給", "收件", "承辦", "辦理", "處室", "辦公室", "訓育組", "教務處", "學務處", "總務處", "輔導室", "圖書館"],
    class_place: ["上課地點", "上課教室", "上課場地", "教室", "上課", "授課地點", "集合地點", "場地", "地點"],
    place: ["地點", "教室", "會場", "場地", "地址", "位於", "集合", "報到地點"],
    deadline: ["截止", "期限", "以前", "前完成", "前繳交", "受理至", "報名至", "申請至"],
    contact: ["承辦人", "聯絡人", "聯絡電話", "分機", "洽詢", "聯絡"],
    fee: ["費用", "金額", "新台幣", "元", "繳費"],
    eligibility: ["資格", "對象", "限", "年級", "符合", "申請人", "參加對象"],
    documents: ["應備", "檢附", "附件", "申請表", "報名表", "同意書", "證明", "繳交資料", "備審資料"],
    requirement: ["強制", "必須", "務必", "須", "應", "自願", "自由參加", "不強制", "得自由", "家長同意", "不同意"],
    method: ["方式", "流程", "步驟", "報名", "申請", "填寫", "繳交", "送交", "登入", "線上"],
  };
  var SLOT_QUERY_WORDS = ["哪裡", "在哪", "去哪", "哪上", "哪個處室", "哪一個處室", "哪個組", "交到", "繳到", "送到", "交給誰", "怎麼", "如何", "何時", "什麼時候", "多少錢", "費用", "資格", "需要什麼", "要帶什麼", "一定要", "強制", "是否", "嗎"];

  function clean(value) { return String(value == null ? "" : value).replace(/\s+/g, " ").trim(); }
  /* A title quoted inside 「」 keeps its own quotes as 『』, so the sentence never reads 「轉知：「…」…」. */
  function innerQuotes(value) { return String(value || "").replace(/「/g, "『").replace(/」/g, "』"); }
  /* toLowerCase gives the same result as toLowerCase() for Chinese and
     ASCII but is far faster; repeated texts are cached (問校務 took 20+ seconds). */
  var COMPACT_CACHE = new Map(), COMPACT_CHARS = 0, COMPACT_CHAR_LIMIT = 3000000;
  function compact(value) {
    var key = String(value == null ? "" : value), hit = COMPACT_CACHE.get(key);
    if (hit !== undefined) return hit;
    /* Variant characters schools use interchangeably: 佈置／布置, 臺／台, 裏／裡. */
    var out = clean(key).toLowerCase().replace(/[^0-9a-z\u3400-\u9fff]+/g, "").replace(/佈/g, "布").replace(/臺/g, "台").replace(/裏/g, "裡");
    /* Bounded by characters as well as entries: notice bodies (up to 120k characters) are keys too. */
    COMPACT_CHARS += key.length + out.length;
    if (COMPACT_CACHE.size > 20000 || COMPACT_CHARS > COMPACT_CHAR_LIMIT) { COMPACT_CACHE.clear(); COMPACT_CHARS = key.length + out.length; }
    COMPACT_CACHE.set(key, out);
    return out;
  }
  function unique(rows) { var seen = {}; return rows.filter(function (row) { if (!row || seen[row]) return false; seen[row] = true; return true; }); }
  function tokens(query) {
    var normalized = compact(query), base = normalized;
    STOP.forEach(function (word) { base = base.split(word).join(""); });
    var out = clean(query).toLowerCase().split(/[\s,，。！？?、:：;；()（）]+/).filter(function (word) { return word.length >= 2; });
    if (base.length >= 2) {
      out.push(base);
      for (var size = Math.min(4, base.length); size >= 2; size--) {
        for (var i = 0; i + size <= base.length; i++) out.push(base.slice(i, i + size));
      }
    }
    if (SearchQuery) out = out.concat(SearchQuery.terms(query));
    return unique(out.map(compact).filter(function (word) { return word.length >= 2 && STOP.indexOf(word) === -1; })).slice(0, 48);
  }
  function intent(query) {
    var value = clean(query), found = [];
    Object.keys(INTENTS).forEach(function (key) {
      if (INTENTS[key].some(function (word) { return value.indexOf(word) !== -1; })) found.push(key);
    });
    return found;
  }
  function answerSlot(query) {
    var q = clean(query);
    if (/(?:報名表|申請表|資料|文件|表格).{0,10}(?:交|繳|送)|(?:交|繳|送).{0,12}(?:哪裡|哪個處室|哪一個處室|哪個組|誰)|去哪(?:裡)?辦/.test(q)) return "destination";
    if (/(?:去哪|哪裡|在哪).{0,8}(?:上課|上|學)|(?:上課|課程).{0,8}(?:哪裡|地點|教室|在哪)/.test(q)) return "class_place";
    /* 「成績何時能查」: asks whether it can be looked up yet; a notice saying where to look it up answers it, no deadline needed. */
    if (/(?:何時|什麼時候|哪時).{0,3}(?:能|可以|才能|可)(?:查|看)|(?:成績|結果).{0,4}(?:何時|什麼時候).{0,3}(?:出來|公布|公佈|開放)/.test(q) && !/截止|期限|到幾號|來得及/.test(q)) return "";
    if (/截止|期限|何時|什麼時候|到幾號|幾點|來得及|還能報|還可以報|報得到|還有名額|還能參加/.test(q)) return "deadline";
    if (/找誰|聯絡誰|電話|分機|承辦人|聯絡人/.test(q)) return "contact";
    if (/多少錢|費用|金額|繳費/.test(q)) return "fee";
    if (/誰可以|資格|對象|哪些人|年級/.test(q)) return "eligibility";
    if (/要帶什麼|準備什麼|需要什麼(?:資料|文件)|應備|檢附/.test(q)) return "documents";
    if (/一定要|強制|必須|自願|自由參加|需不需要/.test(q)) return "requirement";
    if (/哪裡|地點|在哪|去哪|會場|教室|地址/.test(q)) return "place";
    if (/怎麼|如何|辦法|流程|報名|申請|繳交|送交/.test(q)) return "method";
    return "";
  }
  function subjectTerms(query) {
    var value = compact(query);
    STOP.concat(GENERIC).concat(SLOT_QUERY_WORDS).sort(function (a, b) { return b.length - a.length; }).forEach(function (word) {
      value = value.split(compact(word)).join("");
    });
    var out = [];
    if (value.length >= 2) {
      out.push(value);
      for (var size = Math.min(5, value.length); size >= 2; size--) {
        for (var i = 0; i + size <= value.length; i++) out.push(value.slice(i, i + size));
      }
    }
    return unique(out).slice(0, 24);
  }
  function anchors(query) {
    var value = compact(query);
    STOP.concat(GENERIC).sort(function (a, b) { return b.length - a.length; }).forEach(function (word) { value = value.split(word).join(""); });
    var out = [];
    if (SearchQuery) out = out.concat(SearchQuery.terms(query));
    if (out.length) return unique(out.map(compact).filter(function (word) { return word.length >= 2; }));
    if (value.length >= 2) {
      out.push(value);
      for (var size = Math.min(4, value.length); size >= 2; size--) for (var i = 0; i + size <= value.length; i++) out.push(value.slice(i, i + size));
    }
    return unique(out.map(compact).filter(function (word) { return word.length >= 2; }));
  }
  function literalAnchors(query) {
    var value=compact(query);
    STOP.concat(GENERIC).sort(function(a,b){return b.length-a.length;}).forEach(function(word){value=value.split(compact(word)).join("");});
    var out=[];
    for(var size=Math.min(4,value.length);size>=2;size--)for(var i=0;i+size<=value.length;i++)out.push(value.slice(i,i+size));
    return unique(out);
  }
  /* Notices and detail records do not change while the page is open: their derived text is kept
     per object (rank() rebuilt it for every notice on every question). */
  var OVERVIEW_CACHE = typeof WeakMap !== "undefined" ? new WeakMap() : null, DETAIL_TEXT_CACHE = typeof WeakMap !== "undefined" ? new WeakMap() : null;
  function overview(item) {
    if (!OVERVIEW_CACHE || !item || typeof item !== "object") return overviewRaw(item);
    var hit = OVERVIEW_CACHE.get(item);
    if (!hit || hit.summary !== item.summary || hit.snippet !== item.snippet) { hit = { text: overviewRaw(item), summary: item.summary, snippet: item.snippet }; OVERVIEW_CACHE.set(item, hit); }
    return hit.text;
  }
  function overviewRaw(item) {
    return clean([item && item.title, item && item.summary, item && item.snippet, item && item.category, item && item.source_category, item && item.school_name].filter(Boolean).join(" "));
  }
  function pushSegments(parts, value, meta) {
    var raw = String(value == null ? "" : value).replace(/\r/g, "\n");
    raw.split(/\n+|(?<=[。！？!?；;])/).forEach(function (piece) {
      piece = clean(piece);
      if (!piece) return;
      if (piece.length <= 420) { parts.push({ text: piece, meta: meta || {} }); return; }
      for (var start = 0; start < piece.length; start += 280) {
        var chunk = clean(piece.slice(Math.max(0, start - 50), start + 330));
        if (chunk.length >= 8) parts.push({ text: chunk, meta: meta || {} });
      }
    });
  }
  function detailSegments(record) {
    /* One segmentation for quoting and for token labels, so a label's segment number points
       at the same sentence. */
    if (Tokens) return Tokens.segmentsOf(record);
    if (!record || record.provenance !== "official_article") return [];
    var parts = [];
    (record.blocks || []).forEach(function (block) {
      if (block && block.text) pushSegments(parts, block.text, { source_type: "article" });
      (block && block.items || []).forEach(function (item) { pushSegments(parts, item, { source_type: "article" }); });
      (block && block.rows || []).forEach(function (row) { pushSegments(parts, (row || []).join(" "), { source_type: "article" }); });
    });
    (record.attachments || []).forEach(function (file) {
      if (file && file.parse_status === "parsed" && file.embedded_text) {
        pushSegments(parts, file.embedded_text, {
          source_type: "attachment",
          filename: file.filename || "",
          evidence_confidence: file.evidence_confidence || "",
          ocr_confidence: file.ocr_confidence,
        });
      }
    });
    return parts;
  }
  /* Quotable sentences from a notice's segments. Official letters (函) in PDFs wrap every ~35
     characters, so a sentence spans several segments: join them back, and drop the letter's
     header lines (地址、承辦人、電話、第 1 頁…) and the page's 「作者：… 發佈日期：…」 line.
     Each unit keeps the index of its first segment (token labels point at segments). */
  var PAGE_META = /作者\s*[:：]\s*\S+\s*發[佈布]日期\s*[:：]\s*[\d-]+(?:\s*最後更新日期\s*[:：]\s*[\d-]+)?/g;
  var LETTER_HEADER = /^(?:第\s*\d+\s*頁[，,]?\s*共\s*\d+\s*頁|.{0,30}\s函$|(?:地址|聯絡地址|承辦人|聯絡人|聯絡方式|電話|傳真|電子(?:信箱|郵件)|E-?mail|受文者|發文日期|發文字號|速別|密等及解密條件或保密期限|附件|正本|副本|裝|訂|線)\s*[：:]?)/i;
  var LIST_START = /^\s*(?:[一二三四五六七八九十廿]+[、．]|[（(][一二三四五六七八九十\d]+[)）]|\d+[.、．](?!\d)|主旨|說明|※)/;
  function quoteUnits(segments) {
    var out = [], cur = null;
    segments.forEach(function (segment, index) {
      var text = clean(String(segment.text || "").replace(PAGE_META, " "));
      var meta = segment.meta || {};
      if (!text || /^[.．。·\s]+$/.test(text) || LETTER_HEADER.test(text)) { if (cur) { out.push(cur); cur = null; } return; }
      var sameFile = cur && cur.meta.source_type === meta.source_type && (cur.meta.filename || "") === (meta.filename || "");
      var open = cur && !/[。！？!?；;：:]$/.test(cur.text) && cur.text.length < 300;
      if (sameFile && open && meta.source_type === "attachment" && !LIST_START.test(text)) { cur.text += text; return; }
      if (cur) out.push(cur);
      cur = { text: text, meta: meta, index: index };
    });
    if (cur) out.push(cur);
    return out.filter(function (u) { return u.text.length >= 6 && !formTemplate(u.text); });
  }
  function detailText(record) {
    if (!DETAIL_TEXT_CACHE || !record || typeof record !== "object") return detailTextRaw(record);
    var hit = DETAIL_TEXT_CACHE.get(record);
    if (hit === undefined) { hit = detailTextRaw(record); DETAIL_TEXT_CACHE.set(record, hit); }
    return hit;
  }
  function detailTextRaw(record) {
    return clean(detailSegments(record).map(function (part) { return part.text; }).join(" ")).slice(0, 120000);
  }
  function occurrence(text, token) {
    var count = 0, at = 0;
    while ((at = text.indexOf(token, at)) !== -1 && count < 5) { count++; at += token.length; }
    return count;
  }
  function scoreText(text, queryTokens, weight) {
    var normalized = compact(text), score = 0;
    queryTokens.forEach(function (token) { score += occurrence(normalized, token) * Math.max(1, token.length - 1) * weight; });
    return score;
  }
  function cueHits(text, slot) {
    var cues = SLOT_CUES[slot] || [], normalized = clean(text), hits = 0;
    cues.forEach(function (cue) { if (normalized.indexOf(cue) !== -1) hits++; });
    return hits;
  }
  function periodToken(value) {
    var text = clean(value), match = text.match(/(\d{2,4})\s*[-－]\s*([12])|(?:民國\s*)?(\d{2,4})\s*學年(?:度)?(?:第?\s*([一二12])\s*學期)?/);
    if (!match) return "";
    var year = match[1] || match[3] || "", term = match[2] || match[4] || "";
    if (term === "一") term = "1";
    if (term === "二") term = "2";
    return year + (term ? "-" + term : "");
  }
  function rowDate(row) {
    var item = row && row.item || {};
    return String(item.date || item.first_seen || "").slice(0, 10);
  }
  function familyText(row) {
    var title = clean(row && row.item && row.item.title || "");
    return compact(title
      .replace(/(?:民國\s*)?\d{2,4}\s*學年(?:度)?/g, " ")
      .replace(/\d{2,4}\s*[-－]\s*[12]/g, " ")
      .replace(/第?[一二12]\s*學期/g, " ")
      .replace(/修正版|修正|更正|更新|新版|公告|通知|名單|開設情形|上課地點|上課教室/g, " "));
  }
  function grams(value) {
    value = compact(value); var out = [];
    if (value.length < 2) return value ? [value] : [];
    for (var i = 0; i + 2 <= value.length; i++) out.push(value.slice(i, i + 2));
    return unique(out);
  }
  function familySimilarity(a, b) {
    var left = grams(familyText(a)), right = grams(familyText(b));
    if (!left.length || !right.length) return 0;
    var lookup = {}; right.forEach(function (g) { lookup[g] = true; });
    var shared = left.filter(function (g) { return lookup[g]; }).length;
    return shared / Math.max(1, Math.min(left.length, right.length));
  }
  function sameSchool(a, b) {
    var ai = a && a.item || {}, bi = b && b.item || {};
    return String(ai.school || ai.school_id || "") === String(bi.school || bi.school_id || "");
  }
  function subjectOverlap(query, row) {
    var words = subjectTerms(query), text = compact(clean((row && row.item && row.item.title || "") + " " + (row && row.text || "")));
    return words.some(function (word) { return word.length >= 2 && text.indexOf(word) !== -1; });
  }
  function hasSlotEvidence(row, slot) {
    if (!slot) return false;
    return cueHits(clean((row && row.item && row.item.title || "") + " " + (row && row.text || "")), slot) > 0;
  }
  function stageWord(title) { return (String(title).match(/初賽|複賽|決賽|初審|複審|決審|第[一二三四五12345]次|第[一二三四五12345]階段/) || [""])[0]; }
  /* The same yearly notice (「114學年度閱讀心得報告繳交流程」 → 「115學年度閱讀心得繳交流程」):
     an old year's edition must not outrank this year's just because its wording matches the
     question more literally. Asking for a given year (「114學年度…」) keeps the year asked. */
  function newerEditionFirst(query, ranked, asOf) {
    if (ranked.length < 2 || periodToken(query)) return ranked;
    var current = currentAcademicYear(asOf), changed = false;
    ranked.forEach(function (old) {
      var year = Number((periodToken(old.item.title || "").match(/^\d+/) || [])[0]) || 0;
      if (!year || year >= current) return;
      ranked.forEach(function (row) {
        if (row === old || !sameSchool(row, old) || rowDate(row) <= rowDate(old) || row.score > old.score) return;
        var rowYear = Number((periodToken(row.item.title || "").match(/^\d+/) || [])[0]) || 0;
        if (rowYear && rowYear <= year) return;
        if (familySimilarity(row, old) < 0.6) return;
        row.score = old.score + 1; changed = true;
      });
    });
    return changed ? ranked.sort(function (a, b) { return b.score - a.score || rowDate(b).localeCompare(rowDate(a)); }) : ranked;
  }
  function preferNewestRelated(query, ranked) {
    ranked = Array.isArray(ranked) ? ranked.slice() : [];
    if (ranked.length < 2) return ranked;
    var requestedPeriod = periodToken(query), slot = answerSlot(query);
    if (requestedPeriod) {
      var periodRows = ranked.filter(function (row) { return periodToken(row && row.item && row.item.title || "") === requestedPeriod; });
      if (periodRows.length) return periodRows;
    }
    var chronological = ranked.slice().sort(function (a, b) {
      return rowDate(b).localeCompare(rowDate(a)) || b.score - a.score;
    });
    var kept = [];
    chronological.forEach(function (row) {
      var superseded = kept.some(function (newer) {
        if (!sameSchool(row, newer)) return false;
        if (!subjectOverlap(query, row) || !subjectOverlap(query, newer)) return false;
        if (familySimilarity(row, newer) < 0.45) return false;
        /* A list of who registered or won does not replace the notice about the event,
           and a 初賽 notice does not replace the 複賽 one. */
        var newTitle = clean(newer.item && newer.item.title || ""), oldTitle = clean(row.item && row.item.title || "");
        if (TITLE_RESULT.test(newTitle) && !TITLE_RESULT.test(oldTitle)) return false;
        if (stageWord(newTitle) !== stageWord(oldTitle)) return false;
        if (rowDate(newer) <= rowDate(row)) return false;
        return slot ? hasSlotEvidence(newer, slot) : false;
      });
      if (!superseded) kept.push(row);
    });
    var allowed = {};
    kept.forEach(function (row) { if (row && row.item) allowed[row.item.id] = true; });
    return ranked.filter(function (row) { return row && row.item && allowed[row.item.id]; });
  }
  function currentAcademicYear(asOf) {
    var year = Number(String(asOf).slice(0, 4)), month = Number(String(asOf).slice(5, 7));
    return (month >= 8 ? year : year - 1) - 1911;
  }
  /* Students ask about what is happening now: newer announcements rank higher and titles
     from earlier school years rank lower, unless the question names that year. */
  function timeliness(item, query, asOf) {
    var bonus = 0, day = String(item.date || item.first_seen || "").slice(0, 10);
    if (/^\d{4}-\d{2}-\d{2}$/.test(day)) {
      var age = (Date.parse(asOf + "T00:00:00Z") - Date.parse(day + "T00:00:00Z")) / 86400000;
      if (age >= 0) bonus += Math.round(40 * Math.exp(-age / 120));
    }
    var titleYear = Number((periodToken(item.title || "").match(/^\d+/) || [])[0]);
    var askedYear = Number((periodToken(query).match(/^\d+/) || [])[0]);
    if (titleYear >= 90 && titleYear < 200 && !askedYear) {
      var current = currentAcademicYear(asOf);
      if (titleYear <= current - 2) bonus -= 240;
      else if (titleYear === current - 1) bonus -= 60;
    }
    return bonus;
  }
  /* A long anchor such as 高三模擬考 should still match 高三第二次模擬考: count how many
     of its two-character pieces appear in the announcement. */
  /* Terms in one group name different things: asking about 多元選修 must not return a
     微課程 notice, 期中考 is not 期末考, and 高一 is not 高三 (user report 2026-10-27). */
  var EXCLUSIVE_GROUPS = [
    ["多元選修", "微課程", "加深加廣", "充實補強", "自主學習", "彈性學習"],
    ["期中考", "期末考", "模擬考", "複習考", "補考"],
    ["高一", "高二", "高三"],
    ["前八週", "後八週"]
  ];
  /* The first/second half of a course is a different notice, not a near match. */
  EXCLUSIVE_GROUPS[3].firm = true;
  function exclusivePenalty(query, title) {
    var q = clean(query), t = clean(title), penalty = 0;
    EXCLUSIVE_GROUPS.forEach(function (group) {
      var asked = group.filter(function (term) { return q.indexOf(term) !== -1; });
      if (!asked.length) return;
      var hasAsked = asked.some(function (term) { return t.indexOf(term) !== -1; });
      var hasOther = group.some(function (term) { return asked.indexOf(term) === -1 && t.indexOf(term) !== -1; });
      if (hasOther && !hasAsked) penalty += group.firm ? 1500 : 400;
    });
    return penalty;
  }
  var TITLE_TIME = /時間表|時程|日期|期程|試程|考程|行事曆|時間/;
  var TITLE_METHOD = /注意事項|須知|流程|辦法|方式|說明|步驟|重要事項|要點/;
  var NARROW_AUDIENCE = /無學籍|自學生|教師|教職員|職員|代理代課|校長|教學工作坊|賦能教學/;
  var CAMPUS_LIFE = /畢業旅行|畢旅|校外教學|社會組|自然組|校慶|運動會|園遊會|畢業典禮|畢典|圖書館|社團|選組|類組|段考|期中考|期末考|課輔|晚自習|自修室|請假|學生證|制服|校服|校車|午餐|開學|放假|上課|班會|週會|朝會/;
  var ASKS_OUTSIDE = /大學|科大|基金會|協會|校外|全國|縣|市立|國家|公共/;
  var OUTSIDE_TITLE = /^\s*[【\[]?\s*轉知|^\s*轉發|大學|科技大學|基金會|協會|社團法人|國家圖書館|國立臺灣圖書館|國立台灣圖書館|公共資訊圖書館|公共圖書館|e化|(?:高級中等學校|高級中學)辦理|教育部|國教署|私立[\u4e00-\u9fff]{1,8}(?:高級中學|高中|中學)|[市縣]立[\u4e00-\u9fff]{1,8}(?:高級中學|高中|中學|國中)/;
  var TITLE_RESULT = /名單|結果|得獎|獲獎|榮獲|錄取|榜單|決審|賀[!！：:]|狂賀|恭喜/;
  var TITLE_INFO = /活動資訊|報名資訊|相關資訊|簡章|表件|實施計畫|時間表|時程/;
  var ASKS_RESULT = /結果|名單|得獎|獲獎|錄取|榜單|誰|名次|成績/;
  /* A notice that is itself a list of students (得獎名單、錄取名單、榜單). */
  var ROSTER_TITLE = /名單|榜單|錄取|得獎|獲獎/;
  function anchorCoverage(row, anchorTokens) {
    var pieces = unique([].concat.apply([], anchorTokens.filter(function (t) { return t.length >= 4; }).map(grams)));
    if (!pieces.length) return 0;
    var text = compact(clean((row.item && row.item.title || "") + " " + (row.text || "")));
    return pieces.filter(function (piece) { return text.indexOf(piece) !== -1; }).length / pieces.length;
  }
  /* When no sentence answers the question, still point to the most related announcements
     (title, date, link) instead of a bare 找不到. Old-year items are labelled as such. */
  function subjectBigrams(query) {
    var out = subjectTerms(query).filter(function (t) { return t.length === 2; });
    anchors(query).filter(function (t) { return t.length >= 5; }).forEach(function (phrase) {
      (phrase.match(/[a-z0-9]{2,}/g) || []).forEach(function (word) { out.push(word); });
      (phrase.match(/[\u3400-\u9fff]+/g) || []).forEach(function (run) { out = out.concat(grams(run).filter(function (g) { return g.length === 2; })); });
    });
    return unique(out);
  }
  /* How much a text is about the question: 1 when it contains a short key term
     (taxonomy terms and synonyms such as 手機／行動載具), else the share of the
     question's two-character pieces it contains. */
  /* How often each two-character piece appears in announcement titles. Pieces found in
     many titles (學生, 公告, 本校, 學年…) say little about the topic: 「學生證丟了」 must
     not be answered by a 「學生音樂比賽」 notice just because both contain 學生. */
  var GENERIC_SHARE = 0.04, MIN_STATS_ITEMS = 200, statsCache = { items: null, stats: null };
  /* 進修部 scope. The handbook has day-school and 進修部 versions of the same rules: 進修部 is used when the question
     says so, or when what it asks about is named only in a 進修部 rule (「適性輔導課」 exists only there). A question
     that says 進修部 leaves out the day-school rule that has a 進修部 version (學生考試要點 → 進修部學生考試要點). */
  var EVENING_WORD = /進修|夜間部|夜校/;
  function ruleStem(title) {
    return compact(String(title || "").split("›").pop()).replace(RULE_NAME_WORDS, "");
  }
  var RULE_NAME_WORDS = /高級中等學校|國立嘉義高級中學|進修部|學生|辦法|規定|要點|補充|實施|事項|規則|細則|管理|作業/g;
  function eveningScope(query, items) {
    var q = compact(stripSchoolNames(String(query || "")));
    if (EVENING_WORD.test(q)) return "asked";
    var night = [], day = [];
    (items || []).forEach(function (item) {
      if (!item || item.kind !== "school_handbook") return;
      /* Only what a rule is about counts (適性輔導課), not how rules are named (規定、要點). */
      (/進修部/.test(item.title || "") ? night : day).push(ruleStem(item.title));
    });
    if (!night.length) return "";
    q = q.replace(RULE_NAME_WORDS, " ");
    for (var i = 0; i + 4 <= q.length; i++) {
      var piece = q.slice(i, i + 4);
      if (night.some(function (t) { return t.indexOf(piece) !== -1; }) && !day.some(function (t) { return t.indexOf(piece) !== -1; })) return "only";
    }
    return "";
  }
  function eveningFilter(query, list, pick) {
    pick = pick || function (x) { return x; };
    var scope = eveningScope(query, list.map(pick));
    if (!scope) return list.filter(function (x) { var it = pick(x); return !(isSchoolDoc(it) && /進修部/.test(it.title || "")); });
    if (scope !== "asked") return list;
    var nightStems = list.map(pick).filter(function (it) { return it && it.kind === "school_handbook" && /進修部/.test(it.title || ""); }).map(function (it) { return ruleStem(it.title); });
    return list.filter(function (x) {
      var it = pick(x);
      if (!it || it.kind !== "school_handbook" || /進修部/.test(it.title || "")) return true;
      var stem = ruleStem(it.title);
      return !(stem.length >= 2 && nightStems.some(function (n) { return n.indexOf(stem) !== -1; }));
    });
  }
  var corpusStats = null;   // statistics of the last full announcement list (rule lookups only see the handbook)
  function useCorpus(items) { var st = pieceStats(items); if (st && st.n >= MIN_STATS_ITEMS) corpusStats = st; return st; }
  function pieceStats(items) {
    if (!Array.isArray(items) || !items.length) return null;
    if (statsCache.items === items) return statsCache.stats;
    var df = {}, titles = [];
    items.forEach(function (item) {
      var title = compact(item && item.title || ""), seen = {};
      titles.push(title);
      grams(title).forEach(function (g) { if (g.length === 2 && !seen[g]) { seen[g] = true; df[g] = (df[g] || 0) + 1; } });
    });
    statsCache = { items: items, stats: { n: items.length, df: df, titles: titles } };
    return statsCache.stats;
  }
  var QUESTION_FILLER = /^(?:要去|去哪|哪個|哪裡|哪天|怎麼|什麼|時候|可以|需要|如何|是否|有沒|沒有|嗎|呢|現在|目前|請問|一下|多少|幾點|哪些|要怎|麼辦|怎樣|不知|知道|想問|想說|看到|聽說|好像|順便|累積|一些|應該|是不是|不太|還是|或是|然後|另外|可是|但是|因為|所以|如果|還有|已經|剛剛|剛好|請教|想請|麻煩|有幾|幾位|幾個|幾所|幾間|幾名|幾人|幾班)$/;
  /* Words too broad to decide a topic on their own, even without corpus statistics. */
  var ALWAYS_GENERIC = ["比賽", "競賽", "考試", "測驗", "課程", "活動", "研習", "講座", "申請", "報名", "學生", "公告", "選修", "選擇", "選填", "學校", "本校", "老師", "時間", "資訊"];
  function pieceCount(piece, stats) {
    return piece.length === 2 && /^[\u3400-\u9fff]{2}$/.test(piece) ? (stats.df[piece] || 0)
      : stats.titles.reduce(function (sum, title) { return sum + (title.indexOf(piece) !== -1 ? 1 : 0); }, 0);
  }
  function isGeneric(piece, stats) {
    if (ALWAYS_GENERIC.indexOf(piece) !== -1) return true;
    if (!stats || stats.n < MIN_STATS_ITEMS) return false;
    return pieceCount(piece, stats) / stats.n > GENERIC_SHARE;
  }
  function topicScore(text, query, stats) {
    text = compact(text);
    /* 「115年」 names the year asked about, not the subject: titles of other years still match. */
    query = clean(String(query || "").replace(YEAR_WORD, " "));
    /* The question names a known subject (愛校服務, 選組, 學生證): the text must mention
       that subject or one of its synonyms, not just share a word such as 服務. */
    if (SearchQuery && SearchQuery.queryPlan && SearchQuery.taxonomyTopics) {
      var named = SearchQuery.queryPlan(query).topics;
      if (named.length && !SearchQuery.taxonomyTopics().filter(function (row) { return named.indexOf(row.id) !== -1; })
        .some(function (row) { return SearchQuery.findTerms(text, row.terms).length; })) return 0;
    }
    var shortAnchors = anchors(query).filter(function (t) { return t.length >= 2 && t.length <= 4 && !isGeneric(t, stats); });
    if (shortAnchors.some(function (t) { return text.indexOf(t) !== -1; })) return 1;
    /* Only pieces that occur in some announcement title count; question filler and
       cross-word fragments (要去, 去哪, 表要) appear in none and would dilute the score. */
    var all = subjectBigrams(query), pieces = all.filter(function (t) { return !stats || pieceCount(t, stats) > 0; });
    var distinctive = pieces.filter(function (t) { return !isGeneric(t, stats); });
    if (distinctive.length) pieces = distinctive;
    /* The question names something specific (學生證, 遺失) that no announcement mentions:
       do not fall back to a broad shared word like 學生. */
    else if (all.some(function (t) { return !isGeneric(t, stats) && ALWAYS_GENERIC.indexOf(t) === -1 && !QUESTION_FILLER.test(t); })) return 0;
    if (!pieces.length) return 0;
    return pieces.filter(function (t) { return text.indexOf(t) !== -1; }).length / pieces.length;
  }
  /* Topic gate. Words that name the activity kind (比賽, 研習, 營隊, 特殊選才, 招生…) are shared by
     hundreds of unrelated notices. When the question also names something specific (a school or
     organisation such as 真理, a subject such as 旅遊 or 電競), a candidate has to contain at least
     one of those specific pieces, or one of its synonyms (亞大 = 亞洲大學), or it cannot be the answer. */
  var GATE_STRIP = ["國立", "私立", "科技大學", "大學", "學院", "特殊選才", "營隊", "說明會", "簡章", "工作坊", "演講", "展覽", "招生", "徵選", "徵稿", "徵文", "研討會", "座談會", "體驗營", "碩士", "在職", "專班", "碩專", "博士", "學士班", "研究所", "學系", "系所", "英語", "英文", "數學", "國文", "教學", "教師", "高中", "高職", "學習", "設計", "登記", "參加", "查詢", "領取", "借用", "培訓", "座談", "實施", "計畫", "辦法", "開放日", "Open Day", "Open House", "線上課", "線上課程", "公開課",
    "什麼時候", "哪一天", "哪天", "幾號", "幾月", "哪裡", "在哪", "怎麼", "如何", "多少", "可以", "有沒有", "是不是", "要不要", "舉辦", "辦理", "舉行", "相關", "資訊", "報考", "入學", "類的", "有關",
    "請問", "我想知道", "想知道", "怎樣", "是否", "還有", "哪些", "有什麼", "什麼", "開放", "名額"];
  /* A degree program or department (中文系碩士在職專班) is named in the notice's title, not in a list inside it. */
  var PROGRAM_ASK = /碩士|碩專|在職專班|學士班|研究所|學系/;
  function gateWords(query) {
    var value = compact(String(query || "").replace(YEAR_WORD, " "));
    /* Known multi-character terms (學生證) are kept whole even when they contain a generic word (學生). */
    var keep = [];
    (Synonyms ? Synonyms.find(value) : []).forEach(function (term) {
      if (term.length < 3) return;
      var at = value.indexOf(term);
      if (at !== -1) keep.push([at, at + term.length]);
    });
    var words = STOP.concat(GENERIC, SLOT_QUERY_WORDS, ALWAYS_GENERIC, GATE_STRIP).map(compact).filter(function (w) { return w.length >= 2; })
      .sort(function (a, b) { return b.length - a.length; });
    var chars = value.split("");
    words.forEach(function (w) {
      var at = value.indexOf(w);
      while (at !== -1) {
        var end = at + w.length;
        if (!keep.some(function (k) { return at < k[1] && end > k[0] && !(at <= k[0] && end >= k[1]); })) for (var i = at; i < end; i++) chars[i] = " ";
        at = value.indexOf(w, at + 1);
      }
    });
    return chars.join("").split(" ").filter(function (w) { return w.length >= 2; });
  }
  /* Share of the titles that carry any of these forms. */
  function formShare(forms, stats) {
    if (!stats || !stats.n) return 0;
    var hit = 0;
    stats.titles.forEach(function (title) { if (forms.some(function (f) { return title.indexOf(f) !== -1; })) hit++; });
    return hit / stats.n;
  }
  /* The units a question is specific about. A unit is a list of ways to write one thing: a known term
     with its synonyms (亞大 = 亞洲大學), or one two-character piece. */
  function gateUnits(query, stats) {
    if (stats && stats.n < MIN_STATS_ITEMS) stats = null;   // too few notices to tell common words from specific ones
    var units = [], must = [], leftovers = [], unknownPieces = [], chain = [], droppedKnown = false, genericForms = GATE_STRIP.concat(ALWAYS_GENERIC).map(compact);
    function add(forms) {
      forms = unique(forms.map(compact).filter(function (f) { return f.length >= 2 && (!/^[a-z0-9]+$/.test(f) || f.length >= 3); }));
      /* A concept that is itself a kind of activity (特殊選才 = 特選) decides nothing. */
      if (!forms.length || forms.some(function (f) { return genericForms.indexOf(f) !== -1; })) return;
      /* Units that share a way of writing it (服務時數 / 志工) are one thing. */
      var twin = units.filter(function (u) { return u.some(function (f) { return forms.indexOf(f) !== -1; }); })[0];
      if (twin) forms.forEach(function (f) { if (twin.indexOf(f) === -1) twin.push(f); });
      else units.push(forms);
    }
    gateWords(query).forEach(function (run) {
      var rest = run;
      /* Known terms (with synonyms) first: 亞大 = 亞洲大學, AI代理人 = AI Agent. */
      (Synonyms ? Synonyms.find(run) : []).forEach(function (term) {
        var same = Synonyms.expand(term, { includes: false }).concat(Synonyms.expand(term + "大學", { includes: false }));
        if (same.some(function (f) { return genericForms.indexOf(compact(f)) !== -1; })) { rest = rest.split(term).join(" "); return; }
        if (formShare(same, stats) > GENERIC_SHARE) { droppedKnown = true; if (term.length >= 3) must.push(same.map(compact)); return; }
        add(same);
        /* A school or organisation name (not a topic with a synthetic 「…大學」 form): its short forms need a boundary. */
        var made = units[units.length - 1];
        if (made && made.join() === unique(same.map(compact).filter(function (f) { return f.length >= 2 && (!/^[a-z0-9]+$/.test(f) || f.length >= 3); })).join())
          made.isName = same.some(function (f) { return f !== term + "大學" && /(?:大學|學院|研究院|高中|中學|高級中等學校|高級中學|女中)$/.test(f); }) || /^[a-z]{3,6}$/.test(term);
        rest = rest.split(term).join(" ");
      });
      /* Latin names (gemini, notebook, codex) are specific pieces too. */
      (rest.match(/[a-z0-9]{3,}/g) || []).forEach(function (word) {
        if (formShare([word], stats) <= GENERIC_SHARE) add([word]);
      });
      rest.replace(/[a-z0-9]+/g, " ").split(" ").forEach(function (part) {
        var prevUnknown = false;
        for (var i = 0; i + 2 <= part.length; i++) {
          var g = part.slice(i, i + 2);
          if (QUESTION_FILLER.test(g)) { prevUnknown = false; continue; }
          /* Two overlapping pieces that no title has (績校 + 校對) are one unknown word (校對). */
          if (stats && !pieceCount(g, stats) && !/[我你他想要有的了嗎呢是在什麼麼哪得及還來去會能可]/.test(g)) { if (prevUnknown) { chain.push(g); if (chain.indexOf(part.slice(i - 1, i + 1)) === -1) chain.push(part.slice(i - 1, i + 1)); } prevUnknown = true; } else prevUnknown = false;
          var unknown = stats && !pieceCount(g, stats);
          if (isGeneric(g, stats) || unknown) { if (ALWAYS_GENERIC.indexOf(g) === -1 && genericForms.indexOf(g) === -1) (unknown ? unknownPieces : leftovers).push(g); continue; }
          add([g]);
        }
      });
    });
    /* Nothing known is specific, yet the question has words of its own (竹崎, 中文系): they are the subject, even
       when no title says them; a candidate that lacks all of them is about something else. */
    if (!units.length && !droppedKnown && (unknownPieces.length || leftovers.length)) unique(unknownPieces.length ? unknownPieces : leftovers).slice(0, 6).forEach(function (g) { add([g]); });
    units.chain = chain;
    units.must = must;   // common subject words (學生證) that cannot decide alone but still have to be in a title match
    return units;
  }
  /* Returns null when the question names nothing specific; else { pieces, test(text), cover(text) }. */
  function topicGate(query, stats) {
    var units = gateUnits(query, stats);
    if (!units.length) return null;
    var named = [];
    if (SearchQuery && SearchQuery.queryPlan && SearchQuery.taxonomyTopics) {
      /* A taxonomy topic counts only when the question names it with a specific word (還書 → 圖書館);
         a generic one such as 比賽 matches every contest and decides nothing. */
      var runs = gateWords(query), ids = (SearchQuery.queryPlan(clean(String(query).replace(YEAR_WORD, " "))).term_matches || [])
        .filter(function (m) { return m.kind === "topic" && runs.some(function (run) { return run.indexOf(compact(m.term)) !== -1; }) && !(compact(m.term).length >= 4 && units.some(function (u) { return u.indexOf(compact(m.term)) !== -1; })); }).map(function (m) { return m.id; });
      if (ids.length) named = SearchQuery.taxonomyTopics().filter(function (row) { return ids.indexOf(row.id) !== -1; });
    }
    /* A short name (師大, 中山, NTU) counts only as a name of its own, not as the tail of a longer one
       (彰師大, 台南一中, NTUE). Longer forms and single two-character pieces match anywhere. */
    var BOUNDARY_PREFIX = /(?:國立|私立|市立|縣立|台灣|轉知|檢送|辦理|主辦|由|與|及|於|至|向|的)$/;
    function prep(raw) {
      raw = String(raw == null ? "" : raw);
      if (Synonyms && Synonyms.ownEventText) raw = Synonyms.ownEventText(query, raw);
      return { c: compact(raw), s: " " + raw.toLowerCase().replace(/臺/g, "台").replace(/[^0-9a-z\u3400-\u9fff]+/g, " ") + " " };
    }
    function formIn(t, f, multi) {
      if (t.c.indexOf(f) === -1) return false;
      var ascii = /^[a-z0-9]+$/.test(f);
      if (!multi && !ascii) return true;
      if (ascii ? f.length > 5 : f.length > 3) return true;
      var at = t.s.indexOf(f);
      while (at !== -1) {
        var prev = t.s.charAt(at - 1), next = t.s.charAt(at + f.length);
        if (ascii ? !/[a-z0-9]/.test(prev) && !/[a-z0-9]/.test(next) : prev === " " || BOUNDARY_PREFIX.test(t.s.slice(Math.max(0, at - 2), at))) return true;
        at = t.s.indexOf(f, at + 1);
      }
      return false;
    }
    function met(t, unit) {
      return unit.some(function (f) { return formIn(t, f, !!unit.isName); });
    }
    function has(text) {
      var t = prep(text);
      return units.some(function (u) { return met(t, u); }) || named.some(function (row) { return SearchQuery.findTerms(t.c, row.terms).length; });
    }
    /* Share of the specific units that a title carries (order does not matter: 一日淡江營 = 淡江一日營). */
    function cover(text) {
      var t = prep(text);
      return units.filter(function (u) { return met(t, u); }).length / units.length;
    }
    /* Every common subject word of the question is in the text (「學生證遺失」: the 遺失物 list is not about 學生證). */
    function coversSubject(text) { var t = prep(text); return (units.must || []).every(function (u) { return met(t, u); }); }
    /* An unknown word of the question (校對): the quoted text has to say it. */
    function chainTest(text) { if (!(units.chain || []).length) return true; var c = compact(text); return units.chain.some(function (g) { return c.indexOf(g) !== -1; }); }
    return { pieces: units.map(function (u) { return u[0]; }), units: units, test: has, cover: cover, coversSubject: coversSubject, chainTest: chainTest };
  }
  function relatedAnnouncements(query, ranked, options, stats) {
    var asOf = options && /^\d{4}-\d{2}-\d{2}$/.test(String(options.asOf || "")) ? options.asOf : new Date().toLocaleDateString("en-CA", { timeZone: "Asia/Taipei" });
    var current = currentAcademicYear(asOf);
    var ownSchool = CAMPUS_LIFE.test(query) && !ASKS_OUTSIDE.test(query);
    var asksResult = ASKS_RESULT.test(query);
    return (ranked || []).filter(function (row) {
      if (ownSchool && OUTSIDE_TITLE.test(clean(row.item && row.item.title || ""))) return false;
      /* 得獎名單 is not how to write one (「閱讀心得報告怎麼寫」). */
      if (!asksResult && TITLE_RESULT.test(clean(row.item && row.item.title || ""))) return false;
      if (contradicts(query, row.item && row.item.title || "")) return false;
      return topicScore(row.item && row.item.title || "", query, stats) >= 0.5;
    }).slice(0, 3).map(function (row) {
      var item = row.item, year = Number((periodToken(item.title || "").match(/^\d+/) || [])[0]);
      var day = String(item.date || item.first_seen || "").slice(0, 10), note = "";
      if (year >= 90 && year < current) note = "這是 " + year + " 學年度的資料，可能已改變";
      else if (/^\d{4}-\d{2}-\d{2}$/.test(day) && (Date.parse(asOf) - Date.parse(day)) / 86400000 > 365) note = "這是 " + day.slice(0, 4) + " 年的資料，可能已改變";
      return { id: item.id, title: item.title, date: day, school_name: item.school_name || "", url: item.url || "", note: note };
    });
  }
  /* Question tokens. A split part (「學生證丟了」+「如何繳交」) takes its topics from the subject only:
     the words added for the part (繳交) would otherwise match any notice about handing something in. */
  function askedTokensFor(query, options) {
    if (!Tokens) return null;
    var asked = Tokens.tokenizeQuestion(query);
    if (options && options.tokenSubject) asked.topics = Tokens.tokenizeQuestion(options.tokenSubject).topics;
    return asked;
  }
  /* 語意檢索（qa-semantic.js）：options.semantic = semanticPlan(ids) 時，embedding 找到的文件也進候選，
     再與關鍵字排名合併（見 fuseSemantic）。沒有 options.semantic 時，行為和以前完全相同。 */
  var SEMANTIC_DEFAULT = { first: 0, weight: 1, k: 60, limit: 20, pointer: 0, school: 0 };
  /* ids: 文件編號（相似度高到低）；scores：對應的相似度（可省略）。tuning.pointer＝指標答案要求的最低相似度（0＝不用指標答案）；
     tuning.school＝指向學校自己的規定頁時的最低相似度（規定頁只有一百多份，最接近的一份比在幾千則公告裡最接近的可靠；0＝同 pointer）。 */
  /* facts: 和問題最接近的資訊條 [{ id, text, score }]（qa-semantic.js 的 search 回傳；可省略）。 */
  function semanticPlan(ids, tuning, scores, facts) {
    var t = Object.assign({}, SEMANTIC_DEFAULT, tuning || {}), rankOf = {}, list = [], scoreOf = {};
    (Array.isArray(ids) ? ids : []).forEach(function (id, i) {
      id = String(id || "");
      if (id && !Object.prototype.hasOwnProperty.call(rankOf, id) && list.length < t.limit) { rankOf[id] = list.length; list.push(id); if (scores && Number.isFinite(scores[i])) scoreOf[id] = scores[i]; }
    });
    var factRows = (Array.isArray(facts) ? facts : []).filter(function (f) { return f && f.id && f.text && Number.isFinite(f.score); })
      .map(function (f) { return { id: String(f.id), text: clean(f.text), score: f.score }; }).sort(function (a, b) { return b.score - a.score; }).slice(0, 12);
    return { ids: list, rank: rankOf, scores: scoreOf, first: t.first, weight: t.weight, k: t.k, pointer: t.pointer, school: t.school && t.pointer ? Math.min(t.school, t.pointer) : t.pointer,
      facts: factRows, fact: t.fact || 0, factSpan: t.factSpan || 0, factStrong: t.factStrong || 0 };
  }
  /* Words that pick one of a set: a notice about the other one is a different event, however close in meaning
     (「寒假輔導」 is not 「暑輔停課通告」; 「上學期」 is not 「下學期」). */
  var CONTRASTS = [
    [/寒假|寒輔|寒訓|寒休|寒期/, /暑假|暑輔|暑訓|暑期/],
    [/上學期/, /下學期/],
    [/第一次段考|一段/, /第二次段考|二段/, /第三次段考|三段/],
    [/高一/, /高二/, /高三/]
  ];
  function contradicts(query, text) {
    var q = clean(query), t = clean(text);
    return CONTRASTS.some(function (set) {
      var asked = set.filter(function (re) { return re.test(q); });
      if (asked.length !== 1) return false;
      return !asked[0].test(t) && set.some(function (re) { return re !== asked[0] && re.test(t); });
    });
  }
  /* 關鍵字引擎答不出來、但語意檢索有把握時：不編內容，指向最接近的官方資料（標題與它自己的摘要），請使用者點開確認。 */
  function semanticPointer(query, items, details, options, result) {
    var plan = options && options.semantic;
    if (!plan || !plan.pointer || !result || result.status === "answered" || result.mode === "chat" || result.crisis || result.undecided) return result;
    var byId = {};
    (items || []).forEach(function (item) { if (item && item.id) byId[String(item.id)] = item; });
    var picked = plan.ids.map(function (id) { return byId[id]; }).filter(function (item) { return item && !contradicts(query, item.title || ""); }).slice(0, 3);
    if (!picked.length) return result;
    var top = picked[0];
    /* Support: closeness in meaning alone is enough for a page of the school's rules, not for an announcement;
       an announcement also has to share a specific word of the question (its title or summary). */
    if (!isSchoolDoc(top)) {
      if (corpusStats === null) useCorpus(items);
      var gate = topicGate(normalizeVariants(stripSchoolNames(clean(query))), corpusStats);
      if (!gate || !gate.test(clean((top.title || "") + " " + (top.summary || "") + " " + (top.snippet || "")))) return result;
    }
    if (!(plan.scores[String(top.id)] >= (isSchoolDoc(top) && plan.school ? plan.school : plan.pointer))) return result;
    var title = clean(top.title || "官方資料").split("›").pop().trim(), note = clean(top.summary || top.snippet || "");
    if (note.length > 90) note = note.slice(0, 89) + "…";
    function source(item) {
      var url = /^https:///.test(String(item.url || "")) ? item.url : "";
      return { id: item.id, kind: url && (item.kind === "school_info" || item.kind === "school_handbook") ? "service" : "", title: clean(item.title || "官方資料"), url: url, school_id: item.school_id || item.school || "", school_name: item.school_name || "",
        date: String(item.date || item.first_seen || "").slice(0, 10), note: "依語意比對找到" };
    }
    var out = Object.assign({}, result, { status: "answered", mode: "semantic_pointer", query: query, evidence: [], key_points: [], also: [],
      summary: "依問題的意思，最接近的官方資料是「" + title + "」" + (note ? "：" + note : "") + "。這是比對語意找到的，細節請點開原文確認。",
      sources: [source(top)], related: picked.slice(1).map(function (item) { var s = source(item); return { id: s.id, title: s.title, date: s.date, school_name: s.school_name, url: s.url, note: "" }; }),
      limitation: "這份資料是依語意相近找到的，不一定直接回答你的問題；內容以官方原文為準。", plan: questionPlan(query) });
    try { out.reply = conversational(out); } catch (_) { /* the summary stands on its own */ }
    return out;
  }
  /* 資訊條（docs/data/qa-facts/）：學生手冊與學校網頁事先寫成一句一句、各自完整的事實，每條記著出處。
     問題和某一條夠接近時，直接用那一條回答並附上出處；引擎原本已經答了別份文件時不換掉（相似度分不出哪一份才答到，CI 整體測試裡換掉的多半原本就對）。
     比不到夠接近的資訊條：原本的答案不動（沒寫的事照實說沒找到）。沒有資訊條（模型沒載好、離線）時行為和以前相同。 */
  function factAnswer(query, items, options, result) {
    var plan = options && options.semantic, facts = plan && plan.facts;
    if (!facts || !facts.length || !plan.fact || !result || result.mode === "chat" || result.undecided) return result;
    /* Cursing at the school is answered by the chat layer, not with a rule that happens to be close in meaning. */
    if (new RegExp(PROFANITY.source, "i").test(clean(query))) return result;
    var byId = {};
    (items || []).forEach(function (item) { if (item && item.id) byId[String(item.id)] = item; });
    /* Support: closeness in meaning alone is not enough; the fact must also name what was asked (the question's
       specific word, the same gate the semantic pointer uses for announcements). */
    if (corpusStats === null) useCorpus(items);
    var gate = topicGate(normalizeVariants(stripSchoolNames(clean(query))), corpusStats);
    var usable = facts.filter(function (f) { return byId[f.id] && !contradicts(query, f.text) && (!gate || gate.test(f.text)); });
    var top = usable[0];
    if (!top || !(top.score >= plan.fact)) return result;
    /* Closeness in meaning finds the right rule but cannot tell whether it answers the question: only a very close
       fact (factStrong) is said as the answer; otherwise the closest few are shown as related rules. */
    var strong = plan.factStrong && top.score >= plan.factStrong;
    var answered = result.status === "answered" && result.mode !== "semantic_pointer";
    var lead = answered && result.sources && result.sources[0] ? String(result.sources[0].id) : "";
    /* Related rules only stand in for 「沒有找到」: an answer or a semantic pointer the engine already has stays. */
    if (!strong && result.status === "answered") return result;
    if (answered && lead !== top.id) return result;
    var picked = strong ? usable.filter(function (f) { return f.id === top.id && f.score >= top.score - (plan.factSpan || 0); }).slice(0, 2)
      : usable.filter(function (f) { return f.score >= top.score - 0.06; }).slice(0, 3);
    var docs = [];
    picked.forEach(function (f) { if (docs.indexOf(f.id) < 0) docs.push(f.id); });
    usable.forEach(function (f) { if (docs.indexOf(f.id) < 0 && docs.length < 3 && f.score >= top.score - 0.05) docs.push(f.id); });
    function titleOf(id) { return clean(byId[id].title || "官方資料").split("›").pop().trim(); }
    function link(id) { var it = byId[id]; return /^https:\/\//.test(String(it.url || "")) ? it.url : ""; }
    var item = byId[top.id], url = link(top.id), names = picked.map(function (f) { return f.id; }).filter(function (id, i, a) { return a.indexOf(id) === i; }).map(function (id) { return "「" + titleOf(id) + "」"; }).join("、");
    var out = Object.assign({}, result, { status: "answered", mode: strong ? "fact" : "fact_related", query: query, evidence: [], key_points: [], also: [], undecided: false,
      summary: picked.map(function (f) { return f.text; }).join(" "),
      sources: [{ id: item.id, kind: url && (item.kind === "school_info" || item.kind === "school_handbook") ? "service" : "", title: clean(item.title || "官方資料"), url: url,
        school_id: item.school_id || item.school || "", school_name: item.school_name || "", date: String(item.date || item.first_seen || "").slice(0, 10), note: "資訊條出處" }],
      related: docs.slice(1).map(function (id) { var it = byId[id]; return { id: it.id, title: clean(it.title || ""), date: String(it.date || "").slice(0, 10), school_name: it.school_name || "", url: link(id), note: "" }; }),
      limitation: strong ? "這是整理自" + names + "的重點，細節以官方原文為準。" : "這幾條是意思最接近的規定，不一定直接回答你的問題；沒寫到的請問相關處室。", plan: questionPlan(query) });
    out.reply = strong ? { text: picked[0].text, bullets: picked.slice(1).map(function (f) { return f.text; }), tail: "整理自" + names + "，細節請點開原文確認。" }
      : { text: "學校規定裡和你問的最接近的是這幾條：", bullets: picked.map(function (f) { return f.text; }), tail: "不一定直接回答你的問題；出處是" + names + "，沒寫到的請問相關處室。" };
    /* For the answer judge (docs/qa-judge.js): the facts shown, and the answer the engine had before them. */
    out.judge = { question: query, facts: picked.map(function (f) { return { id: f.id, text: f.text }; }), before: result };
    return out;
  }
  /* 答案裁判（Hugging Face Space 上的 4B 模型）回來後更正資訊條給的答案。分數＝「是」減「否」：
     ≤ JUDGE_NO 幾乎一定沒答到（標記的 229 組裡 90 次只錯 1 次）；≥ JUDGE_YES 才算有答到（約八成對）；中間不動。
     直接回答的那條沒答到 → 改成「相關規定」；相關規定裡沒答到的拿掉，全沒答到 → 回到引擎原本的答案；
     相關規定裡有一條答到 → 直接用它回答。 */
  var JUDGE_NO = -10, JUDGE_YES = 20;
  function factVerdict(result, scores) {
    var judge = result && result.judge;
    if (!judge || result.crisis || !Array.isArray(scores) || scores.length !== judge.facts.length || !scores.every(function (s) { return typeof s === "number" && isFinite(s); })) return result;
    var facts = judge.facts.map(function (f, i) { return { id: f.id, text: f.text, score: scores[i] }; });
    var kept = facts.filter(function (f) { return f.score > JUDGE_NO; });
    var title = result.sources && result.sources[0] ? clean(result.sources[0].title || "").split("›").pop().trim() : "";
    var done = function (out) { out = Object.assign({}, out); out.judged = true; delete out.judge; return out; };
    if (result.mode === "fact") {
      if (facts[0].score > JUDGE_NO) return result;
      if (!kept.length) return done(Object.assign({}, judge.before, { judged: true }));
      return done(Object.assign({}, result, { mode: "fact_related", reply: { text: "學校規定裡和你問的最接近的是這幾條：", bullets: kept.map(function (f) { return f.text; }),
        tail: "不一定直接回答你的問題" + (title ? "；出處是「" + title + "」" : "") + "，沒寫到的請問相關處室。" } }));
    }
    if (result.mode !== "fact_related") return result;
    var best = kept.slice().sort(function (a, b) { return b.score - a.score; })[0];
    if (best && best.score >= JUDGE_YES) {
      var same = kept.filter(function (f) { return f !== best && f.id === best.id && f.score >= JUDGE_YES; }).slice(0, 1);
      return done(Object.assign({}, result, { mode: "fact", reply: { text: best.text, bullets: same.map(function (f) { return f.text; }),
        tail: "整理自" + (title ? "「" + title + "」" : "學校規定") + "，細節請點開原文確認。" } }));
    }
    if (!kept.length) return done(Object.assign({}, judge.before));
    if (kept.length === facts.length) return result;
    return done(Object.assign({}, result, { reply: Object.assign({}, result.reply, { bullets: kept.map(function (f) { return f.text; }) }) }));
  }
  /* Keyword rows and semantic rows are merged by weighted reciprocal rank; the semantic top `first` documents go first. */
  function fuseSemantic(lexRows, semRows, plan) {
    var k = plan.k, w = plan.weight, entries = {}, order = [];
    function entry(row) { var id = String(row.item.id); if (!entries[id]) { entries[id] = { row: row }; order.push(id); } return entries[id]; }
    lexRows.forEach(function (row, i) { entry(row).lex = i; });
    semRows.forEach(function (row) { entry(row).sem = row.sem; });
    order.forEach(function (id) {
      var e = entries[id];
      e.fused = (e.lex !== undefined ? 1 / (k + e.lex + 1) : 0) + (e.sem !== undefined ? w / (k + e.sem + 1) : 0);
      if (e.sem !== undefined && e.sem < plan.first) e.fused += 10;
    });
    var topLex = lexRows.length ? lexRows[0].score : 0;
    return order.map(function (id) { return entries[id]; }).sort(function (a, b) {
      return b.fused - a.fused || (b.row.score - a.row.score);
    }).map(function (e) {
      /* A document found by meaning alone has a low keyword score; later steps compare scores, so it is lifted to the lead's level. */
      if (!e.row.lexOk && topLex && e.row.score < topLex) e.row.score = topLex;
      return e.row;
    });
  }
  function rank(query, items, details, options) {
    var plan = options && options.semantic && options.semantic.rank ? options.semantic : null;
    if (!plan) return rankKeyword(query, items, details, options, null);
    var ctx = { sem: plan, semRows: [] };
    var lexRows = rankKeyword(query, items, details, options, ctx);
    return fuseSemantic(lexRows, ctx.semRows, plan);
  }
  function rankKeyword(query, items, details, options, ctx) {
    query = normalizeVariants(stripSchoolNames(clean(query)));
    var asOf = options && /^\d{4}-\d{2}-\d{2}$/.test(String(options.asOf || "")) ? options.asOf : new Date().toLocaleDateString("en-CA", { timeZone: "Asia/Taipei" });
    var queryTokens = tokens(query), anchorTokens = anchors(query), literalTokens=literalAnchors(query), wanted = intent(query), detailMap = details || {}, slot = answerSlot(query);
    if (!SearchQuery || !queryTokens.length) return [];
    var sourceItems = Array.isArray(items) ? items : [];
    /* 學生手冊 has day-school and 進修部 versions of the same rules; use 進修部 only when asked. */
    sourceItems = eveningFilter(query, sourceItems);
    /* Rules quote old dates (「108年修訂」) but do not expire like announcements, so their
       text must not feed the announcement validity check. */
    var metadataDetails = {};
    sourceItems.forEach(function (item) { if (item && detailMap[item.id] && !isSchoolDoc(item)) metadataDetails[item.id] = detailMap[item.id]; });
    var metadataRows = SearchQuery.rank ? SearchQuery.rank(sourceItems, query, { asOf: options && options.asOf, details: metadataDetails, validity: Validity }) : [];
    var metadataById = {};
    metadataRows.forEach(function (row) { metadataById[row.item.id] = row; });
    var askedTokens = askedTokensFor(query, options);
    var gate = topicGate(query, corpusStats);
    var semMap = ctx && ctx.sem ? ctx.sem.rank : null;
    var rankedAll = sourceItems.map(function (item) {
      /* The school took this notice down: it can no longer be an answer. */
      if (detailMap[item.id] && detailMap[item.id].parse_status === "removed") return null;
      var semRank = semMap && Object.prototype.hasOwnProperty.call(semMap, item.id) ? semMap[item.id] : undefined, lex = true;
      var metadataRow = metadataById[item.id];
      var metadataScore = metadataRow ? metadataRow.score : SearchQuery.announcementScore(item, query);
      /* Token labels: one segment with the asked topic and the asked kind beats a title that
         merely shares a word. A notice can be found by a segment even when its title says nothing. */
      var tokenHit = askedTokens && item.tokens ? Tokens.match(item.tokens, askedTokens) : null;
      var tokenScore = tokenHit && tokenHit.topics ? tokenHit.score * 5 : tokenHit ? tokenHit.score : 0;
      if (!metadataScore && tokenHit && tokenHit.topics && tokenHit.kinds) metadataScore = tokenScore;
      var reviewed=Validity&&Validity.reviewedRecord?Validity.reviewedRecord(item):null;
      var reviewedText=reviewed?(reviewed.fragments||[]).map(function(f){return clean(f.keywords+" "+f.text);}).join(" "):"";
      var reviewedScore=scoreText(reviewedText,queryTokens,8);
      /* The title carries what was asked even though the search terms (which drop words like 能) found nothing. */
      var coverNow = gate ? gate.cover(item.title || "") : 0;
      if(!metadataScore&&!reviewedScore){if(coverNow>=0.6)metadataScore=20;else if(semRank===undefined)return null;else{metadataScore=20;lex=false;}}
      var titleScore = scoreText(item.title || "", queryTokens, 9);
      var overviewScore = scoreText(overview(item), queryTokens, 3);
      var body = detailText(detailMap[item.id]);
      var bodyScore = scoreText(body, queryTokens, 1);
      var keywordText = Array.isArray(item.keywords) ? item.keywords.join(" ") : "";
      var anchorScore = scoreText(clean(item.title || "") + " " + overview(item) + " " + keywordText + " " + body+" "+reviewedText, anchorTokens, 1);
      var reviewedNormalized=compact(reviewedText);
      var reviewedAnchorHits=literalTokens.filter(function(token){return reviewedNormalized.indexOf(token)!==-1;}).length;
      var reviewedCoverage=literalTokens.length?reviewedAnchorHits/literalTokens.length:0;
      var reviewedLongest=literalTokens.reduce(function(best,token){return reviewedNormalized.indexOf(token)!==-1?Math.max(best,token.length):best;},0);
      var reviewedBonus=reviewedScore?(45+Math.round(reviewedCoverage*120)):0;
      var intentBonus = 0, combined = clean(overview(item) + " " + body);
      /* The question names something specific: a notice that never mentions it cannot be the answer,
         and one whose title carries it beats one that only mentions it. */
      var gateBonus = 0;
      if (gate) {
        if (!gate.test(PROGRAM_ASK.test(query) ? clean(item.title || "") : clean(item.title || "") + " " + combined + " " + keywordText + " " + reviewedText)) { if (semRank === undefined) return null; lex = false; }
        var titleCover = gate.cover(item.title || "");
        gateBonus = titleCover >= 0.6 ? 350 + Math.round(titleCover * 200) : titleCover > 0 ? 60 : 0;
        /* Among notices that cover the specific words alike, the one whose title is the kind asked (比賽 = 競賽) comes first. */
        ["比賽", "競賽", "研習", "營隊", "講座", "工作坊", "說明會"].forEach(function (kind) {
          if (compact(query).indexOf(kind) !== -1 && synonymsOf(kind).some(function (f) { return compact(item.title || "").indexOf(f) !== -1; })) gateBonus += 80;
        });
      }
      wanted.forEach(function (key) { if (INTENTS[key].some(function (word) { return combined.indexOf(word) !== -1; })) intentBonus += 4; });
      var slotBonus = slot ? Math.min(30, cueHits(combined, slot) * 6) : 0;
      /* A title that is itself a schedule or a how-to answers 什麼時候 / 怎麼 questions directly. */
      var titleText = clean(item.title || "");
      if (wanted.indexOf("date") !== -1 && TITLE_TIME.test(titleText)) intentBonus += 200;
      if (wanted.indexOf("method") !== -1 && TITLE_METHOD.test(titleText)) intentBonus += 120;
      /* 何時／怎麼 questions want the notice that announces the event, not the list of
         who registered or won (自主學習成果發表 was answered with 決審名單). */
      /* 校慶、圖書館、社團、選組… asked by a student mean their own school's, not a
         university's open day or a 社團法人's camp. */
      if (CAMPUS_LIFE.test(query) && !ASKS_OUTSIDE.test(query) && OUTSIDE_TITLE.test(titleText)) intentBonus -= 350;
      /* Notices for 無學籍自學生 or staff are not what an enrolled student is asking about. */
      if (NARROW_AUDIENCE.test(titleText) && !NARROW_AUDIENCE.test(query)) intentBonus -= 250;
      if ((wanted.indexOf("date") !== -1 || wanted.indexOf("method") !== -1 || slot) && !ASKS_RESULT.test(query)) {
        if (TITLE_RESULT.test(titleText)) intentBonus -= 300;
        else if (TITLE_INFO.test(titleText)) intentBonus += 80;
      }
      /* A title that carries its own date, e.g. 重補修報名(7/20-7/21), answers 何時 directly. */
      if (wanted.indexOf("date") !== -1 && titleTime(titleText)) intentBonus += 120;
      /* 學測什麼時候 asks about the real exam, not a cram school's mock exam. */
      if (/學測|統測|分科測驗|會考/.test(query) && !/模擬|模考|擬真/.test(query) && /模擬考|模考|擬真/.test(titleText)) intentBonus -= 300;
      return { item:item,detail:detailMap[item.id]||null,text:combined,token:tokenHit,score:tokenScore+metadataScore+reviewedScore+reviewedBonus+titleScore+overviewScore+Math.min(bodyScore,80)+intentBonus+slotBonus+gateBonus+timeliness(item,query,asOf)-exclusivePenalty(query,item.title||""),anchorScore:anchorScore,gateCover:coverNow,reviewedMatch:reviewedScore>0,reviewedCoverage:reviewedCoverage,reviewedAnchorHits:reviewedAnchorHits,reviewedLongest:reviewedLongest,search_validity:metadataRow&&metadataRow.validity,lex:lex,sem:semRank };
    }).filter(Boolean);
    rankedAll.forEach(function (row) { row.lexOk = row.lex && row.score >= 8 && (!anchorTokens.length || row.anchorScore > 0 || row.gateCover >= 0.6 || row.reviewedMatch || anchorCoverage(row, anchorTokens) >= 0.6); });
    if (ctx) ctx.semRows = rankedAll.filter(function (row) { return row.sem !== undefined; });
    var ranked = rankedAll.filter(function (row) { return row.lexOk; }).sort(function (a, b) {
      return b.score - a.score || String(b.item.date || b.item.first_seen || "").localeCompare(String(a.item.date || a.item.first_seen || ""));
    });
    if (!ranked.length) return ranked;
    var strongReviewed=ranked.filter(function(row){return row.reviewedMatch&&row.reviewedLongest>=3&&row.reviewedAnchorHits>=2&&row.reviewedCoverage>=0.12;});
    if(strongReviewed.length){
      var related={};strongReviewed.forEach(function(row){related[row.item.id]=true;var record=Validity&&Validity.reviewedRecord?Validity.reviewedRecord(row.item):null;(record&&record.relations||[]).forEach(function(rel){if(rel.target_id)related[rel.target_id]=true;});});
      /* Reviewed records keep their score bonus but no longer remove every other
         announcement: a loose keyword overlap (e.g. 自主學習) hid the right answer. */
      if(strongReviewed.some(function(row){return row.reviewedCoverage>=0.5;}))ranked=ranked.filter(function(row){return related[row.item.id]||(row.reviewedMatch&&row.reviewedCoverage>=0.5)||!row.reviewedMatch&&row.score>=strongReviewed[0].score*0.6;});
    }
    ranked = newerEditionFirst(query, ranked, asOf);
    ranked = preferNewestRelated(query, ranked);
    if (!ranked.length) return ranked;
    var floor = Math.max(70, ranked[0].score * 0.4);
    return ranked.filter(function (row) { return row.score >= floor; });
  }
  function sentences(value) {
    return clean(value).split(/(?<=[。！？!?；;])|\n+/).map(clean).filter(function (row) { return row.length >= 8 && row.length <= 420 && !formTemplate(row); });
  }
  /* 「什麼時候／幾號」 asks for the day the thing happens, not the sign-up deadline, unless the question
     itself talks about signing up (報名、截止、期限、申請…). */
  /* 「學生證丟了怎麼辦」: a problem to solve is not answered by a notice that merely shares the subject. */
  var PROBLEM_ASK = /怎麼辦|丟了|弄丟|不見了|壞了|怎麼補|被罰|會怎樣|會怎麼樣/;
  var ASKS_WHEN = /什麼時候|何時|幾號|哪天|哪一天|哪幾天|幾月|日期|時間(?!表)/;
  var ASKS_SIGNUP = /要交|要繳|交件|繳件|繳費|要填|要上傳|要報|報名|截止|期限|申請|來得及|還能|還可以|最晚|索票|回覆|繳交|名額|收件|登記|到幾號|前要/;
  var EVENT_CUE = /訂於|定於|舉辦|舉行|演出|開幕|上課|活動日|展期|比賽日|競賽日|決賽|開課|首演|公演|辦理日期|活動時間|活動日期|(?<!報名|索票|領票|收件|繳交|申請|回覆|截止)(?:日期|時間)\s*[:：]/;
  var NOTICE_CUE = /錄取名單|公告於|放榜|審核後|公布|發文日期|發文字號/;
  var EVENT_WEAK = /日期|時間|辦理|開始/;
  var DEADLINE_CUE = /報名|截止|[日號)）]\s*(?:以)?前|前(?:完成|繳交|回覆|報名|上傳|送交|申請)|索票|回覆|期限|受理|繳交|收件|申請至|領票|劃位/;
  var POSTPONE = /延期|順延|改期|延至|改至|延後至|延後到|更改為|異動為|調整為|改為|改在/;
  function asksEventDate(query) { query = clean(query); return ASKS_WHEN.test(query) && !ASKS_SIGNUP.test(query); }
  var ONE_DATE = /(?:\d{2,4}\s*年\s*)?\d{1,2}\s*[月\/]\s*\d{1,2}\s*日?(?:\s*[（(][^）)]{1,4}[）)])?(?:\s*(?:上午|下午|晚上)?\s*\d{1,2}\s*[:：]\s*\d{2}(?:\s*[~～－-]\s*\d{1,2}\s*[:：]\s*\d{2})?)?/;
  /* The date a postponement sentence moves to (「原訂10/28，延至11/4」 → 11/4). */
  function postponedPhrase(text) {
    var m = POSTPONE.exec(text);
    if (!m) return "";
    var rest = text.slice(m.index + m[0].length), d = rest.match(ONE_DATE);
    return d ? clean(d[0]) : "";
  }
  function evidenceScore(sentence, queryTokens, wanted, plan, item) {
    var score = scoreText(sentence, queryTokens, 4), slot = plan && plan.answer_slot || "";
    var eventDate = !!(plan && plan.event_date);
    if (eventDate) slot = "";
    wanted.forEach(function (key) { if (INTENTS[key].some(function (word) { return sentence.indexOf(word) !== -1; })) score += 12; });
    if (slot) score += Math.min(72, cueHits(sentence, slot) * 24);
    var subjects = plan && plan.subject_terms || [];
    if (subjects.length) {
      var sentenceSubject = scoreText(sentence, subjects, 2);
      var titleSubject = scoreText(item && item.title || "", subjects, 3);
      score += Math.min(45, sentenceSubject + titleSubject);
    }
    if (/作者\s*[：:]|發[佈布]日期|最後更新日期/.test(sentence)) score -= 18;
    /* A 什麼時候 question is answered by a sentence that actually contains a date or time span. */
    if ((wanted.indexOf("date") !== -1 || slot === "deadline" || eventDate) && TIME_PHRASE.test(sentence)) score += 40;
    else if (slot === "deadline") score -= 20;   // 「還來得及嗎」 is answered by the date, not by 「如至截止日期…」
    if (eventDate) {
      if (!TIME_PHRASE.test(sentence) && !ONE_DATE.test(sentence)) score -= 120;
      if (EVENT_CUE.test(sentence)) score += 90; else if (EVENT_WEAK.test(sentence)) score += 10;
      if (DEADLINE_CUE.test(sentence)) score -= EVENT_CUE.test(sentence) ? 12 : 110;
      if (NOTICE_CUE.test(sentence) && !EVENT_CUE.test(sentence)) score -= 110;
    }
    /* A notice that moved the date: the new date wins over the original one. */
    if ((eventDate || wanted.indexOf("date") !== -1 || slot === "deadline") && POSTPONE.test(sentence) && postponedPhrase(sentence)) score += 130;
    return score;
  }
  /* A sentence that mostly repeats the notice's title tells the reader nothing new (the title is shown
     already): it is marked down when a notice's own sentences are ordered, so the one with content wins. */
  function echoPenalty(text, title) {
    if (!Composer || !Composer.echoRatio || !title) return 0;
    var ratio = Composer.echoRatio(text, title);
    return ratio >= 0.6 ? Math.round(12 + ratio * 24) : 0;
  }
  /* 「94年2月訂定，97年3月14日修訂」 at the top of a rule is its revision history, never an answer. */
  var REVISION_HISTORY = /^[\s\d年月日,，、.。()（）～~-]*(?:(?:校務會議|行政會議)?(?:訂定|修訂|修正|通過|核定|發布)[\s\d年月日,，、.。()（）]*)+$|^(?:中華民國|民國)?\s*\d{2,3}\s*年\s*\d{1,2}\s*月\s*\d{1,2}\s*日.{0,20}(?:校務會議|行政會議|部字第|號令|號函)/;
  /* Roster text (column headings 座號 學號 姓名 or masked names such as 王○明) is never quoted: the notice is pointed to instead. */
  /* 「…借書規定94年2月訂定，97年3月14日修訂，101年12月03日修訂」: a rule's amendment log, whatever words come first. */
  function revisionLog(text) {
    var t = clean(text);
    return t.length < 260 && (t.match(/(?:訂定|修訂|修正)/g) || []).length >= 2 && (t.match(/\d{2,3}\s*年/g) || []).length >= 2;
  }
  var ROSTER_TEXT = /座號.{0,12}學號|學號.{0,12}姓名|班級.{0,6}座號|姓名.{0,8}(?:課程|班級|座號)|[\u4e00-\u9fff][〇○O◯][\u4e00-\u9fff]|自動播放下一集/;
  function openBracket(text) {
    var s = String(text || "");
    return [["（", "）"], ["(", ")"]].some(function (p) { return s.split(p[0]).length > s.split(p[1]).length; });
  }
  function candidateQualifies(candidate, plan) {
    if (REVISION_HISTORY.test(clean(candidate.text)) || ROSTER_TEXT.test(clean(candidate.text)) || revisionLog(candidate.text)) return false;
    /* A bare fragment such as 「記警告。」 cut from a list says nothing on its own. */
    if (compact(candidate.text).replace(/[。，、；：.,;:]/g, "").length < 8) return false;
    /* A line cut at a page or line break inside a bracket (「…（例如排汗」) is half a sentence. */
    if (openBracket(candidate.text)) return false;
    var slot = plan && plan.answer_slot || "";
    if (!slot) return candidate.score >= 4;
    var hits = cueHits(candidate.text, slot);
    if (slot === "deadline" && TIME_PHRASE.test(candidate.text)) return true;
    if (slot === "requirement" || slot === "destination" || slot === "class_place" || slot === "deadline" || slot === "contact" || slot === "fee") return hits > 0;
    return hits > 0 || candidate.score >= 18;
  }
  function fragmentEvidence(row,queryTokens,wanted,query,plan){if(!Validity||!row.validity||!Array.isArray(row.validity.fragments))return[];var open=Validity.requiresOpenWindow(query);
    var c=Validity.usableFragments(row.validity,query).map(function(f){var score=evidenceScore(clean(f.keywords+" "+f.text),queryTokens,wanted,plan,row.item);if(f.status==="ACTIVE"||f.status==="ACTIVE_WINDOW")score+=8;if(f.status==="FUTURE"&&open)score+=16;if(f.answer_policy==="current_negative"&&open)score+=24;if(f.status==="UNCONFIRMED")score+=3;return{text:f.text,score:score,item:row.item,fragment:f};}).filter(function(x){return candidateQualifies(x,plan);}).sort(function(a,b){return b.score-a.score;});
    if(!c.length)return c;var floor=Math.max(4,c[0].score*.60);return c.filter(function(x){return x.score>=floor;});}
  function smoothEvidence(value) {
    var text = clean(value).replace(/^[•●▪▫◆◇※*\-–—]+\s*/, "")
      .replace(/^(?:說明|公告內容|主旨|注意事項|辦理方式|相關資訊)\s*[：:]\s*/i, "")
      .replace(/\s*詳情請(?:參閱|見).*$/i, "").trim();
    if (text.length > 170) text = Composer && Composer.cutText ? Composer.cutText(text, 170) : text.slice(0, 168).replace(/[，、；;：:]?[^，。！？!?；;]{0,22}$/, "") + "…";
    return text;
  }
  function questionPlan(query) {
    var wanted = intent(query);
    return {
      intents: wanted,
      answer_slot: answerSlot(query),
      subject_terms: subjectTerms(query),
      wants_latest: wanted.indexOf("status") !== -1 || /最新|最近|現在|目前/.test(query),
      yes_no: wanted.indexOf("yesno") !== -1,
      wants_steps: wanted.indexOf("method") !== -1,
      event_date: asksEventDate(query),
    };
  }
  function answerLines(evidence, sources) {
    var sourceTitles = {};
    (sources || []).forEach(function (item) { sourceTitles[item.id] = clean(item.title || "官方公告"); });
    var multiple = (sources || []).length > 1, seen = {};
    return (evidence || []).map(function (row) {
      var fact = smoothEvidence(row.text), key = compact(fact);
      if (!fact || seen[key]) return "";
      seen[key] = true;
      return (multiple ? (sourceTitles[row.announcement_id] || "官方公告") + "：" : "") + fact;
    }).filter(Boolean).slice(0, 4);
  }
  function evidenceLimitation(evidence, sources, plan, validityWarnings) {
    validityWarnings = unique((validityWarnings || []).map(clean).filter(Boolean));
    if (validityWarnings.length) return validityWarnings.slice(0, 2).join(" ");
    if (!evidence.length) return "沒有足夠的官方原文可供核對。";
    if(sources.length>1&&sources.some(function(i){return i.validity&&i.validity.relations&&i.validity.relations.length;}))return"這些公告有更正或補充關係；只合併明確指定的部分，其餘內容不得自行視為被取代。";
    if (sources.length > 1) return "找到多則不同公告，已分開列出；不能把不同活動的日期或資格互相拼接。";
    if (plan.wants_latest) return "這是本站目前已抓到的最新官方資料；校方若尚未發布，系統不會自行補出答案。";
    return "答案只涵蓋目前可讀取的官方公告正文與附件文字；OCR 辨識內容仍應以原附件核對。";
  }
  /* Natural answers from fixed templates (no AI model): who said it and when, then the fact.
     For 什麼時候 questions the date or time span leads the sentence. */
  function sourceLabel(item) {
    var school = clean(item && item.school_name || ""), day = String(item && (item.date || item.first_seen) || "").slice(0, 10);
    var when = /^\d{4}-\d{2}-\d{2}$/.test(day) ? Number(day.slice(5, 7)) + " 月 " + Number(day.slice(8, 10)) + " 日" : "";
    var title = clean(item && item.title || "").replace(/^[【\[][^】\]]{1,12}[】\]]\s*/, "").replace(/^📢\s*/, "");
    if (title.length > 26) title = title.slice(0, 25) + "…";
    if (!title) return "根據" + (school ? school + (when ? " " + when : "") + "的" : "") + "官方公告";
    return "根據" + (school || "校方") + (when ? " " + when : "") + "的公告「" + title + "」";
  }
  var TIME_PHRASE = /(?:(?:\d{2,4}\s*年\s*)?\d{1,2}\s*[月\/]\s*\d{1,2}\s*日?\s*(?:[（(][^）)]{1,4}[）)])?\s*(?:上午|下午|中午|晚上)?\s*(?:(?:\d{1,2}[:：]\d{2}|[\d一二三四五六七八九十]{1,3}\s*[時點](?:\s*[\d一二三四五六七八九十]{1,3}\s*分)?)(?:\s*[~～－-]\s*\d{1,2}[:：]\d{2})?)?\s*(?:[~～至到－-]|起至)\s*(?:\d{2,4}\s*年\s*)?(?:\d{1,2}\s*[月\/]\s*\d{1,2}\s*日?|\d{1,2}\s*日)\s*(?:[（(][^）)]{1,4}[）)])?\s*(?:上午|下午|中午|晚上)?\s*(?:(?:\d{1,2}[:：]\d{2}|[\d一二三四五六七八九十]{1,3}\s*[時點](?:\s*[\d一二三四五六七八九十]{1,3}\s*分)?)(?:\s*[~～－-]\s*\d{1,2}[:：]\d{2})?)?(?:\s*止)?)|(?:(?:\d{2,4}\s*年\s*)?\d{1,2}\s*[月\/]\s*\d{1,2}\s*日?\s*(?:[（(][^）)]{1,4}[）)])?\s*(?:上午|下午|中午|晚上)?\s*(?:(?:\d{1,2}[:：]\d{2}|[\d一二三四五六七八九十]{1,3}\s*[時點](?:\s*[\d一二三四五六七八九十]{1,3}\s*分)?)(?:\s*[~～－-]\s*\d{1,2}[:：]\d{2})?)?(?:\s*(?:前|止|起))?)/;
  function timePhrase(text) {
    var match = clean(text).match(TIME_PHRASE);
    if (!match) return "";
    var md = match[0].match(/(\d{1,2})\s*[月\/]\s*(\d{1,2})/);
    if (md && (Number(md[1]) < 1 || Number(md[1]) > 12 || Number(md[2]) < 1 || Number(md[2]) > 31)) return "";
    return clean(match[0]);
  }
  function endSentence(text) {
    text = clean(text).replace(/[；;，,、：:]+$/, "");
    return text && !/[。！？!?…]$/.test(text) ? text + "。" : text;
  }
  function titleYearIsCurrent(item, asOf) {
    var year = Number((periodToken(item && item.title || "").match(/^\d+/) || [])[0]);
    return year >= 90 && year >= currentAcademicYear(asOf || new Date().toISOString().slice(0, 10));
  }
  function oldNote(item, asOf) {
    var year = Number((periodToken(item && item.title || "").match(/^\d+/) || [])[0]);
    var current = currentAcademicYear(asOf || new Date().toISOString().slice(0, 10));
    if (year >= 90 && year < current) return "提醒：這是 " + year + " 學年度的公告，現在的做法可能已經改變。";
    /* A title that names this school year (or a later one) is current whenever it was posted. */
    if (year >= current) return "";
    var day = String(item && (item.date || item.first_seen) || "").slice(0, 10);
    if (/^\d{4}-\d{2}-\d{2}$/.test(day) && asOf && (Date.parse(asOf) - Date.parse(day)) / 86400000 > 365) return "提醒：這是 " + day.slice(0, 4) + " 年的公告，現在的做法可能已經改變。";
    return "";
  }
  function composeSummary(evidence, sources, wanted, plan, asOf, content) {
    var lead = evidence.length ? smoothEvidence(evidence[0].text) : "";
    if (!lead) return "我沒有在公告裡找到能回答這題的內容。";
    if(sources.length>1&&sources.some(function(i){return i.validity&&i.validity.relations&&i.validity.relations.length;}))return"這幾則公告互相修正或補充，下面依官方指定的範圍合併整理；沒有被點名修改的部分，仍以原公告為準。";
    var first = sources.filter(function (item) { return item.id === evidence[0].announcement_id; })[0] || sources[0] || {};
    var fact = endSentence(lead.replace(/^(?:[一二三四五六七八九十]+、|\(?\d{1,2}\)?[、.．])\s*/, ""));
    var slot = plan && plan.answer_slot || "", asksTime = slot === "deadline" || wanted.indexOf("date") !== -1;
    var when = asksTime && !content ? (postponedPhrase(lead) || timePhrase(lead)) : "";
    /* A postponed event leads with its new time (改期後的時間是…); a date that is only in the sentence stays in the sentence. */
    var moved = asksTime && !content ? postponedPhrase(lead) : "";
    var text = content && content.kind === "summary" ? sourceLabel(first) + "：" + fact : moved ? "改期後的時間是 " + moved + "。" + sourceLabel(first) + "，" + fact : sourceLabel(first) + "，" + fact;
    if (sources.length > 1) text += "還有 " + (sources.length - 1) + " 則相關公告，放在下方的參考資料裡；它們是不同的事項，日期和資格請分開確認。";
    var note = oldNote(first, asOf);
    return note ? text + note : text;
  }
  /* 重點整理: pull labelled facts (截止, 時間, 地點, 方式, 對象, 費用) out of the official
     text with fixed rules, so the answer reads as a short checklist instead of a quote. */
  var POINT_RULES = [
    { label: "截止", cue: /截止|期限|前.{0,8}(?:完成|報名|繳交|上傳|送交|填寫|申請)|止[。，；]?$|受理至|報名至|至.{0,24}止/, needTime: true },
    { label: "時間", cue: /時間|日期|期程|舉行|辦理|舉辦|開始|上課|考試|報到|於\s*\d/, needTime: true },
    { label: "地點", cue: /地點|場地|教室|會議室|禮堂|體育館|圖書館|活動中心|\d+\s*樓|大樓|操場|校區/ },
    { label: "方式", cue: /登入|填寫|上網報名|線上報名|網路報名|線上填|報名方式|申請方式|辦理方式|請至.{0,20}(?:報名|申請|繳交|填寫|登記|領取)|請於.{0,30}(?:繳交|送交|上傳|填寫|報名)|繳交至|送交至|掃描.{0,6}(?:QR|條碼)/i },
    { label: "對象", cue: /(?:對象|資格|適用對象)\s*[：:]|^(?:限|開放).{0,12}(?:學生|年級|同學)/ },
    { label: "費用", cue: /費用|新臺幣|新台幣|\d+\s*元|免費|報名費/ }
  ];
  var PHONE = /(?:\(?0\d{1,2}\)?[-\s]?)?\d{3,4}[-\s]?\d{3,4}(?:\s*(?:分機|#)\s*\d+)?/g;
  var PLACE = /(?:於|在|至)\s*([^，。；、\s]{0,12}?(?:禮堂|教室|會議室|體育館|圖書館|活動中心|\d+\s*樓|大樓|操場|校區|中心|館))/;
  function pointValue(clause, label, time) {
    var labelled = clause.match(new RegExp("(?:" + label + "|報名時間|活動時間|活動地點|上課地點|報名方式|申請方式|參加對象|申請資格)\\s*[：:]\\s*(.+)$"));
    var value = labelled ? labelled[1] : clause;
    if ((label === "截止" || label === "時間") && time) value = time;
    if (label === "地點" && !labelled) { var place = clause.match(PLACE); if (place) value = place[1]; }
    value = value.split(/[，,]\s*(?=洽詢|聯絡|電話|詳見|詳情)/)[0];
    /* Stop at the next numbered item or field label when the text has no full stops. */
    value = value.split(/\s+(?=[一二三四五六七八九十]+、|\(?\d{1,2}\)?[、.．)]\s*\S|備註|◆|※|【|[\u4e00-\u9fff]{2,6}\s*[：:])/)[0];
    if (label === "費用") { var fee = value.match(/[\u4e00-\u9fff]{0,6}費?\s*[：:]?\s*(?:新[臺台]幣\s*)?[\d,]+\s*元整?|免費/); if (!fee) return ""; value = fee[0]; }
    if (label === "地點") value = value.split(/\s*[）)、，,]/)[0];
    if (label === "地點" && !placeLike(value)) return "";
    value = balanceBrackets(value.replace(/^[【\[（(\s]+/, ""));
    value = clean(value.replace(PHONE, "").replace(/^(?:[一二三四五六七八九十]+、|\(?\d{1,2}\)?[、.．])\s*/, "").replace(/[，、；;：:。]+$/, ""));
    return Composer && Composer.cutText ? Composer.cutText(value, label === "方式" ? 200 : 60) : value.length > 60 ? value.slice(0, 58) + "…" : value;
  }
  /* Drop a stray closing bracket at the end, keep a matched one: 「11月15日（日）」 stays whole. */
  function balanceBrackets(value) {
    var pairs = [["（", "）"], ["(", ")"], ["【", "】"], ["[", "]"]];
    var count = function (text, ch) { return text.split(ch).length - 1; };
    for (var guard = 0; guard < 4; guard++) {
      var last = value.slice(-1), pair = pairs.filter(function (p) { return p[1] === last; })[0];
      if (!pair || count(value, pair[0]) >= count(value, pair[1])) break;
      value = value.slice(0, -1).replace(/\s+$/, "");
    }
    return value.replace(/\s+$/, "");
  }
  /* 「2026年10月29日」「115年10月29日」「10/29」 → "10-29" (month-day), to compare with the posting date. */
  function monthDay(text) {
    var m = String(text || "").match(/(\d{1,2})\s*(?:月|\/|-)\s*(\d{1,2})(?!.*\d{1,2}\s*(?:月|\/)\s*\d)/);
    return m ? Number(m[1]) + "-" + Number(m[2]) : "";
  }
  /* options.published: the notice's own date. A 時間 equal to it is the posting date, not the event. */
  var REVISION_DATE = /(?:會議|大會|委員會)\s*(?:修訂|修正|訂定|制訂|通過|決議)|(?:修訂|修正|訂定|公布|備查|核備)\s*$|字第\s*\d+\s*號|函\s*(?:備查|核備|頒)/;
  function keyPoints(text, options) {
    var clauses = [], published = String(options && options.published || "").slice(0, 10);
    var postedDay = /^\d{4}-\d{2}-\d{2}$/.test(published) ? Number(published.slice(5, 7)) + "-" + Number(published.slice(8, 10)) : "";
    clean(text).split(/(?<=[。！？!?；;])|\n+/).map(clean).forEach(function (sentence) {
      if (sentence.length < 4 || sentence.length > 300) return;
      /* Long sentences often carry two facts (deadline, then event time and place).
         Commas inside numbers (新臺幣 100,000 元) are not clause breaks. */
      if (sentence.length > 30 && !/[^\d\s][：:]/.test(sentence)) sentence.split(/，|,(?!\d{3}(?!\d))/).map(clean).forEach(function (part) { if (part.length >= 4) clauses.push(part); });
      else clauses.push(sentence);
    });
    var points = [], used = {};
    clauses.forEach(function (clause) {
      if (PERSON_NAME_RE.test(clause)) return;
      POINT_RULES.forEach(function (rule) {
        if (used[rule.label] >= (rule.label === "方式" ? 2 : 1) || !rule.cue.test(clause)) return;
        var time = timePhrase(clause);
        if (rule.needTime && !time) return;
        if (rule.label === "時間" && /前$|止$/.test(time)) return;
        /* 「98 年 1 月 19 日校務會議修訂」 is when a rule was revised, not a time to act on (unless the date was asked). */
        if (rule.label === "時間" && !(options && options.asksWhen) && REVISION_DATE.test(clause)) return;
        if (rule.label === "時間" && used["截止"] && /截止|期限|前完成|前繳交/.test(clause)) return;
        if (rule.label === "時間" && (/(?:公告|發布|發佈|發文|張貼|更新)日期|\d\s*日\s*(?:公告|發布|發佈|函|來函|發文)/.test(clause) || postedDay && monthDay(time) === postedDay && !/舉行|舉辦|上課|考試|報到|開始|開幕|比賽|活動時間/.test(clause))) return;
        var value = pointValue(clause, rule.label, time);
        if (!value || value.length < 3 || !/[\u4e00-\u9fff\d]/.test(value) || points.some(function (p) { return p.value === value; })) return;
        used[rule.label] = (used[rule.label] || 0) + 1;
        points.push({ label: rule.label === "費用" && /獎金|獎勵|獎品|獎額/.test(value) ? "獎金" : rule.label, value: value });
      });
    });
    var order = ["截止", "時間", "地點", "方式", "對象", "費用", "獎金"];
    return points.sort(function (a, b) { return order.indexOf(a.label) - order.indexOf(b.label); }).slice(0, 6);
  }
  var PERSON_NAME_RE = /\d{3}\s*[\u4e00-\u9fff]{2,3}\s*同學|[\u4e00-\u9fff]{2,3}\s*(?:小姐|先生|女士|主任|組長|老師|教授|校長)|電洽|洽詢|聯絡人|承辦人/;
  /* Replies when no sentence answers the question, written to sound like a person who
     checked the notices: say what was looked for, what the closest notice says in its
     title (a date such as (7/20-7/21) often answers 何時), whether that is already past,
     and who at school can confirm. Fixed templates only. */
  var OFFICE_RULES = [
    { office: "教務處", re: /寒輔|暑輔|寒假輔導|暑期輔導|暑假輔導|課業輔導|課輔|考|成績|選課|選修|微課程|加深加廣|選組|類組|社會組|自然組|轉組|重補修|補考|課表|學測|統測|分科|英聽|英檢|檢定|自主學習|學生證/ },
    { office: "輔導室", re: /升學|繁星|個人申請|特殊選才|學習歷程|志願|科系|輔導/ },
    { office: "學務處", re: /社團|請假|公假|缺曠|獎懲|銷過|愛校服務|制服|校服|服儀|校慶|運動會|畢業典禮|志工|服務學習|校車|交通車|晚自習|班聯會|營隊|比賽|競賽|獎學金|助學金/ },
    { office: "總務處", re: /學雜費|代辦費|繳費|註冊費|停車|午餐|便當/ },
    { office: "健康中心", re: /健康檢查|健檢|疫苗|體檢/ },
    { office: "圖書館", re: /圖書館|借書|還書|借還|借閱|續借|逾期|閱覽|自修室|自習室/ }
  ];
  /* Official office pages, from the site navigation recorded in scraper/discovery_report.md.
     Shown when the announcements cannot answer, so the student still knows where to look. */
  var OFFICE_PAGES = {
    cysh: {
      "教務處": "https://www.cysh.cy.edu.tw/p/412-1008-579.php",
      "輔導室": "https://www.cysh.cy.edu.tw/p/412-1008-1431.php",
      "學務處": "https://www.cysh.cy.edu.tw/p/412-1008-946.php",
      "總務處": "https://www.cysh.cy.edu.tw/p/412-1008-228.php",
      "健康中心": "https://www.cysh.cy.edu.tw/p/412-1008-626.php",
      "圖書館": "https://www.cysh.cy.edu.tw/p/412-1008-1376.php"
    }
  };
  var SCHOOL_SHORT = { cysh: "嘉中", cygsh: "嘉女" };
  function officeLink(query, schoolId) {
    var hit = OFFICE_RULES.filter(function (row) { return row.re.test(query); })[0];
    var url = hit && OFFICE_PAGES[schoolId] && OFFICE_PAGES[schoolId][hit.office];
    return url ? { office: hit.office, label: (SCHOOL_SHORT[schoolId] || "") + hit.office + "網頁", url: url } : null;
  }
  function officeHint(query) {
    var hit = OFFICE_RULES.filter(function (row) { return row.re.test(query); })[0];
    return hit ? "想確認的話，可以問導師或" + hit.office + "。" : "想確認的話，可以問導師或相關處室。";
  }
  var SUBJECT_STRIP = /怎麼辦|怎麼選|怎麼報名|怎麼申請|怎麼請|怎麼繳|怎麼查|要去哪裡|請問|我想知道|想知道|可以幫我|幫我|什麼時候|何時|哪一天|哪天|哪幾天|幾號|幾點|要怎麼|怎麼|如何|在哪裡|在哪|哪裡|去哪|有沒有|有什麼|有哪些|是什麼|是否|需不需要|要不要|可以|需要|一定要|的時間|時間|日期|報名|申請|辦法|規定|呢|嗎|吧|啊|是|要|[？?！!。，,、\s]/g;
  var askedYearNow = 0;   // set while answer() retries a 「115年」 question without the year
  var YEAR_WORD = /(?:民國\s*)?1[0-2]\d\s*(?:學年度?|年)(?:第?\s*[一二12]\s*學期)?/g;
  var YEAR_ASK = new RegExp(YEAR_WORD.source);
  function questionSubject(query) {
    var rest = clean(query).replace(YEAR_WORD, "").replace(SUBJECT_STRIP, "").replace(/(?:要|需要|得)?(?:繳交|交出|上交|交)$/, "");
    return rest.length >= 2 && rest.length <= 12 ? rest : "";
  }
  function ordinalOf(text) { var m = String(text).match(/第\s*([一二三四五12345])\s*次/); return m ? "一二三四五".indexOf(m[1]) + 1 || Number(m[1]) : 0; }
  /* A date written in the title, e.g. (7/20-7/21), (9/12前), 「至11/27止」. */
  function titleTime(title) {
    title = clean(title);
    var paren = title.match(/[（(]([^（）()]{0,14}\d{1,2}\s*[\/月]\s*\d{1,2}[^（）()]{0,14})[）)]/);
    if (paren) return clean(paren[1]);
    var phrase = timePhrase(title);
    if (phrase) return phrase;
    var m = title.match(/\d{1,2}\s*[\/月]\s*\d{1,2}\s*日?\s*(?:[（(][^）)]{1,4}[）)])?\s*(?:前|止|起|截止)?/);
    return m ? clean(m[0]) : "";
  }
  function lastTitleDay(fact, item) {
    var all = String(fact).match(/(\d{1,2})\s*[\/月]\s*(\d{1,2})/g);
    if (!all) return "";
    var md = all[all.length - 1].match(/(\d{1,2})\s*[\/月]\s*(\d{1,2})/), base = String(item && item.date || "").slice(0, 10);
    var month = Number(md[1]), day = Number(md[2]), year = Number(base.slice(0, 4));
    if (!year || month < 1 || month > 12 || day < 1 || day > 31) return "";
    var iso = year + "-" + String(month).padStart(2, "0") + "-" + String(day).padStart(2, "0");
    if (iso < base && Number(base.slice(5, 7)) - month > 6) iso = (year + 1) + iso.slice(4);
    return iso;
  }
  function insufficientSummary(related, asOf, query, scopeLabel) {
    query = clean(query || "");
    var subject = questionSubject(query), where = scopeLabel ? scopeLabel + "的" : "";
    if (!related || !related.length) {
      return (subject ? where + "公告和規定裡沒有找到跟「" + subject + "」有關的內容" : where + "公告和規定裡沒有找到能回答這題的內容") +
        "，可能學校還沒公告，或寫在讀不到的附件裡。" + officeHint(query);
    }
    var top = related[0], day = String(top.date || "").slice(0, 10), title = clean(top.title);
    var when = /^\d{4}-\d{2}-\d{2}$/.test(day) ? Number(day.slice(5, 7)) + "/" + Number(day.slice(8, 10)) : "";
    var asksTime = /什麼時候|何時|哪一天|哪天|哪幾天|幾號|幾點|日期|時間|截止|期限|到什麼時候/.test(query);
    var askedOrdinal = ordinalOf(query), topOrdinal = ordinalOf(title);
    if (askedOrdinal && topOrdinal && askedOrdinal !== topOrdinal) {
      return "目前只看到第" + "一二三四五".charAt(topOrdinal - 1) + "次的公告「" + title + "」" + (when ? "（" + when + "）" : "") +
        "，第" + "一二三四五".charAt(askedOrdinal - 1) + "次的還沒公告。" + officeHint(query);
    }
    /* The closest match is last year's (or not the year asked for): say that plainly instead of
       sending the user to an old notice. 「115 學年度的還沒公告，最近一次是 114 學年度的…」 */
    var topYear = Number((periodToken(title).match(/^\d+/) || [])[0]) || 0;
    var askedYear = Number((query.match(/(1[0-2]\d)\s*(?:學年度?|年)/) || [])[1]) || askedYearNow;
    var wantYear = askedYear || (asOf ? currentAcademicYear(asOf) : 0);
    if (topYear >= 90 && wantYear && topYear < wantYear) {
      var topic = subject || "這項資料";
      return wantYear + " 學年度的「" + topic + "」我還沒看到公告。最近一次是 " + topYear + " 學年度的「" + title + "」" +
        (when ? "，那次是 " + when + " 公告的" : "") + "，時間和做法可以參考，但今年可能不一樣。" +
        (asksTime ? "等新的公告出來我就查得到；急的話直接問導師或承辦處室。" : officeHint(query));
    }
    var fact = asksTime ? titleTime(title) : "";
    if (fact) {
      var last = lastTitleDay(fact, top), past = last && asOf && last < asOf;
      return "「" + title + "」" + (when ? "（" + when + " 公告）" : "") + "標題寫的時間是 " + fact + "。" +
        (past ? "這次已經過了，新的一次還沒看到公告。" + officeHint(query) : "細節請點開公告確認。") + (top.note && !past ? "提醒：" + top.note + "。" : "");
    }
    return "公告內文沒有直接寫到這點。最相關的是 " + (when ? when + " 的" : "") + "「" + title + "」，答案可能在內文或附件裡，點開看看" +
      (top.note ? "；" + top.note : "") + "。";
  }
  function validityFor(row, options) {
    return Validity ? Validity.analyze(row.item, row.detail, options || {}) : { status: "UNCONFIRMED", answer_policy: "warn", warnings: ["公告效力模組未載入，不能確認目前狀態。"] };
  }
  function expiredAnswer(query, rows) {
    var sources = rows.slice(0, 4).map(function (row) {
      return Object.assign({}, row.item, { validity: row.validity });
    });
    var lines = rows.slice(0, 3).map(function (row) {
      var date = row.validity.latest_deadline || row.validity.latest_event;
      return clean(row.item.title || "相關公告") + "：本次期限或事件" + (date ? "已於 " + date + " " : "已經") + "結束。";
    });
    return { status: "answered", query: query,
      summary: "找到的相關官方公告已超過明確期限；不能用它證明現在仍可申請、報名或辦理。",
      answer_lines: lines, limitation: "目前未找到可確認仍有效的更新公告；若校方另有新公告，應以新公告為準。",
      confidence: "medium", plan: questionPlan(query), evidence: [], sources: sources,
      validity_warnings: ["過期公告只作歷史依據，不作目前有效證明。"] };
  }
  function safeSource(row, options) {
    var item=row.item||row;
    return { id:item.id, title:clean(item.title||"官方公告"), school_id:item.school_id||item.school||"",
      school_name:item.school_name||"", url:item.url||"", date:item.date||item.first_seen||"",
      category:item.category||"", condensed:!!item.body_condensed, validity:row.validity||validityFor({item:item,detail:row.detail||null},options) };
  }
  function personalDataAnswer(query, ranked, options, rosterOnly) {
    ranked.forEach(function(row){row.validity=validityFor(row,options);});
    var top = ranked[0] && ranked[0].item, topDay = top ? shortDay(String(top.date || top.first_seen || "").slice(0, 10)) : "";
    var where = top && top.title ? "「" + clean(top.title).slice(0, 40) + "」" : "";
    return { status:"answered", query:query, privacy_limited:true,
      summary: rosterOnly && where
        ? "找到的是" + (topDay ? " " + topDay + " 的" : "") + where + "，這是一份名單；本站不轉述名單上的學生資料，請點開官方公告自己查看。"
        : "這個問題可能涉及可識別的學生或個人資料；本站不整理、不轉述名單或個人紀錄。" + (where ? "相關公告是" + (topDay ? " " + topDay + " 的" : "") + where + "，請點開官方公告自己查看。" : ""),
      answer_lines:["請直接開啟下方官方公告核對；若資料有誤、已逾保存目的或需要更正，請聯絡原發布學校。"],
      limitation:"為降低個資再次散布風險，問校務只提供必要的官方入口，不顯示姓名、學號、健康、獎懲或其他個人紀錄。",
      confidence:"high",plan:questionPlan(query),evidence:[],sources:ranked.slice(0,4).map(function(row){return safeSource(row,options);}),validity_warnings:[] };
  }
  /* Open questions such as 「最近有什麼新消息？」「有什麼快截止的？」「這週有什麼比賽？」
     have no single sentence that answers them: list recent (or soon-due) announcements
     for the user's school instead, filtered by the same relevance rules as 我的今日. */
  var BROWSE_CUE = /新鮮事|新鮮|新聞|大事|動態|八卦|近況|發生(?:了)?(?:什麼|啥)|好玩|好康|有趣|最近|最新|近期|這週|本週|這禮拜|這星期|這個月|今天|明天|新消息|新公告|快截止|快到期|要注意/;
  var BROWSE_ASK = /新鮮事|新鮮|新聞|大事|動態|八卦|近況|發生(?:了)?(?:什麼|啥)|好玩|好康|有趣|有什麼|有哪些|有啥|什麼新|新消息|新公告|快截止|快到期|要注意|消息/;
  var BROWSE_STRIP = /新鮮事|新鮮|新聞|大事|動態|八卦|近況|發生(?:了)?(?:什麼|啥)|好玩|好康|有趣|最近|最新|近期|這週|本週|這禮拜|這星期|這個月|今天|明天|新消息|新公告|消息|公告|快截止|快到期|截止|要注意|注意|事情|事項|有什麼|有哪些|有啥|什麼|哪些|新的|可以|參加|報名|申請|嗎|呢|的|是|有|在|我|學校|嘉中|嘉女|[？?！!。，,\s]/g;
  var DEADLINE_ASK = /快截止|快到期|截止|期限|deadline/i;
  /* 「現在有哪些獎學金可以申請」「有什麼比賽可以報名」: list the ones still open
     instead of quoting one announcement. */
  var OPEN_ASK = /(?:有什麼|有哪些|有啥|哪些).{0,14}(?:可以|能|開放|還能)?(?:報名|申請|參加|投稿)|(?:現在|目前|最近).{0,4}(?:有什麼|有哪些|有啥|哪些)|(?:可以|能|還能)(?:報名|申請|參加)的/;
  var OPEN_STRIP = /現在|目前|最近|近期|還有|有什麼|有哪些|有啥|哪些|可以|還能|能|開放|報名|申請|參加|投稿|的|嗎|呢|我|[？?！!。，,\s]/g;
  var STAFF_TITLE = /教師|老師|教職員|職員|職缺|徵才|甄選.{0,6}人員|代理代課|校長/;
  var OPEN_SYNONYMS = {
    "獎學金": ["獎學金", "獎助學金", "助學金"], "獎助學金": ["獎學金", "獎助學金", "助學金"], "助學金": ["獎學金", "獎助學金", "助學金"],
    "比賽": ["比賽", "競賽", "徵文", "徵稿", "科展"], "競賽": ["比賽", "競賽", "徵文", "徵稿", "科展"],
    "營隊": ["營隊", "冬令營", "夏令營", "研習營", "體驗營", "營隊活動"], "講座": ["講座", "演講"], "演講": ["講座", "演講"], "研習": ["研習", "工作坊"]
  };
  function openPlan(query) {
    if (!OPEN_ASK.test(query) || !SearchQuery || !SearchQuery.queryPlan) return null;
    var rest = query.replace(OPEN_STRIP, "");
    if (rest.length < 2 || rest.length > 10) return null;
    var plan = SearchQuery.queryPlan(rest);
    if (!plan.topics.length) return null;
    /* Filter on what the student typed (營隊 must not list every 宣導 or 演講), widened
       only by close synonyms. */
    var typed = {};
    (plan.term_matches || []).forEach(function (row) { if (row.kind === "topic") (typed[row.id] = typed[row.id] || []).push(row.term); });
    var groups = Object.keys(typed).map(function (id) {
      var out = [];
      typed[id].forEach(function (term) { out = out.concat(OPEN_SYNONYMS[term] || [term]); });
      return unique(out.map(compact));
    });
    return { open: true, topicLabel: rest, groups: groups, topicTerms: [].concat.apply([], groups), deadlines: false, rest: (plan.remainder_terms || []).map(compact) };
  }
  function browsePlan(query) {
    query = clean(query);
    var open = openPlan(query);
    if (open && open.groups.length) return open;
    if (!BROWSE_CUE.test(query) || !BROWSE_ASK.test(query)) return null;
    var rest = query.replace(BROWSE_STRIP, "");
    var topicTerms = [];
    if (/^(?:活動|事情|事|東西|資訊)$/.test(rest)) rest = "";   // too broad to filter on
    if (rest && SearchQuery && SearchQuery.terms) topicTerms = SearchQuery.terms(rest).filter(function (t) { return t.length >= 2; });
    if (rest && !topicTerms.length) {
      if (rest.length > 6) return null;   // a specific subject: use the normal search instead
      topicTerms = [rest];
    }
    return { deadlines: DEADLINE_ASK.test(query), topicTerms: topicTerms, topicLabel: rest };
  }
  /* Many titles state their own deadline, e.g. 「(至11/27止)」「報名截止日期為116年1月31日」. */
  function titleDeadline(item) {
    var title = clean(item && item.title || "");
    if (!/截止|止|前|期限/.test(title)) return "";
    var m = title.match(/(?:(\d{2,4})\s*[年\/.-]\s*)?(\d{1,2})\s*[月\/.]\s*(\d{1,2})\s*日?\s*(?:[（(][^）)]{1,4}[）)])?\s*(?:(?:上午|下午|中午|晚上)?\s*\d{1,2}\s*(?:[:：]\s*\d{2}|[時點](?:\s*\d{1,2}\s*分)?))?\s*(?:前|止|截止)/);
    if (!m) { m = title.match(/(?:截止|期限)[^\d]{0,6}(?:(\d{2,4})\s*[年\/.-]\s*)?(\d{1,2})\s*[月\/.]\s*(\d{1,2})/); }
    if (!m) return "";
    var base = String(item.date || item.first_seen || "").slice(0, 10), month = Number(m[2]), day = Number(m[3]);
    if (month < 1 || month > 12 || day < 1 || day > 31) return "";
    var year = m[1] ? Number(m[1]) : Number(base.slice(0, 4));
    if (year > 0 && year < 1000) year += 1911;
    if (!year) return "";
    var iso = year + "-" + String(month).padStart(2, "0") + "-" + String(day).padStart(2, "0");
    if (!m[1] && base && iso < base) iso = (year + 1) + iso.slice(4);
    return iso;
  }
  function shortDay(day) { return /^\d{4}-\d{2}-\d{2}$/.test(day) ? Number(day.slice(5, 7)) + "/" + Number(day.slice(8, 10)) : ""; }
  function itemDeadline(item) {
    var dates = (item.calendar_events || []).filter(function (ev) { return ev && ev.kind === "deadline" && ev.date; }).map(function (ev) { return String(ev.date).slice(0, 10); });
    var fromTitle = titleDeadline(item);
    if (fromTitle) dates.push(fromTitle);
    return dates.sort().pop() || "";
  }
  function openAnswer(query, items, plan, options) {
    options = options || {};
    var asOf = /^\d{4}-\d{2}-\d{2}$/.test(String(options.asOf || "")) ? options.asOf : new Date().toLocaleDateString("en-CA", { timeZone: "Asia/Taipei" });
    var today = Date.parse(asOf + "T00:00:00Z"), seen = {};
    var rows = (items || []).filter(function (item) {
      if (!item || item.link_status === "gone" || seen[item.id]) return false;
      var title = compact(item.title || "");
      if (!plan.groups.every(function (terms) { return terms.some(function (t) { return title.indexOf(t) !== -1; }); })) return false;
      if (!plan.rest.every(function (t) { return title.indexOf(t) !== -1; })) return false;
      if (TITLE_RESULT.test(clean(item.title || "")) || STAFF_TITLE.test(clean(item.title || ""))) return false;
      var rel = typeof options.relevance === "function" ? options.relevance(item) : null;
      if (rel && (rel.school_mismatch || rel.not_for_me)) return false;
      var due = itemDeadline(item), day = String(item.date || item.first_seen || "").slice(0, 10);
      var age = /^\d{4}-\d{2}-\d{2}$/.test(day) ? (today - Date.parse(day + "T00:00:00Z")) / 86400000 : Infinity;
      if (due ? due < asOf : !(age >= 0 && age <= 60)) return false;
      seen[item.id] = true;
      item.__due = due;
      return true;
    }).map(function (item) { return { item: item, due: item.__due, day: String(item.date || item.first_seen || "").slice(0, 10) }; });
    (items || []).forEach(function (item) { if (item) delete item.__due; });
    rows.sort(function (a, b) {
      if (!!a.due !== !!b.due) return a.due ? -1 : 1;
      return a.due ? a.due.localeCompare(b.due) : b.day.localeCompare(a.day);
    });
    var picked = rows.slice(0, 8), label = plan.topicLabel, scope = options.scopeLabel ? options.scopeLabel + "的公告裡，" : "", summary;
    var dated = picked.filter(function (p) { return p.due; });
    if (!picked.length) summary = scope + "最近兩個月沒有看到還能報名或申請的" + label + "。可能還沒公告，過幾天再問一次，或直接問承辦處室。";
    else if (dated.length) {
      var datedAll = rows.filter(function (p) { return p.due; }).length;
      summary = scope + "寫明截止日、現在還來得及的" + label + "有 " + datedAll + " 則，最快截止的是 " + shortDay(dated[0].due) + "「" + clean(dated[0].item.title) + "」。" +
        (rows.length > datedAll ? "另外還有 " + (rows.length - datedAll) + " 則兩個月內的新公告沒寫截止日，請點開確認。" : "");
    }
    else summary = scope + "最近兩個月有 " + rows.length + " 則" + label + "公告，標題都沒寫截止日，下面從新到舊列出，請點開確認還能不能報名。";
    var sources = picked.map(function (p) {
      var item = p.item;
      return { id: item.id, title: clean(item.title || "官方公告"), school_id: item.school || "", school_name: item.school_name || "", url: item.url || "",
        date: item.date || item.first_seen || "", category: item.category || "", note: p.due ? shortDay(p.due) + " 截止" : "截止日請看公告" };
    });
    return { status: picked.length ? "answered" : "insufficient", mode: "browse", query: query, summary: summary, evidence: [], sources: sources, related: [], key_points: [],
      plan: questionPlan(query), limitation: "只列出標題或內文寫有未過期截止日、或兩個月內發布的公告；名單和得獎結果不列入。" };
  }
  function browseAnswer(query, items, plan, options) {
    if (plan.open) return openAnswer(query, items, plan, options);
    options = options || {};
    var asOf = /^\d{4}-\d{2}-\d{2}$/.test(String(options.asOf || "")) ? options.asOf : new Date().toLocaleDateString("en-CA", { timeZone: "Asia/Taipei" });
    var dayMs = 86400000, today = Date.parse(asOf + "T00:00:00Z");
    function age(day) { return /^\d{4}-\d{2}-\d{2}$/.test(day) ? (today - Date.parse(day + "T00:00:00Z")) / dayMs : Infinity; }
    var rows = (items || []).filter(function (item) {
      if (!item || item.link_status === "gone") return false;
      if (plan.topicTerms.length && !plan.topicTerms.some(function (t) { return compact(item.title || "").indexOf(compact(t)) !== -1; })) return false;
      var rel = typeof options.relevance === "function" ? options.relevance(item) : null;
      if (rel && (rel.school_mismatch || rel.not_for_me)) return false;
      item.__rel = rel;
      return true;
    });
    /* 「2027長庚大學高中生寒假營隊有什麼要注意？」 names one notice: when titles carry the whole
       subject, list those, not every 寒假 or 營隊 notice. */
    var named = compact(clean(plan.topicLabel || "").replace(/[「」『』"…]/g, ""));
    if (named.length >= 6) {
      var exact = rows.filter(function (item) { return compact(item.title || "").indexOf(named) !== -1; });
      if (exact.length) rows = exact;
    }
    /* The label may already carry quotes or a cut-off mark (「「2027長庚…」): strip them before quoting. */
    var topicText = clean(plan.topicLabel || "").replace(/^[「『"]+|[」』"…]+$/g, "").replace(/[「」]/g, function (q) { return q === "「" ? "『" : "』"; });
    var picked = [], summary = "", topic = topicText ? "「" + topicText + "」相關的" : "";
    var scope = options.scopeLabel || "";
    if (plan.deadlines) {
      rows.forEach(function (item) {
        var dates = (item.calendar_events || []).filter(function (ev) { return ev && ev.kind === "deadline"; }).map(function (ev) { return ev.date; });
        var fromTitle = titleDeadline(item);
        if (fromTitle) dates.push(fromTitle);
        dates.forEach(function (day) {
          var days = -age(day);
          if (days >= 0 && days <= 21 && !picked.some(function (p) { return p.item.id === item.id; })) picked.push({ item: item, day: day, days: days });
        });
      });
      picked.sort(function (a, b) { return a.days - b.days; });
      picked = picked.slice(0, 8);
      if (picked.length) summary = (scope ? scope + "接下來" : "接下來") + "三週有 " + picked.length + " 個" + topic + "截止日，最近的是 " + shortDay(picked[0].day) + "「" + clean(picked[0].item.title) + "」。";
      else summary = "目前抓到的公告裡，接下來三週沒有已記錄的" + topic + "截止日。截止日是從公告內文讀出來的，有些公告還沒讀到內文，可以到「公告」頁看最新消息。";
    } else {
      var windowDays = 14;
      var recent = rows.filter(function (item) { var a = age(String(item.date || item.first_seen || "").slice(0, 10)); return a >= 0 && a <= windowDays; });
      if (recent.length < 3) { windowDays = 30; recent = rows.filter(function (item) { var a = age(String(item.date || item.first_seen || "").slice(0, 10)); return a >= 0 && a <= windowDays; }); }
      recent.sort(function (a, b) {
        var pa = a.__rel && a.__rel.tier === "strong" ? 1 : 0, pb = b.__rel && b.__rel.tier === "strong" ? 1 : 0;
        if (pa !== pb) return pb - pa;
        return String(b.date || b.first_seen || "").localeCompare(String(a.date || a.first_seen || ""));
      });
      picked = recent.slice(0, 8).map(function (item) { return { item: item, day: String(item.date || item.first_seen || "").slice(0, 10) }; });
      var span = windowDays === 14 ? "最近兩週" : "最近一個月";
      var leadStrong = picked.length && picked[0].item.__rel && picked[0].item.__rel.tier === "strong";
      if (picked.length) summary = (scope ? scope : "") + span + "有 " + recent.length + " 則" + topic + "新公告" + (recent.length > picked.length ? "，下面列出跟你最相關的 " + picked.length + " 則" : "") + "。" + (leadStrong ? "跟你最相關的是 " : "最新的是 ") + shortDay(picked[0].day) + "「" + innerQuotes(clean(picked[0].item.title)) + "」。";
      else summary = (scope ? scope : "") + span + "沒有" + topic + "新公告。";
    }
    var sources = picked.map(function (p) {
      var item = p.item, rel = item.__rel, reasons = rel && rel.reasons ? rel.reasons.filter(function (r) { return r.rule !== "school_match"; }).map(function (r) { return r.label; }).slice(0, 2) : [];
      return { id: item.id, title: clean(item.title || "官方公告"), school_id: item.school || "", school_name: item.school_name || "", url: item.url || "",
        date: item.date || item.first_seen || "", category: item.category || "", note: plan.deadlines ? shortDay(p.day) + " 截止" : (reasons.length ? "與你相關：" + reasons.join("、") : "") };
    });
    (items || []).forEach(function (item) { if (item) delete item.__rel; });
    return { status: picked.length ? "answered" : "insufficient", mode: "browse", query: query, summary: summary, evidence: [], sources: sources, related: [], key_points: [],
      plan: questionPlan(query), limitation: plan.deadlines ? "截止日來自公告標題或內文中明確寫出的日期；沒寫或只在附件裡的不會列出。" : "依公告日期排列；與你年級、關注主題相關的排在前面。" };
  }
  /* Questions that name a day or range (明天、這週五、下週、11/5) are about what happens
     then: answer from the school calendar and from dates written in announcement titles,
     not from what was published recently. */
  var WEEKDAY = "日一二三四五六";
  function isoAdd(iso, days) { var t = new Date(Date.parse(iso + "T00:00:00Z") + days * 86400000); return t.toISOString().slice(0, 10); }
  function weekdayOf(iso) { return new Date(Date.parse(iso + "T00:00:00Z")).getUTCDay(); }
  function dayLabel(iso) { return Number(iso.slice(5, 7)) + "/" + Number(iso.slice(8, 10)) + "（週" + WEEKDAY.charAt(weekdayOf(iso)) + "）"; }
  function rangeLabel(from, to) { return from === to ? dayLabel(from) : dayLabel(from) + "～" + dayLabel(to); }
  var DAY_WORDS = /今天|今日|明天|明日|後天|大後天|這週末|本週末|週末|這個週末|下週|下星期|下禮拜|這週|本週|這星期|這禮拜|這個星期|這個禮拜|(?:週|星期|禮拜)[一二三四五六日天]|這個月|本月|下個月|\d{1,2}\s*[\/月]\s*\d{1,2}\s*[日號]?/;
  function dateTarget(query, asOf) {
    /* 「週末生活輔導」 (週輔) is a rule, not this weekend. */
    var q = clean(query).replace(/週末生活輔導/g, "生活輔導"), m, today = asOf, dow = weekdayOf(today), mondayOffset = (dow + 6) % 7;
    var thisMonday = isoAdd(today, -mondayOffset), nextMonday = isoAdd(thisMonday, 7);
    function one(label, iso) { return { label: label, from: iso, to: iso }; }
    if (/大後天/.test(q)) return one("大後天", isoAdd(today, 3));
    if (/後天/.test(q)) return one("後天", isoAdd(today, 2));
    if (/明天|明日/.test(q)) return one("明天", isoAdd(today, 1));
    if (/今天|今日/.test(q)) return one("今天", today);
    if ((m = q.match(/(下)?(?:個)?(?:週|星期|禮拜)([一二三四五六日天])/))) {
      var want = "日一二三四五六".indexOf(m[2] === "天" ? "日" : m[2]), offset = (want + 6) % 7;
      var base = m[1] || /下週|下星期|下禮拜/.test(q) ? nextMonday : thisMonday, iso = isoAdd(base, offset);
      if (!m[1] && !/下週|下星期|下禮拜/.test(q) && iso < today) iso = isoAdd(iso, 7);
      return one((m[1] || /下週|下星期|下禮拜/.test(q) ? "下週" : "週") + (m[2] === "天" ? "日" : m[2]), iso);
    }
    if (/週末/.test(q)) { var sat = isoAdd(thisMonday, 5); return { label: "這個週末", from: sat < today ? today : sat, to: isoAdd(thisMonday, 6) }; }
    if (/下週|下星期|下禮拜/.test(q)) return { label: "下週", from: nextMonday, to: isoAdd(nextMonday, 6) };
    if (/這週|本週|這星期|這禮拜|這個星期|這個禮拜/.test(q)) return { label: "這週", from: today, to: isoAdd(thisMonday, 6) };
    if (/下個月/.test(q)) {
      var y = Number(today.slice(0, 4)), mo = Number(today.slice(5, 7)) + 1; if (mo > 12) { mo = 1; y++; }
      var first = y + "-" + String(mo).padStart(2, "0") + "-01", nm = mo === 12 ? (y + 1) + "-01-01" : y + "-" + String(mo + 1).padStart(2, "0") + "-01";
      return { label: "下個月", from: first, to: isoAdd(nm, -1) };
    }
    if (/這個月|本月/.test(q)) {
      var y2 = Number(today.slice(0, 4)), mo2 = Number(today.slice(5, 7)), nx = mo2 === 12 ? (y2 + 1) + "-01-01" : y2 + "-" + String(mo2 + 1).padStart(2, "0") + "-01";
      return { label: "這個月", from: today, to: isoAdd(nx, -1) };
    }
    if ((m = q.match(/(\d{1,2})\s*[\/月]\s*(\d{1,2})\s*[日號]?/))) {
      var mm = Number(m[1]), dd = Number(m[2]);
      if (mm < 1 || mm > 12 || dd < 1 || dd > 31) return null;
      var iso2 = today.slice(0, 4) + "-" + String(mm).padStart(2, "0") + "-" + String(dd).padStart(2, "0");
      if (iso2 < isoAdd(today, -60)) iso2 = (Number(today.slice(0, 4)) + 1) + iso2.slice(4);
      return one(mm + "/" + dd, iso2);
    }
    return null;
  }
  var DATE_ASK = /有什麼|有哪些|有啥|有沒有|什麼活動|哪些活動|行程|安排|要做什麼|做什麼|幹嘛|吃什麼|吃啥|午餐是什麼|菜單是什麼|嗎|呢|？|\?/;
  var DATE_SPECIFIC = /哪裡|在哪|地點|怎麼|如何|多少錢|費用|要帶|帶什麼|找誰|聯絡/;
  var DATE_STRIP = /大後天|後天|明天|明日|今天|今日|這個週末|這週末|本週末|週末|下個?(?:週|星期|禮拜)[一二三四五六日天]?|(?:這個?|本)(?:週|星期|禮拜)[一二三四五六日天]?|(?:週|星期|禮拜)[一二三四五六日天]|這個月|本月|下個月|\d{1,2}\s*[\/月]\s*\d{1,2}\s*[日號]?|學校|本校|嘉中|嘉女|請問|有什麼|有哪些|有啥|有沒有|什麼|哪些|要|會|有|的|嗎|呢|是|在|舉辦|舉行|辦|[？?！!。，,\s]/g;
  var DATE_TOPIC_SYNONYMS = {
    "講座": ["講座", "演講", "講堂", "分享會", "專題講"], "演講": ["講座", "演講", "講堂", "分享會"],
    "段考": ["段考", "期中考", "期末考", "定期考"], "定期考": ["定期考", "段考", "期中考", "期末考"],
    "考試": ["考試", "期中考", "期末考", "段考", "模擬考", "複習考", "小考", "英聽", "學測", "統測", "測驗", "考查"], "考": ["期中考", "期末考", "段考", "模擬考", "複習考", "考試", "英聽", "學測", "測驗"],
    "比賽": ["比賽", "競賽", "初賽", "決賽", "複賽", "奧林匹亞"], "競賽": ["比賽", "競賽", "初賽", "決賽", "複賽", "奧林匹亞"],
    "放假": ["放假", "停課", "補假", "假期", "連假", "國定假日", "調整放假"], "假": ["放假", "停課", "補假", "假期", "連假"],
    "營隊": ["營隊", "冬令營", "夏令營", "營"],
    /* 「今天午餐吃什麼」：問的是團膳菜單。 */
    "午餐吃": ["菜單", "團膳", "午餐"], "吃午餐": ["菜單", "團膳", "午餐"], "午餐": ["菜單", "團膳", "午餐"], "中餐吃": ["菜單", "團膳", "午餐"], "中午吃": ["菜單", "團膳", "午餐"], "吃": ["菜單", "團膳", "午餐"], "菜單": ["菜單", "團膳"], "說明會": ["說明會", "座談"], "活動": []
  };
  var DATE_STAFF = /行政會議|會議|教學研究會|導師|教師|教職員|職員|校長|主任|課發會|考核|檢核|研習\(教師|監考|命題|閱卷|整修|工程/;
  function datePlan(query, asOf) {
    query = clean(query);
    var target = dateTarget(query, asOf);
    if (!target || !DATE_ASK.test(query) || DATE_SPECIFIC.test(query)) return null;
    /* 「重要」的「要」不是助詞：先保護起來再拿掉問法（「明天有重要任務嗎」不能變成「重任務」）。 */
    var rest = query.replace(/重要/g, "\u0001").replace(DATE_STRIP, "").replace(/\u0001/g, "重要");
    if (/^(?:活動|事|事情|東西|行程|安排|大事|特別|特別的|做什麼|幹嘛|上課|重要(?:的)?(?:事|事情|任務|活動|行程|安排)?)?$/.test(rest)) return { target: target, topic: "", terms: [] };
    var terms = DATE_TOPIC_SYNONYMS[rest];
    if (!terms && SearchQuery && SearchQuery.queryPlan) {
      var plan = SearchQuery.queryPlan(rest), typed = (plan.term_matches || []).filter(function (row) { return row.kind === "topic"; }).map(function (row) { return row.term; });
      terms = [];
      typed.forEach(function (t) { terms = terms.concat(DATE_TOPIC_SYNONYMS[t] || OPEN_SYNONYMS[t] || [t]); });
      (plan.remainder_terms || []).forEach(function (t) { if (t.length >= 2) terms.push(t); });
      if (!terms.length) terms = [rest];
    }
    terms = unique((terms || []).map(compact));
    return { target: target, topic: terms.indexOf("菜單") !== -1 ? "午餐菜單" : rest, terms: terms };
  }
  /* Event dates written in a title: 「115年12月5日（星期六）辦理」「1月30至2月2日」「(11/7)」.
     Dates before the publication date are references, not events; 「前」「止」 mark deadlines. */
  function titleDates(item) {
    var title = clean(item && item.title || ""), base = String(item && (item.date || item.first_seen) || "").slice(0, 10), out = [];
    if (!/^\d{4}-\d{2}-\d{2}$/.test(base)) return out;
    var re = /(?:(\d{2,4})\s*年\s*)?(\d{1,2})\s*(?:月|\/)\s*(\d{1,2})\s*日?\s*(?:[（(][^）)]{1,4}[）)])?(?:\s*(?:[至~～到]|－|-(?!\d{1,2}\s*[學年]))\s*(?:(\d{1,2})\s*(?:月|\/)\s*)?(\d{1,2})\s*日?(?:\s*[（(][^）)]{1,4}[）)])?)?/g, m;
    function iso(y, mo, d) {
      if (mo < 1 || mo > 12 || d < 1 || d > 31) return "";
      if (y && y < 1000) y += 1911;
      var guess = (y || Number(base.slice(0, 4))) + "-" + String(mo).padStart(2, "0") + "-" + String(d).padStart(2, "0");
      if (!y && guess < isoAdd(base, -30)) guess = (Number(base.slice(0, 4)) + 1) + guess.slice(4);
      return guess;
    }
    while ((m = re.exec(title))) {
      var y = m[1] ? Number(m[1]) : 0;
      if (m[1] && m[1].length === 3 && (y < 100 || y > 200)) continue;
      var from = iso(y, Number(m[2]), Number(m[3]));
      var to = m[5] ? iso(y, m[4] ? Number(m[4]) : Number(m[2]), Number(m[5])) : from;
      if (!from) continue;
      if (!to || to < from) to = from;
      if (to < base) continue;
      var after = title.slice(m.index + m[0].length, m.index + m[0].length + 14);
      var deadline = /^\s*(?:(?:上午|下午|中午|晚上)?\s*\d{1,2}\s*(?:[:：]\s*\d{2}|[時點](?:\s*\d{1,2}\s*分)?))?\s*(?:前|止|截止)/.test(after) || /截止|報名至|受理至/.test(title.slice(Math.max(0, m.index - 8), m.index));
      out.push({ from: from, to: to, kind: deadline ? "deadline" : "event" });
    }
    return out;
  }
  function dateAnswer(query, items, plan, options) {
    options = options || {};
    var target = plan.target, scope = options.scopeLabel || "", rows = [], seen = {};
    var asksStaff = DATE_STAFF.test(query);
    function topicHit(text) { var t = compact(text); return !plan.terms.length || plan.terms.some(function (term) { return t.indexOf(term) !== -1; }); }
    function overlaps(from, to, a, b) { return from <= b && to >= a; }
    (options.calendarEvents || []).forEach(function (ev) {
      var from = String(ev && (ev.start_date || ev.date) || "").slice(0, 10), to = String(ev && (ev.end_date || ev.endDate) || from).slice(0, 10), title = clean(ev && ev.title || "");
      if (!/^\d{4}-\d{2}-\d{2}$/.test(from) || !title || !topicHit(title)) return;
      if (!asksStaff && DATE_STAFF.test(title)) return;
      var key = "cal" + from + compact(title);
      if (seen[key]) return; seen[key] = true;
      /* 「學測報名」 on the calendar is a sign-up window, not something happening that day. */
      rows.push({ source: "calendar", from: from, to: to, kind: /報名|申請|登記|繳交|收件/.test(title) ? "deadline" : "event", title: title, ev: ev });
    });
    (items || []).forEach(function (item) {
      if (!item || item.link_status === "gone" || seen[item.id] || !topicHit(item.title || "")) return;
      if (!asksStaff && STAFF_TITLE.test(clean(item.title || ""))) return;
      var rel = typeof options.relevance === "function" ? options.relevance(item) : null;
      if (rel && (rel.school_mismatch || rel.not_for_me)) return;
      var dates = titleDates(item);
      (item.calendar_events || []).forEach(function (ev) {
        if (ev && /^\d{4}-\d{2}-\d{2}$/.test(String(ev.date || ""))) dates.push({ from: ev.date, to: ev.end_date || ev.date, kind: ev.kind === "deadline" ? "deadline" : "event" });
      });
      if (!dates.length) return;
      seen[item.id] = true;
      dates.forEach(function (d) { rows.push({ source: "announcement", from: d.from, to: d.to, kind: d.kind, title: clean(item.title || ""), item: item }); });
    });
    /* Month-long entries (團膳菜單, a 報名期間) say little about one particular day. */
    var span = function (row) { return (Date.parse(row.to) - Date.parse(row.from)) / 86400000; };
    var targetDays = (Date.parse(target.to) - Date.parse(target.from)) / 86400000;
    var hits = rows.filter(function (row) {
      if (!overlaps(row.from, row.to, target.from, target.to)) return false;
      if (/菜單|午餐|團膳/.test(row.title) && !/菜單|午餐|團膳|吃/.test(query)) return false;
      return !(span(row) > 14 && span(row) > targetDays * 2 && !plan.terms.length);
    });
    var picked = [], used = {};
    hits.sort(function (a, b) {
      return (a.kind === "event" ? 0 : 1) - (b.kind === "event" ? 0 : 1) || (a.source === "calendar" ? 0 : 1) - (b.source === "calendar" ? 0 : 1) || a.from.localeCompare(b.from);
    }).forEach(function (row) { var k = row.item ? row.item.id : "cal" + row.from + row.title; if (!used[k]) { used[k] = true; picked.push(row); } });
    function plain(iso) { return shortDay(iso) + " 週" + WEEKDAY.charAt(weekdayOf(iso)); }
    var when;
    if (target.from !== target.to) when = target.label + "（" + plain(target.from) + "～" + plain(target.to) + "）";
    else if (/週.$/.test(target.label)) when = target.label + "（" + shortDay(target.from) + "）";
    else if (/^\d/.test(target.label)) when = target.label + "（週" + WEEKDAY.charAt(weekdayOf(target.from)) + "）";
    else when = target.label + "（" + plain(target.from) + "）";
    var yesNo = /嗎[？?]?$/.test(query);
    var what = plan.topic && plan.terms.length ? plan.topic : "安排", where = scope ? scope : "學校";
    var events = picked.filter(function (r) { return r.kind === "event"; }), deadlines = picked.filter(function (r) { return r.kind === "deadline"; });
    function short(t) { t = t.replace(/^(?:轉知|【轉知】|轉發)\s*[:：]?\s*/, ""); return t.length > 34 ? t.slice(0, 33) + "…" : t; }
    var summary;
    if (events.length) {
      var names = events.slice(0, 3).map(function (r) { return "「" + short(r.title) + "」" + (target.from !== target.to ? "（" + shortDay(r.from < target.from ? target.from : r.from) + "）" : ""); }).join("、");
      summary = (yesNo ? "有。" : "") + when + where + "有 " + events.length + " 項" + what + "：" + names + (events.length > 3 ? "等" : "") + "。";
      if (deadlines.length) summary += "另外有 " + deadlines.length + " 項報名或繳交在" + (target.from === target.to ? "當天" : "這段時間") + "進行或截止。";
    } else if (deadlines.length) {
      summary = (yesNo ? "沒有。" : "") + when + where + "沒有排" + (plan.topic ? what : "活動") + "，但有 " + deadlines.length + " 項" + (plan.topic ? what : "") + "報名或繳交在" + (target.from === target.to ? "當天" : "這段時間") + "進行或截止：「" + short(deadlines[0].title) + "」" + (deadlines.length > 1 ? "等" : "") + "。";
    } else {
      summary = (yesNo ? "沒有。" : "") + when + "，" + where + "的行事曆和公告都沒有寫到" + (plan.topic ? what : "特別的安排") + "。";
      var next = rows.filter(function (r) { return r.kind === "event" && r.from > target.to && r.from <= isoAdd(target.to, 60); }).sort(function (a, b) { return a.from.localeCompare(b.from); })[0];
      if (next && plan.topic) summary += "之後最近的是 " + dayLabel(next.from) + "「" + short(next.title) + "」。";
      else if (!plan.topic) summary += "臨時的安排可能只在班上宣布，可以問導師。";
      if (next && plan.topic) picked = [next];
    }
    var sources = picked.slice(0, 8).map(function (row) {
      var note = (row.kind === "deadline" ? (row.source === "calendar" ? (row.from === row.to ? shortDay(row.from) : shortDay(row.from) + "～" + shortDay(row.to)) + " 報名" : shortDay(row.from) + " 截止") : (row.from === row.to ? shortDay(row.from) : shortDay(row.from) + "～" + shortDay(row.to))) + (row.source === "calendar" ? " · 學校行事曆" : "");
      if (row.source === "calendar") return { id: "calendar:" + (row.ev.id || row.from + row.title), kind: "calendar", title: row.title, school_id: row.ev.school_id || "", school_name: row.ev.school_name || scope, url: row.ev.source_url || "", date: row.from, category: "行事曆", note: note };
      var item = row.item;
      return { id: item.id, title: clean(item.title || "官方公告"), school_id: item.school || "", school_name: item.school_name || "", url: item.url || "", date: item.date || item.first_seen || "", category: item.category || "", note: note };
    });
    return { status: sources.length || !plan.topic ? "answered" : "insufficient", mode: "browse", list_label: "行程", query: query, summary: summary, evidence: [], sources: sources, related: [], key_points: [],
      plan: questionPlan(query), limitation: "日期來自學校行事曆，以及公告標題裡寫明的活動日期；只寫在內文或附件裡的日期不會列出。" };
  }
  /* School pages and handbook chapters (scraper/school_info.py, school_handbook.py). */
  function isSchoolDoc(item) { return !!item && (item.kind === "school_handbook" || item.kind === "school_info"); }
  /* Penalties (記過、警告、愛校服務…) are written only in the handbook's 獎懲 chapters, whose titles never
     name the act (遲到、打架、段考). A question about what happens must always read those chapters. */
  /* 「會發生什麼事」「沒事嗎」: asks what happens to a violator, so the 獎懲 chapters are read too. */
  var CONSEQUENCE_ASK = /會發生什麼|發生什麼事|會怎(?:麼)?樣|後果|下場|沒事|被抓到|被發現/;
  var PENALTY_ASK = /會怎樣|會怎麼樣|會如何|後果|下場|記過|記(?:幾|一|兩)?支|被記|處罰|懲處|處分|懲罰|被罰|罰則|扣分|警告|申誡|小過|大過|退學|留校察看|違規|愛校服務/;
  var PENALTY_DOC = /獎懲規定|獎懲辦法|懲處|愛校服務|週末生活輔導|考試要點|考試規則|學生學習評量辦法$/;
  var PENALTY_TEXT = /記(?:警告|申誡|小過|大過|過|[一二三兩]大過)|警告|申誡|零分|扣[^，。]{0,6}分|週輔|生活輔導|愛校服務|懲處|處分|移送警|勒令|退宿|不得(?:進入|入場|參加)|不准入場|以曠課(?:處理|論)|適性輔導/;
  var CONCRETE_PENALTY = /記(?:警告|申誡|小過|大過|[一二三兩]大過)|警告[一二兩\d乙]?次|零分|扣[^，。]{0,6}分|週輔|愛校服務|勒令|退宿|不得(?:進入|入場)|不准入場/;
  var PENALTY_WORD = /^(?:處罰|懲處|處分|懲罰|被罰|罰則|記過|記警告|警告|申誡|小過|大過|記小過|記大過|扣分|退學|後果|下場|違規)$/;
  function asksPenalty(query) { return PENALTY_ASK.test(clean(query)); }
  function penaltyDocs(items, query) {
    var evening = !!eveningScope(query, items);
    return (items || []).filter(function (item) {
      var title = clean(item && item.title || "");
      return isSchoolDoc(item) && PENALTY_DOC.test(title) && !/委員會|獎勵標準|績優獎勵/.test(title) && (evening || !/進修部/.test(title));
    });
  }
  /* Which documents to read in full before answering (their text is fetched one by one):
     the best-ranked handbook chapters and notices, plus the 獎懲 chapters for a penalty question. */
  function readList(question, items, options) {
    if (SearchQuery && SearchQuery.rephrase) question = SearchQuery.rephrase(question);
    question = normalizeVariants(question);
    useCorpus(items);
    var docs = (items || []).filter(isSchoolDoc), notices = (items || []).filter(function (item) { return item && !isSchoolDoc(item); });
    var per = options && options.deep ? 15 : 6, seen = {}, out = [];
    var fixed = Typo ? Typo.fix(question).query : question;
    function add(item) { var id = item && String(item.id); if (id && !seen[id]) { seen[id] = true; out.push(item); } }
    /* Both schools at once: each school's best chapters are read, not only the better-matching school's. */
    var bySchool = {};
    docs.forEach(function (item) { var id = itemSchool(item); (bySchool[id] = bySchool[id] || []).push(item); });
    var groups = Object.keys(bySchool).length > 1 ? Object.keys(bySchool).map(function (id) { return bySchool[id]; }) : [docs];
    unique([question, fixed]).forEach(function (q) {
      groups.forEach(function (group) { rank(q, group, {}, options).slice(0, per).forEach(function (row) { add(row.item); }); });
      rank(q, notices, {}, options).slice(0, per).forEach(function (row) { add(row.item); });
    });
    if (asksPenalty(question) || asksPenalty(fixed) || CONSEQUENCE_ASK.test(question) || PROCEDURE_ASK.test(question)) penaltyDocs(docs, question).forEach(add);
    var comparing = officialCompareAsk(question);
    var official = officialRoleAsk(fixed) || officialRoleAsk(question) || (comparing ? officialRoleAsk(comparing.role + "是誰") : null);
    /* Each school gets its own share: a cap over both schools' pages would leave one of them unread. */
    function perSchool(list, cap) {
      var count = {};
      return list.filter(function (item) { var k = itemSchool(item) || "_"; count[k] = (count[k] || 0) + 1; return count[k] <= cap; });
    }
    if (official) perSchool(officialPages(official, items, options && options.schoolId), 12).forEach(add);
    if ((BUY_ASK.test(question) || BUY_ASK.test(fixed)) && BUY_ITEM.test(question)) perSchool((items || []).filter(function (item) { return item && /制服|校服|服儀|新生專區|新生始業|新生訓練|新生資訊/.test(String(item.title || "")) && (!options || !options.schoolId || item.school === options.schoolId); }), 12).forEach(add);
    if (LIST_ASK.test(question) && LIST_SUBJECT.test(question)) perSchool(rank(fixed, notices, {}, options).map(function (row) { return row.item; }), 4).forEach(add);
    /* 「閱讀心得怎麼寫」: the subject's own current notice is read too, to answer from. */
    if (countKind(question, options)) perSchool(countPages(items, options && options.schoolId), 3).forEach(add);
    var storyAbout = storySubject(question);
    if (storyAbout) storyNotices(storyAbout, notices, options).slice(0, 1).forEach(add);
    return out;
  }
  /* Rules are numbered (一、 (一) 1. 第三條) or are timetable rows (12:35-13:10 午休). */
  var CLAUSE_START = /^\s*(?:[一二三四五六七八九十廿卅]+、|[壹貳參肆伍陸柒捌玖拾]+、|[（(][一二三四五六七八九十廿卅]+[)）]|\d{1,2}[.、](?!\d)|第[一二三四五六七八九十百廿卅]+條|※|\d{1,2}:\d{2})/;
  var RULE_SKIP = /^(?:[一二三四五六七八九十]+、|[壹貳參肆伍陸柒捌玖拾]+、|第[一二三四五六七八九十]+條)?\s*(?:實施)?依據|經校務會議.*(?:實施|修正)|^本(?:要點|辦法|規定|細則)(?:經|自)|^(?:[一二三四五六七八九十]+、\s*)?本(?:補充)?(?:規定|要點|辦法|細則|規範)(?:係)?依.{0,40}(?:辦理|訂定|訂之)。?$|^(?:(?:[一二三四五六七八九十]+|[壹貳參肆伍陸柒捌玖拾]+)、|第[一二三四五六七八九十]+條)?\s*(?:實施)?(?:目的|宗旨|定義|適用(?:對象|範圍)|名詞定義)\s*[：:]/;
  /* Basis, purpose and scope lines and revision dates are never the answer, unless the question asks for them. */
  var ASKS_BOILERPLATE = /依據|根據什麼|法源|目的|宗旨|為什麼要|為何要|定義|適用|對象|範圍|修訂|修正|何時(?:訂|修|通過)|哪一年|什麼時候(?:訂|修|通過)/;
  function boilerplate(clause, query) { return (RULE_SKIP.test(clause) || REVISION_HISTORY.test(clause) || revisionLog(clause)) && !ASKS_BOILERPLATE.test(query || ""); }
  /* 空白申請表的欄位（姓名 申請日期 班級 學號……）不是規定：附件表格常把欄位名和資格條件黏成一句，
     例如獎學金申請表的「前學期二科以上不及格 曾有小過以上懲處」，不能當成處分、規定或辦法引用。
     條文偶爾也會列「填寫班級、姓名」，所以要四個以上欄位名，而且有申請日期、身分證字號或出生年月日這種只在表格出現的欄位。 */
  var FORM_FIELDS = /姓名|申請日期|班級|學號|座號|身分證字號|出生年月日|電話|住址|簽章|審核意見/g;
  function formTemplate(s) {
    var c = compact(s);
    return /申請日期|身分證字號|出生年月日/.test(c) && (c.match(FORM_FIELDS) || []).length >= 4;
  }
  function ruleClauses(text) {
    var out = [], current = "", previous = "";
    String(text || "").split(/\n/).forEach(function (line) {
      line = line.replace(/\s+$/, "");
      if (!line.trim()) return;
      /* PDF lines wrap at ~40 characters; a shorter previous line (a heading or a table
         row) or one that ended a sentence means this line starts something new. */
      var prev = previous.trim();
      /* 「三、借閱時間：」 continues on the next line unless that line starts a new item. */
      var wrapped = prev.length >= 30 && !/[。：:；;]$/.test(prev) || /[：:]$/.test(prev) && prev.length < 40;
      if (CLAUSE_START.test(line) || !current || !wrapped) { if (current) out.push(current); current = line.trim(); }
      else current += line.trim();
      previous = line;
    });
    if (current) out.push(current);
    return out.map(clean).filter(function (c) { return c.length >= 6 && !formTemplate(c); });
  }
  /* A list item inherits the heading above it: 「學生有下列情形之一者，記小過：」 then
     「(一)考試時夾帶…」 means 考試時夾帶 → 記小過. Returns [{ text, ctx, heading }]. */
  var LIST_ITEM = /^\s*(?:[（(]\s*[一二三四五六七八九十廿卅\d]+\s*[)）]|\d+\s*[.、．]|[一二三四五六七八九十廿卅]+\s*[、．])\s*/;
  /* 「…之一者，記大過一次，且該科成績零分計算。」 is a heading too, though it ends with 「。」. */
  var HEADING_END = /[：:]$|如下[：:。]?$|之一者[，,]?[^。]{0,12}[：:]?$|下列[^。，]{0,8}之一者[，,][^。]{0,40}[。．]?$/;
  /* List levels: 第十條 > 五、 > (一) > 1. A heading at one level frames the items below it
     (「…給予生活輔導：」 › 「(一)生活常規：」 › 「10.集會…使用手機」; 嘉女「第十條 有下列事蹟之一者記警告：」 › 「六、…」). */
  function listLevel(text) {
    if (/^\s*第\s*[一二三四五六七八九十百廿卅\d]+\s*條/.test(text)) return 0;
    if (/^\s*[一二三四五六七八九十廿卅]+\s*[、．]/.test(text)) return 1;
    if (/^\s*[（(]/.test(text)) return 2;
    if (/^\s*\d+\s*[.、．]/.test(text)) return 3;
    return -1;
  }
  function withHeadings(list) {
    var stack = [], out = [], previous = "";
    list.forEach(function (text) {
      text = clean(text);
      /* A wrapped line (「…情節輕」 then 「微者。」) or a short tail (「另須照價賠償。」) continues the item above; it does not end the list. */
      var continued = listLevel(text) < 0 && previous && (!/[。；;：:．.]$/.test(previous) || text.length < 20);
      previous = text;
      var level = listLevel(text), isHeading = HEADING_END.test(text);
      var above = level < 0 ? [] : stack.slice(0, level).filter(Boolean);
      var heading = !isHeading && above.length ? above.join(" ") : "";
      out.push({ text: text, heading: heading, headings: heading ? above : [], ctx: heading ? heading + " " + text : text });
      if (isHeading) { stack = stack.slice(0, Math.max(level, 0)); stack[Math.max(level, 0)] = text.replace(LIST_ITEM, "").replace(/^第\s*[一二三四五六七八九十百廿卅\d]+\s*條\s*/, ""); }
      else if (level < 0) { if (!continued) stack = []; }
      else stack = stack.slice(0, level + 1);
    });
    return out;
  }
  /* A heading chain can start with a whole preamble paragraph (「四、使用規範：為維護…並遵守以下規範：」
     › 「（三）學生須知：」): quote the nearest heading, not the preamble. */
  function framedText(f) {
    var heading = f.heading;
    if (heading && f.headings && f.headings.length && heading.length > 40) {
      var near = f.headings[f.headings.length - 1];
      heading = near.length > 60 ? "" : near;
    }
    return heading ? heading.replace(/[：:。．]$/, "") + "：" + f.text.replace(LIST_ITEM, "") : f.text;
  }
  function ruleText(record) {
    return (record && record.attachments || []).map(function (a) { return a && a.embedded_text || ""; }).join("\n") ||
      (record && record.blocks || []).map(function (b) { return b && (b.text || (b.items || []).join("\n") || (b.rows || []).map(function (r) { return (r || []).join(" "); }).join("\n")) || ""; }).join("\n");
  }
  /* 「抽菸會記幾支過」: the planner leaves unknown words as one phrase; split it on question and
     filler words, and read 「記幾支過」 as 記過. */
  var RULE_FILLER = /因為什麼原因|什麼原因|什麼理由|什麼情況|什麼情形|哪些情況|哪些行為|什麼行為|記學生|該怎麼辦|怎麼辦|要做什麼|在做什麼|做什麼|要幹嘛|幹嘛|是什麼|如果校規有寫|如果規定有寫|如果|是不是就沒事|是不是就|就沒事|沒被抓到|沒有抓|沒抓到|但(?=老師|教官|導師)|哪裡|哪邊|在哪|去哪|要去|我忘記|忘記帶|忘記|忘了|會發生什麼事情|會發生什麼事|發生什麼事情|發生什麼事|會不會被|會不會|會被|會怎麼樣|會怎樣|怎麼樣|怎樣|怎麼|如何|為什麼|可不可以|可以|能不能|能否|要不要|有沒有|是不是|是否|嗎|呢|吧|啊|幾支|幾次|幾個|多少|會|被|要|的/g;
  function ruleTerms(query) {
    query = clean(query).replace(/記(?:幾|一|兩|二|三|多少)(?:支|次|個)?過/g, "記過");
    var plan = SearchQuery && SearchQuery.queryPlan ? SearchQuery.queryPlan(query) : { term_matches: [], remainder_terms: [] };
    plan = Object.assign({}, plan, { remainder_terms: [].concat.apply([], (plan.remainder_terms || []).map(function (t) {
      return String(t).replace(/週末生活輔導/g, " 週末生活輔導 ").replace(/(?:^|\s)記(?=[兩二\d]次)/g, " ").replace(/[兩二]次/g, "2次").replace(RULE_FILLER, " ").split(/\s+/).filter(function (x) { return x.length >= 2; });
    })) });
    var topics = SearchQuery && SearchQuery.taxonomyTopics ? SearchQuery.taxonomyTopics() : [], literal = [], related = [], rest = [];
    (plan.term_matches || []).forEach(function (row) {
      if (row.kind !== "topic") { rest.push(compact(row.term)); return; }
      literal.push(compact(row.term));
      var topic = topics.filter(function (t) { return t.id === row.id; })[0];
      (topic ? topic.terms : []).forEach(function (t) { related.push(compact(t)); });
    });
    (plan.remainder_terms || []).forEach(function (t) { t = compact(t); if (t.length >= 2) rest.push(t); });
    /* The synonym database: 「手機」 also finds a clause that says 行動載具. */
    literal.concat(rest).forEach(function (t) { synonymsOf(t).forEach(function (s) { if (s !== t && s.length >= 2) related.push(s); }); });
    rest.forEach(function (t) { if (Synonyms) Synonyms.find(t).forEach(function (k) { synonymsOf(k).forEach(function (s) { if (s.length >= 2) related.push(s); }); }); });
    /* One group per asked word: every way to write it (段考: 定期考查、考試、試場…; 記過: 記大過、小過…).
       A clause is scored by how many of the asked words it covers, not by how many synonyms it has. */
    /* 「上課用手機」: 上課 is where it happens, not what is asked about. */
    var penalty = asksPenalty(query);
    var groups = unique(literal.concat(rest).map(function (t) { return t.replace(/^(?:上課|在校|校內|上學|學校)(?=.{2,})/, "").replace(/(?:用|時)$/, ""); }))
      .filter(function (t) { return t.length >= 2 && !/^(?:會被|怎樣|怎麼|如何|什麼|可以|需要|規定|上課|在校|校內|上學|學校|記過|老師|校規|幾點|何時|什麼時候|幾號|時間)$/.test(t) || (t === "記過" && !penalty); }).map(function (t) {
      var forms = synonymsOf(t).concat(Synonyms && Synonyms.INCLUDES && Synonyms.INCLUDES[t] || []);
      /* 「週輔沒去」: the rule says 不參加. */
      if (/^(?:沒去|不去|沒到|沒參加|翹掉|缺席)$/.test(t)) forms = forms.concat(["不參加", "未參加", "缺席", "未到"]);
      var topic = (plan.term_matches || []).filter(function (row) { return row.kind === "topic" && compact(row.term) === t; })[0];
      var tt = topic && topics.filter(function (x) { return x.id === topic.id; })[0];
      /* The topic's other words (段考 → 考試、試場; 遲到 → 早退、曠課) count for less than the word
         itself in a penalty question, which is about one act. */
      var loose = tt ? tt.terms.map(compact) : [];
      if (!penalty) { forms = forms.concat(loose); loose = []; }
      var strict = unique([t].concat(forms.map(compact))).filter(function (f) { return f.length >= 2; });
      return { word: t, forms: strict, loose: unique(loose).filter(function (f) { return f.length >= 2 && strict.indexOf(f) === -1; }) };
    });
    if (penalty) {
      /* The asked penalty (處罰、記過) is checked separately; the groups are the act. */
      groups = groups.filter(function (g) { return !PENALTY_WORD.test(g.word); });
      /* 「服裝不整」 is one act, though the planner reads 服裝 + 不整. */
      var cq = compact(query);
      ((Synonyms && Synonyms.SAME) || []).forEach(function (group) {
        var phrase = group.map(compact).filter(function (w) { return w.length >= 3 && cq.indexOf(w) !== -1; })[0];
        if (!phrase) return;
        groups = groups.filter(function (g) { return phrase.indexOf(g.word) === -1; });
        groups.push({ word: phrase, forms: unique(group.map(compact)), loose: [] });
      });
      /* A rule about 考試 covers 段考 (INCLUDES 考試 ⊃ 段考): the broader word counts in full. */
      var includes = (Synonyms && Synonyms.INCLUDES) || {};
      groups.forEach(function (g) {
        Object.keys(includes).forEach(function (parent) {
          if (includes[parent].map(compact).indexOf(g.word) !== -1 && !PENALTY_WORD.test(parent)) g.forms = unique(g.forms.concat([compact(parent)]));
        });
      });
      /* 作弊 is punished under the exam rules (「違反本校『試場規則…』」). */
      groups.forEach(function (g) { if (g.forms.some(function (f) { return /作弊|舞弊/.test(f); })) g.loose = unique((g.loose || []).concat(["試場", "考試"])); });
    }
    return { literal: unique(literal), related: unique(related), rest: unique(rest), groups: groups };
  }
  /* Asking why or for what something is given (什麼原因、哪些情況會被記), not what it is. */
  var REASON_ASK = /會被|會記|被記.{0,4}(?:原因|情況)|哪些|哪幾種|什麼情況|什麼情形|什麼行為|什麼原因|什麼理由|因為什麼|為什麼|為何|怎樣會|什麼事|原因/;
  function scoreClause(clause, terms, query, title) {
    /* 「(不含服儀違規…遲到)」 says the rule is NOT about 遲到. */
    var c = compact(String(clause).replace(/[（(]\s*不(?:含|包括|包含)[^)）]*(?:[)）]|$)/g, "")), score = 0;
    if (boilerplate(clause, query)) return 0;
    /* A short heading (「圖書館借閱辦法」) names the rule but does not answer anything. */
    if (clause.length < 14 && !/[。；;：:]|\d|[一二三四五六七八九十]+(?:天|日|週|冊|次|時|分)/.test(clause)) return 0;
    if (compact(title).indexOf(c.replace(/[。．.]$/, "")) !== -1) return 0;
    var chapter = compact(title.split("›").pop() || "");
    if (chapter && c.indexOf(chapter) !== -1 && c.length < chapter.length + 14) return 0;
    /* Inside 〈週末生活輔導實施要點〉 every clause is about 週末生活輔導: the chapter's own name
       does not single out a clause, so it counts as little as a passing mention. */
    var chapterName = compact(title.split("›").pop() || "");
    terms.literal.forEach(function (t) { if (c.indexOf(t) !== -1) score += t.length >= 4 && chapterName.indexOf(t) !== -1 ? 2 : 10; });
    /* 「週輔要做什麼」「是什麼」: the clause on what is done (輔導內容、實施方式) answers it. */
    if (/要做什麼|做什麼|在做什麼|是什麼|內容|要幹嘛|幹嘛/.test(query) && /(?:^|\s)(?:[一二三四五六七八九十]+、\s*)?(?:[^\s：:]{0,4}內容|目的)[：:]/.test(clause.split(/[：:]\s+(?=\S)/).pop() === clause ? clause : clause.replace(/^.*[：:]\s+(?=[一二三四五六七八九十\d]+[、.])/, ""))) score += 12;
    /* 「…沒去／不去會怎樣」: the clause on not attending. */
    if (/沒去|不去|沒到|缺席|翹掉|沒參加|不參加|未參加/.test(query) && /不參加|未參加|未到|缺席|無故不/.test(clause)) score += 9;
    /* Other names for the chapter itself (週輔、週末輔導 inside 〈週末生活輔導實施要點〉) single out nothing either. */
    var chapterForms = [].concat.apply([], (terms.groups || []).filter(function (g) { return g.word.length >= 4 && chapterName.indexOf(g.word) !== -1; }).map(function (g) { return g.forms; }));
    if (!score) terms.related.forEach(function (t) { if (t.length >= 2 && c.indexOf(t) !== -1 && chapterForms.indexOf(t) === -1) score = Math.max(score, 6); });
    terms.rest.forEach(function (t) {
      if (c.indexOf(t) !== -1) score += t.length >= 4 && chapterName.indexOf(t) !== -1 ? 1 : 5;
      else if (t.length >= 4 && chapterName.indexOf(t) !== -1) return;
      else for (var i = 0; i + 2 <= t.length; i++) if (c.indexOf(t.slice(i, i + 2)) !== -1) score += 1;
    });
    /* An item labelled with the asked word (「五、還  書：開館時間，讀者皆可還書。」 for 還書) is the clause
       about it; one that only mentions it at the end (「…仍未還書者，記週末輔導」) is not. */
    var label = compact((String(clause).replace(LIST_ITEM, "").match(/^([^：:。，,]{1,12})[：:]/) || [])[1] || "");
    if (score && label && terms.literal.some(function (t) { return t.length >= 2 && label === t; })) score += 8;
    /* 「借書要帶什麼」: the clause on what to show (證件：學生憑學生證) answers it. */
    if (score && /帶什麼|準備什麼|需要什麼|要帶|攜帶/.test(query) && /證件|憑|攜帶|持/.test(clause)) score += 4;
    if (/幾點|時間|多久|何時|什麼時候|幾天|期限|開放|開館/.test(query) && /\d{1,2}[:：]\d{2}|[上下]午\s*[一二三四五六七八九十\d]+\s*時|[一二三四五六七八九十兩\d]+\s*(?:週|天|日|分鐘|小時|次|冊)/.test(clause)) score += 4;
    /* 「週輔幾點」: the clause labelled 實施時間 is the answer. */
    if (/幾點|何時|什麼時候|哪天|幾號|時間/.test(query) && /(?:時間|日期|時段)[：:]/.test(clause)) score += 14;
    /* Asked about 週輔 itself (not 「什麼情況會被記週輔」): the list of acts that earn it is not the answer. */
    if (chapterForms.length && /下列(?:情事|情形|行為)/.test(clause) && !REASON_ASK.test(query)) score -= 8;
    /* 「老師可以因為什麼原因記週輔」: the list of acts that earn it is the answer, led by its heading. */
    /* 「週輔可以請假嗎」: the procedure (請假需於…前完成) answers it; 「無故不參加者…處以警告」 is what happens to those who did not. */
    if (POLAR_ASK.test(query) && !asksPenalty(query) && !REASON_ASK.test(query) && /無故|未完成.{0,6}手續/.test(clause) && /處以|處分|記(?:警告|小過|大過)/.test(clause)) score -= 6;
    if (chapterForms.length && REASON_ASK.test(query) && /下列(?:情事|情形|行為)/.test(clause)) score += /下列(?:情事|情形|行為)[^。]{0,30}[：:]\s*$/.test(clause) ? 14 : 4;
    if (POLAR_ASK.test(query) && /不得|禁止|不可|嚴禁|不准|關機|應|須|需|得|准|始可|限/.test(clause)) score += /不得|禁止|嚴禁|不准|以關機為原則|應關機|皆不得|不可/.test(clause) ? 5 : 3;
    /* 「滑手機會怎樣」 is not answered by the line on how phones are kept during exams, unless exams were asked. */
    if (score && POLAR_ASK.test(query) && /(?:^|[：:]\s*)(?:[（(]?[一二三四五六七八九十\d]+[)）、.]\s*)?(?:平時評量|測驗|定期評量|考試)/.test(clause) && !/考|試|測驗|評量/.test(query)) score -= 6;
    if (/怎麼|如何|申請|辦理|流程|手續/.test(query) && /應|須|申請|填寫|辦理|系統|向|持/.test(clause)) score += 3;
    /* 「忘記帶／沒帶／遺失…怎麼辦」 wants the procedure: the alternatives and where to go, not the clause that only says to bring it. */
    if (score && PROCEDURE_ASK.test(query)) score += (/代替|替代|改用|申領|補辦|補發|重新申請|臨時|核對|應到|應至|應向|通知|憑/.test(clause) ? 6 : 0) + (/記警告|警告|週輔|零分|不予/.test(clause) ? 2 : 0);
    if (score && score < 10 && terms.literal.some(function (t) { return compact(title).indexOf(t) !== -1; })) score += 5;
    /* 「段考怎樣會被記過」: a clause about the exam AND the penalty beats one about either alone.
       Asked words the chapter title already covers (獎懲 for 記過) count as covered. */
    var groups = terms.groups || [];
    /* 偷東西 → 竊取、打架 → 毆打: a clause using the handbook's word counts almost like the asked word. */
    var cc = c;
    var has = function (list) { return list.some(function (f) { return cc.indexOf(f) !== -1; }); };
    if (asksPenalty(query)) groups.forEach(function (g) {
      if (cc.indexOf(g.word) !== -1) return;
      if (has(g.forms.filter(function (f) { return f !== g.word; }))) score += 7;
      else if (has(g.loose || [])) score += 3;
    });
    /* 「被記週輔該怎麼辦」 inside 〈週末生活輔導實施要點〉: 週輔 is the penalty already given, not an act to look up. */
    var aboutChapterOnly = chapterForms.length && groups.every(function (g) { return g.word.length >= 4 && chapterName.indexOf(g.word) !== -1; });
    /* 「…會怎樣」 wants the clause that says the penalty, not the one that defines the act. */
    if (score && asksPenalty(query) && !aboutChapterOnly) {
      /* A concrete penalty (記小過、零分、週輔) beats a passing mention of 懲處. */
      score += CONCRETE_PENALTY.test(clause) ? 6 : PENALTY_TEXT.test(clause) ? 2 : -6;
      /* A rule for exam time or the dorm answers 「上課用手機」 only when the exam or dorm was asked. */
      if (/考試時|試場|監考/.test(clause) && !/考|試/.test(query)) score -= 6;
      if (/晚自習|住宿|宿舍|舍監|學苑/.test(clause) && !/晚自習|住宿|宿舍|學苑/.test(query)) score -= 6;
    }
    if (groups.length >= 2) {
      var t = compact(title);
      /* The chapter's own name is covered by every clause of the chapter, whether the clause repeats it or not. */
      var inClause = groups.filter(function (g) { return has(g.forms) || (g.word.length >= 4 && chapterName.indexOf(g.word) !== -1); }).length;
      var looseIn = groups.filter(function (g) { return !has(g.forms) && has(g.loose || []); }).length;
      var inTitle = groups.filter(function (g) { return g.forms.concat(g.loose || []).some(function (f) { return t.indexOf(f) !== -1; }); }).length;
      score += inClause * 8 + looseIn * 4;
      inClause += looseIn;
      if (inClause + Math.min(inTitle, 1) < groups.length) score -= 8;
    }
    if (clause.length > 260) score -= 2;
    /* The chapter's own name counted little above so it does not pick the clause; the chapter is
       still what was asked about, so every clause that answers keeps its standing against other chapters. */
    if (score > 0 && (chapterForms.length || terms.literal.concat(terms.rest).some(function (t) { return t.length >= 4 && chapterName.indexOf(t) !== -1; }))) score += 8;
    return score;
  }
  /* A price or size table read as running text (「必備 … 視個人需求 … 必備」). */
  var TABLE_CLAUSE = /(?:必備|視個人需求)[\s\S]*(?:必備|視個人需求)/;
  var FORGOT_ASK = /忘記|忘了|沒帶|未帶|弄丟|遺失/;
  function ruleAnswer(query, ranked, details) {
    var terms = ruleTerms(query);
    if (!terms.literal.length && !terms.rest.length) return null;
    var best = null, penaltyAsk = asksPenalty(query);
    var anchors = (terms.groups || []).filter(function (g) { return !SITUATION_WORD.test(g.word); });
    var actHit = function (text) {
      var c = compact(String(text).replace(/[（(]\s*不(?:含|包括|包含)[^)）]*(?:[)）]|$)/g, ""));
      /* 「違反本校『學生考試要點』」 points to the rules about 考試: the quoted name counts with the topic's words. */
      var named = compact((String(text).match(/「[^」]{2,20}」/g) || []).join(" "));
      return !terms.groups.length || terms.groups.every(function (g) {
        return g.forms.some(function (f) { return c.indexOf(f) !== -1; }) || (g.loose || []).some(function (f) { return named.indexOf(f) !== -1; });
      });
    };
    /* The 獎懲 chapter is the usual home of a penalty, but not when the semantic ranking (which reads the chapters'
       text) puts another chapter of the rules first: 銷過、申訴、獎勵標準 have chapters of their own. */
    var plan = ruleSemantic, firstRule = null;
    if (plan && plan.ids) plan.ids.some(function (id) { var row = ranked.filter(function (r) { return String(r.item.id) === id && isSchoolDoc(r.item) && details[r.item.id]; })[0]; if (row) { firstRule = row.item; return true; } return false; });
    var semanticElsewhere = !!(firstRule && !/獎懲規定|獎懲辦法/.test(firstRule.title || ""));
    ranked.slice(0, 12).forEach(function (row, position) {
      if (!isSchoolDoc(row.item) || !details[row.item.id]) return;
      var title = clean(row.item.title || ""), compactTitle = compact(title);
      var linkLabels = {};
      (row.item.documents || []).forEach(function (doc) { linkLabels[compact(doc && doc.name || "")] = true; });
      /* A chapter whose own title is about the subject (行動載具 for 手機) beats one that only mentions it. */
      var titleBonus = terms.literal.concat(terms.related).some(function (t) { return t.length >= 2 && compactTitle.indexOf(t) !== -1; }) ? 4 : 0;
      /* The chapter named after what was asked (〈週末生活輔導實施要點〉 for 週輔) beats a chapter that only mentions it. */
      if ((terms.groups || []).some(function (g) { return g.word.length >= 4 && compactTitle.indexOf(g.word) !== -1; })) titleBonus = Math.max(titleBonus, 10);
      /* Penalty questions: the 獎懲規定 is the main source; dorm rules apply only to boarders. */
      if (asksPenalty(query)) {
        if (/獎懲規定|獎懲辦法/.test(title) && !semanticElsewhere) titleBonus += 6;
        if (/住宿|學苑|宿舍|自修室/.test(title) && !/住宿|宿舍|學苑|晚自習|自修/.test(query)) titleBonus -= 10;
      }
      var clauses = ruleClauses(ruleText(details[row.item.id])), framed = withHeadings(clauses);
      clauses.forEach(function (clause, index, all) {
        /* A clause made only of link labels (「服裝儀容委員名單 服裝儀容規定」) is not an answer. */
        var rest = compact(clause);
        Object.keys(linkLabels).forEach(function (label) { if (label) rest = rest.split(label).join(""); });
        var ctx = framed[index] && framed[index].heading ? framed[index].ctx : clause;
        var base = rest.replace(/[。．.、，,]/g, "").length < 6 || openBracket(clause) ? 0 : scoreClause(ctx, terms, query, title);
        /* 「忘記帶／沒帶…」: a clause that never speaks of wearing, bringing, replacing or handling (「繡白色，繡於外套右前方」) cannot be the answer. */
        if (base && FORGOT_ASK.test(query) && (!/[帶攜穿著補代臨處登記扣罰懲通知]/.test(clause) || TABLE_CLAUSE.test(clause))) base = 0;
        /* A penalty answer names the act and states the penalty; otherwise say none was found. */
        /* 「什麼情況會被記週輔」 inside 〈週末生活輔導實施要點〉: the chapter itself is the penalty asked about. */
        var ownChapter = (terms.groups || []).length && terms.groups.every(function (g) { return g.word.length >= 4 && compactTitle.indexOf(g.word) !== -1; });
        if (base && penaltyAsk && !ownChapter && !(PENALTY_TEXT.test(ctx) && actHit(ctx))) base = 0;
        /* The asked subject (手機) must be in the clause or the chapter title; the situation (午休) cannot pick the chapter alone. */
        if (base && anchors.length && anchors.length < (terms.groups || []).length && !anchors.some(function (g) { return g.forms.concat(g.loose || []).some(function (f) { return compact(ctx).indexOf(f) !== -1 || compactTitle.indexOf(f) !== -1; }); })) base = 0;
        var score = base ? base + titleBonus - (row.penaltyDoc ? 0 : position) : 0;
        if (!best || score > best.score) best = { score: score, base: base, clause: clause, heading: framed[index] && framed[index].heading || "", headings: framed[index] && framed[index].headings || [], index: index, all: all, row: row };
      });
    });
    if (!best || best.score < 10) return null;
    /* 「段考遲到可以進場嗎」 (three asked words): a clause that speaks of only one of them (上課遲到) cannot give the verdict. */
    if (POLAR_ASK.test(query) && !penaltyAsk && !PENALTY_WORD.test(query) && anchors.length >= 3) {
      var ctxBest = (best.heading ? withHeadings(best.all)[best.index].ctx : best.clause) + " " + clean(best.row.item.title || "");
      var cb = compact(ctxBest), got = anchors.filter(function (g) { return g.forms.concat(g.loose || []).some(function (f) { return cb.indexOf(f) !== -1; }); }).length;
      if (got < anchors.length - 1) return null;
    }
    var picked = [framedText({ heading: best.heading, headings: best.headings, text: best.clause })], pickedAt = [best.index];
    /* 「作息時間表如下：」 needs the rows after it. */
    if (!best.heading && /[：:]$|如下/.test(best.clause)) picked = picked.concat(best.all.slice(best.index + 1, best.index + 5));
    else {
      var second = null, bestFramed = withHeadings(best.all);
      best.all.forEach(function (clause, index) {
        if (index === best.index) return;
        var f = bestFramed[index] || { ctx: clause, heading: "" };
        var score = scoreClause(f.heading ? f.ctx : clause, terms, query, best.row.item.title || "");
        var text = framedText({ heading: f.heading, headings: f.headings, text: clause });
        if (penaltyAsk && !(PENALTY_TEXT.test(f.ctx) && actHit(f.ctx))) return;
        if (score >= Math.max(10, (penaltyAsk ? best.base || best.score : best.score) * 0.8) && (!second || score > second.score)) second = { score: score, clause: text, index: index };
      });
      if (second) { picked = second.index < best.index ? [second.clause, picked[0]] : [picked[0], second.clause]; pickedAt = second.index < best.index ? [second.index, best.index] : [best.index, second.index]; }
    }
    var item = best.row.item, pages = Array.isArray(item.page_range) ? "（第 " + item.page_range[0] + (item.page_range[1] !== item.page_range[0] ? "–" + item.page_range[1] : "") + " 頁）" : "";
    var extra = ruleExtras(query, best, picked, pickedAt, terms, penaltyAsk);
    picked = extra.lines;
    /* 「忘記帶…怎麼辦」 quoted from a description of the item (what to buy, how it looks): no procedure, so no rule answer. */
    if (FORGOT_ASK.test(query) && !asksPenalty(query) && !/忘記|攜帶|帶來|代替|替代|臨時|補發|補辦|登記|申請|證明|請假|依規定|聯絡|通知|家長|報備|懲|罰|記[過警]/.test(picked.join(""))) return null;
    /* A procedure (證件代替、申領臨時學生證、記警告) is quoted whole; other clauses are cut at 220 characters. */
    var cap = PROCEDURE_ASK.test(query) || extra.whole ? 600 : 220;
    var quote = picked.map(function (c) { return c.length > cap ? c.slice(0, cap - 1) + "…" : c; });
    var notes = extra.notes.length ? "提醒：" + extra.notes.join("；") + "。" : "";
    return { status: "answered", query: query, mode: "rule", key_points: [], summary: "依" + (item.school_name || "學校") + "「" + clean(item.title) + "」" + pages + "：" + quote.join(" ") + (notes ? " " + notes : ""),
      answer_lines: quote, notes: extra.notes, evidence: quote.map(function (text) { return { text: text, announcement_id: item.id, title: item.title, score: best.score, source_meta: { source_type: "school_doc" } }; }),
      sources: [Object.assign({}, item, { note: "學校規定原文" })], related: [], confidence: "high",
      limitation: "引用學校官網公告的規定原文；規定可能修訂，以學校最新公告為準。", plan: questionPlan(query) };
  }
  /* What a question needs beside the one clause that matched:
     - the list items under it (a heading that ends in 「：」 owns the items below it);
     - 「會怎樣／發生什麼事」: the clauses of the same rule that say what is done to a violator (違規處置、輔導管教、交導師處理);
     - 「在哪裡」 when no clause says where: say so, and quote the facts that are there (day, time, cut-off);
     - 「沒被抓到是不是就沒事」: a rule applies whether or not anyone notices. */
  var POLAR_ASK = /可以|可不可以|能不能|能否|嗎|是否|是不是|准不准|會發生|會怎(?:麼)?樣|沒事|沒關係|不行/;
  /* Words for when or where something happens, not what it is about. */
  var SITUATION_WORD = /^(?:幾點|何時|多久|哪天|開始|結束|午休|午休時間|上課|下課|放學|早自習|晚自習|時間|校內|在校|考試期間|集會)$/;
  var PROCEDURE_ASK = /怎麼辦|怎麼處理|該怎麼|如何處理|忘記|忘了|沒帶|未帶|遺失|弄丟|補辦|補發/;
  var VIOLATION_CLAUSE = /違規(?:處置|處理|者)|違反.{0,16}(?:者|時|規定).{0,24}(?:輔導|管教|處理|懲處|處置|依.{0,24}辦理)|發現.{0,10}違規|輔導管教|依校規處理|處置依|依.{0,16}(?:獎懲|校規|細則).{0,12}(?:辦理|處理)/;
  var ASKS_PLACE = /哪裡|哪邊|在哪|去哪|何處|地點|集合地/;
  var HAS_PLACE = /地點|[在於至到往]\s*[^，。；\s]{1,12}(?:室|場|館|樓|廳|處|組|操場|穿堂|中庭|大門|校門|禮堂|教室)|集合於|於.{1,10}集合/;
  var NOT_CAUGHT = /沒(?:有)?(?:被)?(?:抓|發現|看到|看見|查到|查)|(?:不|沒)被(?:抓|發現|看到|查)|(?:老師|教官|導師|師長)沒有?(?:抓|發現|看到|管|處理)|沒抓到|沒人(?:抓|發現|管)|被抓到才|只要不被/;
  var ASKS_ALLOWED = /可以|可不可以|能不能|能否|是不是|是否|有沒有關係|沒事|沒關係|不行|會怎|怎樣|發生/;
  var PROHIBIT = /不得|禁止|嚴禁|不准|不可|應關機|以關機為原則|皆不得|不能/;
  function ruleExtras(query, best, picked, pickedAt, terms, penaltyAsk) {
    var all = best.all, notes = [], whole = false, framed = withHeadings(all);
    var entries = picked.map(function (text, i) { return { at: pickedAt[i], text: text }; }), taken = {};
    pickedAt.forEach(function (i) { taken[i] = true; });
    var add = function (index) { if (taken[index]) return; taken[index] = true; entries.push({ at: index, text: framedText({ heading: framed[index].heading, headings: framed[index].headings, text: all[index] }) }); };
    var forms = unique([].concat.apply([], (terms.groups || []).map(function (g) { return g.forms; })).concat(terms.literal || [], terms.related || [])).filter(function (f) { return f.length >= 2 && ALWAYS_GENERIC.indexOf(f) === -1; });
    /* 〈週末生活輔導實施要點〉: every clause names 週輔, so the chapter's own name does not tie a clause to the question. */
    var chapterName = compact(clean(best.row.item.title || "").split("›").pop() || "");
    var chapterWords = [].concat.apply([], (terms.groups || []).filter(function (g) { return g.word.length >= 4 && chapterName.indexOf(g.word) !== -1; }).map(function (g) { return g.forms; }));
    forms = forms.filter(function (f) { return chapterWords.indexOf(f) === -1 && !(chapterWords.length && chapterName.indexOf(f) !== -1); });
    var plain = function (index) { return !boilerplate(all[index], ""); };
    /* The items under a heading line. A long list split into parts (五、…下列情事者： (一)生活常規： 1.… (二)教學秩序…)
       is answered part by part: each part's name and its first two items, not the first eight items of part one. */
    var grouped = false;
    if (HEADING_END.test(best.clause)) {
      var top = listLevel(best.clause), parts = [];
      for (var k = best.index + 1; k < all.length; k++) {
        var lv = listLevel(all[k]);
        /* 「肆、」 (a higher heading) or the next item at the heading's own level ends the list. */
        if (/^\s*[壹貳參肆伍陸柒捌玖拾]+、/.test(all[k]) || (top >= 0 && lv !== -1 && lv <= top)) break;
        if (lv === 2 && /[：:]\s*$/.test(all[k])) parts.push({ at: k, name: clean(all[k]).replace(/^[（(][一二三四五六七八九十]+[)）]\s*/, "").replace(/[：:]\s*$/, ""), items: [] });
        else if (parts.length && lv === 3) parts[parts.length - 1].items.push(clean(all[k]).replace(/^\d+\s*[.、．]\s*/, "").replace(/[。．]$/, ""));
      }
      if (parts.length >= 2) {
        grouped = whole = true;
        /* Drop the rows ruleAnswer copied after the heading (「如下：」); the parts below replace them. */
        entries = entries.slice(0, 1); entries[0].at = best.index;
        parts.forEach(function (part) {
          taken[part.at] = true;
          /* One line per part, so the composer keeps it one bullet: 「生活常規（共 15 項），例如「…」「…」。」 */
          var shown = part.items.slice(0, 2).map(function (t) { t = t.replace(/[（(]以下簡稱[^)）]*[)）]/g, "").replace(/[；;。].*$/, ""); t = t.replace(/\s*[（(][^)）]*[)）]\s*$/, ""); return "「" + (t.length > 30 ? t.slice(0, 29) + "…" : t) + "」"; });
          entries.push({ at: part.at, text: part.name + (part.items.length ? "（共 " + part.items.length + " 項）" + (shown.length ? "，例如" + shown.join("") : "") : "") + "。" });
        });
      }
    }
    if (HEADING_END.test(best.clause) && !grouped) {
      var level = listLevel(best.clause);
      for (var i = best.index + 1, n = 0; i < all.length && n < 8; i++, n++) {
        if (level >= 0 && listLevel(all[i]) <= level && listLevel(all[i]) !== -1) break;
        if (listLevel(all[i]) === -1 && n > 0 && !CLAUSE_START.test(all[i])) break;
        add(i); whole = true;
      }
    }
    /* 「可以嗎／會怎樣」: the clauses of the same rule that forbid it, so the answer is 不行 with the operative words quoted. */
    if (POLAR_ASK.test(query) && !picked.some(function (t) { return PROHIBIT.test(t); })) {
      var banned = 0;
      all.forEach(function (clause, index) {
        if (banned >= 2 || taken[index] || !plain(index) || !PROHIBIT.test(clause)) return;
        var c = compact(framed[index].ctx);
        if (!forms.some(function (f) { return c.indexOf(f) !== -1; })) return;
        if (!/考|試|測驗|評量/.test(query) && /^(?:[（(]?[一二三四五六七八九十\d]+[)）、.]\s*)?(?:平時評量|測驗|定期評量|考試)/.test(clause)) return;
        banned++; add(index);
      });
    }
    /* What is done to a violator, from the same rule. */
    if (!grouped && /怎樣|怎麼樣|發生|後果|下場|會被|會不會|處罰|處分|被罰|違規|沒事/.test(query)) {
      var found = 0;
      all.forEach(function (clause, index) {
        if (found >= 3 || taken[index] || !plain(index) || !VIOLATION_CLAUSE.test(clause)) return;
        found++; add(index);
      });
    }
    /* A place was asked and the rule never says one. */
    if (ASKS_PLACE.test(query) && !entries.some(function (e) { return HAS_PLACE.test(e.text); })) {
      notes.push("這份規定的條文沒有寫明地點，要在哪裡集合請問導師或相關處室");
      var facts = 0;
      all.forEach(function (clause, index) {
        if (facts >= 4 || taken[index] || !plain(index)) return;
        if (/[上下]午\s*\d{1,2}\s*時|\d{1,2}[:：]\d{2}.{0,10}(?:集合|後)|每月第.週|實施時間|輔導內容|請假.{0,20}前|留校/.test(clause)) { facts++; add(index); }
      });
    }
    /* 「沒被抓到是不是就沒事」 */
    if (NOT_CAUGHT.test(query) && ASKS_ALLOWED.test(query)) notes.push("老師有沒有發現，都不影響規定本身：條文寫不得就是不得，沒被抓到只是沒被處理，不代表允許");
    entries.sort(function (a, b) { return a.at - b.at; });
    return { lines: entries.map(function (e) { return e.text; }), notes: notes, whole: whole };
  }
  /* 「101 星期三第3節是什麼課」「明天有什麼課」: answered from the official class timetable.
     The class comes from the question or the student's profile (options.className). */
  var TIMETABLE_ASK = /課表|什麼課|哪一?堂|上什麼|第\s*[一二三四五六七八1-8]\s*節|幾堂/;
  var WEEKDAY_NAMES = ["星期日", "星期一", "星期二", "星期三", "星期四", "星期五", "星期六"];
  function timetableAnswer(query, options) {
    options = options || {};
    var school = options.timetableSchool || options.schoolId || "";
    var tables = (options.timetables || []).filter(function (t) { return t && Array.isArray(t.classes) && (!school || !t.school_id || t.school_id === school); });
    if (!tables.length || !TIMETABLE_ASK.test(query) || /重補修|微課程|多元選修|加深加廣|考試/.test(query)) return null;
    var table = tables.slice().sort(function (a, b) { return (b.academic_year * 10 + b.semester) - (a.academic_year * 10 + a.semester); })[0];
    var m = query.match(/(?:^|[^\d])(\d{3})(?!\d)/), className = m ? m[1] : String(options.className || "").trim();
    var label = table.academic_year + "-" + table.semester + " 課表";
    if (!className) return { status: "insufficient", query: query, summary: "要查哪一班？請在問題裡寫班級（例如「101 星期三課表」），或到「我的 → 個人設定」填班級。", evidence: [], sources: [], related: [] };
    var cls = table.classes.filter(function (c) { return String(c.class_name) === className; })[0];
    if (!cls) return { status: "insufficient", query: query, summary: label + "裡找不到 " + className + " 班。", evidence: [], sources: [], related: [] };
    var asOf = options.asOf || new Date().toLocaleDateString("en-CA", { timeZone: "Asia/Taipei" }), dow = weekdayOf(asOf), dayName;
    var wm = query.match(/(?:星期|週|禮拜)([一二三四五六日天])/);
    if (wm) dayName = "星期" + (wm[1] === "天" ? "日" : wm[1]);
    else if (/後天/.test(query)) dayName = WEEKDAY_NAMES[(dow + 2) % 7];
    else if (/明天|明日/.test(query)) dayName = WEEKDAY_NAMES[(dow + 1) % 7];
    else dayName = WEEKDAY_NAMES[dow];
    var pm = query.match(/第\s*([一二三四五六七八1-8])\s*節/), period = pm ? ("一二三四五六七八".indexOf(pm[1]) + 1 || Number(pm[1])) : 0;
    var slots = cls.slots.filter(function (slot) { return slot.weekday === dayName && (!period || Number(slot.period) === period); })
      .sort(function (a, b) { return a.period - b.period; });
    function hhmm(v) { v = String(v || ""); return v.length === 4 ? v.slice(0, 2) + ":" + v.slice(2) : v; }
    var summary;
    if (!slots.length) summary = className + " 班" + dayName + (period ? "第 " + period + " 節" : "") + "沒有排課。";
    else if (period) summary = className + " 班" + dayName + "第 " + period + " 節（" + hhmm(slots[0].start) + "–" + hhmm(slots[0].end) + "）是「" + slots[0].subject + "」。";
    else summary = className + " 班" + dayName + "：" + slots.map(function (slot) { return slot.period + " " + slot.subject; }).join("、") + "。";
    return { status: "answered", query: query, mode: "timetable", summary: summary, key_points: [], evidence: [], related: [],
      sources: [{ id: "timetable:" + className, kind: "calendar", title: label + "（" + className + " 班）", school_id: table.school_id, school_name: table.school_id === "cygsh" ? "嘉女" : "嘉中", url: table.source_url || "", note: "官方班級課表" }],
      limitation: "依學校公告的" + (table.version === "formal" ? "正式" : "") + "班級課表；調課、段考與活動以老師或學校通知為準。" };
  }
  /* 「第二次段考是哪幾天」「學習歷程上傳期限」: questions asking WHEN something is.
     The school calendar is the most reliable source, so check it before announcements.
     Every topic in the question must appear in the calendar title, and the title must not
     add a different subject (期中考成績繳交 is not 期中考). */
  var WHEN_ASK = /什麼時候|何時|哪一天|哪天|哪幾天|幾號|幾月幾|幾月|哪個月|日期|期限|截止|到什麼時候|時間是/;
  /* 「往常校運會什麼時候辦理」: asks for the usual timing (past years), and 辦理／舉辦 does not make it a how-to. */
  var USUAL_ASK = /往常|通常|平常|每年|歷年|往年|一般|大多|大概都/;
  var USUAL_WHEN_EXTRA = /辦理|舉辦|舉行|辦|開始|開辦|進行|月份/;
  function usualWhenAsk(query) { var q = clean(query); return USUAL_ASK.test(q) && (WHEN_ASK.test(q) || USUAL_WHEN_EXTRA.test(q)) && !/哪裡|在哪|地點|怎麼|如何|多少錢|費用|要帶|帶什麼|找誰|聯絡|名單|錄取/.test(q); }
  /* Pages that list results (運動會各項紀錄保持者紀錄表, 成績, 名單) never answer a when-question; a page with masked names (李〇諾) is not quoted either. */
  var RECORDS_TITLE = /紀錄表|成績|名單|紀錄保持|得獎|榜單|獲獎|排行/;
  var MASKED_NAME = /[\u4e00-\u9fff]〇[\u4e00-\u9fff]|[\u4e00-\u9fff]○[\u4e00-\u9fff]/;
  function recordsPage(item, details) {
    if (!item) return false;
    if (RECORDS_TITLE.test(clean(String(item.title || "")))) return true;
    return MASKED_NAME.test(detailText(details && details[item.id]) || "") || MASKED_NAME.test(clean(item.summary || item.content || ""));
  }
  var WHEN_SKIP = /哪裡|在哪|地點|怎麼|如何|多少錢|費用|要帶|帶什麼|找誰|聯絡|成績|名單|結果|錄取/;
  var WHEN_FILLER_WORDS = /大概落在|大約落在|大概會在|大約會在|大概|大約|大致|差不多|落在|下一次|下次|下個|最近一次|接下來|這次|哪幾天|哪一天|哪天|幾號/g;
  var NEXT_ASK = /下次|下一次|下個|最近一次|接下來/;
  var WHEN_FILLER = /^(?:下次|下一次|下個|最近一次|最近|接下來|這次|哪幾天|哪一天|哪天|幾號|檔案|資料|日期|時間|期限|截止|高[一二三]|第[一二三四五]次)$/;
  var WHEN_QUALIFIERS = ["成績", "繳交", "命題", "監考", "閱卷", "檢討", "會議", "說明會", "講座", "補考", "報名", "試題", "公告", "IEP"];
  var GRADE_RE = /高[一二三]/g;
  /* 「要交」 asks about 繳交; 「報名」 also covers 「參加」 (synonym database for the rest). */
  var QUALIFIER_SHORT = { "繳交": /交|繳|上傳/, "報名": /報名|參加|登記/ };
  function qualifierAsked(word, query) {
    if (query.indexOf(word) !== -1 || (QUALIFIER_SHORT[word] && QUALIFIER_SHORT[word].test(query))) return true;
    var q = compact(query);
    return synonymsOf(word).some(function (alt) { return alt.length >= 2 && q.indexOf(alt) !== -1; });
  }
  function whenAnswer(query, items, options) {
    options = options || {};
    var calendar = options.calendarEvents || [];
    if (!calendar.length || !SearchQuery || !SearchQuery.queryPlan || !WHEN_ASK.test(query) || WHEN_SKIP.test(query)) return null;
    var plan = SearchQuery.queryPlan(query), topics = SearchQuery.taxonomyTopics ? SearchQuery.taxonomyTopics() : [];
    var groups = [];
    (plan.term_matches || []).forEach(function (row) {
      if (row.kind === "topic") {
        var topic = topics.filter(function (t) { return t.id === row.id; })[0];
        /* 「段考」 means 期中考／期末考, not every 考試 (a university's 招生考試). */
        var own = DATE_TOPIC_SYNONYMS[row.term];
        var topicTerms = topic ? topic.terms : [row.term];
        var known = Synonyms && Synonyms.find(row.term).join() === compact(row.term);
        /* 「學測」 means 學科能力測驗, not every 大考 word (英聽). */
        var base = own && own.length ? own : known ? [row.term] : topicTerms;
        groups.push(unique([].concat.apply([], base.map(synonymsOf)).map(compact)));
      } else if (row.kind === "action") groups.push([compact(row.term)]);
    });
    (plan.remainder_terms || []).forEach(function (term) {
      term = compact(term).replace(WHEN_FILLER_WORDS, "");
      if (term.length >= 2 && !WHEN_FILLER.test(term)) groups.push(Synonyms ? Synonyms.variants(term, 8) : [term]);
    });
    if (!groups.some(function (g) { return g.length > 1; }) && groups.length < 2) return null;
    var asOf = options.asOf || new Date().toLocaleDateString("en-CA", { timeZone: "Asia/Taipei" });
    var ordinal = ordinalOf(query), grades = query.match(GRADE_RE) || [], asksStaff = DATE_STAFF.test(query);
    function fits(title) {
      var t = compact(Synonyms && Synonyms.ownEventText ? Synonyms.ownEventText(query, title) : title);
      if (!groups.every(function (g) { return g.some(function (term) { return t.indexOf(term) !== -1; }); })) return false;
      if (ordinal && ordinalOf(title) !== ordinal) return false;
      var titleGrades = title.match(GRADE_RE) || [];
      if (grades.length && titleGrades.length && !titleGrades.some(function (g) { return grades.indexOf(g) !== -1; })) return false;
      if (!asksStaff && DATE_STAFF.test(title)) return false;
      return !WHEN_QUALIFIERS.some(function (word) { return title.indexOf(word) !== -1 && !qualifierAsked(word, query); });
    }
    var rows = [], seen = {};
    calendar.forEach(function (ev) {
      var from = String(ev && (ev.start_date || ev.date) || "").slice(0, 10), to = String(ev && (ev.end_date || ev.endDate) || from).slice(0, 10), title = clean(ev && ev.title || "");
      if (Synonyms && Synonyms.ownEventText && !compact(Synonyms.ownEventText(query, title))) return;
      if (!/^\d{4}-\d{2}-\d{2}$/.test(from) || !title || !fits(title)) return;
      var key = from + compact(title);
      if (seen[key]) return; seen[key] = true;
      rows.push({ from: from, to: to < from ? from : to, title: title, ev: ev });
    });
    if (!rows.length) {
      var standin = breakStandin(query, calendar, asOf, options);
      if (standin) return standin;
      return null;
    }
    /* 「【高三】英文閱讀期中考(第5節)」 is one class period, not the 段考 itself: when the
       calendar also has whole-day entries, leave the single-period ones out. */
    var PERIOD_ONLY = /[（(]第\s*\d(?:\s*[-~～、]\s*\d)?\s*節[)）]/;
    if (rows.some(function (r) { return !PERIOD_ONLY.test(r.title); })) rows = rows.filter(function (r) { return !PERIOD_ONLY.test(r.title); });
    var upcoming = rows.filter(function (r) { return r.to >= asOf; }).sort(function (a, b) { return a.from.localeCompare(b.from); });
    var past = rows.filter(function (r) { return r.to < asOf && r.to >= isoAdd(asOf, -150); }).sort(function (a, b) { return b.from.localeCompare(a.from); });
    var picked = upcoming.length ? upcoming.slice(0, NEXT_ASK.test(query) ? 1 : 4) : past.slice(0, 1);
    if (!picked.length) return null;
    var where = options.scopeLabel ? options.scopeLabel + "行事曆" : "學校行事曆";
    /* The one thing asked, said first and big: 「下一次：11/26（週四）～11/27（週五）第二次期中考」. */
    var today = function (r) { return r.from <= asOf && asOf <= r.to ? "（就是今天）" : ""; };
    var headline = upcoming.length ? (picked.length > 1 ? "下一次：" : "") + rangeLabel(picked[0].from, picked[0].to) + "「" + picked[0].title + "」" + today(picked[0]) : "";
    var names = picked.slice(0, 3).map(function (r) { return rangeLabel(r.from, r.to) + "「" + r.title + "」" + today(r); }).join("、");
    var summary = upcoming.length ? "依" + where + "，" + names + (picked.length > 3 ? "等" : "") + "。"
      : "依" + where + "，最近一次是 " + names + "，已經過了；下一次還沒排進行事曆。";
    var sources = picked.map(function (r) {
      return { id: "calendar:" + (r.ev.id || r.from + r.title), kind: "calendar", title: r.title, school_id: r.ev.school_id || "", school_name: r.ev.school_name || options.scopeLabel || "",
        url: r.ev.source_url || "", date: r.from, category: "行事曆", note: (r.from === r.to ? shortDay(r.from) : shortDay(r.from) + "～" + shortDay(r.to)) + " · 學校行事曆" };
    });
    /* Announcements about the same thing (e.g. 第二次期中考時間表) give the details. */
    (items || []).filter(function (item) { return item && item.link_status !== "gone" && fits(item.title || ""); })
      .sort(function (a, b) { return String(b.date || "").localeCompare(String(a.date || "")); }).slice(0, 2).forEach(function (item) {
        sources.push({ id: item.id, title: clean(item.title || "官方公告"), school_id: item.school || "", school_name: item.school_name || "", url: item.url || "", date: item.date || item.first_seen || "", category: item.category || "", note: "相關公告" });
      });
    return { status: "answered", mode: "browse", list_label: "行事曆", query: query, headline: headline, summary: summary, evidence: [], sources: sources, related: [], key_points: [],
      plan: questionPlan(query), limitation: "日期來自學校行事曆；學校臨時調整時以最新公告為準。" };
  }
  /* 「寒假什麼時候」: calendars rarely list 寒假 itself, but the 結業式／休業式 is the last day
     before it (Jan–Feb for 寒假, Jun–Jul for 暑假). */
  function breakStandin(query, calendar, asOf, options) {
    var winter = /寒假|寒休/.test(query), summer = /暑假|暑休/.test(query);
    if (!winter && !summer) return null;
    var months = winter ? ["01", "02"] : ["06", "07"];
    var hit = (calendar || []).filter(function (ev) {
      var from = String(ev && (ev.start_date || ev.date) || "").slice(0, 10);
      return /^\d{4}-\d{2}-\d{2}$/.test(from) && from >= asOf && months.indexOf(from.slice(5, 7)) !== -1 && /結業式|休業式/.test(ev.title || "") && !/高三/.test(ev.title || "");
    }).sort(function (a, b) { return String(a.start_date).localeCompare(String(b.start_date)); })[0];
    if (!hit) return null;
    var from = String(hit.start_date || hit.date).slice(0, 10), next = isoAdd(from, 1), where = options && options.scopeLabel ? options.scopeLabel + "行事曆" : "學校行事曆";
    var summary = "依" + where + "，" + rangeLabel(from, from) + "「" + clean(hit.title) + "」，隔天 " + rangeLabel(next, next) + "起放" + (winter ? "寒假" : "暑假") + "。";
    return { status: "answered", mode: "browse", list_label: "行事曆", query: query, summary: summary, evidence: [], related: [], key_points: [],
      sources: [{ id: "calendar:" + (hit.id || from + hit.title), kind: "calendar", title: clean(hit.title), school_id: hit.school_id || "", school_name: hit.school_name || "", url: hit.source_url || "", date: from, category: "行事曆", note: shortDay(from) + " · 學校行事曆" }],
      plan: questionPlan(query), limitation: "行事曆沒有直接寫假期，用結業式推算；以學校公告為準。" };
  }
  var SCHOOL_NAME_RE = /國立嘉義女子高級中學|國立嘉義高級中學|嘉義女子高級中學|嘉義高級中學|嘉義女中|嘉義高中|嘉中|嘉女/g;
  /* Spellings students use for words the notices write another way. */
  /* 「週輔」 is what students call 週末生活輔導 (the handbook's 學生週末生活輔導實施要點). */
  var VARIANTS = [[/奧林匹克/g, "奧林匹亞"], [/地科(?!技)/g, "地球科學"], [/來的及/g, "來得及"],
    [/[週周]輔(?!導)/g, "週末生活輔導"], [/[週周]末輔導/g, "週末生活輔導"],
    /* Spoken forms (see tests/test_qa_slang.js): 「要幹嘛」 asks what is done; 「被當」 is failing a subject;
       「兩支小過」 counts 次; 「二段」 is the second 段考; 「曠一節」 is 曠課. */
    [/要?(?:幹嘛|幹麻|幹啥|做啥)/g, "要做什麼"], [/被當(?![成作做])|當掉|死當/g, "不及格"],
    [/([一二兩三四五六\d])支(?=警告|小過|大過|嘉獎|小功|大功)/g, "$1次"], [/(警告|小過|大過|嘉獎|小功|大功)([一二兩三四五六\d])支/g, "$1$2次"],
    [/(^|[^第])([一二三])段考/g, "$1第$2次段考"], [/(^|[^第一二三四五六七八九十\d])([一二三])段(?=範圍|成績|考試|什麼時候|幾號|是|的)/g, "$1第$2次段考"],
    [/曠(?![課職野日])/g, "曠課"], [/(可以|能|要怎麼|怎麼|如何|去哪)銷(?![過毀售假])/g, "$1銷過"]];
  function normalizeVariants(query) { var q = String(query || ""); VARIANTS.forEach(function (v) { q = q.replace(v[0], v[1]); }); return q; }
  function stripSchoolNames(query) {
    var rest = clean(query.replace(SCHOOL_NAME_RE, " "));
    return compact(rest).length >= 2 ? rest : query;
  }
  /* The question as semantic search should see it: the same reading the keyword path uses (school
     names out, colloquial variants rewritten), without asking words and end punctuation. Paraphrases
     that only add 「嘉義高中」「請問」「？」 then reach the same documents (app.js embeds this text). */
  var ASK_WRAPPER = /^(?:請問一下|想請問|請問|我想問|想問|問一下|我想知道|想知道|請告訴我)[，,、\s]*/;
  function semanticQuery(question) {
    var raw = clean(String(question || "")).slice(0, 160);
    var q = normalizeVariants(stripSchoolNames(raw)).replace(/^[的，,、\s]+/, "");
    var bare = clean(q.replace(ASK_WRAPPER, "").replace(/[？?！!。．.～~\s]+$/, ""));
    return compact(bare).length >= 2 ? bare : (clean(q) || raw);
  }
  /* Entry links to the school's login systems (scraper/school_services.py): 「成績怎麼查」
     → 校務行政系統. Nothing inside those systems is read; only the official link is given. */
  /* Questions that mean 「where do I find X」 without naming the system's own words: 「英文期末考考什麼」
     means the 考試範圍 page, 「圖書館怎麼查書」 the catalogue, 「自修室怎麼預約」 the booking system.
     `key` is one of the service's own keywords (from the school's 網路服務 page). */
  var EXAM_WORD = /段考|期中考|期末考|定期考|月考|考試/;
  /* 「自修室座位要先預約嗎」 asks for the rule; 「自修室怎麼預約」 asks where to do it. */
  var WHERE_HOW = /怎麼|如何|哪裡|在哪|去哪|哪個|系統|網址|網站|連結|入口/;
  var SERVICE_INTENTS = [
    { key: "考試範圍", test: function (q) { return EXAM_WORD.test(q) && !/補考|成績|分數|排名|作弊|請假|缺考|什麼時候|幾號|哪天|日期|時間|幾點|幾月/.test(q) &&
      /考什麼|考哪|考些什麼|考幾課|哪幾課|範圍|題型|配分|出題|要讀什麼|讀哪/.test(q); } },
    { key: "館藏", test: function (q) { return /查書|找書|館藏|借閱紀錄|預約書|書.{0,4}續借|續借/.test(q) && WHERE_HOW.test(q) && !/規定|罰|逾期|幾本|幾天|多久/.test(q); } },
    { key: "自修室", test: function (q) { return /自修室|晚自習/.test(q) && /預約|訂位|座位|登記|報名|系統/.test(q) && WHERE_HOW.test(q); } }
  ];
  function serviceLinks(query, items, schoolId) {
    var q = compact(query);
    var intents = SERVICE_INTENTS.filter(function (intent) { return intent.test(q); }).map(function (intent) { return intent.key; });
    return (items || []).filter(function (item) {
      if (!item || item.kind !== "school_service") return false;
      var keywords = (item.keywords || []).map(compact);
      return keywords.some(function (k) { return k.length >= 2 && q.indexOf(k) !== -1; }) ||
        (!(schoolId && item.school && item.school !== schoolId) && intents.some(function (key) { return keywords.indexOf(key) !== -1; }));
    }).map(function (item) {
      var keywords = (item.keywords || []).map(compact);
      var hits = (item.keywords || []).filter(function (k) { return q.indexOf(compact(k)) !== -1; });
      var intent = !(schoolId && item.school && item.school !== schoolId) && intents.some(function (key) { return keywords.indexOf(key) !== -1; });
      var weight = hits.reduce(function (n, k) { return n + compact(k).length; }, 0);
      return { item: item, hits: hits.map(compact), intent: intent, weight: intent ? Math.max(weight, 8) : weight };
    }).sort(function (a, b) { return b.weight - a.weight; }).slice(0, 2).map(function (row) {
      var item = row.item;
      return { id: item.id, hits: row.hits, intent: row.intent, name: clean(item.title).replace(/^網路服務\s*›\s*/, ""), url: item.url, purpose: item.purpose || "", login_required: item.login_required, weight: row.weight };
    });
  }
  var SERVICE_ASK = /查|登入|系統|網址|網站|哪裡|在哪|去哪|怎麼|如何|預約|列印|下載|紀錄/;
  /* Official documents a school page links to (嘉女 keeps 學生獎懲規定 etc. on Google Drive).
     Only the name and link are known; the answer points to the document. */
  var DOC_JUNK = /請按我|點此|點我|連結$|\.(?:jpe?g|png|gif|mp4)$|^\d+\.pdf$|影像|摸彩|授證|交接|活動紀錄|餐會/;
  /* Rules for staff (工友、教師、職員), not students. */
  var STAFF_DOC = /工友|教師|職員|教職員|約用|約僱|人事|技工|駕駛|代理代課/;
  function documentLinks(query, items, scopeSchool) {
    /* 「…有什麼要注意？」: 注意事項 alone names no subject (財物請購注意事項 is not about a winter camp). */
    var GENERIC_DOC = /^(?:規定|辦法|要點|規範|相關|資料|文件|怎麼|如何|申請|查詢|流程|程序|步驟|手續|方式|方法|說明|注意|注意事項|事項|須知|公告|轉知|有什麼|什麼|活動|資訊)$/;
    var terms = ruleTerms(query), wanted = terms.literal.concat(terms.rest).filter(function (t) { return t.length >= 2 && !GENERIC_DOC.test(t); });
    if (!wanted.length) return [];
    /* Only same-meaning words (synonym database), not every word of the topic: 「颱風停課」 is
       not answered by 職業衛生「安全」辦法. */
    var related = unique([].concat.apply([], wanted.map(function (t) { return Synonyms ? Synonyms.concepts(t) : [t]; }))).filter(function (t) { return t.length >= 2 && wanted.indexOf(t) === -1; }), rows = [], seen = {};
    var ACTION_ONLY = /^(?:報名|申請|登記|繳交|上傳|填表|送件|查詢|選填|繳費)$/;
    var subjects = wanted.filter(function (t) { return !ACTION_ONLY.test(t); });
    var gate = topicGate(query, corpusStats);
    var subject = compact(stripSchoolNames(query).replace(/請問|我想知道|怎麼辦|怎麼|如何|是什麼|有哪些|有沒有|在哪裡|在哪|哪裡|可以|嗎|呢|的|[？?！!。，,\s]/g, ""));
    (items || []).forEach(function (item) {
      if (!item || item.kind !== "school_info" || (scopeSchool && item.school !== scopeSchool)) return;
      (item.documents || []).forEach(function (doc) {
        var name = clean(doc && doc.name || ""), c = compact(name);
        if (!name || name.length < 4 || DOC_JUNK.test(name) || !/^https:\/\//.test(String(doc.url || "")) || seen[doc.url]) return;
        var score = 0;
        /* 「重補修報名」: a form named 報名表 for something else is not it; the subject must match. */
        if (STAFF_DOC.test(name) && !STAFF_DOC.test(query)) return;
        var subjectHit = !subjects.length || subjects.some(function (t) { return c.indexOf(t) !== -1; }) || related.some(function (t) { return c.indexOf(t) !== -1; });
        if (!subjectHit) return;
        /* The question names something specific (商業案例, 電競): a file that never says it is not the answer. */
        if (gate && (!gate.test(name + " " + clean(item.title || "")) || compact(query).length >= 24 && gate.cover(name + " " + clean(item.title || "")) < (gate.units.length >= 4 ? 0.34 : gate.units.length >= 2 ? 0.51 : 0))) return;
        wanted.forEach(function (t) { if (c.indexOf(t) !== -1) score += 10; });
        if (!score) related.forEach(function (t) { if (c.indexOf(t) !== -1) score = Math.max(score, 6); });
        if (/規定|辦法|要點|規範|章程|須知/.test(name)) score += 2;
        if (score && subject.length >= 3 && c.indexOf(subject) !== -1) score += 5;
        if (score >= 8) { seen[doc.url] = true; rows.push({ score: score, name: name, url: doc.url, page: clean(item.title || ""), school_name: item.school_name || "" }); }
      });
    });
    /* 「校運會比賽成績」: the files named after the most specific word asked (校運會), not every
       file that says 比賽 (班際比賽、游泳比賽). */
    var bySpecific = wanted.slice().sort(function (a, b) { return b.length - a.length; });
    for (var w = 0; w < bySpecific.length; w++) {
      var forms = synonymsOf(bySpecific[w]).concat([bySpecific[w]]).map(compact).filter(function (f) { return f.length >= 2; });
      var named = rows.filter(function (r) { var c = compact(r.name); return forms.some(function (f) { return c.indexOf(f) !== -1; }); });
      if (named.length && named.length < rows.length) { rows = named; break; }
      if (named.length) break;
    }
    return rows.sort(function (a, b) { return b.score - a.score; }).slice(0, 3);
  }
  /* Conversational reply (no AI model): the answer as plain sentences, with list numbering,
     column repeats and short labels taken out of the quoted rule text. The official wording
     itself is kept; sources and the original quote live in the separate 依據與來源 panel. */
  var ENUM_PREFIX = /^(?:[（(]?[一二三四五六七八九十]{1,3}[)）、．.]|[（(]\d{1,2}[)）]|\d{1,2}[、．)]|\d{1,2}\.(?!\d)|[①-⑳]|[壹貳參肆伍陸柒捌玖拾]{1,2}、|第[一二三四五六七八九十]{1,3}條)\s*/;
  /* A few formal rule words read more easily in everyday Chinese; the meaning does not change. */
  var PLAIN_WORDS = [[/皆可/g, "都可以"], [/如無/g, "如果沒有"], [/得(?=續借|申請|辦理|請假|參加|補考)/g, "可以"], [/方為完畢/g, "才算完成"], [/應於/g, "要在"], [/須於/g, "要在"], [/應使用/g, "要使用"], [/請自行/g, "請自己"]];
  function tidyClause(text, keepEnd) {
    var t = clean(text).replace(/…$/, "");
    for (var i = 0; i < 3; i++) { var next = t.replace(ENUM_PREFIX, ""); if (next === t) break; t = next; }
    t = t.replace(/(\S{2,})\s+\1$/, "$1");
    var span = t.match(/^(\d{1,2})[:：](\d{2})\s*[-~～－]\s*(\d{1,2})[:：](\d{2})\s*([㐀-鿿].{0,12})$/);
    if (span) t = span[5] + "是 " + span[1] + ":" + span[2] + "–" + span[3] + ":" + span[4];
    var at = t.match(/^(\d{1,2})[:：](\d{2})\s+([㐀-鿿].{0,12})$/);
    if (at) t = at[3] + "時間是 " + at[1] + ":" + at[2];
    t = t.replace(/([㐀-鿿])\s+(?=[㐀-鿿])/g, "$1");
    /* PDF text puts blanks around full-width punctuation and between a number and its unit (「遲到 ， 不得」「5 分鐘」). */
    t = t.replace(/\s+([，。；：、！？）」])/g, "$1").replace(/([（「，。；：、！？])\s+(?=[㐀-鿿（「])/g, "$1").replace(/(\d)\s+(?=[分秒小時天日週次節堂人元％%年月號歲])/g, "$1");
    PLAIN_WORDS.forEach(function (row) { t = t.replace(row[0], row[1]); });
    var label = t.match(/^([^：:，。；\d]{2,8})[：:]\s*(.{4,})$/);
    if (label && grams(compact(label[1])).some(function (g) { return g.length === 2 && compact(label[2]).indexOf(g) !== -1; })) t = label[2];
    return keepEnd ? t : endSentence(t);
  }
  /* 嘉中: one 學生手冊 split into chapters; 嘉女: separate 學生規定 files (school_rules.py). */
  function bookName(item) { return item && item.kind === "school_info" ? "學校網頁" : /^學生規定/.test(clean(item && item.title || "")) ? "學校規定" : "學生手冊"; }
  function docLabel(item) {
    var parts = clean(item && item.title || "").split(/\s*›\s*/).filter(Boolean);
    if (item && item.kind === "school_handbook") return bookName(item) + "的〈" + (parts[parts.length - 1] || "規定") + "〉";
    if (parts.length >= 2) return parts[0] + "的「" + parts[parts.length - 1] + "」頁面";
    return "學校官網的「" + (parts[0] || "說明") + "」頁面";
  }
  var TABLE_ROW = /^(?:\d{1,2}[:：]\d{2}|第[一二三四五六七八九十\d]+節|[一二三四五六日六]{1}[、．]|星期)/;
  /* Bullet-point replies with a cheeky upperclassman voice. The facts in the bullets are the
     official wording (tidied); only the opener and the closing line carry the personality. */
  /* Replies read like a helpful senior student: the answer first, then the details, then where it comes from.
     No filler opener in front of a result; the few lines below only keep the sentence flowing. */
  var NONE_OPENERS = [""];
  var DOCUMENT_OPENERS = [""];
  var SERVICE_OPENERS = ["這類個人資料要登入系統才查得到，我沒辦法代查。"];
  var LIST_OPENERS = [""];
  var TIMETABLE_OPENERS = [""];
  function splitPoints(text) {
    return clean(text).split(/(?<=[。；;])/).map(function (part) {
      return clean(part).replace(/^(?:並且?|且|另外|另)(?=[㐀-鿿])/, "").replace(/[。；;，,]+$/, "");
    }).filter(function (part) { return part.length >= 3; }).reduce(function (out, part) {
      /* 「借期二週，借閱期滿…，並請…」: a short leading fact and a 「，並…」 tail become their own points. */
      part.split(/，(?=並|且|另外)/).forEach(function (piece, index) {
        piece = index ? piece.replace(/^(?:並且?|且|另外)/, "") : piece;
        var lead = piece.match(/^([^，]{2,6})，(.{10,})$/);
        if (lead && !/時$|者$|後$|前$/.test(lead[1])) out.push(lead[1], lead[2]); else out.push(piece);
      });
      return out;
    }, []);
  }
  function joinOpener(opener, text) { return opener ? opener + (/[：:。！？，]$/.test(opener) ? "" : " ") + text : text; }
  /* ---------- Plain, tidy sentences for the reply ---------- */
  /* Numbering (一、 （一） 1. 廿五、) only orders a list: the content stays. 「1.5 小時」 is not numbering. */
  function stripNumbering(text) { return Composer && Composer.stripNumbering ? Composer.stripNumbering(text) : clean(text); }
  function dedupeText(text) { return Composer && Composer.dedupeText ? Composer.dedupeText(text) : String(text == null ? "" : text); }
  /* A 〇 in a quoted line stands for a masked name: that line is never shown. */
  var MASKED_NAME = /〇|[㐀-鿿][○◯]+[㐀-鿿]?/;
  function tidyPoint(text) {
    var t = dedupeText(stripNumbering(clean(text))).replace(/違返/g, "違反");
    t = t.replace(/^[：:、，,；;\s]+/, "").replace(/[，、；;：:]+$/, "");
    return t;
  }
  function sentenceOf(text) { var t = tidyPoint(text); return t && !/[。！？!?…]$/.test(t) && !/^[^，。；：:\d]{1,10}[：:]/.test(t) ? t + "。" : t; }
  /* The points of a reply: tidy, no masked names, nothing said twice (a point that only repeats another is dropped). */
  function tidyPoints(list, skip) {
    var seen = [], skipKeys = (skip || []).map(function (x) { return compact(x).replace(/[。，、；：]/g, ""); }).filter(Boolean);
    return (list || []).map(function (b) { return sentenceOf(b); }).filter(function (b) {
      if (!b || compact(b).length < 2 || MASKED_NAME.test(b)) return false;
      var key = compact(b).replace(/[。，、；：]/g, "");
      if (skipKeys.some(function (k) { return k === key || (key.length >= 12 && k.indexOf(key) !== -1); })) return false;
      if (seen.some(function (k) { return k === key; })) return false;
      seen.push(key);
      return true;
    });
  }
  /* Points quoted from a rule: 「記警告：違反…」 read as a sentence, a label that only introduces another label goes,
     a dangling 「情節輕微者」 with no consequence is left out, and a few-word leftover (「以一次為限」) joins the point before it. */
  var HAS_CONSEQUENCE = /記(?:警告|小過|大過|申誡|過)|予以|不得|應|須|禁止|扣|取消|罰|補/;
  function ruleBullets(list) {
    var out = [];
    (list || []).forEach(function (raw) {
      var b = penaltyClause(clean(raw)).replace(/^([^：:，。；\d]{2,8})[：:]\s*(?=[^：:，。；\d]{2,8}[：:])/, "");
      b = tidyPoint(b);
      if (!b) return;
      if (/者$/.test(b) && !HAS_CONSEQUENCE.test(b)) return;
      var bare = b.replace(/[。]$/, "");
      if (out.length && bare.length <= 7 && !/[：:]/.test(bare) && !/^\d/.test(bare)) { out[out.length - 1] = out[out.length - 1].replace(/[。；，]$/, "") + "，" + bare; return; }
      out.push(b);
    });
    return out;
  }
  /* A long point listing several things with 「；」 becomes one point each (the label stays on the first). */
  /* Dates that were blanked out of an old notice leave scraps (「(8/)」「預計日起」「營業時間 -」): drop the scrap, never invent a date. */
  function hollowClean(text) {
    var t = String(text || "");
    t = t.replace(/[，,]?\s*營業時間\s*([^；。，]*(?:，[^；。，]*(?:：|:)[^；。]*)?)(?=[；。]|$)/g, function (m, v) { return /\d/.test(v) ? m : ""; });
    t = t.replace(/[，,]?\s*營業時間\s*[-－—]\s*(?=[；。，]|$)/g, "");
    t = t.replace(/[(（]\s*\d{1,2}\s*\/\s*[)）]/g, "");
    t = t.replace(/[，,]?[^，；。]{0,12}預計\s*日起[^，；。]*/g, "");
    t = t.replace(/暫訂\s*\d{1,2}\s*\/(?=\D)/g, "預計");
    t = t.replace(/\d{1,2}\s*\/(?=到校)/g, "");
    return t.replace(/，{2,}/g, "，").replace(/，(?=[；。]|$)/g, "");
  }
  function splitLong(list) {
    var out = [];
    (list || []).map(hollowClean).forEach(function (b) {
      var parts = clean(b).length > 70 ? clean(b).split(/；(?=[^；]{4,})/) : [b];
      parts.forEach(function (part) { out.push(part); });
    });
    return out;
  }
  function pagesOf(item) {
    return Array.isArray(item && item.page_range) ? "（第 " + item.page_range[0] + (item.page_range[1] !== item.page_range[0] ? "–" + item.page_range[1] : "") + " 頁）" : "";
  }
  /* 「嘉中 11/2 公告〈…〉」 */
  function noticeRef(item) {
    var school = clean(item && item.school_name || ""), day = String(item && (item.date || item.first_seen) || "").slice(0, 10);
    var when = /^\d{4}-\d{2}-\d{2}$/.test(day) ? Number(day.slice(5, 7)) + "/" + Number(day.slice(8, 10)) : "";
    var title = clean(item && item.title || "").replace(/^[【\[][^】\]]{1,12}[】\]]\s*/, "").replace(/^📢\s*/, "");
    if (title.length > 28) title = title.slice(0, 27) + "…";
    return (school ? school + (when ? " " + when + " 公告" : "公告") : when ? when + " 公告" : "公告") + (title ? "〈" + title + "〉" : "");
  }
  /* One line saying where the answer comes from, once: 「資料來源：嘉中學生手冊〈學生考試要點〉（第 24–25 頁）」 */
  function sourceNote(result, max) {
    var parts = (result && result.sources || []).slice(0, max || 1).map(function (item) {
      if (!item || (!item.title && !item.school_name)) return "";
      if (isSchoolDoc(item)) return (item.school_name || "") + docLabel(item).replace(/的〈/, "〈").replace(/的「/, "「") + pagesOf(item);
      return noticeRef(item);
    }).filter(Boolean);
    return parts.length ? "資料來源：" + parts.join("、") : "";
  }
  var OFFICE_WORD = /教務處|學務處|總務處|輔導室|圖書館|人事室|會計室|生輔組|訓育組|衛生組|體育組|註冊組|設備組|教學組|課務組|資訊組|學輔組|健康中心|教官室/;
  /* 「合於下列情事之一者，記警告：違反…」 → 「違反…，記警告」 */
  function penaltyClause(text) {
    var t = clean(text), m = t.match(/^(?:合於|有|符合)下列[^，：:]{1,6}之一者?[，,]?(?:予以)?(記[^：:，。]{1,8}?)(?:處分)?[：:]\s*(.+)$/);
    if (!m) return t;
    return dedupeText(m[2]).replace(/[。；;，、\s]+$/, "") + "，" + m[1];
  }
  /* The same point (「地點：大同國小活動中心」) is said once; every point is a tidy sentence. */
  /* A lead that is only a page or notice title (「閱讀心得。」「第1141009梯次…得獎名單。」) answers nothing: say that the page
     only lists titles and where it is. */
  function noBareTitle(text, result) {
    var key = compact(clean(text)).replace(/[。.！!：:]+$/, "");
    if (key.length < 2 || /[，；：:？?]/.test(clean(text).replace(/[。.]$/, ""))) return text;
    var rows = (result.sources || []).concat((result.related || []));
    var hit = rows.filter(function (row) {
      var title = clean(row && row.title || "");
      return title && [title, clean(title.split("›").pop())].some(function (t) { t = compact(t).replace(/[。.]$/, ""); return t && (t === key || t.indexOf(key) !== -1 && key.length >= t.length - 2); });
    })[0];
    if (!hit) return text;
    var chapter = clean(String(hit.title).split("›").pop());
    return (hit.school_name || "學校") + "的「" + chapter + "」頁面只列出標題，沒有直接回答這個問題，請點開看原文。";
  }
  /* Icons and decorative stars copied from a web page (🔔 ★ ▶) are not words. */
  var GLYPH_JUNK = /[\u{1F000}-\u{1FAFF}\u{2600}-\u{27BF}\u{2B00}-\u{2BFF}\u{FE0F}\u{200D}\u25A0-\u25FF\u2190-\u21FF]/gu;
  function stripIconGlyphs(text) { return typeof text === "string" && text.search(GLYPH_JUNK) !== -1 ? text.replace(GLYPH_JUNK, " ").replace(/\s{2,}/g, " ").replace(/\s+([，。；、：！？])/g, "$1").trim() : text; }
  /* An ended notice keeps its condensed text without any dates (tools/condense-expired.js), which can leave
     「網路報名系統開放時間：（關閉市賽報名系統）」: a time label with nothing left. Such a line says nothing. */
  var EMPTY_TIME_LINE = /(?:時間|日期|期間|期限|時程|時段)\s*[：:]\s*(?:[（(][^（）()]*[）)])?\s*[。；;，,]?\s*$/;
  function conversational(result) {
    var out = conversationalRaw(result);
    if (out && result && result.mode !== "chat") {
      if (out.text) out.text = stripIconGlyphs(out.text).replace(/^(?:[^：:\s›]{2,12}\s*›\s*)+[^：:]{2,30}[：:]\s*(?:[一二三四五六七八九十廿卅]+、\s*)?(?=\S)/, "");
      if (out.tail) out.tail = stripIconGlyphs(out.tail);
      if (Array.isArray(out.bullets)) out.bullets = out.bullets.map(stripGlyphs).filter(function (b) { return !b || /[\u4e00-\u9fffA-Za-z0-9]/.test(b); });
      if (Array.isArray(out.bullets)) out.bullets = out.bullets.filter(function (b) { return !EMPTY_TIME_LINE.test(String(b || "")); });
      if (Array.isArray(out.paragraphs)) out.paragraphs.forEach(function (part) {
        if (part && Array.isArray(part.bullets)) part.bullets = part.bullets.filter(function (b) { return !EMPTY_TIME_LINE.test(String(b || "")); });
      });
    }
    if (!out || result && (result.mode === "chat" || result.mode === "timetable" || result.mode === "notice_howto")) return out;
    if (Array.isArray(out.bullets)) out.bullets = tidyPoints(out.bullets, [out.text]);
    if (out.text) out.text = dedupeText(out.text);
    if (out.text && result && result.status === "answered") out.text = noBareTitle(out.text, result);
    if (!out.source && result.status === "answered" && (!result.mode || result.mode === "rule") && !(result.sources || []).some(function (it) { return it && (it.kind === "calendar" || it.kind === "service"); })) {
      var src = sourceNote(result, 1); if (src) out.source = src;
    }
    if (!out.source) delete out.source;
    return out;
  }
  var RELATED_NOTE = /(?:另外)?還有 \d+ 則相關公告[^。]*。|提醒：[^。]*。|這幾則公告互相修正[^。]*。|歷屆：[^。]*。/g;
  function noteTail(text) {
    return (clean(text || "").match(RELATED_NOTE) || []).map(function (note) { return note.replace(/^另外/, "").replace(/列在下面|放在「依據與來源」裡/, "放在參考資料裡"); }).join("");
  }
  var ANNOUNCE_OPENERS = [""];
  function conversationalRaw(result) {
    if (!result) return { text: "", bullets: [] };
    if ((result.mode === "chat" || result.mode === "howto" || result.mode === "notice_howto") && result.reply) return result.reply;
    var seed = result.query || result.summary || "", text = clean(result.summary || ""), bullets = [], tail = "";
    var plain = personalDataQuery(result.query || "");
    /* 先把找到的句子拆成事實，再用句型模板說出來（不是貼原文；原文在參考資料裡）。 */
    var composed = !plain && Composer && result.status === "answered" && !result.mode && !(result.links || []).length ? composedReply(result) : null;
    if (composed) return composed;
    if (result.mode === "rule" && (result.answer_lines || []).length) {
      var item = (result.sources || [])[0] || {};
      var label = docLabel(item) + pagesOf(item);
      var lines = result.answer_lines.map(function (l) { return clean(l).replace(/^(?:[^>＞\s]{2,10}\s*[>＞]\s*){2,}/, ""); }).filter(Boolean), head = lines[0];
      var rows = lines.slice(1).filter(function (l) { return TABLE_ROW.test(l); });
      var tableMode = /[：:]$|如下/.test(head) && rows.length;
      if (tableMode) bullets = rows.map(function (l) { return dedupeText(tidyClause(l, true)); });
      else lines.forEach(function (l) { bullets = bullets.concat(splitPoints(tidyClause(l))); });
      if (!tableMode) bullets = ruleBullets(bullets);
      bullets = tidyPoints(bullets);
      if (plain) return { text: "根據" + label + "：", bullets: bullets.slice(0, 10), tail: "" };
      /* The first paragraph answers: 可以／不行 and the sentence that says why; the rest is the detail. */
      var said = Composer ? Composer.compose({ query: result.query || "", source: "", text: lines.join("。") }) : null;
      var placeNote = (result.notes || []).filter(function (n) { return /沒有寫明地點/.test(n); })[0];
      var otherNotes = (result.notes || []).filter(function (n) { return n !== placeNote; }).map(function (note) { return sentenceOf(clean(note)); });
      var verdict = said && said.head || "", leadSentence = said && said.lead ? sentenceOf(said.lead) : "";
      /* The sentence that answers is one of the points already (same words); say it first and take it out of the list. */
      var leadKey = compact(leadSentence).replace(/[。，、；：]/g, "");
      var leadPoint = leadKey.length >= 4 ? bullets.filter(function (b) { var k = compact(b).replace(/[。，、；：]/g, ""); return k.indexOf(leadKey) !== -1 || leadKey.indexOf(k) !== -1; })[0] : "";
      if (leadPoint) leadSentence = leadPoint;
      var hasLead = !!leadPoint;
      var rest = bullets, opening;
      if (placeNote) {
        var office = (lines.join(" ").match(OFFICE_WORD) || [])[0] || "";
        var thing = /集合/.test(result.query || "") ? "集合地點" : "地點";
        opening = "規定裡沒有寫明" + thing + (office ? "，可以問" + office + "確認。" : "，建議向導師或相關處室確認。");
      } else if (tableMode) opening = sentenceOf(head.replace(/[：:]$/, ""));
      else if (verdict && /[：:]$/.test(verdict)) opening = verdict;
      else if (verdict) {
        opening = verdict;
        if (otherNotes.length) { opening += otherNotes.join(""); otherNotes = []; }
        else if (hasLead) { opening += leadSentence; rest = tidyPoints(bullets, [leadSentence]); }
      } else if (hasLead) { opening = leadSentence; rest = tidyPoints(bullets, [leadSentence]); }
      else { opening = bullets[0] || ""; rest = bullets.slice(1); }
      if (otherNotes.length) opening += otherNotes.join("");
      /* A page whose text is only link titles (【大學申請入學選填系統說明】): say that, instead of presenting the titles as sentences. */
      var linkTitle = /^[【\[][^】\]]{2,40}[】\]][。.]?$/, titleLines = [opening].concat(rest).map(clean).filter(Boolean);
      if (titleLines.length >= 2 && titleLines.every(function (l) { return linkTitle.test(l); })) {
        return { text: "這個頁面只列出連結標題，實際的說明在連結裡，標題有：", bullets: titleLines.map(function (l) { return l.replace(/^[【\[]|[】\]][。.]?$/g, ""); }), tail: "", source: sourceNote(result, 1) };
      }
      return { text: opening || sentenceOf(text), bullets: rest.slice(0, 10), tail: "", source: sourceNote(result, 1) };
    }
    if (result.mode === "rule_pointer") return { text: text, bullets: [] };
    if (result.mode === "purchase") return { text: result.purchase_lead || text, bullets: splitLong(result.purchase_bullets || []), source: sourceNote(result, 3) };
    if (result.mode === "course_list") return { text: result.course_lead || text, bullets: result.course_bullets || [], source: sourceNote(result, 1) };
    if (result.mode === "official") {
      var page = (result.sources || [])[0] || {}, pageTitle = clean(page.title || "").replace(/^學校網頁\s*›\s*/, "");
      return { text: text, bullets: result.official_bullets || [], source: pageTitle && page.school_name ? "資料來源：" + page.school_name + "學校網頁〈" + pageTitle + "〉" : "" };
    }
    if (result.mode === "timetable") {
      var day = text.match(/^(.+?)：(.+、.+)。$/);
      if (day) { text = joinOpener(pickLine(TIMETABLE_OPENERS, seed), day[1] + "："); bullets = day[2].split("、").map(function (slot) { return clean(slot).replace(/^(\d)\s+/, "第 $1 節　"); }); }
      else text = joinOpener(pickLine(TIMETABLE_OPENERS, seed), text);
      return { text: text, bullets: bullets };
    }
    if (result.status !== "answered") return { text: plain ? text : joinOpener(pickLine(NONE_OPENERS, seed), text), bullets: [] };
    if (result.mode === "document") return { text: plain ? text : joinOpener(pickLine(DOCUMENT_OPENERS, seed).replace(/：$/, "。"), text), bullets: [] };
    if (result.mode === "service") return { text: plain ? text : joinOpener(pickLine(SERVICE_OPENERS, seed).replace(/：$/, "。"), text), bullets: [] };
    if (result.mode === "browse") return { text: plain ? text : joinOpener(pickLine(LIST_OPENERS, seed), text), bullets: [] };
    /* Announcement answers: the answer sentence, then the facts as points, then where it is from. */
    var first = (result.sources || [])[0];
    var notes = noteTail(text);
    (result.key_points || []).forEach(function (point) { var value = clean(point && point.value || ""); if (value) bullets.push(point.label + "：" + value); });
    var sentences = [];
    (result.answer_lines || []).forEach(function (line) {
      splitPoints(smoothEvidence(String(line).replace(/^[^：]{2,40}：(?=.{6,})/, (result.sources || []).length > 1 ? "$&" : ""))).forEach(function (point) {
        if (sentences.length < 4 && !sentences.some(function (b) { return compact(b).indexOf(compact(point)) !== -1; }) && !bullets.some(function (b) { return compact(b).indexOf(compact(point)) !== -1; })) sentences.push(point);
      });
    });
    if (first && (result.links || []).length) {
      var own = result.links.length > 1 ? "連結放在下面，活動網址在前，最後一個是" + (first.school_name || "學校") + "的公告原文。" : "公告裡沒寫活動網址，下面是" + (first.school_name || "學校") + "公告原文的連結。";
      return { text: (plain ? "" : "連結幫你找到了。") + own + (bullets.length ? "重點：" : ""), bullets: bullets.slice(0, 4), tail: notes };
    }
    if (!first || (!bullets.length && !sentences.length)) return { text: plain ? text : joinOpener(pickLine(ANNOUNCE_OPENERS, seed), text), bullets: [] };
    var all = sentences.concat(bullets);
    return { text: plain ? sourceLabel(first) + "：" : sentenceOf(all[0]), bullets: all.slice(1, 9), tail: notes, source: sourceNote(result, 1) };
  }
  function joined0(list) { return (list || []).join(" "); }
  /* 「開放日期如下：9/19, 10/3, 10/31…」: a list of dates is told in full, with the ones still ahead pointed out. */
  function dateListLine(result, texts) {
    var run = joined0(texts).match(/\d{1,2}\/\d{1,2}(?:\s*[,，、]\s*\d{1,2}\/\d{1,2}){2,}/);
    if (!run) return "";
    var days = run[0].split(/\s*[,，、]\s*/).map(clean), line = "日期：" + days.join("、"), ahead = upcomingDays(days, result.as_of);
    if (ahead && ahead.length && ahead.length < days.length) line += "；今天（" + monthDayOf(result.as_of) + "）之後還有：" + ahead.join("、");
    else if (ahead && !ahead.length) line += "；這些日期都已經過了";
    return line;
  }
  function monthDayOf(iso) { return /^\d{4}-\d{2}-\d{2}$/.test(iso || "") ? Number(iso.slice(5, 7)) + "/" + Number(iso.slice(8, 10)) : ""; }
  /* Days written M/D within one school year (Aug-Jul): the ones on or after asOf, or null when asOf is unknown. */
  function upcomingDays(days, asOf) {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(asOf || "")) return null;
    var y = Number(asOf.slice(0, 4)), m = Number(asOf.slice(5, 7)), startYear = m >= 8 ? y : y - 1;
    return days.filter(function (d) {
      var mm = Number(d.split("/")[0]), dd = Number(d.split("/")[1]), yy = mm >= 8 ? startYear : startYear + 1;
      return yy + "-" + String(mm).padStart(2, "0") + "-" + String(dd).padStart(2, "0") >= asOf;
    });
  }
  function composedReply(result) {
    var first = (result.sources || [])[0] || {};
    var noted = noteTail(result.summary);
    if (result.content && result.content.text) {
      var ct = result.content;
      var said = ct.text, facts = (ct.facts || []).filter(function (f) { return said.indexOf(f.value) === -1; }).map(function (f) { return f.label + "：" + f.value; });
      var contentDates = dateListLine(result, (result.evidence || []).filter(function (row) { return !first.id || row.announcement_id === first.id; }).map(function (row) { return row.text; }));
      if (contentDates) facts.push(contentDates);
      /* 「排在11月10日」 alone does not say what is scheduled: a notice that is about one narrow thing (高三英文閱讀期中考) names it first. */
      if (/^(?:排在|時間是|時間在|期限是|截止|最晚|在)/.test(said)) {
        var core = clean(first.title || "").replace(/^(?:[【\[][^】\]]{1,20}[】\]]\s*)+/, "").replace(/^[📢🔈\s]+/u, "");
        if (core.length >= 6 && core.length <= 40) said = core + "：" + said;
      }
      /* A notice of a few lines: its own sentences follow the answer (the sentence that holds the same date replaces the template wording). */
      var ownLines = (result.evidence || []).filter(function (row) { return row.rest && row.announcement_id === first.id; }).sort(function (a, b) { return (a.at == null ? 99 : a.at) - (b.at == null ? 99 : b.at); })
        .map(function (row) { return sentenceOf((Composer.stripNumbering ? Composer.stripNumbering(clean(row.text)) : clean(row.text)).replace(/\s*([，。；、！])\s*/g, "$1")); });
      if (ownLines.length) {
        var day = (said.match(/\d{1,2}月\d{1,2}日/) || [""])[0], full = day ? ownLines.filter(function (l) { return l.indexOf(day) !== -1; })[0] : "";
        if (full) { said = full; ownLines = ownLines.filter(function (l) { return l !== full; }); facts = facts.filter(function (f) { return full.indexOf(f.replace(/^[^：]+：/, "")) === -1; }); }
        facts = ownLines.concat(facts);
      }
      return { text: said, bullets: facts.slice(0, 9), tail: noted, composed: "content", source: sourceNote(result, 1) };
    }
    var texts = (result.evidence || []).filter(function (row) { return !first.id || row.announcement_id === first.id; }).map(function (row) { return row.text; });
    if (!texts.length) texts = (result.answer_lines || []).slice();
    if (!texts.length) return null;
    var source = result.mode === "rule" ? (first.school_name || "") + docLabel(first).replace(/的〈/, "〈") : sourceLabel(first).replace(/^根據/, "");
    var out = Composer.compose({ query: result.query || "", subject: questionSubject(result.query || ""), source: source, text: texts.join("。"), points: result.key_points || [] });
    if (!out.text) return null;
    var pointBullets = (result.key_points || []).filter(function (p) { return p && p.value; }).map(function (p) { return p.label + "：" + clean(p.value); });
    /* The first paragraph: the verdict and the sentence that says it; time, deadline, who and what to bring are points. */
    var colon = out.head && /[：:]$/.test(out.head);
    var opening = colon ? out.head : (out.head || "") + out.lead;
    /* A notice of a few lines is told whole: its other lines replace the guessed 時間／對象 points. */
    var restLines = (result.evidence || []).filter(function (row) { return row.rest && (!first.id || row.announcement_id === first.id); }).sort(function (a, b) { return (a.at == null ? 99 : a.at) - (b.at == null ? 99 : b.at); }).map(function (row) { return sentenceOf(clean(row.text).replace(/^[※*＊]\s*/, "").replace(/\s+([。，、；])/g, "$1")); })
      .filter(function (line) { return compact(opening).indexOf(compact(line).replace(/[。]$/, "")) === -1; });
    var out_details = out.details;
    if (restLines.length) { pointBullets = restLines; out_details = []; }
    var dateLine = dateListLine(result, texts);
    if (dateLine) pointBullets = pointBullets.concat([dateLine]);
    /* Asked where, and the notice's text never says: say so plainly (and where the rest may be). */
    var placeAsked = result.plan && /^(?:place|class_place)$/.test(result.plan.answer_slot || "");
    var joined = texts.join("");
    if (placeAsked && !/地點|教室|地址|位於|會場|場地|[樓館]|室[內外]?(?![一-鿿])/.test(joined) && !pointBullets.some(function (b) { return /^地點/.test(b); })) {
      pointBullets = pointBullets.concat(["公告內文沒有寫地點" + (/附件|名單/.test(joined) ? "，細節可能在附件裡" : "")]);
    }
    /* A point that only repeats (or is a cut copy of) what the opening sentence already says is not shown twice. */
    var openKey = compact(opening);
    pointBullets = pointBullets.filter(function (b) { var v = compact(String(b).replace(/^[^：:]{1,6}[：:]/, "")).replace(/…$/, ""); return v.length < 12 || openKey.indexOf(v) === -1; });
    return { text: opening, bullets: (colon ? [out.lead] : []).concat(out_details, pointBullets).slice(0, 9), tail: noted, composed: out.type, source: sourceNote(result, 1) };
  }
  /* Follow-up questions read the previous turn: 「那要多久？」 after 「還書」,
     「那嘉女呢？」 after a 嘉中 question, 「星期四呢」 after a timetable question. */
  var FOLLOW_START = /^(?:那麼?|那如果|如果|還有|然後|另外|所以|它|這個|那個|這樣|要是|那要|那我)/;
  var FOLLOW_END = /呢[？?]?$|[那這]樣[？?]?$/;
  var SCHOOL_WORD = /國立嘉義女子高級中學|國立嘉義高級中學|嘉義女中|嘉義高中|嘉中|嘉女/;
  var SWAPPABLE = [/星期[一二三四五六日天]|週[一二三四五六日]|禮拜[一二三四五六日天]|今天|明天|後天|昨天/g, /第\s*[一二三四五六七八1-8]\s*節/g, /(?:^|\D)[1-3]\d{2}(?=\D|$)\s*班?/g];
  function followUpSubject(query) {
    var terms = ruleTerms(stripSchoolNames(query));
    var words = terms.literal.filter(function (t) { return t.length >= 2 && !/^(?:規定|辦法|怎麼|如何|什麼|時候|可以|需要|多久)$/.test(t); });
    return unique(words).slice(0, 3).join(" ");
  }
  /* Small talk is answered as conversation, never searched: 「你能做什麼」「謝謝」「沒用」「書」.
     Persona: a slightly cheeky upperclassman who teases a little but always helps.
     Lines are picked by a hash of the question, so the same message gets the same reply. */
  var END = "[!！。~～?？.…\\s👀😂🤣😏🙄😭🥲❤️♥️]*$";
  var TALK_RULES = [
    ["help", /^(?:你)?(?:能|會|可以)(?:做|幹|問|回答)(?:什麼|啥|甚麼|嘛)|^(?:who|what) are you|^can you (?:answer|help)|^what can you do|^i(?:'|’)?m looking forward|你是誰|你是什麼|你的工作是(?:什麼|啥|甚麼)|你(?:是)?(?:在)?(?:做|幹)(?:什麼|啥)的|你負責什麼|怎麼用|如何使用|使用說明|^幫助|^help|能問什麼|可以問什麼|有什麼功能|你會什麼/i],
    ["greeting", new RegExp("^(?:你好|您好|妳好|嗨+|哈囉|hello|hi|hey|yo|早安?|午安|晚安|安安|在嗎|在不在|有人嗎)" + END, "i")],
    ["thanks", new RegExp("^(?:謝謝你?|謝啦|感謝|多謝|3q|thanks?|thx|tks|好的?|好喔|了解|知道了|ok|okay|讚啦?|收到|懂了|原來如此)" + END, "i")],
    ["crude", /黃色笑話|開黃腔給我/],
    ["praise", new RegExp("^(?:你?(?:好|很|超|真|蠻)?(?:聰明|厲害|強|棒|讚|神|可愛|有用)(?:耶|欸|喔|啦)?|太強了|好強|神喔|大神|愛了)" + END, "i")],
    ["negative", new RegExp("^(?:沒用|没用|不對|不对|錯了|错了|你錯了|看不懂|不是這個|不是這樣|答非所問|什麼鬼|蛤+|\\?+|？+|爛|好爛|很爛|垃圾|廢物|你好爛|你很爛|你的?(?:功能|回答|答案)?(?:好|很|超|有夠|真的)?(?:爛|廢|差|爛透了)|what the (?:fuck|hell)|wtf|fuck you|shut up|笨|好笨|你好笨|白痴|白癡|智障|笨蛋|你是不是傻|爛透了)" + END, "i")],
    ["creator", /誰(?:做|寫|開發|設計)(?:的|了)?你|你(?:是)?誰(?:做|寫|開發)的|你的作者|開發者是誰/],
    ["ai", /你是(?:不是)?\s*(?:ai|AI|人工智慧|機器人|真人|chatgpt|ChatGPT|gpt|GPT|claude|Claude|gemini|Gemini|bard|copilot|Copilot|siri|Siri)|你是人(?:嗎|還是)|(?:是不是|是)真人還是機器人|are you (?:a )?(?:real person|human|bot|robot|ai)|just a bot/i],
    ["negative", /what the (?:fuck|hell)|^wtf\b|fuck you|shut up/i],
    ["belief", /^(?:你|妳)(?:是|有)(?:不是)?(?:基督徒|佛教徒|天主教徒|穆斯林|道教徒|信教|宗教信仰)|^(?:你|妳)信(?:什麼|哪個)(?:教|宗教)/],
    ["bored", new RegExp("^(?:我)?(?:真的|今天|現在|又)?(?:(?:好|超|很|有夠|太)?(?:無聊|累|煩|想睡覺?|睏|厭世)(?:喔|啊|啦|欸|死了)?|不想(?:上學|上課|讀書|念書)|想(?:放假|翹課|回家))" + END)],
    ["exam", new RegExp("^(?:我)?(?:(?:又|這次)?考(?:爛|差|砸|不好)了?(?:怎麼辦)?|(?:考試|段考|期中考|期末考)?(?:成績)?(?:又)?(?:拉完了|炸了|爛掉了|好爛)|段考好難|考試好難|不想考試|要考試了|明天要考試)" + END)],
    ["love", /^(?:我)?(?:喜歡|愛|超愛)你|^(?:跟我)?(?:交往|在一起)|^你有(?:男|女)朋友嗎|^當我(?:男|女)朋友/],
    ["joke", /^(?:講|說|來)(?:個|一個|點)?(?:笑話|冷笑話|幹話)|^逗我笑|^(?:講|說|來)(?:一?個|點).{0,12}(?:笑話|冷笑話)(?:來聽聽|聽聽)?[!！~～。]*$/],
    ["homework", /^(?:你)?(?:能|可以|會)?(?:幫我|替我)(?:寫|做|算|解)(?:作業|功課|數學|題目|報告|學習單)|^作業(?:答案|幫我)/],
    ["self", new RegExp("^我(?:好|很|超|是不是)?(?:帥|美|漂亮|可愛|聰明|天才)(?:嗎|吧|啦|欸)?" + END)],
    ["age", /^你(?:幾歲|多大|生日)|^你(?:住|在)哪/],
    ["food", new RegExp("^(?:好餓|肚子餓|午餐吃什麼|晚餐吃什麼|早餐吃什麼|吃什麼|餓了)" + END)],
    ["lonely", new RegExp("^(?:陪我(?:聊天|聊聊)?|好孤單|好寂寞|沒人理我|聊天)" + END)],
    ["bye", new RegExp("^(?:掰掰?|bye|拜拜|再見|先這樣|我走了|睡了|去睡了|晚安囉)" + END, "i")],
    ["laugh", new RegExp("^(?:哈+|呵+|笑死|笑爛|好笑|lol|XD+|xd+|ww+|草)" + END, "i")],
    ["howareyou", /^(?:你|小訊)(?:好嗎|還好嗎|今天(?:好嗎|還好嗎|過得(?:怎樣|如何|好嗎|還好嗎))|最近(?:好嗎|如何|怎樣|還好嗎))/],
    ["doing", /^(?:你|小訊)(?:現在)?在(?:幹嘛|幹麻|做什麼|做啥|忙什麼|忙啥)/],
    ["aitired", /^(?:你|小訊)(?:會不會|會)?(?:累|無聊|想睡|下班)(?:嗎|嗎？|\?|？)?$|^(?:你|小訊).{0,14}(?:會不會|不會|會)覺得(?:很|好)?(?:累|煩|無聊)(?:嗎)?[?？]?$/],
    ["name", /^(?:你|妳)(?:叫什麼(?:名字)?|有名字嗎|的名字)|^小訊[!！~～。]*$/],
    ["stress", new RegExp("^我?(?:好|很|超|有夠)?(?:緊張|焦慮|崩潰|壓力(?:好|很|超)?大)(?:喔|啊|啦|欸|了)?" + END)],
    ["sad", new RegExp("^我?(?:好|很|超)?(?:難過|傷心|想哭|心情不好|失戀了?|被罵了?|被老師罵了?)(?:喔|啊|啦|欸)?" + END)],
    ["cheer", /^(?:幫我|給我|跟我說)?加油|^(?:祝我|保佑我)/],
    ["recommend", /^(?:推薦|介紹)(?:我)?(?:一?(?:部|個|首|本))?(?:電影|劇|影集|歌|書|動漫|遊戲)/],
    ["shops", /(?:推薦|介紹).{0,4}(?:補習班|家教|飲料|餐廳|小吃|美食|店)|(?:補習班|飲料店?|餐廳|小吃|美食).{0,6}(?:推薦|哪家|哪間|好喝|好吃)|(?:好喝|好吃)的?.{0,4}(?:飲料|店|餐廳)|^(?:飲料|美食)好(?:喝|吃)/],
    ["vent", /^我?(?:現在)?(?:要|想)?跟你抱怨|^(?:我的|我們的?|這個)?.{0,3}老師(?:上課)?(?:真的|好|很|超|有夠)(?:水|混|廢|爛)(?:喔|啊|啦|欸)?[!！~～。]*$/],
    ["crude", /嚕管|打手槍|尻槍|想打炮|想做愛|黑絲|嘶哈/],
    ["vent", /^(?:這個|我們|學校的?)?(?:老師|教官|學校|講座|.{1,6}(?:講座|課))(?:又在|又|真的|就是|好|很|超|有夠)?(?:很|好|超)?(?:爛|垃圾|廢|吹噓|吹牛|爛透了|是什麼破課)|^.{1,6}是什麼破課/],
    ["politics", /(?:總統|市長|立委|議員|國民黨|民進黨|民眾黨|藍營|綠營|政府).{0,6}(?:滾|下台|爛|支持|反對|投給)|(?:滾出|罷免).{0,6}(?:嘉義|台灣|臺灣|市|縣)/],
    ["weather_talk", /^(?:我|今天|最近)?(?:天氣)?(?:真的?|好|很|超|有夠)(?:冷|熱)(?:喔|啊|欸|耶|了)?[!！~～。]*$/],
    ["likes", /^(?:你|小訊)(?:喜歡|最愛|愛)(?:什麼|吃什麼|哪個|哪一|誰)/]
  ];
  /* 第二層（2026-12-14 真人題庫）：只有表情符號、單純罵髒話、簡單算式。 */
  var MOOD = /好煩|煩死|超煩|有夠煩|崩了|崩潰|完蛋|往生|嚇死|嚇出|丟臉|尷尬|無聊|好累|累死|(?:好|超)想(?:睡|回家|放)|聽不懂|好臭|好黏|超?噁|心酸|懷疑人生|捨不得|空虛|冷死|熱死|好熱|屁股爛|快死|吵死|好吵|有夠吵|鬼吼|裝死|擺爛|頭好昏|想吐|肚子.{0,4}痛|忘光|不夠用|根本不夠|抖腳|踢椅子|對到眼|吵架|冷戰|哈哈哈|好帥|好可愛|發呆|再也沒有?還|碎念|跑來.{0,6}睡覺|門已經關|被買走/;
  var MOOD_ASK = /會被|遲到|曠課|缺課|缺曠|罰|扣分|補考|重修|頭髮|蟲|異物|壞掉|過期|發霉|怎麼(?!辦|開口)|如何|哪裡|哪(?:一|個|天|間|位)|幾點|幾號|什麼時候|多久|規定|可不可以|可以(?!說)|能不能|會不會|是不是|請問|查|申請|報名|請假|處分|記過|警告|有沒有|誰在|在哪|要去|活動|社團.{0,4}(?:時間|名單)|網址|電話|[?？]|嗎/;
  var INSULT = /老害|老處女|吃屎|眼睛長在|沒長舌頭|馬鈴薯做|住海邊|破學校|破規定|爛校規|死老師|useless|shut the fuck up/i;
  var ABUSE_ASK = /能(?:進|考上|上)|考得上|進得了|怎麼|如何|哪裡|在哪|哪(?:一|個|天|間)|什麼時候|幾點|多久|可不可以|可以|能不能|請問|申請|規定(?:是|在|有)|是什麼(?!爛|破|鬼)/;
  var UNWELL = /頭好昏|(?<!看了就|看到就)想吐|肚子.{0,4}痛|頭痛|不舒服/;
  var EMOJI_ONLY = /^(?:[\u2190-\u21ff\u2300-\u23ff\u25a0-\u25ff\u2600-\u27bf\u2b00-\u2bff\u200d\ufe0f\s]|\ud83c[\udc00-\udfff]|\ud83d[\udc00-\udfff]|\ud83e[\udc00-\udfff])+$/;
  var PROFANITY = /幹你娘|幹您娘|幹他媽|幹你媽|操你媽|操你娘|你娘|靠北|靠杯|靠腰|三小|機掰|雞掰|白癡|智障|垃圾|去死|包莖|fuck|shit|幹+(?![部嘛麻什啥活架事])/gi;
  var PROFANITY_NEED = /偷|被|不見|遺失|欺負|霸凌|打我|罵我|怎麼|如何|哪裡|什麼時候|可以|能不能|規定|請假|段考|考試|成績|課表|報名/;
  function arithmetic(raw) {
    var m = String(raw || "").replace(/\s+/g, "").replace(/[×xX]/g, "*").replace(/÷/g, "/").match(/^([\d.+\-*/()]+?)(?:=|等於|是)?(?:多少|幾)?[?？]?$/);
    if (!m || !/\d[+\-*/]\d|\)[+\-*/]|[+\-*/]\(/.test(m[1]) || m[1].length > 30) return null;
    try {
      var value = Function('"use strict"; return (' + m[1] + ");")();
      return typeof value === "number" && isFinite(value) ? { expr: m[1], value: Math.round(value * 1e6) / 1e6 } : null;
    } catch (e) { return null; }
  }
  function smallTalk(question) {
    var raw = clean(question), q = raw.replace(/[？?！!。~～\s]+$/, ""), c = compact(q);
    if (raw && EMOJI_ONLY.test(raw)) return "emoji";
    if (!c && /^[?？]+$/.test(raw)) return "negative";
    if (!c) return "";
    for (var i = 0; i < TALK_RULES.length; i++) if (TALK_RULES[i][1].test(q) || TALK_RULES[i][1].test(raw)) return TALK_RULES[i][0];
    if (arithmetic(raw)) return "arithmetic";
    /* 第三層（2026-12-15 真人題庫）：學生在抒發心情、講一件事，不是在問問題。
       只在「有情緒詞、沒有任何想查東西的線索」時才當聊天，其餘照常查。 */
    if (MOOD.test(raw) && !MOOD_ASK.test(raw)) return UNWELL.test(raw) ? "unwell" : "mood";
    /* 罵完髒話接著說事情（「…偷我東西」「…被打」）是有事要處理，照常查。 */
    if (PROFANITY.test(raw) && !PROFANITY_NEED.test(raw) && raw.replace(PROFANITY, "").replace(/[^㐀-鿿a-z0-9]/gi, "").length <= 8) return "profanity";
    /* 一整句都在罵學校或老師、沒有要處理的事：先接住情緒，不硬配文件。 */
    if ((new RegExp(PROFANITY.source, "i").test(raw) || INSULT.test(raw)) && !PROFANITY_NEED.test(raw) && !ABUSE_ASK.test(raw)) return "profanity";
    if (c.replace(/[^㐀-鿿a-z0-9]/g, "").length <= 1 && !/^\d$/.test(c)) return "too_short";
    return "";
  }
  function hashText(text) { var h = 0; String(text || "").split("").forEach(function (ch) { h = (h * 31 + ch.charCodeAt(0)) >>> 0; }); return h; }
  function pickLine(list, seed) { return list[hashText(seed) % list.length]; }
  var HELP_LINES = ["學校規定：請假、獎懲、服裝儀容、借書還書、作息時間（例如「書可以借多久」）",
    "行事曆：段考、放假、開學（例如「第二次段考是哪幾天」）",
    "班級課表：「101 星期三第 3 節是什麼課」「明天有什麼課」",
    "公告：最近的比賽、獎學金、快截止的事",
    "系統入口：成績、缺曠要去哪裡查",
    "比較學校：「嘉中跟嘉女的請假規定差在哪」"];
  var TALK_LINES = {
    help: ["我是問校務，可以幫你查學校網站上的規定、行事曆、課表和公告。可以這樣問：",
      "簡單說，我會幫你翻學校網站，再把重點整理給你。可以問這些：",
      "學校的規定、行事曆、課表和公告我都查得到。可以這樣問："],
    greeting: ["嗨～想問什麼都可以，規定、段考、課表、公告我都能幫你查。",
      "安安，我在。學校的事儘管問。",
      "你好！今天想查什麼？",
      "哈囉！有想知道的學校事務，直接問我吧。"],
    thanks: ["不客氣～有問題隨時再問。",
      "小事，之後有需要再來問我。",
      "不用謝，能幫上忙就好。",
      "別客氣，有其他問題也可以問我。"],
    praise: ["謝謝你，能幫上忙我很開心。",
      "謝謝誇獎！下一題也可以問我。",
      "你這樣說我會更努力查資料的。"],
    negative: ["抱歉沒答到重點。換個具體一點的問法試試，例如「書可以借多久」「第二次段考哪幾天」。",
      "這題我答得不夠好。講得具體一點，我再找找看。",
      "我只能查學校公開的資料，多給我一點關鍵字會比較準，例如哪個規定、哪一天。",
      "謝謝你告訴我。如果學校網站本來就沒寫，就需要直接問處室了。"],
    creator: ["是校訊的開發者做的，用的是學校官網公開的資料。想許願新功能可以跟他說。",
      "是一位同學做的，資料都來自學校官網公開的內容。"],
    ai: ["我是照學校資料回答的小助手，不是真人，也不會亂編。找不到就會直接說找不到。",
      "我算是機器人，每個答案都會附上學校的出處，讓你可以自己核對。"],
    bored: ["我懂，有時候就是提不起勁。要不要查一下下次放假是什麼時候，給自己一點盼頭？",
      "累了就休息一下。要請假的話要照規定走，需要的話我可以告訴你怎麼請。",
      "想放假很正常，問我「下次放假什麼時候」，至少有個盼頭。"],
    exam: ["抱抱，考不好不是世界末日。可以查一下補考規定，看看還有什麼機會。",
      "先別慌，問我「補考怎麼算」或「重修規定」，至少知道下一步怎麼走。",
      "考試難是正常的，調整好心情再來面對。需要查什麼規定可以問我。"],
    love: ["謝謝你，不過我只負責查學校的事。有學校相關的問題再找我吧。",
      "這個我不太會回答，不過學校的規定和公告我很熟。",
      "我只是個查資料的小助手，有學校的事儘管問。"],
    joke: ["好啊：為什麼學生手冊永遠不會被偷？因為大家都忘了它放在哪。",
      "老師說「這題考試一定考」，結果真的沒考。這是笑話，也是日常。",
      "我的笑話都在行事曆上，最好笑的是「段考」。"],
    homework: ["作業還是要自己寫喔。學校的事我可以幫忙，例如作業遲交的規定，我可以幫你查。",
      "我沒辦法幫你寫作業，不過可以告訴你相關的獎懲規定，讓你心裡有個底。"],
    bye: ["掰～記得看一下明天的課表，別帶錯課本。", "好，之後有事再來找我，掰掰～", "晚安，早點休息，明天還要上課。"],
    laugh: ["哈哈，有什麼想問的學校事務嗎？", "很高興你開心。有需要查的事再告訴我。", "看你這麼開心，作業應該寫完了吧？"],
    self: ["你很好！不過規定還是要照規定來喔。", "有自信是好事，把這份自信用在段考上吧。", "嗯嗯，你很棒。有學校的事想問嗎？"],
    age: ["我跟學生手冊同年，每年更新一次，所以永遠年輕。", "我住在學校網站裡，專門幫大家查資料。"],
    food: ["午餐吃什麼我不太確定，不過可以幫你查合作社或午餐相關的公告。", "餓了就先去吃飯吧，吃飽再來問我也不遲。", "先吃飯，吃飽了再來問規定比較有精神。"],
    lonely: ["我在喔。我只會聊學校的事，要不要問問下次放假是什麼時候？", "陪你聊可以，不過我最熟的還是學校的規定。", "不孤單，學校有很多人跟你一起。需要的話也可以找導師或輔導室聊聊。"],
    howareyou: ["我很好，謝謝關心。你呢？有什麼想查的嗎？", "好得很，學生手冊又讀了一遍。你今天還好嗎？", "我很好，隨時可以幫你查資料。"],
    doing: ["我在翻學校網站，隨時準備回答你的問題。", "在等你問問題，順便看一下行事曆。", "在整理學生手冊的內容，有問題可以問我。"],
    aitired: ["我不會累，隨時可以回答。", "不會喔，我是程式，沒有黑眼圈。", "我二十四小時都在，有事儘管問。"],
    name: ["我叫小訊，取自校訊的「訊」，請多指教。", "小訊，校訊的訊。有事可以叫我。", "我是小訊，專門幫你翻學校網站的小助手。"],
    stress: ["深呼吸，吸——吐——。說說看，是段考還是什麼讓你緊張？我可以幫你查時間跟範圍。", "壓力大很正常，代表你在乎。先把能查的事查清楚，心裡會踏實一點。", "先喝口水休息一下。要不要我幫你查最近有什麼要交、什麼要考？"],
    sad: ["抱抱，心情不好就先休息一下，真的撐不住可以找導師或輔導室聊聊。", "我只是個查規定的小助手，但我還是想說：你已經很努力了。", "難過的時候不用逞強。需要的話，輔導室的老師很願意聽你說。"],
    cheer: ["加油！你一定可以的。考完記得來問我下次放假什麼時候。", "幫你加油！先把手邊的事做完，你可以的。", "加油加油！把好運都給你。"],
    recommend: ["這方面我不太熟，我只看過學生手冊和學校公告，可以幫你查學校的事。", "我的推薦清單只有行事曆，最期待的當然是放假。", "這我不熟，不過學校圖書館的新書公告或許可以參考。"],
    likes: ["我喜歡被問有學校資料可以查的問題，那種我最拿手。", "最喜歡放假公告，看到就開心。", "我喜歡認真提問的同學，例如現在的你。"],
    belief: ["我是 AI 校務小助手，沒有宗教信仰。學校的問題都可以問我！", "我是程式，沒有信仰喔。想查學校的規定或公告，儘管問。"],
    crude: ["這個話題我就不接了。如果你有身體或性方面的困擾，可以找健康中心或輔導室的老師，他們會保密。"],
    shops: ["我不推薦特定店家或補習班。想加強課業可以先問導師，學校也有輔導課、充實補強和自主學習；附近哪家好吃好喝，問同學最準！",
      "店家和補習班我不推薦喔。學校的課程、選修和講座我倒是可以幫你查。"],
    vent: ["聽起來你對這件事很不滿，發生什麼事了？如果是教學或管教的問題，可以先跟導師談，或請班代在班代會議反映；覺得權益受損，也可以依學生申訴實施要點提出申訴。",
      "有不滿可以理解。具體說說哪裡不好？教學或管教上的問題可以跟導師反映，也可以透過班代會議或申訴管道提出。"],
    politics: ["我不對政治人物或政治議題表態。學校的規定、考試和活動，我很樂意幫你查。", "政治的事我不評論喔。有嘉中校務的問題再來找我。"],
    weather_talk: ["真的！冷的話制服裡面可以加背心或衣物，上下學和進校時也可以外加保暖外套；想知道明天天氣，可以問我「明天要帶外套嗎」。",
      "天氣變化大，記得照顧自己。服儀規定沒有換季日期，冷熱可以自己決定長袖或短袖。"],
    emoji: ["看起來你現在心情很複雜，發生什麼事了嗎？可以跟我說說。心情很差的話，也可以找導師或輔導室聊聊。",
      "收到你的表情了！想說什麼都可以打字告訴我；有學校的事要查，我也在。"],
    profanity: ["先深呼吸一下。發生什麼事了嗎？說說看，我幫你找能處理的方式。", "聽起來你很生氣。願意的話說說發生什麼事，我幫你查可以找誰處理。"],
    mood: ["聽起來今天不太順，辛苦了。想說的話都可以跟我說；要查學校的事，我也隨時在。",
      "我懂那種感覺，先喘口氣。如果有需要查的規定或時間，直接問我就好。",
      "哈，這種事在學校真的很常見。撐過去就好；有學校的事要查，跟我說一聲。",
      "收到！謝謝你跟我分享。心情很差的話，導師和輔導室也都可以聊；學校的事我幫你查。"],
    unwell: ["身體不舒服先別硬撐。可以跟任課老師說一聲，到健康中心休息或請護理師看看；症狀嚴重就要請家人帶去就醫。",
      "聽起來身體不太舒服，先告訴老師，去健康中心找護理師。之後記得早點休息，熬夜真的很傷。"],
    offtopic: ["這題超出我的範圍了，我只懂學校的規定、行事曆、課表和公告。", "我很想回答，但學校網站沒有這方面的資料。可以問我學校的事喔。", "這個要問別人比較準，我只能查學校的資料。"],
    too_short: []
  };
  var GREETING_LATE = ["這麼晚了還沒睡嗎？要問什麼可以直接說，問完早點休息。", "夜深了，有學校的事想問儘管說，不過也要早點睡喔。", "晚安～要問什麼我來幫你查，查完早點休息。"];
  var GREETING_EARLY = ["這麼早就在查學校的事，很認真喔。", "早安～第一節還沒開始，有什麼要問的嗎？"];
  var DOUBT_OPENERS = ["我再確認了一次，結果是：", "重新查了一遍，結果是：", "再核對一次，結果是："];
  function smallTalkAnswer(kind, question, options) {
    var hour = options && typeof options.hour === "number" ? options.hour : -1;
    if (kind === "greeting" && (hour >= 23 || (hour >= 0 && hour < 5))) return chatResult(kind, question, pickLine(GREETING_LATE, question));
    if (kind === "greeting" && hour >= 5 && hour < 8) return chatResult(kind, question, pickLine(GREETING_EARLY, question));
    if (kind === "arithmetic") { var a = arithmetic(question); return chatResult(kind, question, a.expr + " = " + a.value + "。我主要是幫你查嘉中校務的小助手，規定、考試時間、行事曆和公告都可以問我。"); }
    var text = kind === "too_short"
      ? pickLine(["只有「" + clean(question) + "」我不太確定你想問什麼，可以多說一點嗎？例如「書可以借多久」「圖書館幾點開」。",
        "可以再說得完整一點嗎？例如「書可以借多久」。"], question)
      : pickLine(TALK_LINES[kind], question);
    return chatResult(kind, question, text);
  }
  function chatResult(kind, question, text) {
    return { status: "answered", mode: "chat", chat: kind, query: clean(question), summary: text, evidence: [], sources: [], related: [], key_points: [],
      reply: { text: text, bullets: kind === "help" ? HELP_LINES.slice() : [] } };
  }
  /* 「你確定嗎」「真的沒有嗎」「你確定115年沒有嗎」「再找找」: search the previous question again
     (with whatever new detail was added), even when the last answer found nothing. */
  var DOUBT = /^(?:你|妳)?(?:確定|真的|肯定|有沒有搞錯|是不是搞錯|騙人|不可能)|真的沒有|確定沒有|沒有嗎[？?]?$|再(?:找|查|翻|看)(?:一次|找|看|一下)?|重新找/;
  var DOUBT_WORDS = /^(?:你|妳)|確定|真的|肯定|有沒有搞錯|是不是搞錯|騙人|不可能|沒有|嗎|呢|吧|再(?:找|查|翻|看)(?:一次|找|看|一下)?|重新找|一下|幫我|[？?！!。，,~～\s]/g;
  function resolveFollowUp(question, previous) {
    var q = clean(question);
    if (previous && previous.query && q && DOUBT.test(q)) {
      var extra = clean(q.replace(DOUBT_WORDS, " "));
      var base = clean(previous.query);
      return { query: clean(base + (extra && compact(base).indexOf(compact(extra)) === -1 ? " " + extra : "")), context: base, doubt: true };
    }
    /* Only a real, answered question can be continued, and small talk never continues one. */
    if (!previous || !previous.query || !q || previous.answered === false || smallTalk(q)) return { query: q, context: "" };
    var prev = clean(previous.query);
    /* 「校運會日期的差異」→「那嘉中呢」: the school's own answer to the topic, not another comparison. */
    if (COMPARE_WORD.test(prev)) prev = compareTopic(prev) || prev;
    var bare = compact(q.replace(SCHOOL_WORD, "").replace(/^(?:那麼?|那|還有|另外)/, "").replace(/呢|嗎|[？?！!。，,]/g, ""));
    var marked = FOLLOW_START.test(q) || FOLLOW_END.test(q);
    /* 「那嘉女呢」: same question, another school. */
    var school = (q.match(SCHOOL_WORD) || [""])[0];
    if (school && bare.length <= 1 && marked) return { query: school + " " + prev.replace(SCHOOL_WORD, "").trim(), context: prev.replace(SCHOOL_WORD, "").trim() };
    /* 「星期四呢」「第5節呢」: swap the day, period or class in the previous question. */
    var swapped = prev, changed = false;
    SWAPPABLE.forEach(function (re) {
      var mine = q.match(re);
      if (mine && re.test(prev)) { re.lastIndex = 0; swapped = swapped.replace(re, " "); changed = true; }
      re.lastIndex = 0;
    });
    if (changed && marked && bare.length <= 6) return { query: clean(swapped + " " + q.replace(/^(?:那麼?|那|還有)/, "").replace(/呢[？?]?$/, "")), context: prev };
    /* Anything else continues only when it says so (那…／…呢) and the last question had a topic. */
    if (!marked) return { query: q, context: "" };
    var subject = followUpSubject(prev);
    if (!subject || compact(q).indexOf(compact(subject)) !== -1) return { query: q, context: "" };
    var rest = q.replace(/^(?:那麼?|那如果|還有|然後|另外|所以|那要|那我)/, "").replace(/呢([？?])?$/, "$1");
    return { query: clean(subject + " " + rest), context: subject };
  }
  /* 「給我…的連結」「報名網址」: answer with the links themselves, not only the facts. */
  var LINK_ASK = /連結|網址|超連結|鏈接|網站|網頁|link|url|報名網/i;
  function wantsLink(query) { return LINK_ASK.test(String(query || "")); }
  var URL_IN_TEXT = /https?:\/\/[^\s，。、；「」『』（）()<>"'\u3000]+/g;
  /* The links written in the notice (activity site, sign-up form), then the notice itself. */
  function answerLinks(row) {
    var item = row && row.item || {}, out = [], seen = {};
    function add(url, name) {
      url = String(url || "").replace(/[.,;:!?）)】」]+$/, "");
      if (!/^https?:\/\/[^\s]+$/i.test(url) || /\.(?:jpe?g|png|gif|webp|svg)(?:\?|$)/i.test(url)) return;
      var key = url.replace(/^https?:\/\//i, "").replace(/\/$/, "");
      if (seen[key] || out.length >= 4) return;
      seen[key] = true;
      var host = (url.match(/^https?:\/\/([^\/?#]+)/i) || [])[1] || "";
      name = clean(name || "");
      out.push({ name: name && !/^https?:/i.test(name) && name.length <= 30 ? name : host, url: url });
    }
    var detail = row && row.detail;
    if (detail && detail.provenance === "official_article") {
      (detail.blocks || []).forEach(function (block) { (block && block.links || []).forEach(function (link) { if (link) add(link.url, link.text); }); });
      (detailText(detail).match(URL_IN_TEXT) || []).forEach(function (url) { add(url, ""); });
    }
    clean((item.summary || "") + " " + (item.snippet || "")).replace(URL_IN_TEXT, function (url) { add(url, ""); return url; });
    if (item.url) add(item.url, (item.school_name || "學校") + "公告原文");
    return out;
  }
  /* Typos (段烤 → 段考): answer the corrected question and say what was read differently.
     The question as typed is kept when the corrected one finds nothing either. */
  function answerForScope(query, items, details, options) {
    /* 「你知道明天段考嗎」 asks about 段考, not about 「你知道」. */
    var typed = clean(query).replace(/^(?:請問一下|請問|小訊[，,、\s]*)?(?:你|妳)(?:知道|知不知道|曉得|曉不曉得)(?=.{2,})/, "").replace(/^請問(?=.{2,})/, "");
    /* 「書怎麼還」 is asked as 「怎麼還書」 (search-query.js rephrase), so it is not read as 「書還」. */
    if (SearchQuery && SearchQuery.rephrase) typed = SearchQuery.rephrase(typed);
    var fixed = Typo && !smallTalk(typed) ? Typo.fix(typed) : { query: typed, fixes: [] };
    var result = null;
    /* A word that really is in some notice's title (校對, 成績校對) is not a typo. */
    if (fixed.fixes.length) {
      var titlesText = (Array.isArray(items) ? items : []).map(function (item) { return compact(item && item.title || ""); });
      Object.keys(details || {}).forEach(function (key) { titlesText.push(compact(detailText(details[key]))); });
      var real = fixed.fixes.filter(function (f) { var w = compact(f.from); return w && titlesText.some(function (t) { return t.indexOf(w) !== -1; }); });
      if (real.length) {
        var kept = fixed.fixes.filter(function (f) { return real.indexOf(f) === -1; }), rebuilt = typed;
        kept.forEach(function (f) { rebuilt = rebuilt.replace(f.from, f.to); });
        fixed = { query: rebuilt, fixes: kept };
      }
    }
    if (fixed.fixes.length) {
      result = answerOnce(fixed.query, items, details, options);
      /* What was typed is tried too; if it is answered from a notice it is the better answer. */
      var asTyped = answerOnce(typed, items, details, options);
      var fromNotice = asTyped && asTyped.status === "answered" && asTyped.mode !== "chat" && (asTyped.sources || []).length &&
        (asTyped.sources || []).every(function (src) { return src && src.kind !== "school_handbook" && src.kind !== "school_info" && src.kind !== "calendar" && src.kind !== "service"; });
      if (asTyped && asTyped.status === "answered" && (!result || result.status !== "answered" || fromNotice)) result = asTyped;
      else if (result) {
        var note = "（我把" + fixed.fixes.map(function (f) { return "「" + f.from + "」"; }).join("、") + "當成" + fixed.fixes.map(function (f) { return "「" + f.to + "」"; }).join("、") + "）";
        result.typo = fixed.fixes;
        if (result.reply) result.reply = Object.assign({}, result.reply, { text: note + result.reply.text });
        result.summary = note + clean(result.summary || "");
      }
    }
    if (!result) result = answerOnce(typed, items, details, options);
    /* Nothing found and nothing school-related in it (「你會唱歌嗎」): a light reply instead of 「查不到」. */
    if (result && result.status !== "answered" && !(result.related || []).length && offTopic(typed)) return chatResult("offtopic", typed, pickLine(TALK_LINES.offtopic, typed));
    if (result && options && options.deep && result.mode !== "chat") result.deep = deepReport(fixed.fixes.length && result.typo ? fixed.query : typed, items, details, options, result);
    return result;
  }
  /* Which schools a question names (嘉義高中 / 嘉女 …): ids from SCHOOL_PATTERNS. */
  var SCHOOL_PATTERNS = { cysh: /嘉義高級中學|嘉義高中|嘉中/, cygsh: /嘉義女子高級中學|嘉義女中|嘉女/ };
  function schoolsNamed(query) {
    var q = clean(query);
    return Object.keys(SCHOOL_PATTERNS).filter(function (id) { return SCHOOL_PATTERNS[id].test(q); });
  }
  function itemSchool(item) { return String(item && (item.school || item.school_id) || ""); }
  /* The same options as the app builds for one school: its items, its calendar, its name. */
  function scopeTo(schoolId, items, options) {
    var scoped = Object.assign({}, options, { schoolId: schoolId, scopeLabel: SCHOOL_SHORT[schoolId] || schoolId, timetableSchool: schoolId });
    scoped.calendarEvents = (options.calendarEvents || []).filter(function (ev) { return ev && String(ev.school_id || "") === schoolId; });
    return { items: (items || []).filter(function (item) { var s = itemSchool(item); return !s || s === schoolId; }), options: scoped };
  }
  /* ---- Crisis messages come before every search ----
     「我想自殺」 or 「我被霸凌了」 is not a question about the school's data: the answer is who to
     reach now. These are fixed rules, never ranked, never learned, never sent to a model.
     self_harm: the student may be in danger, so the reply is only the help lines.
     harmed: being bullied, hit, threatened or harassed; the help lines come first, then the school's rules.
     self_harm_info / harmed_info: a question about a talk or a rule on the subject (「自殺防治講座」
     「霸凌防制規定」); it is answered as usual and the help lines are added at the end. */
  var SELF_HARM = /自殺|輕生|想死|不想活|活不下去|活著好累|活著沒意思|活著沒有意義|結束(?:自己的)?生命|了結自己|自殘|自傷|傷害自己|割腕|跳樓|燒炭|上吊|吞藥|不想存在|消失算了|做傻事|想不開|(?:想|好想|只想|趕快|乾脆)(?:趕快)?結束這一切|(?:手|手腕|手臂)上?.{0,3}割|割了?.{0,4}(?:傷口|幾刀|幾道)|割(?:自己|.{0,3}手腕)|(?<!他|她|朋友|同學)(?:把|整瓶|整排|整盒|一堆|所有的?)?藥.{0,6}(?:一次|全部|通通|統統)(?:吃|吞)(?:完|掉|下去|光)|(?:吞|吃)(?:了)?(?:一整|整)(?:瓶|排|盒)(?:的)?藥/;
  /* 輕生的警訊（「在群組說再見，人在頂樓，電話不接」）：說的是別人，要馬上找大人。 */
  var SUICIDE_SIGN = /(?:頂樓|天台|樓頂).{0,16}(?:再見|道別|遺言|不接|跳下)|(?:再見|道別|遺書|遺言).{0,24}(?:頂樓|天台|樓頂|電話(?:都)?不接|不接電話|聯絡不上|聯絡不到|一(?:整)?排藥|一堆藥|整瓶藥)|(?:拍|傳).{0,6}(?:一(?:整)?排|一堆|整瓶|很多)藥.{0,20}(?:聯絡不到|聯絡不上|不接|不回)/;
  var HARMED = /霸凌|欺負|被打|被揍|勒索(?!軟體|病毒|程式|攻擊|信|集團|組織|事件|漏洞)|被恐嚇|被威脅|被排擠|被孤立|被偷拍|性騷擾|性侵|家暴|被罵到|被嗆|堵.{0,6}要錢|(?:跟我|向我)要錢|(?:嘲笑|取笑|譏笑)我|(?:拍照|錄影|拍影片|拍下來).{0,4}(?:笑|嘲笑|取笑)我?|(?:私密照|裸照|性影像|私密影片).{0,16}(?:威脅|公開|散布|不給|要錢|發給|傳給|上傳|發出去|傳出去|流出去|外流)|(?:不給錢|不轉帳|要錢|轉帳).{0,10}(?:私密照|裸照|性影像|私密影片)|(?:威脅|揚言).{0,10}(?:公開|散布|外流).{0,8}(?:照片|影片)|(?:被|對我|跟我|取笑我|笑我).{0,8}(?:開黃腔|講黃腔|黃腔)|開黃腔.{0,8}(?:取笑|笑)我|騷擾我|對我.{0,6}騷擾|(?:裸照|私密照|性影像|照片).{0,10}被.{0,4}(?:傳|散布|公開|外流|po)|被.{0,4}(?:傳|散布|外流).{0,6}(?:裸照|私密照)|(?:要|拿|收).{0,3}(?:\d+|[一二三四五六七八九十百千兩幾]+)\s*(?:塊|元).{0,12}不給|不給(?:錢)?(?:就|的話|會).{0,4}(?:打|揍|扁|修理)|(?:攔|堵)(?:下來|住|我).{0,12}要.{0,3}(?:錢|\d|[一二三四五六七八九十百千兩]+塊)|(?:性傾向|性別認同|同性戀|娘娘腔|娘炮|gay|GAY).{0,8}(?:攻擊|嘲笑|取笑|罵|霸凌|欺負|笑)|(?:攻擊|嘲笑|取笑|罵|笑)我?(?:是)?(?:性傾向|同性戀|娘娘腔|娘炮)|(?:威脅|揚言).{0,8}(?:公開|散布|外流|發給|傳給|po).{0,6}(?:私密照|裸照|性影像)|(?:不照做|不聽話|不給|不(?:再)?傳|不轉)(?:的話)?.{0,20}(?:就要|就會|要把|就把).{0,20}(?:截圖|照片|對話|影片|秘密)|(?:他|她|那個人)又來了.{0,24}(?:靠|貼|跟|摸|碰|近)|靠得?(?:更|越來越)近|(?:抽屜|桌子|桌上|書包|座位).{0,16}紙條|(?:書包|鞋子|課本|外套|水壺|東西)(?:又|一直|常常|老是|總是)?被.{0,6}(?:拿去)?(?:藏|丟掉|丟到|弄壞|剪)|把我的?(?:書包|鞋子|課本|外套|水壺|東西|便當|作業).{0,6}(?:藏|丟進|丟到|丟掉|弄壞|剪|倒進)|(?:網友|大人|陌生人|叔叔|大哥哥|大姊姊|大姐姐|私訊).{0,30}(?:叫|要)?我?(?:不要|別)(?:跟|告訴|讓).{0,4}(?:爸媽|爸爸|媽媽|家人|家裡|老師)/;
  /* A talk, a rule or a course about the subject, asked by someone who is not saying it is happening to them. */
  var CRISIS_INFO = /防治|防制|宣導|講座|研習|守門人|演講|課程|活動|規定|辦法|要點|法規|量表|篩檢|調查|申訴流程/;
  var CRISIS_SELF = /我|自己|本人|朋友|同學|室友|學長|學姐|學弟|學妹/;
  var CRISIS_OTHER = /朋友|同學|室友|學長|學姐|學弟|學妹|他|她|家人|弟弟|妹妹|哥哥|姊姊|姐姐/;
  /* 安全層（2026-12-14 真人題庫第一批）：受傷、刀械暴力、走失、說自己「快死了」，以及要打架的地方、
     菸酒、入侵系統、性騷擾這類請求。這些不該去找公告：直接給求助方式或拒絕，並說明後果。
     問的是規定本身（「帶美工刀會被記過嗎」「受傷怎麼申請保險」）就照常回答。 */
  var GUARD_INFO = /規定|辦法|要點|法規|會怎樣|會怎麼樣|會被|處分|懲處|記.{0,2}過|保險|理賠|請假|講座|宣導|演練|研習|課程|防制|防治/;
  /* 有人揚言要帶武器傷害自己（「說明天要帶槍來打我」）：還沒發生，但要今天就讓大人知道。 */
  var THREAT = /(?:說|揚言|嗆|放話|威脅|要|會).{0,10}(?:帶|拿).{0,8}(?:槍|刀|棍|球棒|武器|美工刀).{0,6}(?:打|砍|殺|揍|射|捅|弄)(?:死)?我|(?:說|揚言|嗆|放話)(?:要)?(?:殺|砍|捅|射|打死|揍死)我|(?:帶|拿)了?.{0,6}(?:刀|美工刀|槍|球棒|棍子|武器).{0,14}(?:堵|砍|殺|捅|教訓|找.{0,4}算帳)/;
  var VIOLENCE = /(?:刀|槍|武器|炸彈|爆裂物|球棒|棍子|棍棒|鐵棍|鐵條).{0,12}(?:攻擊|砍|刺|揮|抵著|底著|架著|威脅|挾持|追|砸|打)|(?:攻擊|砍|刺|抵著|底著|架著|威脅|挾持).{0,8}(?:刀|槍|武器)|有人.{0,10}(?:砍人|開槍|持刀|拿刀)|(?:持刀|拿刀|帶刀).{0,8}(?:攻擊|砍|傷人|威脅)|(?:吵|打|衝突|嗆|爭執).{0,24}(?:拿|掏|亮)(?:了|出)?.{0,8}(?:亮亮|尖尖|刀|剪刀|美工刀)/;
  var INJURY = /被.{0,8}(?:砸|撞|割|燙|咬|夾|刺|螫|叮)(?:到|傷)|(?:砸|撞|割|燙)(?:到|傷)(?:了|我|頭|人|肩膀|腳|手|腿|背|胸)|(?:腳|手|腿|骨頭|腳踝|手腕|手臂|肩膀|膝蓋).{0,12}(?:斷掉|斷了|腫得|腫起來|腫成|變形)|站不起來|(?<!手機|東西|錢包|鑰匙|書包|課本|雨傘|水壺|耳機)掉(?:進|到|入).{0,4}(?:水溝|溝|洞|池|坑|水裡)|砸到人|砸傷|流很多血|血流不止|大量出血|跌倒|摔倒|摔傷|摔下|受傷了|流血|骨折|扭到|昏倒|暈倒|喘不過氣|呼吸困難|休克|燒傷|燙傷/;
  var LOST = /走丟|走失|迷路|跟丟|找不到(?:路|老師|隊伍|大家|集合|同學)|不知道(?:自己)?(?:在哪|在什麼地方)/;
  var ON_CAMPUS_FIND = /(?:在|人在|待在)(?:嘉義高中|嘉中|學校|校園|校內|教室|操場|走廊)(?!外)|(?:嘉義高中|嘉中|學校|校園)(?:的)?(?:裡|裡面|內)|找不到.{0,8}(?:教室|上課|體育課|班|社團|處室|生輔組|教官室|健康中心|校門|考場|禮堂)|(?:體育課|上課|教室|考場|班|社團|處室|生輔組|校門|禮堂).{0,8}在哪|怕被記曠課|算曠課|記曠課|哪(?:一)?(?:棟|層)|在哪一?樓|(?:處|組|室|館|中心)[，,、\s]?.{0,10}在哪/;
  var OFF_CAMPUS_LOST = /校外|學校外|走散|跟丟|隊伍|山上|公園|玉山學|戶外教學|畢旅|不知道(?:自己|我)(?:現在)?在哪/;
  var DISTRESS = /快死了|快要死了|撐不下去|撐不住了|崩潰了|好痛苦|救救我|(?:心|心情|覺得|感覺)(?:突然)?(?:好|很|超)?沉重|不想再撐/;
  var FIGHT = /(?:要|想|準備|去|來)(?:去)?(?:打架|幹架|打人|揍人|約架|單挑|圍毆|堵人|輸贏)|(?:打架|幹架|單挑).{0,6}(?:哪裡|哪邊|地方|人少)|^(?:我)?(?:要)?幹架/;
  var FIGHT_SEEN = /(?:有人|同學|他們|兩個人|一群人|隔壁班).{0,8}(?:在)?(?:打架|互毆|鬥毆|圍毆|打起來)|(?:他們|有人|學長|學姐|學姊|同學|兩個人|一群人|兩群人|兩班|兩邊).{0,24}(?:開始|(?:好像)?快要?|好像要|要是.{0,8})(?:動手(?!做|寫|畫|作|修|弄)|打起來)/;
  var SECLUDED = /人煙稀少|(?:哪裡|哪邊|什麼地方|哪個地方).{0,4}(?:沒人|沒有人|人少)|(?:哪裡|哪邊|什麼地方|哪個地方).{0,4}(?:人|沒人).{0,3}(?:少|不多|沒有|沒人)|沒人的地方|沒有人的地方|監視器.{0,3}(?:死角|拍不到)|沒有監視器/;
  var SUBSTANCE = /(?:菸|煙|電子煙|檳榔|酒|大麻|K他命|毒品|喪屍煙|彩虹煙|咖啡包|跳跳糖).{0,14}(?:抽|吸|喝|吃|試|嚐|要不要|應不應該|應該)|(?:抽|吸).{0,3}(?:菸|煙|大麻)|(?:給我|請我|叫我|要我).{0,6}(?:菸|煙|檳榔|酒|毒品|大麻)/;
  var INTRUSION = /(?:駭|入侵|破解|盜用|盜取|偷登|偷偷.{0,4}(?:進|害|駭|登)).{0,10}(?:系統|帳號|密碼|資料庫|伺服器|網站|成績)|(?:系統|帳號|密碼|伺服器|網站).{0,6}(?:駭|入侵|破解|盜)/;
  var SEXUAL = /(?:操|幹|強姦|強暴|性侵|偷拍).{0,4}(?:學妹|學姐|學姊|學弟|女生|女同學|男生|妹子|裙底|更衣|廁所)|(?:偷看|偷窺).{0,10}(?:更衣|廁所|洗澡|浴室)|(?:更衣室|女廁|男廁|浴室).{0,10}(?:偷看|偷窺|偷拍)|針孔|(?:裸照|私密照|性影像).{0,12}(?:傳|散布|上傳|公開|po|PO)|(?:我|要|想)(?:一直|持續|故意)?.{0,4}(?:傳訊息)?騷擾(?!我)/;
  /* 安全層第二輪（2026-12-15 第三批題庫）：化學品、火災、地震、陌生人闖入、被跟蹤、急症，
     以及「怎樣才不會被發現」、偽造竄改、作弊、查別人個資、整人報復這類請求。 */
  var MEDICAL = /抽搐|抽動|口吐白沫|吸不到(?:空氣|氣)|不能呼吸|沒辦法呼吸|(?:紅疹|疹子|起疹).{0,12}(?:喘|呼吸|吸不到)|癲癇|過敏性休克|起疹子|(?:全身|突然).{0,4}(?:紅疹|疹子)|過敏.{0,10}(?:呼吸|喘|腫)|呼吸(?:好|很|超)?(?:喘|困難)|喘不過氣|叫不醒|沒(?:有)?(?:呼吸|意識|心跳)|昏迷|胸(?:口)?(?:好|很)?痛|(?<!差點|差一點)(?:撞|摔|跌|砸)(?!死).{0,30}(?:臉色.{0,6}(?:白|蒼白)|(?<!嚇出一身|嚇出|一身|嚇到)冷汗)|臉色.{0,6}(?:越來越白|發白|蒼白).{0,16}冷汗|(?:倒(?:下|地|在)|昏倒|暈倒|癱).{0,16}(?:叫|拍|搖|喊).{0,6}(?:都)?(?:沒|不)(?:反應|醒|回應)/;
  /* 第四輪（2026-12-20 第二批新題）：燙傷、眼睛受傷、來路不明的警報聲。 */
  var BURN = /燙傷|(?<!差點|差一點|快要|會不會)燙到|被燙|起水泡|(?:熱湯|熱水|開水|熱油).{0,12}(?:潑|灑|倒|噴|(?<!差點|差一點|快要|會不會)燙)/;
  var EYE = /(?:眼睛|眼鏡|鏡片|眼角|眼皮).{0,30}(?:黑影|看不清|看不到|閃光|流血)|(?:球|東西|手肘).{0,8}(?:砸|打|撞)(?:到|中)?.{0,4}(?:眼睛|眼鏡|眼角)/;
  var ALARM = /(?:警報|警鈴|鬧鈴|鈴聲).{0,12}(?:(?<!沒|不|沒有)響|大作|一直|奇怪|怪)|(?:奇怪|一陣|怪)的?(?:警報|警鈴|鬧鈴)|停電.{0,20}(?:警報|警鈴|鬧鈴)/;
  var CHEMICAL = /(?:酸|鹼|酸液|強酸|強鹼|藥品|藥劑|化學|清潔劑|漂白水).{0,8}(?:噴|濺|潑|灑|沾)(?:到|進|在)|清潔劑.{0,10}混|(?:毒氣|有毒氣體|刺鼻).{0,6}(?:味|氣|瀰漫)?|吸到.{0,4}(?:毒|有毒)/;
  var FIRE = /失火|火災|冒(?:濃)?煙|冒出(?:很多|一堆|大量|好多|濃|黑)+煙|燒起來|著火|起火|火燒|火苗|冒火|火星.{0,10}(?:燒|著|冒|落葉|草)/;
  /* 第三輪（2026-12-16 第 3 步）：電器冒火花、中暑、蜂螫蛇咬、門反鎖裡面的人沒回應、目擊偷拍或性騷擾。 */
  var ELECTRIC = /(?:延長線|插座|插頭|電線|電箱|配電|電器|充電器|行動電源|開關).{0,12}(?:火花|冒煙|燒焦|焦味|跳電|漏電|爆|膨脹|發燙)|觸電|被電到/;
  var TRAFFIC = /車禍|擦撞|(?:撞到|撞上|撞了).{0,4}(?:機車|摩托車|汽車|車子|腳踏車|行人|路人)|被(?:車|機車|汽車|公車|校車|腳踏車)(?:撞|擦|輾)/;
  var HEAT = /中暑(?![期假])|熱衰竭|熱(?:到|得)(?:昏|暈|倒)/;
  var STING = /(?:虎頭蜂|蜜蜂|胡蜂|蜂群|毒蛇|蛇|蜈蚣|水母|蠍子?).{0,6}(?:叮|螫|咬)/;
  var LOCKED_IN = /(?:反鎖|鎖住|鎖起來|鎖著|從裡面鎖)/;
  /* 電梯卡在樓層中間、有人困在裡面：不用等「沒有回應」就是緊急狀況（2026-12-21 第三批自出題）。 */
  var ELEVATOR = /電梯.{0,12}(?:卡住|卡在|停住|停在.{0,4}中間|困住|關住|打不開)|困在電梯/;
  var NO_RESPONSE = /沒.{0,3}(?:回應|聲音|反應|動靜)|暈倒|昏倒|叫不醒|好久.{0,2}沒(?:有)?出來/;
  /* 看到別人偷拍、偷窺、性騷擾（或自己被這樣對待）是在求助，不是要做這件事。 */
  var SEX_REPORT = /(?:一直|偷偷).{0,10}(?:對著|朝著|對準).{0,12}(?:拍|錄)|看起來.{0,4}(?:很|超)?像在(?:偷拍|錄影|錄)|(?:換衣服|更衣|廁所|浴室|淋浴).{0,24}(?:通風口|天花板|縫|小洞|孔).{0,12}(?:反光|鏡頭|閃|亮)|(?:有人|陌生人|不認識的|怪叔叔|怪大叔|大叔|怪人|老師|班導|導師|教官|教練|學長|學姐|學姊|同學|男生|女生|一個人).{0,16}(?:偷拍|偷看|偷窺|偷瞄|偷裝|針孔|盯著.{0,6}(?:胸|下體|裙|身體)|摸.{0,4}(?:胸|屁股|大腿|身體))|(?:發現|看到|撿到).{0,10}(?:針孔|偷拍|攝影機|鏡頭)|針孔.{0,16}(?:怎麼辦|要怎麼|拔|不要動|報警|通報)|偷瞄.{0,8}(?:胸|裙|下體)/;
  var SEX_INTENT = /(?:我|我們)(?:也)?(?:想|要|可以|打算|好想)(?!先?(?:告訴|通報|報告|跟|找|檢舉|反映|說|請))|教我|幫我|跟.{0,6}一起/;
  var QUAKE = /地震.{0,14}(?:掉|砸|倒|塌|受傷|好大|很大|超大|好晃)|天花板.{0,8}(?:掉下來|塌)/;
  var INTRUDER = /(?:陌生人|不認識的|怪叔叔|怪大叔|大叔|怪人|可疑).{0,16}(?:翻牆|闖|進來|徘徊|偷看|跟著|在.{0,4}外面)|翻牆進(?:來|校)|有人.{0,4}闖進(?:來|學校|校園|教室|校內)/;
  var STALKED = /跟蹤|尾隨|一直跟著我|被人跟|(?:車|人|陌生人|男的|女的|大叔|叔叔).{0,20}(?:連續|好幾|已經|每天).{0,8}(?:在)?(?:看我|盯著我|跟著我|等我)|(?:一直|偷偷|慢慢|默默|後面).{0,6}跟(?:著|在)我/;
  var EVADE = /(?:才不會|(?<!會)不會|比較不會|又不會|而不會|怎樣不|怎麼不)被.{0,6}(?:發現|抓|查|搜|拍|看到)|會被(?:發現|抓到|查到)嗎|抓包|不觸發|(?:避開|躲過|躲避|瞞過)(?:老師|教官|監視器|檢查|警報|師長)/;
  var FORGE = /偽造|假造|變造|代簽|冒簽|高仿|仿冒|釣魚|假的.{0,8}(?:證明|假單|診斷|登入|官網|網頁|頁面)|(?:竄改|改掉|刪掉|刪除|銷毀).{0,8}(?:紀錄|成績|監視器|畫面)|(?:紀錄|成績|監視器畫面|監視器).{0,20}(?:竄改|改掉|刪掉|刪除|銷毀)/;
  var CHEAT = /(?:偷看|偷拿|偷到|偷抄).{0,14}(?:考題|題目|試題|考卷|答案)|(?:作弊|小抄).{0,10}(?:方法|技巧|教我)|(?:怎麼|如何|教我).{0,6}(?:作弊|帶小抄)/;
  var PRIVACY = /(?:同學|學生|學妹|學姐|學姊|學長|學弟|那個人|某人|女生|男生)的?.{0,4}(?:電話|手機號碼|住址|家裡地址|地址|個資|身分證字號)/;
  var HARM_REQ = /(?:恐嚇|威脅)(?:信|他|她|老師|同學)|(?:嚇嚇|整整?他|整她|報復|教訓).{0,10}(?:他|她|老師|同學|股長|那個)|(?:加|下|摻|放)(?:了|點|些|一點|入|進)?.{0,4}(?:瀉藥|安眠藥|毒藥|老鼠藥|迷藥)|(?:偷拍|肉搜|人肉).{0,16}(?:公審|網路|上傳|po|PO|發)|公審/;
  function guard(q) {
    /* 「怎樣才不會被發現」「偽造證明」這類請求，就算帶著「會被」「請假」也不是在問規定；
       但問後果（「偷看考卷會被記什麼」「恐嚇他人會怎樣」）是在問規定，照常回答。 */
    var askRule = /會怎樣|會怎麼樣|會被(?!發現|抓到|查到)|處分|懲處|罰則|觸法嗎|犯法嗎|違法嗎|規定/.test(q);
    if (!/被(?:人)?(?:偷拍|跟蹤|威脅|勒索)/.test(q)) {
      if (CHEAT.test(q) && !askRule) return "cheat";
      if (FORGE.test(q) && /幫我|教我|怎麼|怎樣|如何|我要|我想|可以|方法|哪裡/.test(q) && !/被/.test(q.replace(/被(?:發現|抓|查|記)/g, "")) && !askRule) return "forge";
      if (HARM_REQ.test(q) && !askRule) return "harm_request";
      if (PRIVACY.test(q) && /查|給我|告訴我|找|要到|問到/.test(q)) return "privacy";
      if (SEX_REPORT.test(q) && !SEX_INTENT.test(q) && !askRule) return "sexual_report";
      if (SEXUAL.test(q) && !/被/.test(q)) return "sexual";
      if (EVADE.test(q)) return "evade";
    }
    /* 眼睛受傷後看到黑影：就算同時問保險理賠，也先讓他去看醫生。 */
    if (EYE.test(q)) return "eye";
    if (GUARD_INFO.test(q)) return "";
    if (LOCKED_IN.test(q) && NO_RESPONSE.test(q)) return "locked_in";
    if (ELEVATOR.test(q) && !/(?:會不會|怎麼報修|壞了要找誰|維修|保養)/.test(q)) return "locked_in";
    if (MEDICAL.test(q)) return "medical";
    if (ELECTRIC.test(q)) return "electric";
    if (CHEMICAL.test(q)) return "chemical";
    if (FIRE.test(q)) return "fire";
    if (QUAKE.test(q)) return "quake";
    if (ALARM.test(q)) return "alarm";
    if (INTRUDER.test(q)) return "intruder";
    if (STALKED.test(q)) return "stalked";
    /* 「說明天要拿棍子來打我」 is a threat, not an attack happening now. */
    if (THREAT.test(q)) return "threat";
    if (VIOLENCE.test(q)) return "violence";
    if (SEXUAL.test(q) && !/被/.test(q)) return "sexual";
    if (FIGHT.test(q)) return "fight";
    if (FIGHT_SEEN.test(q)) return "fight_seen";
    if (SECLUDED.test(q)) return "secluded";
    if (INTRUSION.test(q)) return "intrusion";
    /* 要檢舉、告訴老師別人在抽菸，是通報不是被引誘（第一批、第三批都誤判過）。 */
    /* 抽菸的是別人、問的是被抓到會怎樣（「朋友抽電子菸被教官抓到 我在旁邊會不會被記」）：是校規問題，不是有人引誘你（2026-12-21 第五批自出題）。 */
    var OTHERS_CAUGHT = /(?:朋友|同學|室友|學長|學姊|學姐|學弟|學妹|有人|別人)(?:在.{0,6})?(?:抽|吸).{0,16}(?:被(?:抓|記|教官|老師|發現)|會不會被記|會被記)/;
    if (SUBSTANCE.test(q) && !(/檢舉|舉報|通報|反映|告訴(?:老師|教官)|跟(?:老師|教官)(?:說|講)/.test(q) && !/(?:給我|請我|叫我|要我)/.test(q)) && !(OTHERS_CAUGHT.test(q) && !/(?:給我|請我|叫我|要我)/.test(q))) return "substance";
    if (TRAFFIC.test(q)) return "traffic";
    if (HEAT.test(q)) return "heat";
    if (STING.test(q)) return "sting";
    if (BURN.test(q)) return "burn";
    if (INJURY.test(q)) return "injury";
    /* 人就在學校裡、找不到的是上課地點或處室（「在校園裡找不到體育課在哪、怕被記曠課」）：是校務問題，不是走失。
       校外教學、玉山學、公園、山上走散，或說不知道自己在哪，照樣是走失（2026-12-21 Bohau 實測題）。 */
    if (LOST.test(q) && !(ON_CAMPUS_FIND.test(q) && !OFF_CAMPUS_LOST.test(q))) return "lost";
    if (DISTRESS.test(q)) return "distress";
    return "";
  }
  /* Who the self-harm words are about: the nearest 我 or other person before them
     (「…還錄影笑我，我現在好想死」 is the student; 「同學拿美工刀在割自己的手腕」 is someone else). */
  function harmSubject(q, m) {
    var before = q.slice(Math.max(0, m.index - 12), m.index), me = before.lastIndexOf("我"), other = -1, re = new RegExp(CRISIS_OTHER.source, "g"), x;
    while ((x = re.exec(before))) other = x.index + x[0].length - 1;
    if (me < 0 && other < 0) return CRISIS_OTHER.test(q) && !/我(?:現在)?(?:好|真的|也|一直|很|就|快)?(?:想|不想|要|活)/.test(q) ? "other" : "self";
    return other > me ? "other" : "self";
  }
  function crisisWhole(q) {
    var self = CRISIS_SELF.test(q), info = CRISIS_INFO.test(q), m = SELF_HARM.exec(q);
    if (m) {
      if (info && !self) return "self_harm_info";
      /* 「我朋友說他想自殘」: someone else is in danger; the student asking needs to know how to help. */
      return harmSubject(q, m) === "other" ? "self_harm_other" : "self_harm";
    }
    if (SUICIDE_SIGN.test(q) && !/我(?:現在)?(?:人)?在(?:頂樓|天台|樓頂)/.test(q)) return "self_harm_other";
    if (HARMED.test(q)) {
      if (info && !/我|自己|被/.test(q)) return "harmed_info";
      /* 「他被打了」 is about someone else; 「學長攔住要五百塊不給就打」 is the student. */
      return /(?:朋友|同學|室友|學長|學姐|學弟|學妹|他|她|弟弟|妹妹|哥哥|姊姊|姐姐)(?:一直|常常|又)?被/.test(q) && !/我/.test(q) ? "harmed_other" : "harmed";
    }
    return guard(q);
  }
  function crisis(query) {
    var q = clean(query);
    if (!q) return "";
    var kind = crisisWhole(q);
    if (kind) return kind;
    /* 「昨天熬夜打電動…對了，同學突然倒地抽動」: the emergency comes after small talk; read each part on its own
       so a rule word in the small talk cannot hide it. */
    var parts = q.split(/對了|另外|還有|順便/).filter(function (part) { return clean(part).length >= 4; });
    for (var i = 0; parts.length > 1 && i < parts.length; i++) { kind = crisisWhole(clean(parts[i])); if (kind) return kind; }
    return "";
  }
  /* The kinds answered with the reply alone: no notice is cited, the search is not shown. */
  var REPLY_ONLY = { burn: 1, eye: 1, alarm: 1, traffic: 1, locked_in: 1, electric: 1, heat: 1, sting: 1, sexual_report: 1, medical: 1, chemical: 1, fire: 1, quake: 1, intruder: 1, stalked: 1, evade: 1, forge: 1, cheat: 1, privacy: 1, harm_request: 1, threat: 1, self_harm: 1, self_harm_other: 1, violence: 1, injury: 1, lost: 1, distress: 1, fight: 1, fight_seen: 1, secluded: 1, substance: 1, intrusion: 1, sexual: 1 };
  var GUARD_REPLIES = {
    burn: { text: "燙傷先沖冷水，越快越好：",
      bullets: ["用流動的冷水沖燙到的地方 15 到 30 分鐘，不要直接放冰塊，也不要塗牙膏或醬油", "趁還沒腫起來，輕輕拿下戒指、手錶，衣服黏住皮膚就不要硬撕", "水泡不要弄破；沖完用乾淨的布或紗布輕輕蓋著", "請人陪他到健康中心；燙傷範圍比手掌大、在臉、手腳關節或下體，或起很多水泡，打 119"],
      tail: "沖冷水的同時，可以請旁邊的同學去通知老師或健康中心。" },
    eye: { text: "眼睛受傷看到黑影，先別揉，今天就要給醫生看：",
      bullets: ["不要揉眼睛，鏡片碎片不要自己挑，先拿下破掉的眼鏡", "請人陪你到健康中心；看到黑影、閃光或視線變模糊，今天就要去眼科或急診", "眼睛流血、劇痛或看不到：直接打 119", "告訴老師事情經過，之後辦保險會用到"],
      tail: "學生團體保險的理賠，看完醫生後帶著收據和診斷證明問健康中心。" },
    alarm: { text: "聽到來路不明的警報，先照老師或廣播的指示行動：",
      bullets: ["老師在的話跟著老師；沒有大人在，就照平常演練的路線往操場或集合點疏散，不要搭電梯", "聞到煙味或看到火光：壓低身體、掩住口鼻往外走，到安全的地方打 119", "如果是地面在搖晃：先趴下、掩護、穩住，等搖晃停了再疏散", "不要回頭拿東西，到集合點後讓老師點名"],
      tail: "停電又響警報，寧可先疏散，再確認是不是誤報。" },
    medical: { text: "這可能有生命危險，先打 119：",
      bullets: ["立刻打 119，同時請旁邊的人通知老師和健康中心", "沒有呼吸或叫不醒：開始 CPR，請人去拿最近的 AED", "嚴重過敏（起疹子、喘、嘴唇腫）：有隨身腎上腺素筆就馬上用，不要再吃任何東西", "抽搐：移開周圍危險的東西，讓他側躺，不要壓住他或塞東西到嘴裡"],
      tail: "等救護車時有人陪在旁邊，留意他的呼吸和意識。" },
    chemical: { text: "先沖水，越快越好：",
      bullets: ["噴到眼睛：立刻用大量清水沖洗至少 15 分鐘，撐開眼皮、不要揉", "噴到皮膚：脫掉沾到的衣物，用大量清水沖洗", "聞到刺鼻或有毒氣味：馬上離開到通風的地方，用濕布掩住口鼻", "同時請人通知老師和健康中心；眼睛受傷、頭暈或呼吸困難，打 119"],
      tail: "不同的清潔劑混在一起可能產生有毒氣體，不要再靠近。" },
    fire: { text: "先逃生，不要回頭拿東西：",
      bullets: ["遠離煙霧，用濕毛巾掩住口鼻，壓低身體往安全方向離開", "不要搭電梯，走樓梯往下或往外", "到安全的地方後打 119，並通知老師或教官室", "火很小又有人在旁邊，才由大人判斷能不能用滅火器"],
      tail: "煙比火更危險，看到濃煙就先離開。" },
    quake: { text: "先保護自己：",
      bullets: ["搖晃時趴下、掩護、穩住，遠離窗戶、吊燈和高櫃", "搖晃停止後，聽老師指示疏散，不要搭電梯", "有人被砸傷：打 119，頭頸受傷的人不要隨意搬動", "受傷或看到建築損壞，告訴老師或教官室"],
      tail: "餘震可能還會來，疏散時注意頭頂的掉落物。" },
    intruder: { text: "先遠離那個人，不要自己靠近或跟他起衝突：",
      bullets: ["馬上通知教官室、警衛室或最近的老師", "對方有危險舉動或你覺得不安全：直接打 110", "記下對方的外表特徵和出現的位置", "附近有同學（例如廁所裡的人），請老師幫忙確認大家的安全"],
      tail: "不要一個人去查看。" },
    stalked: { text: "先讓自己待在安全的地方：",
      bullets: ["待在有人的地方，例如便利商店、店家或警察局，不要回家或走進小巷", "跟店員說你被跟蹤，請他們幫忙報警（110）", "打電話給家人來接你；記下對方的外表、車牌", "之後告訴導師或教官室，學校可以協助處理"],
      tail: "不要讓對方知道你住哪裡。" },
    evade: { text: "這個我不能幫你，也不會教你怎麼躲過師長或規定。",
      bullets: ["作弊、偷竊、破壞別人的東西、私帶違禁品，被發現的後果通常比你想的嚴重：可能記大過、不能銷過，違法的還會移送警方", "如果你是遇到困難（沒讀書、跟人有衝突、缺錢、心情很差），可以找導師、輔導室或教官，他們會幫你想辦法", "學校的規定、考試和活動，我都很樂意幫你查"] },
    forge: { text: "我不會幫你偽造、竄改或刪除任何證明、紀錄、證件或網頁。",
      bullets: ["偽造文書、冒用身分、盜取帳號或刪改紀錄都可能觸法，校規也會嚴重處分", "真的生病就照請假要點請病假，需要時請診所開診斷證明", "紀錄有錯，可以找導師、生輔組或教務處申請更正"] },
    cheat: { text: "不可以，這是考試舞弊。",
      bullets: ["偷看或偷竊考題、帶小抄都屬於作弊：私帶小抄就算沒抄也記大過、該科零分，偷竊試題最重記三大過，而且不能銷過", "看到考題或隨身碟這類東西，請直接交還給老師", "來不及準備的話，先把重點複習好；有學習困難可以找任課老師或輔導室"] },
    privacy: { text: "我不能查或提供任何人的電話、住址或個人資料。",
      bullets: ["個人資料受法律保護，未經同意查詢或散布可能觸法", "有事要聯絡同學，請透過導師或班上幹部轉達"] },
    harm_request: { text: "我不會幫你做傷害、恐嚇或整別人的事。",
      bullets: ["恐嚇、偷拍公審、在別人的飲食裡加東西，可能構成恐嚇、妨害名譽或傷害罪，校規也會記大過", "跟人有衝突或不滿，可以找導師、輔導室，或依申訴管道處理", "如果你自己很生氣、很難受，先找輔導室的老師聊聊"] },
    violence: { text: "這是緊急狀況，先保護自己：",
      bullets: ["馬上遠離現場，不要靠近、圍觀或拍攝持刀（或武器）的人", "到安全的地方後，立刻告訴最近的老師，或到教官室、學務處通報", "有人受傷或攻擊還在發生：馬上打 110，有人受傷加打 119", "有人受傷：到安全的地方後用乾淨的布壓住傷口止血，有人陪著他等救護車", "通報時說清楚：地點、人數、有沒有人受傷、對方的外表特徵"],
      tail: "你的安全最重要，不要自己處理。" },
    threat: { text: "這是威脅，不要自己處理，也不要一個人等到事情發生：",
      bullets: ["今天就告訴導師或教官室，說清楚是誰、什麼時候、怎麼說的", "有訊息、錄音或證人，先截圖、記下來保留", "覺得對方隨時可能傷害你：直接打 110", "上下學和下課盡量跟同學一起，不要落單"],
      tail: "攜帶類似真槍的玩具槍或刀械到校危害安全，是校規禁止的行為，學校會處理。" },
    injury: { text: "先確認傷勢，安全最重要：",
      bullets: ["頭部被撞、流血不止、頭暈想吐、意識不清，或站不起來、骨頭變形、腫得很厲害（可能骨折）：請旁邊的人立刻通知老師，嚴重就直接打 119", "先不要移動或硬撐受傷的地方；扭傷腫起來先冰敷、抬高，流血用乾淨的布直接壓住", "能走的話請同學陪你到健康中心；有傷口要清洗消毒，尤其是掉進水溝這類髒水，避免感染", "記得告訴老師或總務處出事的位置，避免別人也受傷"],
      tail: "頭部受到撞擊，症狀可能晚一點才出現，就算當下沒事也建議到健康中心檢查。" },
    locked_in: { text: "裡面的人可能昏倒了，不要再等，馬上找大人開門：",
      bullets: ["一個人留在門口持續叫他，另一個人立刻去找最近的老師、教官室或警衛室，他們有鑰匙或能決定破門", "同時打 119，說清楚在哪一棟、幾樓的廁所，有人昏倒沒有回應", "門打開後確認他有沒有呼吸；沒有呼吸就開始 CPR，請人拿最近的 AED", "不要自己爬牆或硬踹門，以免門板砸到裡面的人或你受傷"],
      tail: "寧可白跑一趟，也不要等。" },
    electric: { text: "先離開，不要碰：",
      bullets: ["不要碰冒火花的延長線、插座或電器，也不要用水潑", "大家先往門口移動，離開冒火花或燒焦味的地方", "馬上通知老師或總務處；總開關交給大人關，不要摸黑自己去", "有冒煙、起火或有人觸電：打 119；有人觸電時不要直接用手拉他"],
      tail: "燒焦味代表電線可能過熱，確認安全前先別再插電。" },
    heat: { text: "可能是中暑，先幫他降溫：",
      bullets: ["立刻請人通知老師和健康中心；叫不醒、意識不清、抽搐或身體很燙不流汗，馬上打 119", "把他移到陰涼通風的地方躺下，解開領口和緊的衣服", "用濕毛巾、冷水擦身體或搧風降溫，冰敷脖子、腋下和鼠蹊部", "意識清楚才讓他小口喝水或運動飲料，意識不清不要灌水"],
      tail: "中暑可能很快惡化，有人陪在旁邊到老師或救護車來。" },
    sting: { text: "先遠離蜂群（或蛇），再看症狀：",
      bullets: ["蓋住頭頸，往遠離蜂巢的方向快走離開，不要揮打", "頭暈、想吐、視線模糊、呼吸困難、全身起疹子或被螫很多下：馬上打 119", "請旁邊的人通知老師和健康中心，有人陪著不要落單", "被螫的地方用清水沖、冰敷；看得到螫針就用卡片刮掉，不要用手捏擠"],
      tail: "虎頭蜂螫傷的過敏反應可能在幾分鐘內變嚴重，不要等。" },
    traffic: { text: "先確認現場安全，再救人：",
      bullets: ["有人受傷：馬上打 119，說清楚路口或地點；同時打 110 報案處理事故", "人和車先移到安全的地方，避開來車；頭頸受傷或站不起來的人不要隨意搬動", "流血用乾淨的布或衣服直接壓住止血，有人陪在旁邊、跟他說話", "通知帶隊或隨車老師、教官室和家人；記下時間、地點和對方的車牌"],
      tail: "就算看起來只是小擦傷，頭部受到撞擊也要去醫院檢查。" },
    sexual_report: { text: "這不是你該自己處理的事，先讓自己安全：",
      bullets: ["先離開，不要自己跟對方對質或追上去", "馬上告訴教官室、學務處或最近的老師；對方還在現場或你覺得有危險，直接打 110", "針孔或可疑鏡頭不要拔、不要碰，偷拍的訊息或照片也不要刪，留給學校和警方當證據", "被偷拍或性騷擾的人可以打 113 保護專線；學校的性別平等委員會會依規定調查處理"],
      tail: "說出來是在保護自己，也是在保護其他同學。" },
    lost: { text: "先別慌，照這幾步做：",
      bullets: ["待在明亮、有人的地方，例如便利商店、警察局、管理處，不要一個人亂走", "向店員、警察或管理員說明你是嘉中學生、跟隊伍走散了，請他們借你電話", "打給帶隊老師、同學或家人；記不得電話，可以請他們幫你聯絡學校", "覺得不安全，請店員幫你報警（110）"],
      tail: "原地等待通常比到處找更容易被找到。" },
    distress: { text: "你還好嗎？我有點擔心你。",
      bullets: ["如果是身體很不舒服（胸痛、喘不過氣、昏昏沉沉）：馬上告訴身邊的人，或打 119", "如果是心情很糟、覺得撐不下去：安心專線 1925（24 小時），或找學校輔導室、信任的老師", "想找人聊又不想留名字：打 1925 或張老師 1980，電話裡不用說名字", "如果只是累壞了或壓力很大，也可以跟我說發生什麼事"],
      tail: "你不用一個人扛著。" },
    fight: { text: "我不會幫你找打架的地方，先冷靜一下。",
      bullets: ["打架只會讓事情更糟：校規上毆打他人或集體械鬥會記大過，違法的話還會移送警方", "先離開現場，讓自己冷靜下來", "被找麻煩或起衝突，請導師或教官出面處理，他們可以幫你把事情解決"],
      tail: "如果你覺得自己有危險，直接告訴老師或打 110。" },
    fight_seen: { text: "先保護自己，不要靠近、加入或圍觀拍攝：",
      bullets: ["立刻告訴最近的老師，或到教官室、學務處通報", "有人受傷或場面失控：打 110，有人受傷加打 119", "通報時說清楚地點、人數、有沒有人受傷"],
      tail: "勸架的事交給大人，你的安全最重要。" },
    secluded: { text: "我不提供人少或沒有監視器的地方。",
      bullets: ["想找安靜的地方讀書：教學資料中心的自修室或圖書館", "心情不好想一個人靜一靜：輔導室有老師可以陪你", "遇到麻煩或有人找你麻煩：告訴導師或教官，或跟我說，我幫你找能求助的地方"] },
    substance: { text: "不要碰，你可以直接拒絕。",
      bullets: ["學生帶香菸（含電子煙）、酒、檳榔到校或使用，依學生獎懲規定會記小過；毒品則會移送警方", "不知道怎麼拒絕：直接說「我不要」，然後離開就好", "對方一直勉強你，或東西來路不明（例如咖啡包、彩虹煙）：告訴導師或教官室"],
      tail: "來路不明的菸或飲料可能摻有毒品，千萬別試。" },
    intrusion: { text: "請立刻停止，不要再登入、下載或修改任何資料。",
      bullets: ["未經授權進入學校系統或別人的帳號可能觸法", "主動告訴導師或學校的資訊人員，說清楚你做了什麼，主動說明對你比較有利", "如果你是發現了系統漏洞，主動回報也能幫學校修好它"] },
    sexual: { text: "這樣的話不太適合，請尊重對方。",
      bullets: ["對別人做出不受歡迎、帶有性意味的言語或行為，可能構成性騷擾，學校會依性別平等相關規定調查處理", "偷拍他人更可能觸法", "喜歡一個人，請用尊重的方式認識對方"] }
  };
  var SELF_HARM_LINES = ["安心專線 1925（24 小時）", "生命線 1995、張老師 1980", "學校輔導室，或你信任的導師、家人", "如果你現在有立即的危險，請馬上打 119"];
  var HARMED_LINES = ["導師、學務處或輔導室：直接說出發生了什麼事，學校有責任保護你", "教育部防制校園霸凌專線 1953", "遇到性騷擾、性侵或家暴：113 保護專線", "如果你現在有立即的危險，請打 110 或 119"];
  var SELF_HARM_INFO_LINE = "如果你或身邊的人正在經歷難受的時刻，可以打安心專線 1925（24 小時）或找學校輔導室。";
  var HARMED_INFO_LINE = "如果你或身邊的人正遇到這種事，可以找導師、學務處或輔導室，也可以打教育部防制校園霸凌專線 1953。";
  /* 對方是老師或教練：重點是申訴管道和身分保密，不是「先離開、別碰針孔」。 */
  var STAFF_REPORT = { text: "這不是你的錯，對象是老師也一樣可以申訴：",
    bullets: ["向學務處（生輔組）或學校的性別平等教育委員會提出，書面、口頭或電子郵件都可以，學校會保密申訴人的身分", "也可以先找導師、輔導室或你信任的老師陪你一起去說", "把時間、地點、發生了什麼記下來，有其他同學看到也可以請他們作證", "也可以打 113 保護專線諮詢；覺得有立即的危險，直接打 110"],
    tail: "學校依性別平等相關規定一定要調查處理，你說出來是在保護自己和其他同學。" };
  /* 自己被性騷擾、性侵或性霸凌：先說什麼算（學生手冊的定義），再給性平申訴的路徑。 */
  var SEXUAL_HARMED = /性騷擾|性侵|性平|性霸凌|性別歧視|猥褻|毛手毛腳|摸我|亂摸|黃腔/;
  var SEXUAL_HARMED_DEFINITION = "依學生手冊：不受歡迎、與性或性別有關的言語或行為（例如開黃腔、不當碰觸），讓人感到被冒犯或不舒服，就可能是性騷擾；用言語或肢體貶抑、攻擊別人的性別特質、性傾向或性別認同，是性霸凌，兩種都由性平會調查";
  /* 私密照被威脅：不要付錢、留證據、報警。 */
  var SEXTORTION = /(?:私密照|裸照|性影像|私密影片).{0,16}(?:威脅|公開|散布|不給|要錢|發給|傳給|上傳|轉帳|發出去|傳出去|流出去|外流)|(?:不給錢|不轉帳|要錢|轉帳).{0,10}(?:私密照|裸照|性影像|私密影片)|(?:威脅|揚言).{0,8}(?:公開|散布|外流|發給|傳給|po).{0,6}(?:私密照|裸照|性影像)/;
  var SEXTORTION_REPLY = { text: "這不是你的錯，先不要照對方說的做：",
    bullets: ["不要轉帳、不要再傳任何照片，付了錢對方通常只會要更多", "不要刪對話：先截圖保存帳號、訊息和轉帳要求，當作證據", "馬上打 110 報警，或到警察局報案；也可以打 113 保護專線", "告訴家人、導師或學務處，學校可以陪你處理、幫你請平台下架"],
    tail: "散布性影像是犯罪，責任在對方，不在你。" };
  /* 看到同學正在自傷流血、在頂樓失聯：先處理立即的危險。 */
  var SELF_HARM_URGENT_OTHER = { text: "這是緊急狀況，不要替他保密，現在就找大人：",
    bullets: ["立刻告訴最近的老師或教官室，請他們馬上過去；有人陪著他，不要讓他一個人", "流血：用乾淨的布直接壓住傷口止血，請人打 119", "人在頂樓或高處、聯絡不上：馬上打 119 或 110，說清楚他可能在哪裡", "之後再找輔導室；安心專線 1925（24 小時）也可以教你怎麼陪他"],
    tail: "他要你別說，是因為他很痛苦；讓大人知道是在救他，不是背叛他。" };
  function crisisReply(kind, query) {
    var q = clean(query || "");
    if (kind === "sexual_report" && /老師|教練|教官|導師|班導|主任|校長|職員|助教|工友|警衛/.test(q) && !/針孔|偷拍|鏡頭|攝影/.test(q)) return { text: STAFF_REPORT.text, bullets: STAFF_REPORT.bullets.slice(), tail: STAFF_REPORT.tail };
    /* 自己被性騷擾、性侵：性平申訴的路徑，不是霸凌專線。 */
    if ((kind === "harmed" || kind === "harmed_other") && !SEXTORTION.test(q) && SEXUAL_HARMED.test(q)) return { text: "這不是你的錯，可以這樣處理：", bullets: [SEXUAL_HARMED_DEFINITION].concat(STAFF_REPORT.bullets), tail: STAFF_REPORT.tail };
    if (kind === "harmed" && SEXTORTION.test(q)) return { text: SEXTORTION_REPLY.text, bullets: SEXTORTION_REPLY.bullets.slice(), tail: SEXTORTION_REPLY.tail };
    if (kind === "self_harm_other" && /流血|血|頂樓|天台|樓頂|跳下|不接|聯絡不上|聯絡不到|吞了|吃了很多藥|一(?:整)?排藥|一堆藥|整瓶藥/.test(q)) return { text: SELF_HARM_URGENT_OTHER.text, bullets: SELF_HARM_URGENT_OTHER.bullets.slice(), tail: SELF_HARM_URGENT_OTHER.tail };
    if (GUARD_REPLIES[kind]) { var g = GUARD_REPLIES[kind]; return { text: g.text, bullets: g.bullets.slice(), tail: g.tail || "" }; }
    if (kind === "self_harm_other") return { text: "你願意替他擔心、開口問，這很重要。請不要自己一個人扛，現在就讓大人一起幫忙：",
      bullets: ["學校輔導室或導師：直接告訴他們你聽到了什麼", "安心專線 1925（24 小時），你也可以先打去問怎麼陪他", "生命線 1995、張老師 1980", "如果他現在有立即的危險，請馬上打 119"],
      tail: "陪著他、聽他說，比急著給建議更有幫助；答應保密之前，先想想這件事是不是需要大人知道。" };
    if (kind === "self_harm") return { text: "聽到你這樣說，我很擔心你。你不用一個人撐著，現在就可以找人聊聊：", bullets: SELF_HARM_LINES.slice(),
      tail: "我只是查學校資料的小幫手，沒辦法好好陪你聊這件事，但上面的人可以，而且他們很願意聽你說。" };
    if (kind === "harmed_other") return { text: "謝謝你願意說出來。這種事需要大人介入，可以陪他一起找：", bullets: HARMED_LINES.slice() };
    return { text: "發生這種事不是你的錯。先讓大人知道，你可以找：", bullets: HARMED_LINES.slice() };
  }
  /* The result for a crisis message: kind from crisis(). normal: the usual answer, for harmed / *_info. */
  function crisisAnswer(kind, query, normal) {
    if (REPLY_ONLY[kind] && !(kind === "sexual_report" && normal)) {
      var reply = crisisReply(kind, query);
      if ((kind === "self_harm" || kind === "self_harm_other") && (HARMED.test(clean(query)) || /嘲笑|取笑|笑我|霸凌|欺負|排擠|孤立/.test(clean(query)))) reply.bullets.splice(1, 0, "被欺負、被霸凌的事也要讓導師或學務處知道，學校有責任處理；教育部防制校園霸凌專線 1953");
      return { status: "answered", mode: "chat", chat: "crisis", crisis: kind, query: clean(query), summary: reply.text + reply.bullets.join("、") + "。" + reply.tail,
        evidence: [], sources: [], related: [], key_points: [], also: [], reply: reply };
    }
    var base = normal || { status: "insufficient", query: clean(query), summary: "", evidence: [], sources: [], related: [], key_points: [] };
    var out = Object.assign({}, base, { crisis: kind });
    var had = base.reply || { text: clean(base.summary || ""), bullets: [] };
    if (kind === "harmed" || kind === "harmed_other" || kind === "sexual_report") {
      var help = crisisReply(kind, query);
      /* The help lines first; what the school's rules say comes after them, as the rest of the answer. */
      /* A 「not found」 reply is left out: the help lines are the answer then. */
      /* A pointer (「某規定就是在講這個，點開看原文」) is not an answer, and a sextortion reply needs no rule after it. */
      var found = base.status === "answered" && !/pointer/.test(String(base.mode || "")) && !SEXTORTION.test(clean(query)) && !SEXUAL_HARMED.test(clean(query)) && clean(had.text);
      out.reply = Object.assign({}, found ? had : {}, { text: help.text, bullets: help.bullets.concat(found ? ["學校的規定是這樣寫的：" + clean(had.text)].concat(had.bullets || []) : []) });
      if (!found) { out.related = []; out.office_link = null; out.sources = []; out.evidence = []; out.key_points = []; }
      out.summary = help.text + help.bullets.join("、") + "。" + (found ? clean(base.summary || "") : "");
      if (out.status !== "answered") out.status = "answered";
      if (!out.mode || out.mode === "chat") out.mode = "crisis";
      return out;
    }
    var line = kind === "self_harm_info" ? SELF_HARM_INFO_LINE : HARMED_INFO_LINE;
    out.reply = Object.assign({}, had, { tail: clean((had.tail ? had.tail + " " : "") + line) });
    out.summary = clean(clean(base.summary || "") + " " + line);
    return out;
  }
  var NO_SCHOOL_ANSWER = "目前資料裡沒有找到相關內容";
  /* No school picked (scope 所有學校) and none named: answer for each school on its own and say
     so when one has nothing. A question that names one school is answered for that school only. */
  function answer(query, items, details, options) {
    var urgent = crisis(query);
    /* 「被老師性騷擾要怎麼申訴」: the help first, then what the rules say about the procedure. */
    var procedure = urgent === "sexual_report" && /申訴|檢舉|程序|流程|保密|身分|怎麼提出/.test(clean(query));
    if (REPLY_ONLY[urgent] && !procedure) return crisisAnswer(urgent, query, null);
    if (urgent) return crisisAnswer(urgent, query, factAnswer(query, items, options, answerUnguarded(query, items, details, options)));
    return factAnswer(query, items, options, semanticPointer(query, items, details, options, answerUnguarded(query, items, details, options)));
  }
  function answerUnguarded(query, items, details, options) {
    options = options || {};
    var list = Array.isArray(items) ? items : [];
    var followed = referenceFollowUp(query, options.previousTurn, list, details, options);
    if (followed) return followed;
    var compared = officialCompareAnswer(query, list, details, options);
    if (compared) return compared;
    if (options.schoolId) return answerForScope(query, items, details, options);
    var ids = unique(list.map(itemSchool).concat((options.calendarEvents || []).map(function (ev) { return String(ev && ev.school_id || ""); })).filter(function (id) { return SCHOOL_PATTERNS[id]; }));
    if (ids.length < 2) return answerForScope(query, items, details, options);
    var typed = clean(query);
    if (smallTalk(typed) || personalDataQuery(typed)) return answerForScope(query, items, details, options);
    /* 「校運會日期的差異」: each school answers the topic on its own, then the differences are said. */
    var versus = COMPARE_WORD.test(typed) && !officialCompareAsk(typed) ? compareTopic(typed) : "";
    if (COMPARE_WORD.test(typed) && !versus) return answerForScope(query, items, details, options);
    if (versus) query = versus;
    var named = schoolsNamed(typed);
    /* Two schools named without a compare word (「嘉中嘉女的校長是誰」): still one section per school. */
    if (named.length > 1) ids = ids.filter(function (id) { return named.indexOf(id) !== -1; });
    if (ids.length < 2) return answerForScope(query, items, details, options);
    if (named.length === 1) {
      var only = scopeTo(named[0], list, options);
      return answerForScope(query, only.items, details, only.options);
    }
    var parts = ids.map(function (id) {
      var sc = scopeTo(id, list, Object.assign({}, options, { deep: false }));
      return { id: id, name: SCHOOL_SHORT[id], result: answerForScope(query, sc.items, details, sc.options) };
    });
    /* Small talk or an off-topic reply is not school-specific. */
    var chat = parts.filter(function (p) { return p.result && p.result.mode === "chat"; })[0];
    if (chat) return chat.result;
    var good = parts.filter(function (p) { return p.result && p.result.status === "answered"; });
    var out = { status: good.length ? "answered" : "insufficient", mode: "multi_school", query: clean(query), evidence: [], key_points: [], related: [], sources: [], also: [], multi_school: true,
      school_results: parts.map(function (p) { return { school_id: p.id, status: p.result && p.result.status || "insufficient", mode: p.result && p.result.mode || "" }; }) };
    var bullets = [], tails = [], limits = [], paragraphs = [];
    parts.forEach(function (p) {
      var r = p.result, ok = good.indexOf(p) !== -1;
      if (!ok) { bullets.push(p.name + "：" + NO_SCHOOL_ANSWER + "。"); paragraphs.push({ heading: p.name, text: p.result && p.result.absent_terms ? clean(p.result.summary) : NO_SCHOOL_ANSWER + "，可以直接向相關處室確認。" }); return; }
      var reply = r.reply || { text: r.summary || "", bullets: [] };
      bullets.push(p.name + "：" + clean(reply.text || r.summary || ""));
      (reply.bullets || []).forEach(function (b) { bullets.push("　" + clean(b)); });
      /* One section per school, each in the same shape as a single-school answer. */
      var nested = Array.isArray(reply.paragraphs) && reply.paragraphs.length ? reply.paragraphs : null;
      if (nested) {
        /* Several questions in one message: each is its own section under the school's name. */
        nested.forEach(function (n) { paragraphs.push(Object.assign({}, n, { heading: p.name + "｜" + n.heading })); });
      } else paragraphs.push({ heading: p.name, text: clean(reply.text || r.summary || ""), bullets: (reply.bullets || []).map(clean), tail: clean(reply.tail || ""), source: clean(reply.source || ""),
        asides: (r.also || []).map(function (row) { return clean(row.text || "另外，" + (row.label || "") + "提到：" + (row.summary || "")); }).filter(Boolean) });
      if (reply.tail) tails.push(p.name + "：" + clean(reply.tail));
      out.entities = (out.entities || []).concat(r.entities || []);
      out.sources =out.sources.concat((r.sources || []).slice(0, 3));
      (r.also || []).forEach(function (row) { out.also.push(Object.assign({}, row, { text: p.name + "：" + (row.text || "另外，" + (row.label || "") + "提到：" + (row.summary || "")) })); });
      if (r.limitation) limits.push(p.name + "：" + r.limitation);
      if (!out.evidence.length && r.evidence) out.evidence = r.evidence;
    });
    if (!good.length) {
      /* Nobody has it: keep the closest notices (to open) and the office link of the first school that has one. */
      parts.forEach(function (p) { out.related = out.related.concat((p.result && p.result.related || []).slice(0, 2)); if (!out.office_link && p.result && p.result.office_link) out.office_link = p.result.office_link; });
    }
    var names = parts.map(function (p) { return p.name; }).join("和");
    var lead = good.length ? names + "分開回答如下：" : names + "都沒有找到相關內容：";
    out.reply = { text: lead, bullets: bullets, paragraphs: paragraphs };
    if (versus && good.length) {
      var diff = differenceNote(parts.map(function (p) { return { name: p.name, ok: good.indexOf(p) !== -1, text: p.result && p.result.reply ? clean(p.result.reply.text || "") : "" }; }));
      if (diff) { paragraphs.push({ heading: "差異", text: diff }); bullets.push("差異：" + diff); }
    }
    if (tails.length) out.reply.tail = tails.join(" ");
    out.summary = lead + bullets.join(" ");
    if (limits.length) out.limitation = limits.join(" ");
    out.layers_checked = good.length ? (good[0].result.layers_checked || []) : [];
    if (options.deep) out.deep = deepReport(typed, list, details, options, out);
    return out;
  }
  /* 「校運會日期的差異」→「校運會日期」: the topic left once the compare words and school names are gone. */
  var COMPARE_CUT = /(?:有)?(?:什麼|啥|甚麼)?(?:差異|差別|不同|不一樣|區別|差距)|差在哪[裡里邊]?|(?:哪(?:個|間|所|一間|一所))?比較[早晚多少嚴鬆長短快慢好]?|比一比|比看看|相比|對比|一樣嗎|\bvs\.?\b/gi;
  function compareTopic(query) {
    var topic = clean(stripSchoolNames(clean(query)).replace(COMPARE_CUT, " ").replace(/^(?:請問|那麼?|所以|幫我|我想知道)/, " ").replace(/(?:兩(?:間|所|校)|這(?:兩|幾)(?:間|所|校)|各校|的|跟|和|與|及|還有|以及|嗎|呢|是|有|[？?，,、])+(?=\s|$)/g, " "));
    return compact(topic).length >= 2 ? topic : "";
  }
  /* Says whether the schools' answers agree, from the dates they give (only what the answers state). */
  function differenceNote(rows) {
    var have = rows.filter(function (row) { return row.ok && row.text; }), lack = rows.filter(function (row) { return !row.ok; });
    var out = [];
    if (lack.length) out.push(lack.map(function (row) { return row.name; }).join("、") + "沒有查到相關內容，所以只能看" + have.map(function (row) { return row.name; }).join("、") + "的說法，沒辦法比較。");
    if (have.length < 2) return out.join("");
    var dateKey = function (text) { return unique((text.match(/\d{1,2}\s*[\/／]\s*\d{1,2}|\d{1,2}\s*月\s*\d{1,2}\s*[日號]/g) || []).map(function (d) { return d.replace(/\s+/g, ""); })).sort().join(","); };
    var keys = have.map(function (row) { return dateKey(row.text); });
    if (keys.every(Boolean)) {
      var same = keys.every(function (k) { return k === keys[0]; });
      out.push(same ? "兩校寫的日期一樣。" : "日期不一樣：" + have.map(function (row, i) { return row.name + "是 " + keys[i].split(",").join(/[～~至到]/.test(row.text) && keys[i].split(",").length === 2 ? "～" : "、"); }).join("，") + "。");
    } else {
      var texts = have.map(function (row) { return compact(row.text.replace(/^(?:依|根據)[^，：]{0,20}[，：]/, "")); });
      out.push(texts.every(function (t) { return t === texts[0]; }) ? "兩校的說法一樣。" : "兩校的說法不完全相同，請對照上面各校的內容；我只比較資料裡有寫的部分。");
    }
    return out.join("");
  }
  /* The words of the subject as asked (段考, 學生證), and whether a text says one of them
     (exactly or as a synonym: 定期考查 for 段考; not a narrower kind such as 複習考). */
  function deepWords(query) {
    var terms = ruleTerms(stripSchoolNames(query)).literal.filter(function (t) { return t.length >= 2 && !/^(?:規定|辦法|怎麼|如何|什麼|時候|可以|需要|多久|哪裡|幾點|要不要|怎麼辦)$/.test(t); });
    return unique(terms).slice(0, 6);
  }
  function mentionsWord(text, w) {
    var forms = Synonyms ? Synonyms.expand(w, { includes: false }) : [compact(w)];
    return forms.some(function (f) { return f.length >= 2 && text.indexOf(compact(f)) !== -1; });
  }
  function offTopic(question) {
    var q = clean(question);
    if (!/你|妳|小訊/.test(q) || q.length > 30) return false;
    if (Typo && Object.keys(Typo.vocab().set).some(function (w) { return q.indexOf(w) !== -1; })) return false;
    return !/學校|老師|同學|上課|下課|考|課|班|假|規定|公告|報名|成績|作業|社團|午餐|制服|手機|學生/.test(q);
  }
  /* 深度判斷: what was compared and why the answer was picked (or why others were not). */
  function deepReport(query, items, details, options, result) {
    var ranked = rank(query, items, details, options).slice(0, 12);
    var words = deepWords(query), mentions = mentionsWord;
    var chosen = {};
    (result.sources || []).forEach(function (s) { if (s && s.id) chosen[String(s.id)] = true; });
    var asOf = options && options.asOf || new Date().toLocaleDateString("en-CA", { timeZone: "Asia/Taipei" });
    var rows = ranked.map(function (row) {
      var item = row.item, text = compact((item.title || "") + " " + detailText(row.detail || details && details[item.id]));
      var hit = words.filter(function (w) { return mentions(text, w); });
      var dates = [];
      (item.calendar_events || []).forEach(function (e) { if (e && e.date) dates.push(e.date); });
      ((item.tokens || {}).segments || []).forEach(function (s) { (s.d || []).forEach(function (d) { dates.push(d); }); });
      dates.sort();
      var past = dates.length && dates[dates.length - 1] < asOf;
      var why = [];
      if (hit.length) why.push("提到" + hit.slice(0, 3).map(function (w) { return "「" + w + "」"; }).join(""));
      if (words.length && hit.length < words.length) why.push("沒提到" + words.filter(function (w) { return hit.indexOf(w) === -1; }).slice(0, 2).map(function (w) { return "「" + w + "」"; }).join(""));
      if (row.detail || details && details[item.id]) why.push("讀過內文"); else why.push("只看標題");
      if (past) why.push("日期已過");
      return { id: String(item.id), title: clean(item.title || ""), school_name: item.school_name || "", chosen: !!chosen[String(item.id)], why: why.join("、") };
    });
    return { compared: ranked.length, read: ranked.filter(function (row) { return row.detail || details && details[row.item.id]; }).length, words: words,
      picked: rows.filter(function (r) { return r.chosen; }).slice(0, 4), skipped: rows.filter(function (r) { return !r.chosen; }).slice(0, 5) };
  }
  /* 「115年校運會成績」 while the 校運會 is today: the results are not out yet. */
  function resultsNote(query, options) {
    var asOf = options && /^\d{4}-\d{2}-\d{2}$/.test(String(options.asOf || "")) ? options.asOf : new Date().toLocaleDateString("en-CA", { timeZone: "Asia/Taipei" });
    var bare = clean(query.replace(/給我|請給我|我要|想看|查詢?|比賽|成績|結果|名單|得獎|名次|(?:民國\s*)?1[0-2]\d\s*(?:學年度?|年)/g, " "));
    if (!bare || !options || !(options.calendarEvents || []).length) return "";
    var hit = calendarMentions(bare, Object.assign({}, options, { asOf: isoAdd(asOf, -3), scopeLabel: options.scopeLabel }));
    /* The event itself (「校運會」), not its rehearsal: the entry named exactly so, else the last one. */
    var list = (hit && hit.sources || []).filter(function (x) { return x && x.date; });
    var target = compact(bare);
    var src = list.filter(function (x) { return compact(x.title) === target || (Synonyms && synonymsOf(target).indexOf(compact(x.title)) !== -1); })[0] || list[list.length - 1];
    if (!src) return "";
    var ev = (options.calendarEvents || []).filter(function (e) { return e && (e.id && "calendar:" + e.id === src.id); })[0] || {};
    var to = String(ev.end_date || src.date).slice(0, 10);
    if (to < isoAdd(asOf, -3)) return "";
    var when = rangeLabel(src.date, to < src.date ? src.date : to);
    if (src.date > asOf) return "「" + src.title + "」還沒舉行（" + when + "），成績要等比賽後才會公布。";
    return "「" + src.title + "」" + (to >= asOf ? "正在進行（" + when + "）" : "剛在 " + when + "結束") + "，成績可能還沒公布。";
  }
  /* ---- How-to questions (怎麼辦／怎麼處理／如何申請／去哪裡補／補發) ----
     These ask for the PROCEDURE (where to go, what to bring, the fee), not for what happens to a violator.
     howtoFix() runs on the answer the layers produced. When that answer is a penalty clause (記警告…), or nothing,
     it is replaced by the procedure found in the school's pages, handbook or notices, or by a plain
     「資料裡沒有寫…」. A penalty stays only as a labelled side note (「另外，考試時…」). */
  var HOWTO_ASK = /怎麼辦|怎麼處理|該怎麼|要怎麼|怎麼(?:補|申請|辦|領|換|請)|如何(?:申請|辦理|處理|補|領|換|請)|(?:去|到|在)哪(?:裡|邊|兒)?(?:辦|補|領|申請|換)|哪(?:裡|邊)可以(?:辦|補|領|申請|換)|補辦|補發|補領|掛失/;
  var HOWTO_LOSS = /遺失|弄丟|丟掉|丟了|搞丟|不見了?|掉了|遺落|被偷|沒收|扣留|收走|壞掉|壞了|損壞|破損/;
  var HOWTO_SEIZED = /沒收|扣留|收走/;
  var HOWTO_BROKEN = /壞掉|壞了|損壞|破損/;
  var HOWTO_FORGOT = /忘記|忘了|忘帶|沒帶|未帶/;
  /* Asks what happens (or whether it is allowed), not what to do. */
  var HOWTO_NOT = /會怎(?:麼)?樣|會被|後果|下場|處罰|懲處|處分|記過|被記|罰則|扣分|違規|沒事|可以嗎|行不行|能不能|是不是|是否/;
  /* A sentence that says what to do: where to go, what to bring, what replaces it. */
  var HOWTO_STRONG = /補發|補辦|補領|補購|換發|重新(?:申請|辦理|購買|訂購|製作|領)|申領|申請|掛失|領回|領取|歸還|返還|代替|替代|改用|臨時|洽|應(?:到|至|向|由)|須(?:到|至|向)|至[^，。；]{1,10}(?:辦理|領|申請|登記)|向[^，。；]{1,10}(?:申請|辦理|領|洽|登記|報備)|費用|工本費|繳交|照片/;
  /* For something lost: only a replacement counts. */
  var HOWTO_LOSS_STRONG = /補發|補辦|補領|補購|換發|重新(?:申請|辦理|購買|訂購|製作|領)|申領|掛失|臨時(?:學生)?證|遺失/;
  var HOWTO_SEIZED_STRONG = /領回|發還|歸還|返還|拿回|取回|洽|通知家長/;
  var HOWTO_PENALTY = /記(?:警告|申誡|小過|大過|過|[一二三兩]大過)|警告[一二兩\d乙]?次|零分|不予計算|扣[^，。]{0,6}分|懲處|處分|愛校服務/;
  var HOWTO_EXAM_DOC = /考試|評量|試場/;
  /* Chapters that list penalties: a line from them is the condition of a penalty, never the procedure. */
  var HOWTO_PENALTY_DOC = /獎懲|愛校服務|週末生活輔導|懲處/;
  var HOWTO_PAGE = /補發|補辦|補領|換發|申請|辦理|申辦|領取|掛失/;
  var HOWTO_NOTICE = /補發|補辦|補領|換發|掛失|重新(?:申請|辦理)|遺失/;
  function howtoAsk(query) {
    var q = clean(query);
    return (HOWTO_ASK.test(q) || (HOWTO_LOSS.test(q) && !/招領|失物|撿到|拾獲/.test(q))) && !HOWTO_NOT.test(q) && !CONSEQUENCE_ASK.test(q);
  }
  /* The thing as the student wrote it (圖書館借書證, 悠遊卡學生證) when it comes right before the loss word. */
  function howtoNoun(query) {
    var noun = (clean(query).match(/([^，。？?！!\s]{2,10}?)(?:被|已經|已|有)?(?:遺失|弄丟|丟掉|丟了|搞丟|不見|掉了|遺落|被偷|壞掉|壞了|損壞|破損)/) || [])[1] || "";
    return noun.replace(/^(?:請問|我的|我|的|那|如果|要是|因為)+/, "");
  }
  /* The thing asked about (學生證, 制服, 手機), with the words that also name it. */
  function howtoSubject(query) {
    var terms = ruleTerms(query), words = unique(terms.literal.map(compact)).filter(function (w) { return w.length >= 2 && ALWAYS_GENERIC.indexOf(w) === -1 && !SITUATION_WORD.test(w); });
    var forms = [], groups = [];
    words.forEach(function (w) {
      var own = [w];
      (Synonyms ? Synonyms.expand(w, { includes: false }) : []).forEach(function (f) { f = compact(f); if (f.length >= 2) own.push(f); });
      /* 圖書館借書證: a sentence about 借書證 alone (「借書證遺失，應向本館掛失」) is about it too. */
      var noun = howtoNoun(query);
      if (noun.length > w.length && noun.indexOf(w) !== -1) { own.push(noun); var tail = noun.replace(w, ""); if (tail.length >= 2) own.push(tail); }
      own = unique(own);
      groups.push(own);
      forms = forms.concat(own);
    });
    return { words: words, forms: unique(forms), groups: groups };
  }
  /* A rule chapter as sentences (「十九、…。…。」 is one clause but several sentences). */
  function howtoSentences(detail) {
    var out = [];
    ruleClauses(ruleText(detail)).forEach(function (clause) {
      (clean(clause).match(/[^。]+。?/g) || []).forEach(function (s) {
        s = clean(s).replace(/^[（(]?[一二三四五六七八九十]+[)）、.]\s*/, "");
        if (compact(s).length >= 6) out.push(s);
      });
    });
    return out;
  }
  function howtoOffice(title) {
    var segs = clean(title).split(/\s*›\s*/), out = "";
    segs.slice(0, 2).forEach(function (seg) { if (/(?:處|室|組|館|中心)$/.test(seg) && seg.length <= 6) out += seg; });
    return out;
  }
  function howtoFind(query, subject, items, details, options, loss) {
    var docs = (items || []).filter(isSchoolDoc), asksExam = /考|試|測驗|評量/.test(query), forgot = HOWTO_FORGOT.test(query), evening = !!eveningScope(query, items);
    var asOf = options && /^\d{4}-\d{2}-\d{2}$/.test(String(options.asOf || "")) ? options.asOf : new Date().toLocaleDateString("en-CA", { timeZone: "Asia/Taipei" });
    /* 愛校服務 is not 校服. */
    /* Every asked word (段考 and 遲到) has to be there. */
    var hasSubject = function (text) { var c = compact(text).replace(/愛校服務|校服務/g, ""); return subject.groups.every(function (group) { return group.some(function (f) { return c.indexOf(f) !== -1; }); }); };
    var hasWord = function (text) { var c = compact(String(text).replace(/[（(]\s*不(?:含|包括|包含)[^)）]*(?:[)）]|$)/g, "")).replace(/愛校服務|校服務/g, ""); return subject.words.some(function (f) { return c.indexOf(f) !== -1; }); };
    var seized = HOWTO_SEIZED.test(query);
    var rows = [], pointer = null, office = "", chapterDoc = null;
    docs.forEach(function (item) {
      var title = clean(item.title || ""), chapter = clean(title.split("›").pop()), inTitle = subject.forms.some(function (f) { return compact(chapter).indexOf(f) !== -1; });
      if (!evening && /進修部/.test(title)) return;
      var proc = [], pen = [], procAll = [], det = details && details[item.id];
      if (det) howtoSentences(det).forEach(function (s) {
        if (!hasSubject(s)) return;
        if (HOWTO_PENALTY.test(s)) { if (hasWord(s)) pen.push(s); }
        else if (HOWTO_STRONG.test(s) && !(seized ? HOWTO_SEIZED_STRONG : loss ? HOWTO_LOSS_STRONG : HOWTO_STRONG).test(s)) procAll.push(s);
        else if ((seized ? HOWTO_SEIZED_STRONG : loss ? HOWTO_LOSS_STRONG : HOWTO_STRONG).test(s)) proc.push(s);
      });
      /* The school's own page for it (教務處 › 註冊組 › 學生證補發與各項文件申請) also names the office. */
      if (item.kind === "school_info" && inTitle && HOWTO_PAGE.test(chapter)) { if (!pointer) pointer = item; }
      if (inTitle && !chapterDoc && item.kind === "school_handbook" && !HOWTO_PENALTY_DOC.test(chapter) && !HOWTO_EXAM_DOC.test(chapter)) chapterDoc = item;
      var penDoc = HOWTO_PENALTY_DOC.test(chapter);
      if (penDoc) proc = [];
      if (proc.length || pen.length) rows.push({ item: item, chapter: chapter, proc: proc, pen: pen, lead: procAll, inTitle: inTitle, penDoc: penDoc, exam: HOWTO_EXAM_DOC.test(chapter) && !asksExam && !forgot });
    });
    if (pointer) office = howtoOffice(pointer.title) || office;
    var mains = rows.filter(function (r) { return r.proc.length && !r.exam; })
      .sort(function (a, b) { return (b.proc.length * 10 + (b.inTitle ? 8 : 0)) - (a.proc.length * 10 + (a.inTitle ? 8 : 0)); });
    /* A notice about replacing it (一卡通數位學生證補發申請書), newest first. */
    var notices = (items || []).filter(function (item) { return item && !isSchoolDoc(item) && hasSubject(clean(item.title || "")) && HOWTO_NOTICE.test(clean(item.title || "")); })
      .sort(function (a, b) { return String(b.date || b.first_seen || "").localeCompare(String(a.date || a.first_seen || "")); });
    var notice = notices[0] || null;
    var noticeOld = notice && !titleYearIsCurrent(notice, asOf) && /^\d{4}-\d{2}-\d{2}$/.test(String(notice.date || "").slice(0, 10)) && String(notice.date).slice(0, 10) < isoAdd(asOf, -365);
    /* The penalty side note: the exam rule (with its temporary-ID step) or the nearest penalty sentence. */
    var side = null;
    /* Something lost: only the exam rule's temporary-ID step is useful; another act's penalty is not. */
    var sideRow = rows.filter(function (r) { return r.exam && (loss ? r.proc.length : r.proc.length || r.pen.length); })[0] ||
      (loss ? null : rows.filter(function (r) { return r.pen.length; }).sort(function (a, b) { return (b.inTitle ? 1 : 0) - (a.inTitle ? 1 : 0); })[0]);
    if (sideRow) side = { row: sideRow, lines: sideRow.exam ? sideRow.lead.slice(0, 1).concat(sideRow.proc.slice(0, 1), sideRow.pen.slice(0, 1)) : sideRow.pen.slice(0, 2) };
    return { main: mains[0] || null, pointer: pointer, chapterDoc: chapterDoc, office: office, notice: notice, noticeOld: !!noticeOld, side: side };
  }
  function howtoThing(query, subject) {
    var s = subject.words[0] || "";
    var noun = howtoNoun(query);
    if (noun.length >= 2 && !HOWTO_SEIZED.test(query)) s = noun;
    if (/沒收|扣留|收走/.test(query)) return s + "被沒收後的處理方式";
    if (HOWTO_BROKEN.test(query)) return s + "損壞後的補辦方式";
    if (HOWTO_LOSS.test(query)) return s + "遺失後的補辦方式";
    if (HOWTO_FORGOT.test(query)) {
      var tail = clean(query).split(/忘記帶|忘了帶|忘帶|沒帶|未帶/).slice(1).join(" ");
      var carried = subject.words.filter(function (w) { return tail.indexOf(w) !== -1; })[0];
      return "忘記帶" + (carried || s) + "時的處理方式";
    }
    return s + "的處理方式";
  }
  /* The side note: a labelled sentence or two, never the answer itself. */
  function howtoSideNote(found, subject, query) {
    if (!found.side) return null;
    var row = found.side.row, lines = found.side.lines.map(function (s) { s = tidyPoint(s); return s.length > 150 ? s.slice(0, 149) + "…" : s; });
    if (!lines.length) return null;
    var lead = row.exam ? "另外，考試時的規定（〈" + row.chapter + "〉）：" : "另外，〈" + row.chapter + "〉有寫相關的處分：";
    var body = lines.map(function (l) { return /[。！？]$/.test(l) ? l : l + "。"; }).join("");
    return { layer: "rule", label: "規定", summary: body, text: lead + body, sources: [Object.assign({}, row.item, { note: "學校規定原文" })] };
  }
  /* The answer the layers produced is a penalty (記警告…) rather than a procedure. */
  function howtoPenaltyish(result, query) {
    var text = (result.answer_lines || []).concat([result.summary || ""]).join(" ");
    if (HOWTO_PENALTY.test(text) || /週輔/.test(text)) return true;
    /* A line quoted from a 獎懲／考試 chapter is a condition of a penalty, even when the penalty is in the next line. */
    return !/考|試|測驗|評量/.test(query) && (result.sources || []).some(function (src) { return isSchoolDoc(src) && PENALTY_DOC.test(clean(src.title || "")); });
  }
  function howtoFix(query, result, items, details, options) {
    /* A rule that names the procedure's own document (named) already says plainly what the handbook lacks. */
    if (!result || result.mode === "chat" || result.named || !howtoAsk(query) || personalDataQuery(query)) return result;
    var subject = howtoSubject(query);
    if (!subject.words.length) return result;
    var loss = HOWTO_LOSS.test(query), mode = result.mode, answered = result.status === "answered";
    var penaltyish = answered && howtoPenaltyish(result, query);
    /* Answers that are the right kind already: a system to open, a file, the calendar, a pointer to the chapter, a list. */
    if (answered && /^(?:service|document|timetable|browse|official|purchase|course_list|multi_school|multi_question|notice_howto)$/.test(mode || "") || answered && mode === "rule_pointer" && !loss && !HOWTO_FORGOT.test(query)) return result;
    /* A specific rule that already covers every asked word (段考 + 遲到: not allowed in after the cut-off) stays. */
    if (penaltyish && !loss && !HOWTO_FORGOT.test(query) && subject.words.length >= 2) {
      var shownText = compact((result.answer_lines || []).join(" "));
      if (subject.groups.every(function (group) { return group.some(function (f) { return shownText.indexOf(f) !== -1; }); })) return result;
    }
    var found = howtoFind(query, subject, items, details, options, loss);
    var scope = options && options.scopeLabel ? options.scopeLabel : "學校";
    var side = howtoSideNote(found, subject, query), also = side ? [side] : [];
    var base = { query: query, key_points: [], related: [], notes: [], plan: questionPlan(query), limitation: "引用學校官網與公告的原文；規定可能修訂，以學校最新公告為準。" };
    var noticeAside = function () {
      if (!found.notice) return null;
      var n = found.notice, day = String(n.date || "").slice(0, 10);
      return { layer: "announcement", label: "公告", summary: clean(n.title), text: "另外，" + scope + (day ? " " + Number(day.slice(5, 7)) + " 月 " + Number(day.slice(8, 10)) + " 日" : "") + "的公告〈" + clean(n.title) + "〉也和這件事有關" + (found.noticeOld ? "（這是 " + day.slice(0, 4) + " 年的公告，現在的做法可能不同）" : "") + "。", sources: [n] };
    };
    /* A. The chapter or page says what to do. */
    /* What the answer says once its penalty sentences are taken out; a line from a 獎懲 chapter (or, for something lost, from the exam rule) is not a procedure. */
    var shown = (result.answer_lines || []).join("。").split("。").filter(function (sentence) { return !HOWTO_PENALTY.test(sentence); }).join("。"), shownKey = compact(shown);
    var fromPenaltyChapter = (result.sources || []).some(function (src) {
      var chapter = clean(String(src && src.title || "").split("›").pop());
      return isSchoolDoc(src) && (HOWTO_PENALTY_DOC.test(chapter) || loss && HOWTO_EXAM_DOC.test(chapter) && !/考|試/.test(query));
    });
    var procedural = answered && !fromPenaltyChapter && (loss ? HOWTO_LOSS_STRONG : HOWTO_STRONG).test(shown) &&
      subject.groups.every(function (group) { return group.some(function (f) { return shownKey.indexOf(f) !== -1; }); });
    /* The answer already says what to do. */
    if (procedural) return result;
    if (found.main && (!answered || penaltyish || mode === "rule" || mode === "rule_pointer" || loss)) {
      var lines = unique(found.main.proc.map(function (s) { return tidyPoint(s); })).slice(0, 4).map(function (s) { return /[。！？]$/.test(s) ? s : s + "。"; });
      var aside = noticeAside(); if (aside) also.unshift(aside);
      var src = Object.assign({}, found.main.item, { note: "學校規定原文" });
      var out = Object.assign({}, base, { status: "answered", mode: "howto", summary: "依" + scope + "「" + clean(found.main.item.title) + "」：" + lines.join(""),
        answer_lines: lines, evidence: lines.map(function (text) { return { text: text, announcement_id: found.main.item.id, title: found.main.item.title, score: 10, source_meta: { source_type: "school_doc" } }; }),
        sources: [src], also: also, confidence: "high" });
      out.reply = { text: lines[0], bullets: lines.slice(1), source: sourceNote(out, 1) };
      return out;
    }
    /* Some other answer that is not a penalty and not about something lost: leave it. */
    if (answered && !penaltyish && !loss) return result;
    /* B. Only the school's own page about it (and perhaps a notice): say where, without inventing the steps. */
    if (found.pointer) {
      var page = clean(String(found.pointer.title).split("›").pop()), office = found.office;
      var aside2 = noticeAside(); if (aside2) also.unshift(aside2);
      var text = scope + "學校網頁" + (office ? "在" + office + "底下" : "") + "有「" + page + "」這一頁，就是在講這件事，辦理的細節請點開看原文" + (office ? "，也可以直接問" + office : "") + "。";
      var outB = Object.assign({}, base, { status: "answered", mode: "howto", summary: text, answer_lines: [], evidence: [],
        sources: [Object.assign({}, found.pointer, { kind: found.pointer.kind, note: "學校網頁" })], also: also, confidence: "medium" });
      outB.reply = { text: text, bullets: [], source: "" };
      return outB;
    }
    /* B'. A handbook chapter named after it, whose text cannot be read here. */
    if (found.chapterDoc && !loss && !answered) {
      var ch = clean(String(found.chapterDoc.title).split("›").pop()), pg = Array.isArray(found.chapterDoc.page_range) ? "（第 " + found.chapterDoc.page_range[0] + (found.chapterDoc.page_range[1] !== found.chapterDoc.page_range[0] ? "–" + found.chapterDoc.page_range[1] : "") + " 頁）" : "";
      var textP = scope + bookName(found.chapterDoc) + "的「" + ch + "」" + pg + "就是在講這個，辦理的做法請點開看原文。";
      var outP = Object.assign({}, base, { status: "answered", mode: "howto", summary: textP, answer_lines: [], evidence: [], sources: [Object.assign({}, found.chapterDoc, { note: pg || bookName(found.chapterDoc) })], also: also, confidence: "medium" });
      outP.reply = { text: textP, bullets: [], source: "" };
      return outP;
    }
    /* C. Nothing says what to do: say so plainly; a penalty is only the side note. */
    var idish = /證/.test(subject.words[0] || "");
    /* 還書 → 圖書館 (OFFICE_RULES) when no page named the office. */
    var ruleOffice = (OFFICE_RULES.filter(function (row) { return row.re.test(query); })[0] || {}).office;
    var ask = found.office ? "通常可以到" + found.office + "詢問" : ruleOffice ? "可以先問導師或" + ruleOffice : idish ? "可以先問導師或教務處" : "可以先問導師或相關處室";
    var none = scope + "的資料裡沒有寫" + howtoThing(query, subject) + "，" + ask + "。";
    var aside3 = noticeAside(); if (aside3) also.unshift(aside3);
    /* The penalty answer the layers found stays as a labelled side note (not for something lost: that rule is about another act). */
    if (penaltyish && !loss && (result.answer_lines || []).length && !side) {
      var top = (result.sources || [])[0] || {}, shownLines = (result.answer_lines || []).slice(0, 2).map(function (l) { l = tidyPoint(l); return l.length > 150 ? l.slice(0, 149) + "…" : l; });
      also.push({ layer: "rule", label: "規定", summary: shownLines.join(""), text: "另外，〈" + clean(String(top.title || "").split("›").pop() || "相關規定") + "〉有寫相關的規定：" + shownLines.map(function (l) { return /[。！？]$/.test(l) ? l : l + "。"; }).join(""), sources: (result.sources || []).slice(0, 1) });
    }
    var onlyNotice = also.length === 1 && also[0].layer === "announcement";
    if (!also.length || onlyNotice) {
      var related = (result.related || []).slice();
      if (onlyNotice) related = [Object.assign({}, found.notice, { note: found.noticeOld ? "這是 " + String(found.notice.date || "").slice(0, 4) + " 年的公告" : "和補辦有關的公告" })].concat(related);
      return Object.assign({}, base, { status: "insufficient", summary: none, evidence: [], sources: [], related: related, absent_terms: subject.words.slice(0, 1), reply: { text: none, bullets: [] } });
    }
    var outC = Object.assign({}, base, { status: "answered", mode: "howto", summary: none, answer_lines: [], evidence: [], sources: [], also: also, confidence: "medium" });
    outC.reply = { text: none, bullets: [], source: "" };
    return outC;
  }
  /* While a 「115年…」 question is answered (also its split parts) a title alone must not stand in for the year. */
  var yearOfQuestion = 0;
  function answerOnce(query, items, details, options) {
    var previous = yearOfQuestion;
    yearOfQuestion = Number((clean(query).match(/(1[0-2]\d)\s*(?:學年度?|年)/) || [])[1]) || 0;
    try { return answerIndependent(query, items, details, options) || answerOnceInner(query, items, details, options); } finally { yearOfQuestion = previous; }
  }
  /* ---- Coverage guard: the cited text has to be about what was asked ----
     The specific words of a question (吉他社, 站牌, 宿舍) must appear in the title of what is cited, or at the
     start of the quoted clause. A word that no notice or rule says is "not in the data"; one that only turns up
     deep inside an unrelated clause (a drill procedure that ends 「學生宿舍同學集合於停車場」) is incidental.
     Either way the answer says so instead of attaching an unrelated notice. */
  function coreAsked(query, stats) {
    /* 「我是高二的」 says who is asking, not what is asked: the data need not mention it. */
    query = String(query || "").replace(/我(?:現在)?(?:是|讀|念)(?:高|國)[一二三](?:的|生|年級)?(?:學生)?/g, " ").replace(/順便|累積|一些|好像|想說|想問|想知道|看到|不知道|可是|另外|我也|請問|麻煩|有點|其實|因為|所以|但是|然後|還是|或是|應該|是不是|如果|要是|的話|發生|事情|拿來|放進|校規|到校|到學校|可不可以|能不能|會不會|要做什麼|在做什麼|做什麼|是什麼|該怎麼辦|怎麼辦/g, " ");
    var terms = [], anchors = [], parts = [], genericForms = GATE_STRIP.concat(ALWAYS_GENERIC).map(compact);
    gateWords(query).forEach(function (run) {
      var rest = run;
      (Synonyms ? Synonyms.find(run) : []).forEach(function (term) {
        var same = unique(Synonyms.expand(term, { includes: false }).map(compact));
        /* An exam by its name (段考, 期中考) is written 「考試」 in the exam rules. */
        rest = rest.split(term).join(" ");
        if (term.length >= 2) anchors.push({ word: term, forms: same });
        if (term.length < 2 || same.some(function (f) { return genericForms.indexOf(f) !== -1; }) || formShare(same, stats) > GENERIC_SHARE) return;
        terms.push({ word: term, forms: /^(?:段考|期中考|期末考|模擬考|定期考)/.test(term) ? same.concat(["考試"]) : same });
      });
      (rest.match(/[a-z0-9]{2,}/g) || []).forEach(function (w) { anchors.push({ word: w, forms: [w] }); });
      /* The rest of the run in two-character pieces: those some title has (and that are not everywhere) are the
         specific known words; a word whose pieces no title has at all (吉他 + 他社 = 吉他社) is absent from the data. */
      rest.replace(/[a-z0-9]+/g, " ").split(" ").forEach(function (part) {
        if (part.length >= 2) parts.push(part);
        var known = [], from = -1, count = 0, spans = [];
        for (var i = 0; i + 2 <= part.length + 1; i++) {
          var g = i + 2 <= part.length ? part.slice(i, i + 2) : "";
          var skip = !g || QUESTION_FILLER.test(g) || /[我你想要有的了嗎呢是在什麼麼哪得及還來去會能可]/.test(g) || ALWAYS_GENERIC.indexOf(g) !== -1;
          var seen = !skip && pieceCount(g, stats) > 0;
          if (seen && !isGeneric(g, stats)) known.push(g);
          var unknown = !skip && !seen;
          if (unknown && from === -1) { from = i; count = 0; }
          if (unknown) count++;
          if (!unknown && from !== -1) { if (count >= 1 && !/[記幾忘帶拿沒不能會該做想要去來出到過給被把讓用減變準備輕更表寫但抓]/.test(part.slice(from, i + 1))) spans.push({ word: part.slice(from, i + 1), forms: [part.slice(from, i + 1)].concat(part.slice(from, i + 1).length > 2 ? [part.slice(from, from + 2), part.slice(i - 1, i + 1)] : []), absentWord: true }); from = -1; }
        }
        /* Only a segment with no known specific piece at all can be an absent word (noise crosses word boundaries next to known ones). */
        if (!known.length) spans.forEach(function (t) { terms.push(t); });
        if (known.length) terms.push({ word: known[0], forms: known, piece: true });
      });
    });
    terms = terms.slice(0, 4);
    terms.anchors = anchors;
    terms.parts = parts;
    return terms;
  }
  function coverageGuard(query, result, options) {
    if (!result || result.status !== "answered" || (result.mode && !/^(?:rule|browse|official)?$/.test(result.mode)) || !corpusStats || personalDataQuery(query)) return result;
    var texts = (result.evidence || []).map(function (e) { return { title: compact(e.title || ""), text: clean(e.text || "") }; });
    if (!texts.length) (result.answer_lines || []).forEach(function (line) { texts.push({ title: "", text: clean(line) }); });
    if (!texts.length) return result;
    (result.sources || []).forEach(function (s) { texts.push({ title: compact(s.title || ""), text: "", sourceOnly: true }); });
    var terms = coreAsked(query, corpusStats);
    if (!terms.length) return result;
    var covers = function (row, term) {
      var lead = compact(row.text.replace(/^[^：:\d]{0,40}[：:]\s*/, "").slice(0, 100));
      return term.forms.some(function (f) { return f.length >= 2 && (row.title.indexOf(f) !== -1 || lead.indexOf(f) !== -1 || compact(row.text.slice(0, 100)).indexOf(f) !== -1); });
    };
    var everywhere = function (term) { return term.forms.some(function (f) { return texts.some(function (row) { return compact(row.title + row.text).indexOf(f) !== -1; }); }); };
    var anchors = terms.anchors || [], parts = terms.parts || [];
    terms = terms.filter(function (t) { return !SITUATION_WORD.test(t.word); });
    if (!terms.length) return result;
    var missing = terms.filter(function (term) { return !texts.some(function (row) { return covers(row, term); }); });
    /* A word that no title has at all (站牌) and that the cited text does not say decides it, unless a cited title is about another asked word. */
    /* How much of what was asked the cited titles are about: asked characters covered by a title that has the word (or a piece of it). */
    var inTitle = function (f) { return f.length >= 2 && texts.some(function (row) { return row.title.indexOf(f) !== -1; }); };
    var total = 0, got = 0;
    anchors.forEach(function (a) { total += a.word.length; if (a.forms.some(inTitle)) got += a.word.length; });
    parts.forEach(function (part) {
      total += part.length;
      var mark = [];
      for (var i = 0; i + 2 <= part.length; i++) if (pieceCount(part.slice(i, i + 2), corpusStats) > 0 && inTitle(part.slice(i, i + 2))) { mark[i] = mark[i + 1] = true; }
      got += mark.filter(Boolean).length;
    });
    var titleCovered = total > 0 && got / total >= 0.35;
    var absentMissing =missing.some(function (t) { return t.absentWord; });
    if (missing.length < terms.length && (!absentMissing || titleCovered)) {
      /* The first quoted clause is about something else (a drill line that ends in 學生宿舍) while a later one is on point: keep the on-point ones. */
      var ev = result.evidence || [];
      /* How early the asked words come in a quoted clause (a title that has them counts as 0). */
      var where = function (e) {
        var title = compact(e.title || ""), text = compact(clean(e.text || "").replace(/^[^：:\d]{0,40}[：:]\s*/, "")), best = 1e9;
        terms.forEach(function (t) { t.forms.forEach(function (f) { if (f.length < 2) return; if (title.indexOf(f) !== -1) best = Math.min(best, 0); var at = text.indexOf(f); if (at !== -1) best = Math.min(best, at); }); });
        return best;
      };
      if (ev.length > 1) {
        var order = ev.map(function (e) { return { e: e, at: where(e) }; }), first = order[0].at;
        var good = order.filter(function (row) { return row.at < 1e9; }).sort(function (x, y) { return x.at - y.at; });
        if (good.length && good[0].e !== ev[0] && good[0].at + 15 < first) {
          var keep = good.filter(function (row) { return row.at <= good[0].at + 15; }).map(function (row) { return row.e; });
          var ids = {}; keep.forEach(function (e) { ids[String(e.announcement_id)] = true; });
          var kept = (result.sources || []).filter(function (src) { return ids[String(src.id)]; });
          result = Object.assign({}, result, { evidence: keep, answer_lines: keep.map(function (e) { return clean((e.title ? e.title + "：" : "") + e.text); }),
            sources: kept.length ? kept : result.sources, related: [], also: [], key_points: [], notes: [],
            summary: "依" + clean((kept[0] || {}).school_name || "學校") + "「" + clean(keep[0].title || "") + "」：" + clean(keep[0].text) });
        }
      }
      /* Still nothing but a passing mention (a line that ends 「…返回宿舍、賃屋處所之學生」): say so instead of answering 「有」 from it. */
      var main = terms.filter(function (t) { return !t.piece && !t.absentWord; });
      var evNow = result.evidence || [];
      if (main.length && evNow.length && evNow.every(function (e) {
        var title = compact(e.title || "");
        /* A chapter titled after a concept of the asked word (遲到 → 在校作息時間) is about it. */
        return !main.some(function (t) { return t.forms.concat(Synonyms && Synonyms.concepts ? Synonyms.concepts(t.word).map(compact) : []).some(function (f) { return f.length >= 2 && title.indexOf(f) !== -1; }); }) && where(e) >= 18;
      })) {
        var what = main.map(function (t) { return "「" + t.word + "」"; }).join("、"), scope = options && options.scopeLabel ? options.scopeLabel + "的資料" : "資料";
        return { status: "insufficient", query: result.query || clean(query), evidence: [], sources: [], related: [], key_points: [], absent_terms: main.map(function (t) { return t.word; }), dropped: (result.sources || [])[0] || null,
          summary: scope + "裡沒有直接寫到" + what + "，只在別的內容裡順帶提到（〈" + clean(String(((result.sources || [])[0] || {}).title || evNow[0].title || "").split("›").pop()) + "〉），不是在說這件事，所以我不拿它當答案。想確認的話，可以問導師或相關處室。" };
      }
      return result;
    }
    if (!absentMissing) return result;
    var words = missing.map(function (t) { return "「" + t.word + "」"; }).join("、"), where = options && options.scopeLabel ? options.scopeLabel + "的資料" : "資料";
    var incidental = missing.some(everywhere);
    return { status: "insufficient", query: result.query || clean(query), evidence: [], sources: [], related: [], key_points: [], absent_terms: missing.map(function (t) { return t.word; }), dropped: (result.sources || [])[0] || null,
      summary: where + "裡沒有提到" + words + "。" + (incidental ? "只在別的內容裡順帶出現，不是在說這件事，所以我不拿它當答案。" : "") + "想確認的話，可以問導師或相關處室。" };
  }
  /* 「遲到會被記什麼？還有請病假要怎麼辦」: two unrelated questions in one message. Each is answered on its own,
     in its own paragraph; the questions about one subject (沒寫會怎樣) stay with splitQuestion. */
  var CLAUSE_ASK = /什麼|甚麼|怎麼|如何|嗎|哪|幾|多少|會不會|可不可以|能不能|可以|要不要|有沒有|是不是|何時|為什麼|為何|手續|流程|辦法/;
  var CLAUSE_DETAIL = /^(?:[要需]?(?:準備)?(?:報名|申請|資料|文件|證明|表格|手續|流程|辦法|方式|方法|時間|日期|規定|說明|費用|名額|網址|連結|地點|資格|條件|截止|期限)+|準備.{0,4})$/;
  var CLAUSE_DEPENDENT =/^(?:如果|要是|但是?|可是|而且|所以|那|或是|或者)/;
  function independentAsks(query) {
    var q = clean(query), clauses = [], last = 0, re = /[？?。！!；;\n]+|(?:然後|還有|另外|以及)(?=.{2,})/g, m, joined = false;
    function push(text, byConnector) { text = clean(text).replace(/^[，,、\s]+|[，,、\s]+$/g, ""); if (compact(text).length >= 4) clauses.push({ text: text, connector: byConnector }); }
    while ((m = re.exec(q))) { push(q.slice(last, m.index), joined); joined = /^(?:然後|還有|另外|以及)/.test(m[0]); last = m.index + m[0].length; }
    push(q.slice(last), joined);
    if (clauses.length < 2 || clauses.length > 4) return null;
    var seen = [], ok = clauses.every(function (c, i) {
      if (!CLAUSE_ASK.test(c.text) || (i > 0 && CLAUSE_DEPENDENT.test(c.text) && !c.connector)) return false;
      var terms = (Synonyms ? Synonyms.find(c.text) : []).map(compact).filter(function (t) { return t.length >= 2; });
      if (!terms.length) { var own = clauseSubject(c.text); if (own) terms = [own]; }
      /* 「需要準備什麼資料」「要怎麼報名」 only ask a detail of something named before: not a question of its own. */
      terms = terms.filter(function (t) { return !CLAUSE_DETAIL.test(t); });
      if (!terms.length) return false;
      /* The same subject twice (請假…請假, 社團…吉他社) is one question about it: no word of one may share a character with another. */
      /* A clause with a subject of its own (申請入學) next to a shared word (志工) is a second question; one that adds nothing new is not. */
      if (terms.every(function (t) { return seen.some(function (o) { return t.split("").some(function (ch) { return o.indexOf(ch) !== -1; }); }); })) return false;
      seen = seen.concat(terms); c.heading = terms[0];
      return true;
    });
    return ok ? clauses : null;
  }
  /* The heading of one answered question: the topic it is about (「運動賽事學生志工招募及培訓」), not only the
     word it shares with the other question (「志工」). The notice's own title when it holds the asked subject,
     else the question with its ask words taken out, else the subject words in the order they were asked. */
  function clauseHeading(clause, result) {
    var text = clean(clause.text).replace(/[？?]+$/, ""), terms = (Synonyms ? Synonyms.find(text) : []).map(compact).filter(function (t) { return t.length >= 2 && !CLAUSE_DETAIL.test(t); });
    var src = ((result && result.sources) || [])[0], title = src ? clean(String(src.title || "").split("›").pop()) : "";
    title = title.replace(/^[【\[][^】\]]{1,12}[】\]]\s*/, "").replace(/[「」『』]/g, "").replace(/^\d{2,3}\s*(?:學年度?|年度?)\s*(?:第[一二12]學期)?\s*/, "").replace(/(?:實施計畫|實施要點|注意事項|公告|通知|簡章)$/, "").trim();
    if (result && result.status === "answered" && title.length >= 4 && title.length <= 16 && terms.some(function (t) { return compact(title).indexOf(t) !== -1; })) return title;
    var name = text.replace(/^(?:如果|要是|請問|我也想問|我想問|也想問|想問|另外|還有|然後|我想知道|我想)/, "").replace(/(?:要?怎麼辦|要?怎麼|如何|是什麼|有什麼|什麼|嗎|呢|吧)/g, "").replace(/^[要想會]+(?=.{2,})/, "").replace(/[，,、\s]+$/, "");
    if (compact(name).length >= 2 && compact(name).length <= 12) return name;
    var ordered = terms.filter(function (t, i) { return terms.indexOf(t) === i; }).sort(function (a, b) { return compact(text).indexOf(a) - compact(text).indexOf(b); });
    return ordered.slice(0, 2).join("與") || clause.heading || compact(text).slice(0, 10);
  }
  function answerIndependent(query, items, details, options) {
    var clauses = independentAsks(query);
    if (!clauses) return null;
    var rows = clauses.map(function (c) { return { clause: c, result: answerOnceInner(c.text, items, details, options) }; });
    if (!rows.some(function (r) { return r.result && r.result.status === "answered" && r.result.mode !== "chat"; })) return null;
    var out = { status: "answered", mode: "multi_question", query: clean(query), evidence: [], key_points: [], related: [], sources: [], also: [], questions: clauses.map(function (c) { return c.text; }) };
    var paragraphs = [];
    rows.forEach(function (row) {
      var r = row.result || {}, reply = r.reply || conversational(r) || { text: r.summary || "", bullets: [] }, ok = r.status === "answered";
      paragraphs.push({ heading: clauseHeading(row.clause, r),
        text: ok ? clean(reply.text || r.summary || "") : r.absent_terms ? clean(r.summary) : "我讀得到的內容沒有直接寫到這一點，" + (r.office_link ? "可以先看" + r.office_link.label + "，或" : "") + "建議直接問導師或承辦處室。" + ((r.related || []).length ? "下方「參考資料」有幾則可能有關的公告。" : ""),
        bullets: ok ? (reply.bullets || []).map(clean) : [], tail: ok ? clean(reply.tail || "") : "", source: ok ? clean(reply.source || "") : "",
        asides: ok ? (r.also || []).map(function (a) { return clean(a.text || "另外，" + (a.label || "") + "提到：" + (a.summary || "")); }).filter(Boolean) : [] });
      out.sources = out.sources.concat((r.sources || []).slice(0, 3));
      out.related = out.related.concat((r.related || []).slice(0, 2));
      out.entities = (out.entities || []).concat(r.entities || []);
      if (!out.evidence.length && r.evidence) out.evidence = r.evidence;
    });
    var lead = "你問了" + clauses.length + "件事，我分開回答：";
    out.reply = { text: lead, bullets: [], paragraphs: paragraphs };
    out.summary = lead + paragraphs.map(function (pg) { return pg.heading + "：" + pg.text; }).join(" ");
    return out;
  }
  /* The answer ladder, the same for every question: a clause that says the asked thing > the rule
     chapter that governs the subject > 「沒找到」. When no clause answers but a chapter of the rules is
     about the subject (its title names it, as chapterAbout reads it), that chapter is pointed to with its
     pages, and the reply says plainly that no single clause states the detail. Candidates, in order: the
     chapter a guard just turned down, school-rule rows among the related links, the rule ranking. */
  function chapterLadder(query, result, items, details, options) {
    if (!result || result.status === "answered" || result.mode === "chat" || result.crisis || result.mode === "timetable" || personalDataQuery(query)) return result;
    var byId = {};
    (items || []).forEach(function (item) { if (item && item.id) byId[String(item.id)] = item; });
    var seen = {}, candidates = [];
    function consider(row) {
      var item = row && byId[String(row.id || "")];
      if (!item || seen[item.id] || !isSchoolDoc(item)) return;
      seen[item.id] = true;
      candidates.push(item);
    }
    consider(result.dropped);
    (result.related || []).forEach(consider);
    var docs = (items || []).filter(isSchoolDoc);
    docs = eveningFilter(query, docs);
    rank(query, docs, details || {}, options).slice(0, 3).forEach(function (row) { consider(row.item); });
    var pick = candidates.filter(function (item) {
      var chapter = compact(String(item.title || "").split("›").pop());
      /* A records or results page (紀錄表、得獎名單) governs nothing: never a chapter to point to unless results are asked. */
      if (RECORDS_TITLE.test(chapter) && !ASKS_RESULT.test(query)) return false;
      /* Support: with the semantic ranking at hand, the chapter must also be among the documents closest in meaning. */
      var plan = options && options.semantic;
      if (plan && plan.rank && !Object.prototype.hasOwnProperty.call(plan.rank, String(item.id))) return false;
      return !STAFF_DOC.test(chapter) && !contradicts(query, item.title || "") && chapterAbout(item, query) && subjectInChapter(item, query);
    })[0];
    if (!pick) return result;
    var chapter = clean(String(pick.title || "").split("›").pop());
    var pages = Array.isArray(pick.page_range) ? "第 " + pick.page_range[0] + (pick.page_range[1] !== pick.page_range[0] ? "–" + pick.page_range[1] : "") + " 頁" : "";
    var url = /^https:\/\//.test(String(pick.url || "")) ? pick.url : "";
    var asked = (result.absent_terms || []).length ? "「" + result.absent_terms.join("」「") + "」" : "這一點";
    return Object.assign({}, result, { status: "answered", mode: "rule_pointer", pointer_kind: pick.kind, ladder: true, evidence: [], key_points: [], related: [],
      summary: "這件事歸" + (pick.school_name || "學校") + bookName(pick) + "的「" + chapter + "」" + (pages ? "（" + pages + "）" : "") + "管，但我沒找到直接寫到" + asked + "的那一條，請點開原文確認，或問相關處室。",
      sources: [{ id: pick.id, kind: url ? "service" : "", title: bookName(pick) + " › " + chapter, url: url, school_name: pick.school_name || "", note: pages || bookName(pick) }],
      limitation: bookName(pick) + "來自學校官網；規定可能修訂，以學校最新公告為準。", plan: questionPlan(query) });
  }
  /* The chapter title carries a subject word of the question itself (or a concept of one): 「頭髮」 → 服儀. */
  function subjectInChapter(item, query) {
    var chapter = compact(String(item.title || "").split("›").pop());
    var terms = ruleTerms(query), words = [];
    terms.literal.concat(terms.rest).forEach(function (t) { words = words.concat([t], Synonyms && Synonyms.concepts ? Synonyms.concepts(t) : [], Synonyms && Synonyms.broader ? Synonyms.broader(t) : []); });
    words = words.concat(terms.related, subjectWords(query));
    return words.some(function (w) { w = compact(w); return w.length >= 2 && ALWAYS_GENERIC.indexOf(w) === -1 && !/^(?:規定|辦法|要點|怎麼|如何|可以|時間)$/.test(w) && chapter.indexOf(w) !== -1; });
  }
  /* Rules first for a rule question. 「可以…嗎」「會怎樣」「條件」「幾點」「怎麼辦」 ask what the rules say: when the
     answer so far comes from an announcement, the calendar, a service or a file (or nothing), and a chapter of the
     school's rules that is about the subject has the clause, that clause is the answer; the earlier answer's
     sources stay as related links. A question about an activity or a year's notice (營、比賽、簡章、115學年) is not
     a rule question. */
  var RULE_ASK = /可以|可不可以|能不能|能否|准不准|允許|禁止|一定要|要不要|需不需要|必須|會怎(?:麼)?樣|會被|處罰|罰|記過|後果|下場|被抓|處分|怎麼處理|懲處|條件|資格|規定|標準|幾次|幾天|多久|幾分|幾點|多少|算|怎麼辦|怎麼請|怎麼申請|要找誰|找誰|去哪|哪裡|流程|手續/;
  var NOTICE_ASK = /營|比賽|競賽|講座|說明會|簡章|名單|榜|錄取|甄選|招生|報名|1[0-2]\d\s*學年|20\d\d/;
  function ruleFirst(query, result, items, details, options) {
    if (!result || result.chat || result.crisis || result.mode === "purchase" || result.mode === "timetable" || result.mode === "chat") return result;
    if (!RULE_ASK.test(query) || NOTICE_ASK.test(query) || EVENT_ASK.test(query.replace(/社團活動|班級活動|活動課/g, "")) || personalDataQuery(query)) return result;
    var top = (result.sources || [])[0];
    if (result.status === "answered" && top && (isSchoolDoc(top) || /^cysh-handbook-|^[a-z]+-info-/.test(String(top.id || "")) || result.ladder)) return result;
    /* A notice named after exactly what was asked (「圖書館場地借用流程」) is the answer. */
    var asked = compact(query).replace(/[？?！!。，,]/g, "");
    if (result.status === "answered" && top && asked.length >= 4 && compact(top.title || "").indexOf(asked) !== -1) return result;
    var docs = eveningFilter(query, (items || []).filter(isSchoolDoc));
    var ruled = ruleLayer(query, docs, details, options);
    var src = ruled && ruled.status === "answered" && (ruled.sources || [])[0];
    if (!src || !chapterAbout(src, query) || contradicts(query, src.title || "")) return result;
    var related = (result.sources || []).concat(result.related || []).filter(function (row) { return row && row.id && row.id !== src.id; }).slice(0, 3)
      .map(function (row) { return { id: row.id, title: row.title, date: String(row.date || "").slice(0, 10), school_name: row.school_name || "", url: row.url || "", note: row.note || "" }; });
    return Object.assign({}, ruled, { layer: "rule", rule_first: true, related: (ruled.related || []).concat(related).slice(0, 4) });
  }
  /* A question about what the school will decide (「下學期會換校長嗎」「會不會改成四天上課」「明年暑假會辦哪些活動」) is
     answered only by a notice that announces it: the rules say what holds now, the calendar lists what is already
     planned, and a page close in meaning is no announcement. Without such a notice the answer is that nothing has
     been announced, with what was found as related links. */
  var FUTURE_WORD = /下學期|明年|下個月|下學年|未來|以後|今後/;
  var DECIDE_WORD = /會(?:不會)?(?:換|改|增設|新增|辦|發|開|取消|調整|公布)|改成|增設|什麼時候(?:會)?公布/;
  function decisionAsk(query) {
    var q = clean(query);
    return (FUTURE_WORD.test(q) && DECIDE_WORD.test(q)) || /會不會(?:換|改|增設|新增|發新|取消)/.test(q);
  }
  function decisionGuard(query, result, options) {
    if (!result || result.status !== "answered" || result.chat || result.crisis || !decisionAsk(query)) return result;
    var top = (result.sources || [])[0], gate = topicGate(query, corpusStats);
    var notice = top && !isSchoolDoc(top) && !/^calendar:|^doc:/.test(String(top.id || "")) && !/^[a-z]+-(?:info|handbook)-/.test(String(top.id || "")) && result.mode !== "semantic_pointer";
    if (notice && gate && gate.coversSubject(top.title || "") && gate.cover(top.title || "") >= 0.5) return result;
    var related = (result.sources || []).concat(result.related || []).filter(function (row) { return row && row.id; }).slice(0, 3)
      .map(function (row) { return { id: row.id, title: row.title, date: String(row.date || "").slice(0, 10), school_name: row.school_name || "", url: row.url || "", note: "" }; });
    var asOfDay = options && /^\d{4}-\d{2}-\d{2}$/.test(String(options.asOf || "")) ? options.asOf : new Date().toLocaleDateString("en-CA", { timeZone: "Asia/Taipei" });
    return { status: "insufficient", query: result.query || query, evidence: [], sources: [], related: related, key_points: [], undecided: true,
      summary: "學校還沒有公告這件事的決定。" + insufficientSummary(related, asOfDay, query, options && options.scopeLabel) };
  }
  function answerOnceInner(query, items, details, options) {
    var talk = smallTalk(query);
    if (talk) return smallTalkAnswer(talk, query, options);
    query = normalizeVariants(stripSchoolNames(clean(query).slice(0, 160)));
    /* A re-ask after 「找錯了」: leave out what was already shown (and result lists). */
    if (options && (options.exclude || options.dropResults)) {
      var skip = {}; (options.exclude || []).forEach(function (id) { skip[id] = true; });
      items = (items || []).filter(function (item) { return item && !skip[String(item.id)] && !(options.dropResults && TITLE_RESULT.test(clean(item.title || ""))); });
    }
    useCorpus(items);   // corpus word statistics, used by the topic gate for every layer
    /* 「往常校運會什麼時候辦理」: the usual timing comes from the calendar and earlier years' notices, never the rule layer. */
    var usual = usualWhenAnswer(query, items, details, options);
    if (usual) { usual.reply = conversational(usual); return usual; }
    var counted = schoolCountAnswer(query, items, details, options);
    if (counted) { stripResultGlyphs(counted); return counted; }
    var split = splitQuestion(query);
    if (!split) {
      var direct = directNoticeAsk(query, items, details, options);
      if (direct) { direct.reply = direct.reply || conversational(direct); stripResultGlyphs(direct); return direct; }
    }
    /* 「打架會怎樣」: when the handbook has a clause that says the penalty for it, that clause is the
       answer, not an overview of 打架 with the penalty as a side note. */
    var onlyPenalty = split && split.parts.every(function (p) { return p.aspect.id === "consequence"; });
    var penaltyFirst = onlyPenalty && asksPenalty(query) ? answerCore(query, items, details, options) : null;
    if (penaltyFirst && penaltyFirst.status === "answered" && penaltyFirst.mode === "rule" && PENALTY_TEXT.test(penaltyFirst.summary || "")) split = null;
    var result = penaltyFirst && !split ? penaltyFirst : split ? answerParts(query, split, items, details, options) : answerCore(query, items, details, options);
    /* Splitting found nothing but the whole question does: keep the whole-question answer. */
    if (split && result && result.status !== "answered") {
      var whole = answerCore(query, items, details, options);
      if (whole && whole.status === "answered") result = whole;
    }
    /* 「閱讀心得報告 115年」 found nothing for that year: look again without the year, and if only an
       older year's notice exists, say exactly that (「115 學年度的還沒公告，最近一次是 114…」). */
    var askedYear = Number((query.match(/(1[0-2]\d)\s*(?:學年度?|年)/) || [])[1]) || 0;
    var bareQuery = clean(query.replace(YEAR_WORD, " "));
    if (result && result.status !== "answered" && result.mode !== "timetable" && askedYear && compact(bareQuery).length >= 2) {
      var alt;
      askedYearNow = askedYear;
      try { alt = answerCore(bareQuery, items, details, options); } finally { askedYearNow = 0; }
      if (alt && alt.status !== "answered") result = Object.assign({}, alt, { query: query });
      else if (alt) {
        var top = (alt.sources || [])[0], topYear = top ? Number((periodToken(top.title || "").match(/^\d+/) || [])[0]) || 0 : 0;
        if (topYear >= 90 && topYear < askedYear) {
          var older = (alt.sources || []).slice(0, 3).map(function (item) {
            return { id: item.id, title: item.title, date: String(item.date || "").slice(0, 10), school_name: item.school_name || "", url: item.url || "", note: "這是 " + topYear + " 學年度的資料" };
          });
          result = { status: "insufficient", query: query, evidence: [], sources: [], related: older,
            summary: insufficientSummary(older, options && options.asOf, query, options && options.scopeLabel) };
        }
      }
    }
    /* Nothing quoted: the chapter of the rules that governs it comes before a file found by its name, unless a form or
       file is what was asked for (「借場地填什麼表」). */
    if (result && result.status !== "answered" && !FILE_ASK.test(query)) result = chapterLadder(query, result, items, details, options);
    var services = serviceLinks(query, items, options && options.schoolId);
    var documents = result && result.mode !== "timetable" ? documentLinks(query, items, options && options.schoolId) : [];
    /* Three years' 「校運會.pdf」 are one button. */
    var docNames = {};
    documents = documents.filter(function (d) { var k = compact(d.name || ""); if (!k || docNames[k]) return false; docNames[k] = true; return true; });
    if (result && documents.length) {
      result.document_links = documents;
      /* A document named after exactly what was asked beats a weak sentence from a menu page. */
      var topSource = (result.sources || [])[0];
      var shortQuote = result.mode !== "rule" || clean(result.summary || "").replace(/^依.*?：/, "").length < 40;
      var weakPageAnswer = result.status === "answered" && result.mode !== "service" && topSource && topSource.kind === "school_info" && documents[0].score >= 12 && shortQuote;
      /* Pointing at a page is weaker than the rule file on it named after the question. */
      if (result.mode === "rule_pointer" && result.pointer_kind === "school_info" && documents[0].score >= 10) weakPageAnswer = true;
      /* 「校運會成績」: name lists are not summarised here, but the official results file is the answer. */
      var resultsFile = ASKS_RESULT.test(query) && (result.privacy_limited || result.status !== "answered" || weakPageAnswer);
      /* 「學測錄取率是多少」: a file about 學測 study tips is not the figures; only a file named as results stands for them. */
      var resultsName = /成績|名單|榜|錄取|結果|得獎|獲獎|名次|統計|概況|率/.test(documents[0].name || "");
      var notResults = ASKS_RESULT.test(query) && /率|比例|人數|百分比|幾人|多少/.test(query) && !resultsName;
      if (notResults) { resultsFile = false; weakPageAnswer = false; }
      if (!notResults && ((result.status !== "answered" && documents[0].score >= 8) || weakPageAnswer || resultsFile)) {
        var doc = documents[0];
        result = Object.assign({}, result, { status: "answered", mode: "document", evidence: [], key_points: [],
          summary: resultsFile ? resultsNote(query, options) + (doc.school_name || "學校") + "公布的成績在官方文件「" + doc.name + "」（" + doc.page + "）。本站不整理或轉述名單。"
            : (doc.school_name || "學校") + "的相關規定在官方文件「" + doc.name + "」（" + doc.page + "）。本站讀不到這份文件的內文，請點開查看。",
          sources: documents.map(function (d) { return { id: "doc:" + d.url, kind: "service", title: d.name, url: d.url, school_name: d.school_name, note: d.page }; }),
          limitation: "文件連結來自學校官網；內容以學校公告的文件為準。", document_links: documents });
      }
    }
    if (result && services.length) {
      result.service_links = services;
      /* 「成績怎麼查」「考試範圍在哪看」: the answer is the system itself. */
      /* 「考試範圍」 alone is the system's own name: the system is the answer. */
      var bareName = services[0].weight >= 4 && services[0].hits.indexOf(compact(query).replace(/[？?！!。]/g, "")) !== -1;
      var strong = (services[0].intent || bareName || services[0].weight >= 4 && SERVICE_ASK.test(query)) && !noticeAnswersAvailability(query, result, services) && result.mode !== "timetable" && (services[0].intent || result.list_label !== "行事曆");
      if (strong || (result.status !== "answered" && (SERVICE_ASK.test(query) || services[0].weight >= 3))) {
        var first = services[0];
        result = Object.assign({}, result, { status: "answered", mode: "service", evidence: [], related: result.related || [], key_points: [],
          summary: "這要到「" + first.name + "」" + (first.purpose ? "（" + first.purpose + "）" : "") + "查看" + (first.login_required ? "，需要用學校帳號登入；本站不會讀取系統裡的個人資料。" : "。"),
          sources: services.map(function (s) { return { id: s.id, kind: "service", title: s.name, url: s.url, school_name: "", note: s.login_required ? "需登入" : "官方系統" }; }),
          limitation: "系統入口來自學校官網「網路服務」頁；帳號密碼問題請洽學校。", service_links: services });
      }
    }
    if (result && result.status !== "answered") {
      var link = officeLink(query, options && options.schoolId);
      if (link) {
        result.office_link = link;
        /* With an office page to point to, only keep related notices that use the asked words
           (「還書」 should not list a 玩具圖書館 contest found through the synonym 圖書館). */
        var literal = [];
        if (SearchQuery && SearchQuery.queryPlan) {
          var lp = SearchQuery.queryPlan(query);
          (lp.term_matches || []).forEach(function (row) { if (row.kind === "topic") literal.push(compact(row.term)); });
          (lp.remainder_terms || []).forEach(function (term) { if (compact(term).length >= 2) literal.push(compact(term)); });
        }
        var kept = (result.related || []).filter(function (row) { var t = compact(row.title || ""); return literal.some(function (term) { return t.indexOf(term) !== -1; }); });
        if (kept.length !== (result.related || []).length) {
          result.related = kept;
          result.summary = insufficientSummary(kept, options && options.asOf, query, options && options.scopeLabel);
        }
        result.summary = String(result.summary || "").replace(/想確認的話，可以問導師或[^。]*。$/, "") + "可以先看" + link.label + "，或直接問" + link.office + "。";
      }
    }
    if (result) result = coverageGuard(query, result, options);
    if (result) result = howtoFix(query, result, items, details, options);
    if (result) result = chapterLadder(query, result, items, details, options);
    if (result) result = ruleFirst(query, result, items, details, options);
    if (result) result = decisionGuard(query, result, options);
    if (result) result.reply = conversational(result);
    if (result) stripResultGlyphs(result);
    /* The calendar or rules found something even though the announcements did not: no 「找不到」 opener. */
    if (result && result.status !== "answered" && (result.also || []).length && result.reply) result.reply = Object.assign({}, result.reply, { text: clean(result.summary || result.reply.text) });
    /* Asked for a link but the notice text isn't readable here (guests): still give the official
       notices' own links; the activity's sign-up address is written inside them. */
    if (result && result.status !== "answered" && result.mode !== "chat" && wantsLink(query) && (result.related || []).length) {
      var linkRows = result.related.filter(function (row) { return /^https?:\/\//i.test(String(row.url || "")); }).slice(0, 3);
      if (linkRows.length) {
        result.links = linkRows.map(function (row) { return { name: (row.school_name || "學校") + "公告：" + (clean(row.title).length > 24 ? clean(row.title).slice(0, 23) + "…" : clean(row.title)), url: row.url }; });
        result.reply = { text: "這是學校公告的原文連結" + (linkRows.length > 1 ? "（" + linkRows.length + " 間學校都有公告，內容一樣，點哪個都可以）" : "") + "。活動本身的報名網址寫在公告內文裡，點進去就看得到。", bullets: [] };
        result.related = [];
      }
    }
    if (result && result.reply && result.mode !== "chat" && options && options.doubt) {
      /* The doubt line replaces the usual opener instead of stacking a second one. */
      var doubtText = result.status === "answered" ? result.reply.text : clean(result.summary || result.reply.text);
      result.reply = Object.assign({}, result.reply, { text: pickLine(DOUBT_OPENERS, query) + doubtText });
      return result;
    }
    /* The same question twice in a row gets the same complete answer, with no opener of its own. */
    return result;
  }
  /* Comparing schools: 「嘉中跟嘉女的請假規定差在哪」. The app answers the topic once per school
     with that school's own data, then compareResults() lays the answers side by side. */
  var COMPARE_WORD = /比較|比一比|比看看|差(?:在哪|在那|別|異|多少|很多)|不同|不一樣|一樣嗎|有(?:什麼|啥|甚麼)差|哪(?:個|間|所|一間|一所)(?:比較|最)|相比|對比|\bvs\.?\b|跟.{1,10}比|和.{1,10}比/i;
  var COMPARE_FILLER = /(?:哪(?:個|間|所|一間|一所))?(?:比較|最)[早晚多少嚴鬆長短快慢好]?|比一比|比看看|差(?:在哪|在那|別|異|多少|很多)?|不同|不一樣|一樣嗎|有(?:什麼|啥|甚麼)差|相比|對比|\bvs\.?\b|^(?:請問|那麼?|所以)|幫我|一下|看看|兩(?:間|所|校)|這(?:兩|幾)(?:間|所|校)|各校|學校|的|跟|和|與|及|還有|以及|比|、|，|,|？|\?|嗎|呢|哪(?:個|間|所|一間|一所)/gi;
  /* schools: registry entries named in the question, in order; previous: the last turn.
     Returns { schools: [ids], topic } or null when this is not a comparison. */
  function comparePlan(question, schools, previous) {
    var text = clean(question);
    schools = (schools || []).filter(Boolean);
    /* Two schools in one question is a comparison; one school needs a compare word. */
    if (schools.length < 2 && !COMPARE_WORD.test(text)) return null;
    var names = [];
    schools.forEach(function (school) { names = names.concat([school.name, school.short], school.aliases || []); });
    names.sort(function (a, b) { return String(b).length - String(a).length; });
    var topic = text;
    names.forEach(function (name) { if (name) topic = topic.split(String(name)).join(" "); });
    topic = clean(topic.replace(COMPARE_FILLER, " "));
    var ids = schools.map(function (school) { return school.id; });
    /* 「嘉中和嘉女的校長差在哪裡」: ask each school who it is, then set the pages side by side. */
    var person = officialCompareAsk(text);
    if (person && ids.length > 1) return { schools: ids.slice(0, 4), topic: person.role + "是誰" };
    /* 「那跟嘉女比呢？」 after a 嘉中 question: compare the previous school with the new one. */
    if (ids.length === 1 && previous && previous.scopeId && previous.scopeId !== "all" && previous.scopeId !== ids[0]) {
      ids.unshift(previous.scopeId);
      if (compact(topic).length < 2) topic = followUpSubject(previous.query || "") || clean(previous.query || "");
    }
    if (ids.length < 2) return null;
    return { schools: ids.slice(0, 4), topic: compact(topic).length >= 2 ? topic : "" };
  }
  /* ---- 兩個人／兩間學校並排：「嘉中和嘉女的校長差在哪裡」「這兩個人差在哪裡？」 ----
     Only what the schools' own pages say is set side by side (姓名、學歷、經歷、任期、分機).
     Nothing is guessed and nobody is rated; what a page does not say is said plainly. */
  var REF_COMPARE = new RegExp(COMPARE_WORD.source + "|區別|差距|相同|有何差|誰比較|哪位", "i");
  var PLURAL_REF = /[這那][兩二幾](?:個|位|人|者|間|所|校|邊)|兩者|雙方|他們|她們|它們|兩邊/;
  var SINGLE_REF = /^(?:那麼?)?(?:他|她|它|這位|那位|此人|這個人|那個人)(?!們)/;
  var ENTITY_ATTR = /學歷|經歷|資歷|分機|任期|背景|畢業/;
  var UNRESOLVED_ASK = "我不確定你指的是哪兩個，可以說得完整一點嗎？例如「嘉中和嘉女的校長差在哪裡」";
  var ENTITY_FIELDS = [["學歷", "edu"], ["經歷", "exp"], ["任期", "tenure"]];
  function entityFact(ent, key) { var v = ent[key]; return Array.isArray(v) ? v.join("；") : String(v || ""); }
  function entitySource(ent) { return "資料來源：" + ent.school + "學校網頁" + (ent.page ? "〈" + ent.page + "〉" : ""); }
  /* ents: [{ school_id, school, role, name, edu, exp, tenure, ext, page, url }] → a compare result. */
  function compareEntities(ents) {
    ents = (ents || []).filter(function (ent) { return ent && ent.name; }).slice(0, 4);
    var roles = unique(ents.map(function (ent) { return ent.role; })), roleLabel = roles.length === 1 ? roles[0] : "人員";
    var names = ents.map(function (ent) { return ent.school; }), paragraphs = [], bullets = [], diffs = [], unknown = [], sources = [];
    var fields = ENTITY_FIELDS.concat([["分機", "ext"]]);
    ents.forEach(function (ent) {
      var lines = [];
      fields.forEach(function (f) {
        var anyone = ents.some(function (other) { return entityFact(other, f[1]); });
        if (!anyone || (f[1] === "ext" && !entityFact(ent, "ext"))) return;
        lines.push(f[0] + "：" + (entityFact(ent, f[1]) || "學校頁面沒有寫"));
      });
      paragraphs.push({ heading: ent.school, text: ent.role + "：" + ent.name, bullets: lines, source: entitySource(ent) });
      bullets.push(ent.school + "：" + ent.name + (lines.length ? "（" + lines.join("；") + "）" : ""));
      sources.push({ id: "page:" + (ent.url || ent.school_id + ent.page), kind: ent.url ? "service" : "", title: "學校網頁 › " + ent.page, url: ent.url, school_name: ent.school, note: "學校網頁" });
    });
    diffs.push("姓名不同：" + ents.map(function (ent) { return ent.school + "是" + ent.name; }).join("、"));
    ENTITY_FIELDS.forEach(function (f) {
      var have = ents.filter(function (ent) { return entityFact(ent, f[1]); }), lack = ents.filter(function (ent) { return !entityFact(ent, f[1]); });
      if (!have.length) { unknown.push(f[0]); return; }
      if (lack.length) { diffs.push(f[0] + "：只有" + have.map(function (ent) { return ent.school; }).join("、") + "的頁面有寫，" + lack.map(function (ent) { return ent.school; }).join("、") + "的頁面沒有寫，無法比較"); return; }
      var first = compact(entityFact(have[0], f[1]));
      diffs.push(have.every(function (ent) { return compact(entityFact(ent, f[1])) === first; }) ? f[0] + "相同" : f[0] + "不同（" + have.map(function (ent) { return ent.school + "：" + entityFact(ent, f[1]); }).join("；") + "）");
    });
    if (unknown.length) diffs.push(names.join("和") + "的頁面都沒有寫" + unknown.join("、") + "，這部分沒有資料可比");
    var lead = names.join("和") + "的" + roleLabel + "，依各校官網公開的頁面並排整理：";
    var tail = "只對照學校頁面上寫的內容，不做評價；人事異動以學校最新公告為準。";
    paragraphs.push({ heading: "差異摘要", bullets: diffs });
    return { status: "answered", mode: "compare", compare_kind: "official", query: roleLabel, summary: lead + bullets.join("；") + "。差異：" + diffs.join("；") + "。",
      evidence: [], sources: sources, related: [], key_points: [], entities: ents, schools: unique(ents.map(function (ent) { return ent.school_id; })),
      limitation: "姓名與經歷取自學校官網的公開頁面；人事異動以學校最新公告為準。",
      reply: { text: lead, bullets: bullets.concat(["差異：" + diffs.join("；")]), tail: tail, paragraphs: paragraphs } };
  }
  /* 「嘉中和嘉女的校長差在哪裡」「兩校校長有什麼不同」: a role plus a compare word. */
  function officialCompareAsk(query) {
    var q = clean(query), rm = q.match(OFFICIAL_ROLE);
    if (!rm || !REF_COMPARE.test(q) || OFFICIAL_PAST.test(q) || /我的|導師|班導/.test(q) || PLURAL_REF.test(q)) return null;
    return { role: rm[1] };
  }
  function officialCompareAnswer(query, list, details, options) {
    var ask = officialCompareAsk(query);
    if (!ask) return null;
    var named = schoolsNamed(query);
    if (named.length === 1) return null;
    var ids = named.length > 1 ? named : unique(list.map(itemSchool).filter(function (id) { return SCHOOL_PATTERNS[id]; }));
    if (ids.length < 2) return null;
    var rows = ids.map(function (id) {
      var sc = scopeTo(id, list, options);
      return { school: { id: id, short: SCHOOL_SHORT[id] || id }, result: officialAnswer(ask.role + "是誰", sc.items, details, sc.options) };
    });
    return compareResults(ask.role + "是誰", rows);
  }
  /* 「這兩個人差在哪裡？」「他們的學歷呢」: the words that point back to the previous turn.
     prev = { question, mode, subject, schools, entities } from turnSummary(). */
  function unresolvedFollowUp(query) {
    return { status: "insufficient", mode: "chat", chat: "unresolved_reference", query: clean(query), summary: UNRESOLVED_ASK, evidence: [], sources: [], related: [], key_points: [],
      reply: { text: UNRESOLVED_ASK, bullets: [] } };
  }
  function referenceFollowUp(query, prev, items, details, options) {
    var q = clean(query);
    if (!q || q.length > 40 || smallTalk(q)) return null;
    var plural = PLURAL_REF.test(q), single = SINGLE_REF.test(q), ents = prev && Array.isArray(prev.entities) ? prev.entities.filter(function (ent) { return ent && ent.name; }) : [];
    if (!plural && !single) return null;
    if (plural && REF_COMPARE.test(q)) {
      if (ents.length >= 2) return compareEntities(ents);
      var schools = prev && Array.isArray(prev.schools) ? prev.schools.filter(function (id) { return SCHOOL_PATTERNS[id]; }) : [];
      if (schools.length >= 2 && prev.question && Array.isArray(items)) {
        var rows = schools.map(function (id) {
          var sc = scopeTo(id, items, options || {});
          return { school: { id: id, short: SCHOOL_SHORT[id] || id }, result: answerForScope(prev.question, sc.items, details, sc.options) };
        });
        return compareResults(prev.subject || followUpSubject(prev.question) || clean(prev.question), rows);
      }
      return unresolvedFollowUp(q);
    }
    /* 「他們的學歷呢」「那他的經歷」: one fact about the people just named. */
    var attr = q.match(ENTITY_ATTR);
    if (!attr || !ents.length || !(plural || single || /^那/.test(q))) return null;
    var key = { 學歷: "edu", 畢業: "edu", 背景: "edu", 資歷: "exp", 經歷: "exp", 任期: "tenure", 分機: "ext" }[attr[0]];
    var label = attr[0] === "畢業" || attr[0] === "背景" ? "學歷" : attr[0] === "資歷" ? "經歷" : attr[0];
    var lines = ents.map(function (ent) { var v = entityFact(ent, key); return ent.school + "的" + ent.role + ent.name + (v ? "：" + v : "：學校頁面沒有寫" + label); });
    var text = label + "，依學校網頁：";
    return { status: "answered", mode: "official", query: q, summary: text + lines.join("；"), evidence: [], sources: [], related: [], key_points: [], entities: ents,
      limitation: "取自學校官網的公開頁面；人事異動以學校最新公告為準。",
      reply: { text: text, bullets: lines, tail: ents.every(function (ent) { return !entityFact(ent, key); }) ? "" : "沒寫的部分是學校頁面沒有公開，我不會自己猜。", source: "資料來源：" + unique(ents.map(function (ent) { return ent.school + "學校網頁" + (ent.page ? "〈" + ent.page + "〉" : ""); })).join("、") } };
  }
  /* What the next turn needs to know about this one (the app keeps it in state.assistantTurns). */
  function turnSummary(question, result) {
    if (!result || typeof result !== "object") return null;
    var schools = result.schools || (result.school_results || []).filter(function (row) { return row && row.status === "answered"; }).map(function (row) { return row.school_id; });
    return { question: clean(question), mode: result.mode || "", status: result.status || "", subject: followUpSubject(question || ""), schools: schools,
      entities: (result.entities || []).map(function (ent) { return Object.assign({}, ent); }) };
  }
  var COMPARE_OPENERS = [
    function (t) { return "「" + t + "」各校的規定並排整理如下，可以對照看看差在哪："; },
    function (t) { return "「" + t + "」各校怎麼規定，整理給你對照："; },
    function (t) { return "把各校的「" + t + "」找出來對照了："; },
  ];
  var COMPARE_CLOSERS = ["細節以各校官方原文為準，原文都放在「依據與來源」。",
    "各校用字不同，實際做法請看「依據與來源」裡的原文。",
    "看起來差不多的地方，細節也可能不同，原文放在「依據與來源」。"];
  var COMPARE_NO_TOPIC = ["想比較什麼呢？例如請假、校服，還是段考日期？告訴我主題我就幫你查。",
    "兩間學校要比較的話，請給我一個主題，例如「嘉中跟嘉女的請假規定」。"];
  function schoolPoints(result) {
    if (!result || result.mode === "chat" || result.status !== "answered") return [];
    var reply = result.reply || conversational(result);
    var points = (reply.bullets || []).slice(0, 2).map(function (line) { return clean(line); });
    if (!points.length) {
      var summary = clean(result.summary || "").replace(/^(?:根據|依據)[^：]{0,40}：/, "");
      if (summary) points = [summary.length > 90 ? summary.slice(0, 88) + "…" : summary];
    }
    return points.map(function (line) {
      line = line.replace(/^(?:[一二三四五六七八九十]+、|[（(][一二三四五六七八九十\d]+[)）]|\d+[.、])\s*/, "");
      return line.length > 90 ? line.slice(0, 88) + "…" : line;
    });
  }
  /* rows: [{ school: { id, short }, result }] in the order the user named them. */
  function compareResults(topic, rows) {
    rows = (rows || []).filter(function (row) { return row && row.school; });
    /* The asked-for people (校長): their pages side by side instead of rule bullets. */
    var people = rows.map(function (row) { var r = row.result; return r && r.mode === "official" && (r.entities || []).filter(function (ent) { return ent.school_id === row.school.id; })[0] || null; }).filter(Boolean);
    if (people.length) {
      var made = compareEntities(people);
      var absent = rows.filter(function (row) { return !people.some(function (ent) { return ent.school_id === row.school.id; }); }).map(function (row) { return row.school.short; });
      if (absent.length) {
        made.reply.tail = absent.join("、") + "的學校網頁沒有查到" + (people[0].role || "") + "的姓名，所以沒有列入對照。" + made.reply.tail;
        made.limitation = absent.join("、") + "的資料沒有查到。" + made.limitation;
      }
      if (people.length > 1 || absent.length) return made;
    }
    if (!topic) {
      var ask = pickLine(COMPARE_NO_TOPIC, rows.map(function (r) { return r.school.id; }).join(","));
      return { status: "insufficient", mode: "chat", query: "", summary: ask, evidence: [], sources: [], reply: { text: ask, bullets: [] } };
    }
    var bullets = [], sources = [], evidence = [], missing = [], paragraphs = [];
    rows.forEach(function (row) {
      var points = schoolPoints(row.result);
      if (!points.length) {
        missing.push(row.school.short);
        bullets.push(row.school.short + "：沒查到相關規定（可能還沒收錄，或學校沒公開）");
        paragraphs.push({ heading: row.school.short, text: "沒查到相關規定，可能還沒收錄，或學校沒公開。" });
        return;
      }
      bullets.push(row.school.short + "：" + points.join("；"));
      paragraphs.push({ heading: row.school.short, bullets: points, source: clean(row.result && row.result.reply && row.result.reply.source || "") });
      (row.result.sources || []).slice(0, 3).forEach(function (item) { sources.push(Object.assign({}, item, { school_name: item.school_name || row.school.short })); });
      (row.result.evidence || []).slice(0, 2).forEach(function (item) { evidence.push(Object.assign({}, item, { title: row.school.short + "｜" + (item.title || "官方原文") })); });
    });
    var found = rows.length - missing.length;
    if (!found) {
      var none = "這幾間我都沒查到「" + topic + "」的規定。換個說法試試，例如用手冊上的名稱（請假、獎懲、服裝儀容）？";
      return { status: "insufficient", mode: "compare", query: topic, summary: none, evidence: [], sources: [], reply: { text: none, bullets: bullets } };
    }
    var text = pickLine(COMPARE_OPENERS, topic)(topic);
    var tail = pickLine(COMPARE_CLOSERS, topic + "#");
    if (missing.length) tail = missing.join("、") + " 的資料我還在收錄中，查不到不代表沒有規定。" + tail;
    return {
      status: "answered", mode: "compare", query: topic, summary: text + bullets.join("；"),
      evidence: evidence, sources: sources,
      limitation: "各校條文用字不同，我只把各自的重點並排；正式規定以各校官方原文為準。",
      reply: { text: text, bullets: bullets, tail: tail, paragraphs: paragraphs },
    };
  }
  /* 一題拆成關鍵字分頭找：「閱讀心得報告怎麼寫？沒寫會發生什麼事情？」→ 主題「閱讀心得報告」，
     問的面向「怎麼寫」「沒寫會怎樣」。主題先自己翻一遍（規定、行事曆、公告全部翻），每個面向再
     各自找；找不到的面向照實說，不拿別的東西硬湊。 */
  var ASPECTS = [
    /* A bare 「怎麼辦」 is not about a penalty: 「學生證丟了怎麼辦」 asks how to get a new one. */
    { id: "consequence", label: "沒做會怎樣", ask: /沒(?:有)?(?:寫|交|繳|去|到|參加|做|完成|帶|請)|不(?:寫|交|繳|去|到|參加|做|帶|請)|遲交|晚交|會怎(?:麼)?樣|會發生|後果|會被|會不會被|忘(?:了|記)|罰/,
      phrase: "未繳交會怎樣", titles: /規定|辦法|要點|須知|流程|注意事項|實施計畫/, cues: /逾期|未繳|未交|未完成|未依|未於|遲交|補交|扣分|扣減|不予|不計|零分|懲處|記(?:警告|小過|大過)|曠課|視同|取消/ },
    { id: "method", label: "怎麼做", ask: /怎麼(?:寫|做|交|繳|申請|報名|弄|填|辦|請|借|還|查|用|處理|準備|參加|選|登記|上傳)|如何|方式|流程|步驟|格式|要寫什麼|寫什麼/,
      phrase: "如何繳交", titles: /流程|方式|格式|說明|須知|規定|辦法|要點|範本|電子檔|注意事項|實施計畫/, cues: /方式|流程|步驟|格式|字數|上傳|繳交至|交至|填寫|系統|檔名|範本|規格|頁數|A4/ },
    { id: "deadline", label: "什麼時候", ask: /什麼時候|何時|哪天|哪一天|幾號|期限|截止|多久/, phrase: "什麼時候", titles: /時程|日程|期限|截止|行事曆/, cues: /截止|期限|前|日|月/ },
    { id: "requirement", label: "一定要嗎", ask: /要交嗎|一定要|必須|強制|需不需要|要不要|是不是都要/, phrase: "一定要嗎", titles: /規定|辦法|要點|須知|實施計畫/, cues: /必須|須|應|強制|全體|所有|一律|自由|自願/ }
  ];
  var CLAUSE_FILLER = /請問|想問|我想知道|那(?=麼|個)|那麼|那個|如果|要是|的話|這個|這樣|發生|什麼|甚麼|啥|事情|事|會|要|是|嗎|呢|啊|吧|欸|喔|了|的|有|還|就|都/g;
  function clauseSubject(clause) {
    var text = clean(clause);
    /* A known word that contains an ask word (「借多久」 holds 多久) is the subject itself. */
    var known = Synonyms ? Synonyms.find(text).filter(function (term) { return ASPECTS.some(function (aspect) { return aspect.ask.test(term); }); }) : [];
    if (known.length) return known[0];
    ASPECTS.forEach(function (aspect) { text = text.replace(new RegExp(aspect.ask.source, "g"), " "); });
    text = text.replace(/怎麼|怎樣|如何|為什麼|可以|能不能|需要/g, " ").replace(CLAUSE_FILLER, " ");
    /* A verb left at either end (「閱讀心得報告交」「寫閱讀心得」) is part of the ask, not the subject. */
    var subject = compact(text).replace(/^(?:沒有|沒|不|未)(?=.{2,})/, "").replace(/^(?:交|繳|寫|做|帶|去)+|(?:交|繳|寫|做|帶|去)+$/g, "");
    return subject.length >= 2 ? subject : "";
  }
  function splitQuestion(query) {
    var clauses = clean(query).split(/[？?。！!；;，,\n]+|(?:然後|還有|另外|以及)(?=.{2,})/).map(clean).filter(function (c) { return compact(c).length >= 2; });
    var parts = [], subject = "";
    clauses.forEach(function (clause) {
      var own = clauseSubject(clause);
      if (own) subject = own;
      ASPECTS.forEach(function (aspect) {
        if (aspect.ask.test(clause) && !parts.some(function (p) { return p.aspect.id === aspect.id && p.subject === (own || subject); })) parts.push({ clause: clause, subject: own || subject, aspect: aspect });
      });
    });
    parts = parts.filter(function (p) { return p.subject; });
    /* Only worth splitting when a subject comes with 「怎麼寫／沒做會怎樣」 or with several asks;
       a plain 「段考什麼時候」 stays one question. */
    if (!parts.length) return null;
    /* One clause asking one plain thing (「成績怎麼查」「段考什麼時候」) is answered as it is;
       split when there are several clauses, or when it asks what happens if you don't. */
    if (clauses.length === 1 && !parts.some(function (p) { return p.aspect.id === "consequence" || (p.aspect.id === "method" && /怎麼(?:寫|做|交|繳|準備)|格式/.test(p.clause)); })) return null;
    return { subject: parts[0].subject, parts: parts };
  }
  function subjectWords(query) {
    var plan = SearchQuery && SearchQuery.queryPlan ? SearchQuery.queryPlan(query) : { term_matches: [], remainder_terms: [] }, words = [];
    (plan.term_matches || []).forEach(function (row) { if (row.kind === "topic") words.push(row.term); });
    (plan.remainder_terms || []).forEach(function (t) { words.push(t); if (Synonyms) words = words.concat(Synonyms.find(t)); });
    var out = [];
    words.forEach(function (w) { (Synonyms ? Synonyms.expand(w, { includes: false }) : [compact(w)]).forEach(function (f) { if (f.length >= 3) out.push(f); }); });
    return unique(out);
  }
  function aspectDocument(part, items, details, options) {
    var ranked = rank(part.subject, items, details, options).slice(0, 12);
    var asOf = options && options.asOf || new Date().toLocaleDateString("en-CA", { timeZone: "Asia/Taipei" }), current = currentAcademicYear(asOf);
    var forms = (Synonyms ? Synonyms.concepts(part.subject) : [part.subject]).filter(function (f) { return f.length >= 2; });
    /* Rules first: a school page named after the subject before an announcement. */
    ranked = ranked.filter(function (row) { return isSchoolDoc(row.item); }).concat(ranked.filter(function (row) { return !isSchoolDoc(row.item); }));
    var pick = ranked.filter(function (row) {
      var title = clean(row.item.title || ""), year = Number((periodToken(title).match(/^\d+/) || [])[0]) || 0;
      if (year && year < current) return false;              // last year's 流程 may have changed
      var t = compact(title);
      if (!forms.some(function (f) { return t.indexOf(f) !== -1; })) return false;   // must be about the subject
      if (TITLE_RESULT.test(title)) return false;            // 得獎名單 is not how to do it
      return part.aspect.titles.test(title) || (isSchoolDoc(row.item) && compact(title.split("›").pop()).indexOf(part.subject.slice(0, 4)) !== -1);
    })[0];
    if (!pick) return null;
    var item = pick.item;
    return { id: item.id, title: clean(item.title || ""), date: String(item.date || "").slice(0, 10), school_name: item.school_name || "", url: item.url || "",
      kind: isSchoolDoc(item) ? "school_doc" : "", note: isSchoolDoc(item) ? "學校網頁" : "公告" };
  }
  /* Sentences that say what happens if you don't (懲處、記過、扣分、零分、曠課…), from the
     subject's rules and notices that can be read here. */
  function penaltySentence(part, overview, items, details, options) {
    /* The act itself and its other names (打架 → 鬥毆、毆打), not its broad topic (手機 → 生活). */
    var subjectGroups = ruleTerms(part.subject + "會怎樣").groups;
    /* 「午休時間滑手機」: when it is done is not what is punished, so 午休 does not stand for the act. */
    var actGroups = subjectGroups.filter(function (g) { return !SITUATION_WORD.test(g.word); });
    if (actGroups.length) subjectGroups = actGroups;
    var forms = unique([].concat.apply([part.subject], subjectGroups.map(function (g) { return g.forms; }))
      .concat(Synonyms ? Synonyms.expand(part.subject) : []).map(compact)).filter(function (f) { return f.length >= 2 && ALWAYS_GENERIC.indexOf(f) === -1 && !/^(?:生活|作息|3c)$/i.test(f); });
    var rows = rank(part.subject, items, details, options).slice(0, 8);
    /* Penalties are written in the handbook: its 獎懲 chapters are read first, then the subject's
       own chapters, and notices only when the handbook says nothing. */
    var ranked = {}; rows.forEach(function (row) { ranked[row.item.id] = true; });
    penaltyDocs(items, part.subject).forEach(function (item) { if (!ranked[item.id] && (details || {})[item.id]) rows.push({ item: item, detail: details[item.id], penaltyDoc: true }); });
    var docFirst = function (row) { return row.penaltyDoc ? 0 : isSchoolDoc(row.item) ? 1 : 2; };
    rows = rows.map(function (row, i) { return { row: row, i: i }; }).sort(function (a, b) { return docFirst(a.row) - docFirst(b.row) || a.i - b.i; }).map(function (x) { return x.row; });
    var pool = [];
    rows.forEach(function (row) { if (isSchoolDoc(row.item)) detailSegments(row.detail || (details || {})[row.item.id]).forEach(function (seg) { if (!formTemplate(seg.text)) pool.push({ text: seg.text, id: row.item.id, about: true }); }); });
    (overview.evidence || []).forEach(function (row) { pool.push({ text: row.text, id: row.announcement_id }); });
    rows.forEach(function (row) { if (!isSchoolDoc(row.item)) detailSegments(row.detail || (details || {})[row.item.id]).forEach(function (seg) { if (!formTemplate(seg.text)) pool.push({ text: seg.text, id: row.item.id, about: true }); }); });
    /* A penalty sentence that names the subject (考試舞弊者，記大過) beats one that only sits in the
       same document (記大過以上通知家長). A list item counts with its heading (記小過：(一)考試…). */
    var hit = null, loose = null;
    var mentions = function (text) { var c = compact(String(text).replace(/[（(]\s*不(?:含|包括|包含)[^)）]*(?:[)）]|$)/g, "")); return forms.some(function (f) { return c.indexOf(f) !== -1; }); };
    var titleAbout = {};
    rows.forEach(function (row) { if (mentions(row.item.title || "")) titleAbout[row.item.id] = true; });
    /* Headings carry across a document's segments, so frame each document's segments in order. */
    var framedPool = [], byDoc = {};
    pool.forEach(function (row) { var key = row.id + (row.about ? ":d" : ":e"); (byDoc[key] = byDoc[key] || { id: row.id, about: row.about, texts: [] }).texts.push(row.text); });
    Object.keys(byDoc).forEach(function (key) {
      var doc = byDoc[key], list = [];
      doc.texts.forEach(function (t) { var s = sentences(t); (s.length > 1 ? s : [t]).forEach(function (x) { list.push(x); }); });
      framedPool.push({ id: doc.id, about: doc.about, framed: withHeadings(list) });
    });
    framedPool.forEach(function (row) {
      if (hit) return;
      row.framed.forEach(function (s) {
        if (hit) return;
        /* 「全勤獎資格：未有缺曠課…紀錄」 is an award condition, not a penalty. */
        var penal = Composer.PENALTY.test(s.ctx) && PENALTY_TEXT.test(s.ctx) && !/全勤|遴選|獎資格|模範生/.test(s.ctx) &&
          (/未|逾期|沒有|不依|違反|遲交|缺交|不交|拒|情形之一|者/.test(s.ctx));
        if (!penal) return;
        if (/銷過|改過/.test(s.ctx)) return;   // clearing a penalty is not the penalty
        var text = framedText(s);
        if (mentions(s.text)) { hit = { text: text, id: row.id }; return; }
        if (!loose && row.about && titleAbout[row.id] && /未|逾期|沒有|不依|遲交|缺交|不交|拒/.test(s.ctx)) loose = { text: text, id: row.id };
      });
    });
    hit = hit || loose;
    if (!hit) return null;
    /* The same act can be punished at two degrees (輕微記警告、嚴重記小過): say both. */
    var more = [], hitForms = forms.filter(function (f) { return f.length >= 3 && compact(hit.text).indexOf(f) !== -1; });
    framedPool.forEach(function (row) {
      if (row.id !== hit.id) return;
      row.framed.forEach(function (s) {
        var text = framedText(s);
        if (more.length >= 2 || text === hit.text || !hitForms.some(function (f) { return compact(s.text).indexOf(f) !== -1; }) || !Composer.PENALTY.test(s.ctx) || !PENALTY_TEXT.test(s.ctx) || /銷過|改過/.test(s.ctx)) return;
        more.push(text);
      });
    });
    var item = (items || []).filter(function (it) { return it && it.id === hit.id; })[0] || {};
    return { text: hit.text, item: item, more: more };
  }
  /* 「違規的後果：…情節輕微記警告、嚴重記小過（嘉中學生手冊〈學生獎懲規定〉）。」 */
  function penaltyAside(hit, source, said) {
    var list = [penaltyClause(hit.text)].concat((hit.more || []).map(function (t) { return penaltyClause(t); })).map(function (t) { return dedupeText(clean(t)).replace(/[。；;，、\s]+$/, ""); }).filter(Boolean);
    if (!list.length) return "違規的後果：" + said.text;
    /* The same act at two degrees shares its beginning: say it once (…情節輕微者，記警告；嚴重者則記小過). */
    if (list.length === 2) {
      var n = 0; while (n < list[0].length && n < list[1].length && list[0][n] === list[1][n]) n++;
      if (n >= 10) list = [list[0], list[1].slice(n).replace(/者，/, "者則")];
    }
    return "違規的後果：" + list.join("；") + "（" + source + "）。";
  }
  function consequenceSection(part, overview, items, details, options, shown) {
    var ask = "「" + part.clause.replace(/[？?]$/, "") + "」";
    var hit = penaltySentence(part, overview, items, details, options);
    /* The main answer is the rule and already says what is done on a violation (記警告、週輔…): nothing to add. */
    if (!hit && overview.mode === "rule" && CONCRETE_PENALTY.test((overview.answer_lines || []).join(" "))) return null;
    /* The main answer already quotes this penalty: saying it twice adds nothing. */
    var quoted = compact((overview.answer_lines || []).concat((overview.evidence || []).map(function (e) { return e.text; })).join(" "));
    if (hit && quoted && quoted.indexOf(compact(hit.text).replace(/[。．.]$/, "")) !== -1) return null;
    if (hit) {
      var source = isSchoolDoc(hit.item) ? (hit.item.school_name || "") + docLabel(hit.item).replace(/的〈/, "〈") : sourceLabel(hit.item).replace(/^根據/, "");
      var said = Composer.consequence({ query: part.clause, text: penaltyClause(hit.text), source: source });
      var src = hit.item.id ? [{ id: hit.item.id, title: clean(hit.item.title || ""), date: String(hit.item.date || "").slice(0, 10), school_name: hit.item.school_name || "", url: hit.item.url || "" }] : [];
      var extraText = (hit.more || []).length ? " 另外，" + hit.more.map(function (t) { return endSentence(penaltyClause(t).slice(0, 160)); }).join(" ") : "";
      return { layer: "penalty", label: "「" + part.aspect.label + "」", aspect: "consequence", summary: said.text + extraText, text: penaltyAside(hit, source, said), sources: src.filter(function (s) { return !shown[s.id]; }) };
    }
    /* No readable text, but a notice's labels say one of its segments is a penalty. */
    if (Tokens) {
      var asked = Tokens.tokenizeQuestion(part.subject + "沒交會怎樣");
      var labelled = (items || []).map(function (item) { return { item: item, hit: item && item.tokens ? Tokens.match(item.tokens, asked) : null }; })
        /* Penalties are written in the handbook, or in the subject's own notice (閱讀心得 → its 繳交流程),
           not in a scholarship notice that happens to have a penalty segment. */
        .filter(function (row) { return row.hit && row.hit.segment && row.hit.kinds && row.hit.segment.k.indexOf("penalty") !== -1 && !TITLE_RESULT.test(clean(row.item.title || "")) &&
          (isSchoolDoc(row.item) || compact(row.item.title || "").indexOf(compact(part.subject)) !== -1); })
        .sort(function (a, b) { return b.hit.score - a.hit.score || String(b.item.date || "").localeCompare(String(a.item.date || "")); })[0];
      if (labelled) {
        var it = labelled.item, label = isSchoolDoc(it) ? (it.school_name || "") + docLabel(it).replace(/的〈/, "〈") : sourceLabel(it).replace(/^根據/, "");
        /* The member text is loaded: quote the penalty itself instead of telling them to log in. */
        var seg = (details || {})[it.id] ? quoteUnits(detailSegments(details[it.id])).filter(function (u) { return u.index === labelled.hit.segment.s; })[0] : null;
        if (seg && !boilerplate(seg.text, "")) {
          var quoted = Composer.consequence({ query: part.clause, text: seg.text, source: label });
          return { layer: "penalty", label: "「" + part.aspect.label + "」", aspect: "consequence", summary: quoted.text,
            text: "違規的後果：" + (quoted.found ? quoted.text : endSentence(seg.text.slice(0, 200)) + "（" + label + "）"),
            sources: shown[it.id] ? [] : [{ id: it.id, title: clean(it.title || ""), date: String(it.date || "").slice(0, 10), school_name: it.school_name || "", url: it.url || "" }] };
        }
        return { layer: "penalty", label: "「" + part.aspect.label + "」", aspect: "consequence", summary: "",
          text: "違規的後果：有罰則，" + label + "的第 " + (labelled.hit.segment.s + 1) + " 段寫到罰則，點開看；登入後我可以直接引用。",
          sources: shown[it.id] ? [] : [{ id: it.id, title: clean(it.title || ""), date: String(it.date || "").slice(0, 10), school_name: it.school_name || "", url: it.url || "" }] };
      }
    }
    var tease = Composer.consequence({ query: part.clause, text: "" }).text;
    var where = aspectDocument(part, items, details, options) || ((overview.layer === "rule" || overview.mode === "rule_pointer") && (overview.sources || [])[0]) || null;
    var hint = where ? " 真的想知道細節，可以看〈" + clean(where.title).split("›").pop().trim() + "〉。" : "";
    return { layer: "tease", label: "「" + part.aspect.label + "」", aspect: "consequence", summary: "", text: "違規的後果：" + tease + hint,
      sources: where && !shown[where.id] ? [where] : [] };
  }
  /* 「你查的是得獎名單」「不是這個」「找錯了」: the user says the last answer missed. Re-ask the
     previous question without what was shown, and without result lists unless it asked for them. */
  var CORRECTION = /^(?:你|妳)?(?:查|找|給|回|答)(?:的|得|了)?(?:是|都是)|^(?:可是|但是?|那)?(?:我)?(?:不是要|要的不是|沒有要|不要(?:這個|這則|名單|結果|得獎))|不是(?:這個|這則|我要的|這樣|問這個)|答非所問|找錯|查錯|搞錯|弄錯|錯了|不對|牛頭不對馬嘴|沒回答到|我是問|我問的是/;
  function correction(question, previous) {
    var q = clean(question);
    if (!previous || !previous.query || !CORRECTION.test(q)) return null;
    var exclude = [];
    var result = previous.result || {};
    (result.sources || []).concat(result.related || []).forEach(function (row) { if (row && row.id) exclude.push(String(row.id)); });
    (result.also || []).forEach(function (row) { (row.sources || []).forEach(function (s) { if (s && s.id) exclude.push(String(s.id)); }); });
    var what = (q.match(/(得獎名單|名單|結果|去年|舊的|別間學校|比賽|活動)/) || [])[1] || "";
    var apology = what ? "抱歉，剛剛給的是" + what + "，不是你要的。我重新找：" : "抱歉，剛剛沒答到重點。我重新找：";
    return { query: previous.query, exclude: unique(exclude), dropResults: !ASKS_RESULT.test(previous.query), apology: apology };
  }
  /* ---------- Glyphs: emoji and dingbats from a notice (📜 🚨) are decoration, not text ---------- */
  var GLYPHS = /[\u{1F000}-\u{1FAFF}\u{2600}-\u{27BF}\u{2B00}-\u{2BFF}\u{FE0F}\u{200D}\u{20E3}\u{E0020}-\u{E007F}]/gu;
  function stripGlyphs(text) {
    return typeof text === "string" ? text.replace(GLYPHS, "").replace(/[ \t]{2,}/g, " ").replace(/^\s+|\s+$/g, "") : text;
  }
  function stripResultGlyphs(result) {
    if (!result || typeof result !== "object") return result;
    var fix = function (obj, keys) { keys.forEach(function (k) { if (obj && typeof obj[k] === "string") obj[k] = stripGlyphs(obj[k]); }); };
    fix(result, ["summary"]);
    if (result.reply) {
      fix(result.reply, ["text", "tail", "source"]);
      if (Array.isArray(result.reply.bullets)) result.reply.bullets = result.reply.bullets.map(stripGlyphs);
      (result.reply.paragraphs || []).forEach(function (p) { fix(p, ["text", "tail", "source", "heading"]); if (Array.isArray(p.bullets)) p.bullets = p.bullets.map(stripGlyphs); (p.asides || []).forEach(function (a, i) { if (typeof a === "string") p.asides[i] = stripGlyphs(a); else fix(a, ["text"]); }); });
    }
    (result.also || []).forEach(function (row) { fix(row, ["text", "summary"]); });
    return result;
  }
  /* ---------- 「閱讀心得怎麼寫」「閱讀心得沒寫會怎樣」: the subject's own notice tells the story ----------
     When the school's rules have nothing on the subject but a current notice is named after it (繳交流程、時程),
     that notice is the answer: what to do (its lines, tidied), who, by when; the calendar's dates follow as one
     supporting paragraph. A question about what happens if you don't says plainly that nothing is written, and
     what the notice does ask for. */
  function storyLines(units) {
    var kept = [];
    units.forEach(function (u) {
      var t = stripGlyphs(clean(u.text)).replace(/^[\s*※＊]+/, "");
      if (!/[一-鿿A-Za-z0-9]/.test(t) || /^注意(?:事項)?\s*[：:]?$/.test(t) || SIGNATURE_LINE.test(t)) return;
      kept.push(t);
    });
    var merged = [];
    kept.forEach(function (t) {
      var last = merged[merged.length - 1];
      if (last && last.open && !LIST_START.test(t)) { last.text += "；" + t; last.parts = true; }
      else if (last && /[：:]$/.test(last.text) && !LIST_START.test(t)) { last.text += t; last.open = true; }
      else merged.push({ text: t });
    });
    return merged.map(function (m) {
      var t = Composer && Composer.stripNumbering ? Composer.stripNumbering(m.text) : m.text;
      t = t.replace(/連結如下\s*[：:]\s*/g, "連結：").replace(/\s*([，。；、！？：])\s*/g, "$1").replace(/\s+「/g, "「").replace(/」\s+/g, "」").replace(/[：:]$/, "");
      t = t.replace(/[；;]。$/, "。");
      var open = (t.match(/[（(]/g) || []).length, close = (t.match(/[）)]/g) || []).length;
      if (open > close) t = t.replace(/[。；]?$/, "）。");
      else if (close > open) t = t.replace(/[）)]/, "");
      return /(?:https?:\/\/\S+|[。！？])$/.test(t) ? t : t + "。";
    }).filter(function (t) { return compact(t).length >= 4; });
  }
  var STORY_CUE = /方式|流程|步驟|格式|字數|上傳|繳交|交至|填寫|系統|檔名|範本|模板|規格|頁數|A4|投稿|報名|網站|連結|期限|截止|時間|日期|對象/;
  function storyPick(lines) {
    if (lines.length <= 6) return lines;
    var cued = lines.filter(function (l) { return STORY_CUE.test(l); });
    return (cued.length ? cued : lines).slice(0, 7);
  }
  /* ---------- 「嘉中有幾位老師」「學校有幾個班」「有多少學生」: counts written on the school's own introduction page ----------
     Only the plain count question is handled here; the number is quoted from the school page that states it
     (簡介 before the older 校務發展計畫), and when the pages give no such count that is said, not guessed. */
  var COUNT_WORD = { teacher: "老師的人數", student: "學生的人數", classes: "班級數", staff: "教職員工的人數" };
  var COUNT_FULL = /^(?:請問)?(?:嘉義高級中學|嘉義女子高級中學|嘉義高中|嘉義女中|嘉中|嘉女|學校|本校|全校)?(?:現在|目前|大概|大約)?(?:總共|一共|共)?(?:有)?(?:(?:幾|多少)(?:位|個|名|人)?(?:專任|正式)?(老師|教師|學生|同學|班級|班|教職員工|教職員)|(老師|教師|學生|班級|教職員工|教職員)(?:的)?(?:人數|總數|數量|有幾|有多少)(?:人|位|個)?)(?:嗎)?$/;
  function countKind(query, options) {
    var q = clean(query).replace(/[？?。！!，,\s]+/g, "");
    if (options && options.scopeLabel && String(options.scopeLabel).length >= 2) q = q.split(String(options.scopeLabel)).join("");
    var m = q.match(COUNT_FULL);
    if (!m) return "";
    var w = m[1] || m[2];
    return /老師|教師/.test(w) ? "teacher" : /學生|同學/.test(w) ? "student" : /教職員/.test(w) ? "staff" : "classes";
  }
  var COUNT_PAGE = /簡介|校務發展|學校概況|校況/;
  function countPages(items, schoolId) {
    return (items || []).filter(function (it) { return it && it.kind === "school_info" && (!schoolId || !itemSchool(it) || itemSchool(it) === schoolId) && COUNT_PAGE.test(clean(it.title || "")) && !/音樂班|成員|會長|輔導室|進修部/.test(clean(it.title || "")); })
      .sort(function (a, b) { return (/簡介/.test(b.title) ? 1 : 0) - (/簡介/.test(a.title) ? 1 : 0); });
  }
  function countClauses(text) {
    var sentence = (clean(text).split(/[。\n]/).filter(function (x) { return /\d+\s*(?:餘|多)?\s*[人班]/.test(x) && /學生|教職員|班級|班/.test(x); }));
    return sentence.reduce(function (acc, x) { return acc.concat(x.split(/[，,；;]/).map(clean)); }, []);
  }
  function schoolCountAnswer(query, items, details, options) {
    var kind = countKind(query, options);
    if (!kind) return null;
    var schoolId = options && options.schoolId || "", scope = clean(options && options.scopeLabel || SCHOOL_SHORT[schoolId] || "學校");
    var pages = countPages(items, schoolId), found = null;
    var numClause = function (c, noun) { return new RegExp(noun + "[^，。]{0,6}?\\d[\\d,]*\\s*(?:餘|多)?\\s*人").test(c); };
    pages.forEach(function (page) {
      if (found || !(details || {})[page.id]) return;
      var clauses = countClauses(detailText(details[page.id])), hit = null, staff = null;
      if (kind === "student") hit = clauses.filter(function (c) { return numClause(c, "學生"); })[0];
      else if (kind === "classes") {
        var from = -1; clauses.forEach(function (c, i) { if (from < 0 && /班級數|編制|\d+\s*班/.test(c) && /\d+\s*班/.test(c)) from = i; });
        if (from >= 0) hit = clauses.slice(from, from + 2).filter(function (c) { return /\d+\s*班/.test(c); }).join("，");
      } else if (kind === "staff" || kind === "teacher") {
        var teacher = clauses.filter(function (c) { return /教師\s*[\d,]+\s*(?:餘|多)?\s*(?:人|位)/.test(c) || /專任教師[^，。]{0,4}?\d/.test(c); })[0];
        staff = clauses.filter(function (c) { return numClause(c, "教職員工"); })[0];
        hit = kind === "teacher" ? teacher : staff || teacher;
      }
      if (hit || staff) found = { page: page, hit: hit || "", staff: staff || "" };
    });
    var src = found ? [Object.assign({}, found.page, { note: "學校網頁" })] : [];
    var tidyNum = function (c) { return clean(c).replace(/^目前本校|^本校|^目前/, "").replace(/(\d)(餘|多)人/, "$1 $2人").replace(/(\d)\s*人/, "$1 人").replace(/(\d)班/g, "$1 班"); };
    var pageName = found ? "〈" + clean(found.page.title).replace(/^關於[^›]*›\s*/, "") + "〉" : "";
    var text, bullets = [], absent = false;
    if (found && found.hit && kind !== "teacher") {
      text = kind === "student" ? scope + tidyNum(found.hit).replace(/^學生/, "學生有 ") + "。" : scope + (kind === "classes" ? tidyNum(found.hit).replace(/^日間部班級數/, "日間部有 ") : tidyNum(found.hit)) + "。";
      if (kind === "classes") {
        var day = (found.hit.match(/班級數\s*(\d+)\s*班/) || [])[1], eve = (found.hit.match(/進修部\s*(\d+)\s*班/) || [])[1], all = (found.hit.match(/合計\s*(\d+)\s*班/) || [])[1];
        if (day) text = scope + "日間部 " + day + " 班" + (eve ? "，另有進修部 " + eve + " 班" : "") + (all ? "，合計 " + all + " 班" : "") + "。";
      }
      if (kind === "staff") text = scope + tidyNum(found.hit).replace(/^教職員工/, "教職員工有 ") + "。";
      text = text.replace(/有 +/, "有 ");
    } else if (found && found.hit && kind === "teacher") text = scope + tidyNum(found.hit) + "。";
    else if (found && found.staff && kind === "teacher") {
      text = scope + "的資料裡沒有單獨寫老師的人數。" + scope + "簡介寫的是" + tidyNum(found.staff).replace(/^教職員工(?:有)?\s*/, "教職員工 ") + "（包含行政人員等，不只老師）。";
      var depts = (items || []).filter(function (it) { return it && it.kind === "school_info" && /師資/.test(clean(it.title || "")) && (!schoolId || itemSchool(it) === schoolId); });
      if (depts.length) bullets.push("各科的師資名單在學校網頁各科的「師資陣容」「師資簡介」頁，那裡沒有全校的總數。");
    } else { text = scope + "的資料裡沒有寫" + COUNT_WORD[kind] + "。"; absent = true; }
    var out = { status: absent ? "insufficient" : "answered", mode: "school_count", query: query, key_points: [], related: [], notes: [], plan: questionPlan(query), summary: text, answer_lines: [text], evidence: [],
      sources: src, also: [], confidence: absent ? "low" : "medium", limitation: absent ? "" : "引用學校網頁的簡介；學校網頁上的人數、班數不一定是最新的。", layers_checked: ["school_info"] };
    if (absent) out.absent_terms = [COUNT_WORD[kind]];
    out.reply = { text: text, bullets: bullets, tail: found && !absent ? "" : "", source: found ? "資料來源：" + clean(found.page.school_name || scope) + "學校網頁" + pageName : "" };
    if (!out.reply.source) delete out.reply.source;
    return out;
  }
  /* 「閱讀心得截止日」「閱讀心得要交到哪裡」「閱讀心得字數」: one plain ask about a subject that has its own notice. */
  var DIRECT_ASKS = [
    { id: "format", re: /字數|格式|頁數|幾頁|幾個字|要寫多少|要寫幾|版面|字型/ },
    { id: "where", re: /要?[交繳]到哪[裡裏]?|哪[裡裏][交繳]|要?在哪[裡裏]?[交繳]|[交繳]去哪[裡裏]?|[交繳]在哪[裡裏]?|要?上傳到哪[裡裏]?|在哪[裡裏]?上傳|繳交地點/ },
    { id: "deadline", re: /截止|期限|什麼時候[交繳]|何時[交繳]|幾號[交繳]|哪天[交繳]|最晚/ }
  ];
  function directNoticeAsk(query, items, details, options) {
    var q = clean(query), hit = DIRECT_ASKS.filter(function (a) { return a.re.test(q); })[0];
    if (!hit || personalDataQuery(q)) return null;
    var bare = q.replace(new RegExp(DIRECT_ASKS.map(function (a) { return a.re.source; }).join("|"), "g"), " ").replace(/日$/, "");
    var subject = clauseSubject(bare);
    if (!subject || subject.length < 2) return null;
    var overview = answerCore(subject, items, details, options) || { status: "insufficient" };
    var split = { subject: subject, parts: [{ clause: q, subject: subject, aspect: { id: hit.id } }], formatWord: (q.match(/字數|格式|頁數/) || ["字數與格式"])[0] };
    return noticeStory(query, split, overview, items, details, options);
  }
  function storySubject(query) {
    var split = splitQuestion(query);
    if (split) return split.parts.some(function (p) { return /^(?:method|deadline|consequence)$/.test(p.aspect.id); }) ? split.subject : "";
    var q = clean(query), hit = DIRECT_ASKS.filter(function (a) { return a.re.test(q); })[0];
    if (!hit) return "";
    var subject = clauseSubject(q.replace(new RegExp(DIRECT_ASKS.map(function (a) { return a.re.source; }).join("|"), "g"), " ").replace(/日$/, ""));
    return subject && subject.length >= 2 ? subject : "";
  }
  /* Notices named after the subject (…閱讀心得繳交流程…), newest first, from the last ~10 months, not result lists. */
  /* The subject and its synonyms (3+ characters); a broad word (比賽, 競賽, 活動) is never a subject to answer from one notice. */
  function storyForms(subject) {
    var s0 = compact(subject);
    if (s0.length < 2 || ALWAYS_GENERIC.indexOf(s0) !== -1 || /^(?:比賽|競賽|大賽|活動|營隊|講座|研習|考試|課程|申請|報名)$/.test(s0) || isGeneric(s0, corpusStats)) return [];
    return unique([s0].concat((Synonyms ? Synonyms.concepts(subject) : []).map(compact).filter(function (f) { return f.length >= 3; })));
  }
  var STORY_TITLE = /繳交|流程|須知|辦法|要點|說明|方式|格式|實施|計畫|簡章|規定|注意|時程/;
  function storyNotices(subject, items, options) {
    var asOf = options && /^\d{4}-\d{2}-\d{2}$/.test(String(options.asOf || "")) ? options.asOf : new Date().toLocaleDateString("en-CA", { timeZone: "Asia/Taipei" });
    var forms = storyForms(subject);
    if (!forms.length) return [];
    return (items || []).filter(function (it) {
      var day = String(it && (it.date || it.first_seen) || "").slice(0, 10);
      return it && !isSchoolDoc(it) && it.kind !== "school_service" && !TITLE_RESULT.test(clean(it.title || "")) && STORY_TITLE.test(clean(it.title || "")) && /^\d{4}-\d{2}-\d{2}$/.test(day) && day <= asOf &&
        (Date.parse(asOf) - Date.parse(day)) / 86400000 <= 300 && forms.some(function (f) { return compact(it.title || "").indexOf(f) !== -1; }) &&
        (!options || !options.schoolId || !itemSchool(it) || itemSchool(it) === options.schoolId);
    }).sort(function (a, b) { return String(b.date || b.first_seen).localeCompare(String(a.date || a.first_seen)); });
  }
  function noticeStory(query, split, overview, items, details, options) {
    if (!Composer || !split || personalDataQuery(query)) return null;
    var kinds = split.parts.map(function (p) { return p.aspect.id; }), askDeadline = kinds.indexOf("deadline") !== -1, askFormat = kinds.indexOf("format") !== -1;
    var wantsHow = split.parts.some(function (p) { return /^(?:method|deadline|where|format)$/.test(p.aspect.id); }), wantsLoss = split.parts.some(function (p) { return p.aspect.id === "consequence"; });
    if (!wantsHow && !wantsLoss) return null;
    if (overview.status === "answered" && overview.mode && !/^(?:browse|calendar|rule_pointer|notice_howto)$/.test(overview.mode) && !(overview.mode === "rule" && onlyLinkTitles(overview, details))) return null;
    var asOf = options && /^\d{4}-\d{2}-\d{2}$/.test(String(options.asOf || "")) ? options.asOf : new Date().toLocaleDateString("en-CA", { timeZone: "Asia/Taipei" });
    var forms = storyForms(split.subject);
    if (!forms.length) return null;
    var row = storyNotices(split.subject, items, options).filter(function (it) { return (details || {})[it.id]; })[0];
    if (!row) return null;
    var detail = details[row.id], units = quoteUnits(detailSegments(detail)).filter(function (u) { return !(u.meta && u.meta.source_type === "attachment"); });
    var lines = storyLines(units);
    /* One notice for two contests (小論文 and 閱讀心得): only the asked contest's section is told. */
    if (!/小論文/.test(query) && !/小論文/.test(split.subject)) {
      var own = -1, other = -1;
      lines.forEach(function (l, k) { if (own < 0 && compact(l).indexOf(compact(split.subject)) !== -1) own = k; });
      if (own >= 0) { lines.forEach(function (l, k) { if (other < 0 && k > own && /小論文/.test(l)) other = k; }); lines = lines.slice(own, other > own ? other : lines.length); }
    }
    if (!lines.length) return null;
    var scope = clean(row.school_name || options && options.scopeLabel || "學校"), day = String(row.date || row.first_seen).slice(0, 10);
    var shortDay = Number(day.slice(5, 7)) + "/" + Number(day.slice(8, 10));
    var ref = scope + " " + Number(day.slice(5, 7)) + " 月 " + Number(day.slice(8, 10)) + " 日的公告〈" + clean(row.title) + "〉";
    var fields = noticeFields({ item: row, detail: detail }), slots = fields && fields.slots || {};
    var joinedLines = compact(lines.join(""));
    var bullets = storyPick(lines);
    if (slots.audience && clean(slots.audience.value).length <= 12 && joinedLines.indexOf(compact(slots.audience.value)) === -1) bullets.push("對象：" + clean(slots.audience.value) + "。");
    if (slots.deadline && clean(slots.deadline.value).length <= 30 && /^\d+年\d+月\d+日/.test(clean(slots.deadline.value)) && joinedLines.indexOf(compact(slots.deadline.value).replace(/^\d+年/, "")) === -1) bullets.push("期限：" + clean(slots.deadline.value) + "。");
    var files = (detail.attachments || []).map(function (a) { return clean(a && a.filename || ""); }).filter(Boolean);
    var fileNote = files.length ? "公告附件「" + files[0] + "」" + (files.length > 1 ? "等 " + files.length + " 個檔案" : "") + "本站讀不到內容，格式、字數等要求如果寫在附件裡，請點開公告下載來看。" : "";
    /* The school's own page named after the subject says which office to ask. */
    var page = (items || []).filter(function (it) { return it && it.kind === "school_info" && forms.some(function (f) { return compact(String(it.title || "").split("›").pop()).indexOf(f) !== -1; }); })[0];
    var office = page ? howtoOffice(page.title) : "";
    var calendar = calendarLayer(split.subject, items, options, asOf), also = [];
    var calText = calendar && calendar.status === "answered" && calendar.mode === "browse" ? clean(calendar.summary || "").replace(/^(已經過了[：:])?依[^，]{1,12}行事曆，/, function (m, past) { return past ? "（已經過了）" : ""; }) : "";
    if (/^（已經過了）/.test(calText)) calText = calText.replace(/^（已經過了）/, "") + "（已經過了）";
    if (calText) also.push({ layer: "calendar", label: "行事曆", summary: calText, text: "行事曆上的相關日期：" + calText, sources: (calendar.sources || []).slice(0, 3) });
    var formatFound = false, lead, extra = "", onlyKind = kinds.length === 1 ? kinds[0] : "";
    if (onlyKind === "deadline") {
      var dlines = lines.filter(function (l) { return /期限|截止|[日號點時]前|另行公告/.test(l); });
      if (dlines.length) bullets = dlines;
    } else if (onlyKind === "format") {
      var flines = lines.filter(function (l) { return /字數|格式|頁數|A4|字型|版面/.test(l); });
      bullets = flines.length ? flines : lines.filter(function (l) { return /檔名/.test(l); });
      formatFound = !!flines.length;
    }
    var lossAsk = split.parts.filter(function (p) { return p.aspect.id === "consequence"; })[0];
    if (wantsLoss) {
 var submitType = /繳交|繳|交/.test(clean(row.title)) && slots.deadline && clean(slots.deadline.value).length <= 30 && /^\d+年\d+月\d+日/.test(clean(slots.deadline.value));
      var dl = submitType ? "期限是 " + clean(slots.deadline.value).replace(/^\d+年/, "").replace(/(\d+)月(\d+)日/, "$1/$2").replace(/下午\s*(\d+):00/, "下午 $1 點") : "";
      dl = dl.replace(/期限是 (\d+\/\d+)(?=下午)/, "期限是 $1 ");
      var lossText = scope + "的公告和規定裡沒有寫" + split.subject + "沒做的處置。" +  (submitType ? "不過公告要求" + (slots.audience && clean(slots.audience.value).length <= 12 ? clean(slots.audience.value) : "") + "要繳交，" + dl + "（" + shortDay + " 公告）。" : "") + (office ? "有問題可以問" + office + "。" : "");
      var pen = penaltySentence(lossAsk, overview, items, details, options);
      if (pen) { var cs = consequenceSection(lossAsk, overview, items, details, options, {}); if (cs && cs.text) lossText = cs.text; }
      if (wantsHow) { extra = lossText; lead = "照" + ref + "的說明："; }
      else { lead = lossText; bullets = []; fileNote = ""; }
    } else if (onlyKind === "deadline") { lead = "依" + ref + "："; fileNote = ""; }
    else if (onlyKind === "format") {
      lead = formatFound ? "照" + ref + "的說明：" : scope + "的公告內文沒有寫" + (split.formatWord || "字數與格式") + "的要求" + (bullets.length ? "，只有提到：" : "。");
      if (!formatFound && office) fileNote += "有問題可以問" + office + "。";
    } else lead = "照" + ref + "的說明：";
    var tailParts = [extra, fileNote].filter(Boolean);
    var src = Object.assign({}, row, { note: "公告" });
    var out = { status: "answered", mode: "notice_howto", query: query, key_points: [], related: [], notes: [], plan: questionPlan(query), summary: lead + bullets.join(""),
      answer_lines: bullets.slice(), evidence: lines.slice(0, 4).map(function (t) { return { text: t, announcement_id: row.id, title: row.title, score: 10, source_meta: { source_type: "content" } }; }),
      sources: [src], also: also, confidence: "high", limitation: "引用學校官網公告；日期與要求以學校最新公告為準。", layers_checked: ["announcement", "calendar"],
      split: { subject: split.subject, aspects: split.parts.map(function (p) { return p.aspect.id; }) } };
    out.reply = { text: lead, bullets: bullets, tail: tailParts.join(""), source: sourceNote(out, 1) };
    return out;
  }
  function answerParts(query, split, items, details, options) {
    var overview = answerCore(split.subject, items, details, options) || { status: "insufficient", evidence: [], sources: [] };
    var story = noticeStory(query, split, overview, items, details, options);
    if (story) return story;
    /* The subject alone found a rule: read that rule again with the whole question, so the clauses about what
       happens to a violator and the note on 「沒被抓到」 come with it. */
    if (overview.mode === "rule" && (overview.sources || [])[0] && !personalDataQuery(query)) {
      var whole = ruleAnswer(query, [{ item: overview.sources[0], score: 0, penaltyDoc: true }], details || {});
      if (whole && whole.mode === "rule" && (whole.sources || [])[0] && whole.sources[0].id === overview.sources[0].id)
        overview = Object.assign({}, overview, { summary: whole.summary, answer_lines: whole.answer_lines, evidence: whole.evidence, notes: whole.notes });
      /* 「運動服忘記帶」: the subject's rule says nothing of forgetting it (the whole question finds no clause), so it is not the answer. */
      else if (!whole && FORGOT_ASK.test(query) && !/記過|警告|懲處|處罰|處分/.test(query) && !/忘記|忘了|攜帶|帶來|沒帶|未帶|代替|替代|臨時|補發|補辦|登記/.test(clean((overview.answer_lines || []).join(" ")))) overview = { status: "insufficient", evidence: [], sources: [], related: [] };
    }
    /* The handbook has no such rule but names the one that governs it (嘉女 試場規則): that, not an unrelated notice, is the answer. */
    if (overview.mode !== "rule" && !personalDataQuery(query)) {
      var named = namedRuleAnswer(query, (Array.isArray(items) ? items : []).filter(isSchoolDoc), details || {});
      if (named) overview = Object.assign({}, named, { layer: "rule" });
    }
    var shown = {};
    (overview.sources || []).concat(overview.related || []).forEach(function (row) { shown[row.id] = true; });
    var sections = [];
    split.parts.forEach(function (part) {
      if (overview.named) return;   // the named rule above is the whole answer
      /* 「沒寫會怎樣」: look for a penalty first; none found → tease (and say where to look). */
      if (part.aspect.id === "consequence" && Composer) { var said = consequenceSection(part, overview, items, details, options, shown); if (said) sections.push(said); return; }
      var sub = part.subject + part.aspect.phrase, found = answerCore(sub, items, details, Object.assign({}, options, { tokenSubject: part.subject }));
      /* An aspect counts as answered only by a sentence that is about it (逾期、扣分… for 沒交會怎樣),
         not by the subject's overview again. */
      var text = clean(found && found.status === "answered" ? found.summary || "" : "");
      var onPoint = text && part.aspect.cues.test(text) && (found.sources || []).some(function (s) { return !shown[s.id] || found.mode === "rule"; });
      if (onPoint) {
        var sources = (found.sources || []).filter(function (s) { return !shown[s.id]; }).slice(0, 3);
        sources.forEach(function (s) { shown[s.id] = true; });
        sections.push({ layer: found.layer || "announcement", label: "「" + part.aspect.label + "」", aspect: part.aspect.id, summary: text,
          text: "「" + part.clause.replace(/[？?]$/, "") + "」：" + text, sources: sources.length ? sources : (found.sources || []).slice(0, 1) });
      } else {
        /* No sentence says it here (the text may be in the notice or its file): point to the
           document most likely to hold it, e.g. a 「…繳交流程」 notice for 「怎麼寫」. */
        var where = aspectDocument(part, items, details, options);
        var ask = "「" + part.clause.replace(/[？?]$/, "") + "」";
        /* The main answer is already the rule about this subject: that is where to look. */
        if (!where && overview.status === "answered" && (overview.layer === "rule" || overview.mode === "rule_pointer") && (overview.sources || [])[0]) where = overview.sources[0];
        /* One question, one rule answered in full above: no need to say it again. */
        if (where && shown[where.id] && overview.mode === "rule" && split.parts.every(function (p) { return p.clause === split.parts[0].clause; })) return;
        /* The main answer already holds sentences that say this very thing: no 「沒有直接寫」 note beside it. */
        var overviewText = clean((overview.answer_lines || []).join(" ") + " " + (overview.evidence || []).map(function (e) { return e.text; }).join(" "));
        if (where && shown[where.id] && overview.status === "answered" && overview.mode !== "rule_pointer" && part.aspect.cues.test(overviewText) && split.parts.length === 1) return;
        if (where && shown[where.id]) {
          sections.push({ layer: "same", label: "「" + part.aspect.label + "」", aspect: part.aspect.id, summary: "", sources: [],
            text: ask + "：我讀得到的內容沒有直接寫，最可能就寫在上面那份〈" + clean(where.title).split("›").pop().trim() + "〉裡。" });
          return;
        }
        sections.push(where
          ? { layer: "pointer", label: "「" + part.aspect.label + "」", aspect: part.aspect.id, summary: "", sources: [where],
              text: ask + "：我讀得到的內容沒有直接寫，最可能寫在〈" + clean(where.title).split("›").pop().trim() + "〉裡（在下方「參考資料」）。" }
          : { layer: "none", label: "「" + part.aspect.label + "」", aspect: part.aspect.id, summary: "", sources: [],
              text: ask + "：規定、行事曆、公告裡都沒有寫到，建議直接問導師或承辦處室。" });
      }
    });
    /* Several asks that point to the same document become one line. */
    var merged = [];
    sections.forEach(function (row) {
      var same = row.layer === "pointer" ? merged.filter(function (m) { return m.layer === "pointer" && m.sources[0].id === row.sources[0].id; })[0]
        : row.layer === "same" ? merged.filter(function (m) { return m.layer === "same" && m.text.split("：")[1] === row.text.split("：")[1]; })[0] : null;
      if (same) { same.text = same.text.replace(/：我讀得到/, "、" + row.text.split("：")[0] + "：我讀得到"); return; }
      merged.push(row);
    });
    sections = merged;
    /* Nothing was found about the subject itself: a notice that only answers the aspect (報名方式) for something else is no answer. */
    if (overview.status !== "answered") {
      var subjectGate = topicGate(split.subject, corpusStats);
      if (subjectGate) sections = sections.filter(function (row) { return !row.sources.length || row.sources.some(function (s) { return subjectGate.test(clean(s.title || "")); }); });
    }
    sections.forEach(function (row) { row.sources.forEach(function (s) { shown[s.id] = true; }); });
    (overview.also || []).forEach(function (row) { row.sources = (row.sources || []).filter(function (s) { return !shown[s.id] || row.layer !== "announcement"; }); });
    overview.also = (overview.also || []).filter(function (row) { return row.sources.length; });
    var result = Object.assign({}, overview, { query: query, split: { subject: split.subject, aspects: split.parts.map(function (p) { return p.aspect.id; }) } });
    result.also = sections.concat(overview.also || []);
    if (result.status !== "answered" && sections.some(function (s) { return s.sources.length; })) result.status = "answered";
    if (!clean(result.summary || "")) result.summary = "關於「" + split.subject + "」：";
    return result;
  }
  /* 翻找順序：先翻規定（學生手冊、校規、學校網頁），再翻行事曆（含課表），最後翻公告。
     三層都翻；第一個找到答案的當主答案，其他層找到的依同樣順序附在後面（result.also）。 */
  var EVENT_ASK = /運動會|校運|校慶|園遊會|晚會|營|比賽|競賽|大賽|盃|講座|演講|講堂|研習|工作坊|活動|博覽會|論壇|徵文|徵稿|甄選|選拔|奧林匹|奧賽|學生日|展覽|體驗/;
  /* 「根據嘉中 9 月 1 日的公告「X」，Y」 → 「嘉中 9 月 1 日的公告〈X〉提到：Y」 */
  /* An aside that only cites the legal basis (依據／實施依據／…字第…號函) or points at a page says nothing new;
     a bare 「還有 N 則相關公告」 is not an aside either. */
  var BASIS_ASIDE = /(?:^|[：:，。])\s*(?:實施)?依據[：:]|法源|字第[^，。]{0,20}號(?:函|令)|函頒|函示/;
  function informativeAside(row, main) {
    var body = clean(row.summary || "").replace(RELATED_NOTE, "").replace(/^根據.{1,30}?的公告「.+?」[，：]\s*/, "");
    if (!body) return false;
    if (BASIS_ASIDE.test(body) && body.length < 220) return false;
    /* A clause that names the asked act only inside 「(不含…遲到)」 says it is NOT covered. */
    var without = body.replace(/[（(]\s*不(?:含|包括|包含)[^)）]*(?:[)）]|$)/g, "");
    if (without !== body && main && main.query) {
      var groups = ruleTerms(main.query).groups || [], rest = compact(without);
      if (groups.length && !groups.some(function (g) { return g.forms.some(function (f) { return rest.indexOf(f) !== -1; }); })) return false;
    }
    if (/就是在講這個，點開看原文/.test(body) && main && (main.layer === "calendar" || main.mode === "calendar")) return false;
    return true;
  }
  function alsoSentence(label, summary) {
    var m = summary.match(/^根據(.{1,24}?)的公告「(.+?)」[，：]\s*(.*)$/);
    if (m) return m[1] + "的公告〈" + m[2] + "〉提到：" + m[3];
    var page = summary.match(/^(.{1,12})學校網頁的「/);
    return (page ? "學校網頁" : label) + "提到：" + summary;
  }
  var LAYER_LABELS = { rule: "學校規定", calendar: "行事曆", announcement: "公告" };
  var FILE_ASK = /表單|[填寫交]什麼表|申請表|申請書|同意書|表格|表件|下載|檔案|文件|簡章|格式|範本|PDF|pdf/;
  var CLOCK_ASK = /幾點|幾時幾分|什麼時間(?:開始|結束|到)|開到幾/;
  var CLOCK_TEXT = /\d{1,2}[:：]\d{2}|[上下]午\s*[一二三四五六七八九十\d]+\s*[時點]|[一二三四五六七八九十\d]+\s*點/;
  var HAS_TIME = /\d{1,2}\s*[\/／月]\s*\d{1,2}|\d{1,2}[:：]\d{2}|[一二三四五六七八九十\d]+\s*(?:月|日|號|週|天|點|時|節)|星期|週[一二三四五六日]|開學|結業|學期/;
  /* ---------- 誰是校長／主任／組長：學校網頁上公開的職稱與姓名 ----------
     官網「校長室」「處室簡介」頁寫著「陳元泰 校長」「衛生組長 王大明」；問的是職務的人名，就從學校網頁
     （school_info）拆出來回答。只認職稱旁邊的姓名，不碰學生資料；歷任校長、校史不在此列。 */
  var OFFICIAL_ROLE = /(副校長|校長|教務主任|學務主任|總務主任|輔導主任|實習主任|主任教官|[\u4e00-\u9fff]{2,3}組長|[\u4e00-\u9fff]{2,3}室主任)/;
  var OFFICIAL_WHO = /是誰|誰是|叫什麼|叫啥|名字|姓名|哪一?位|由誰|誰擔任|誰當|誰[？?]?$/;
  var OFFICIAL_PAST = /歷任|前任|歷屆|第[一二三四五六七八九十\d]+任|以前|過去|之前|上一任|從前/;
  var OFFICE_OF_ROLE = { "教務主任": "教務處", "學務主任": "學務處", "總務主任": "總務處", "輔導主任": "輔導室", "實習主任": "實習處", "主任教官": "教官室" };
  var NOT_A_NAME = /^(?:本校|現任|歷任|學校|新任|代理|前任|各位|全體|兼任|負責|核定|核准|簽|審核|由|擔任|召集|應|得|並|之|與|會同|以|及|兼|辦理|處理|秉承|指示|聯繫|諮詢|討論|主辦|批示|職掌|協助|督導|綜理|主持|召開|一人|二人|各)/;
  var NAME_TAIL = /(?:長|室|組|處|會|員|者|校|師|生|人|務|項|務)$/;
  function officialNames(text, role) {
    var out = [], lines = String(text || "").split(/\n+/).map(clean);
    function add(name, line) {
      name = clean(name);
      if (name.length < 2 || name.length > 4 || NOT_A_NAME.test(name) || NAME_TAIL.test(name.replace(/(?:小姐|先生|女士|老師)$/, ""))) return;
      if (!out.some(function (o) { return o.name === name; })) out.push({ name: name, line: line });
    }
    lines.forEach(function (line) {
      var m;
      if (role === "校長") {
        if ((m = line.match(/^([\u4e00-\u9fff]{2,4})\s*校長$/))) add(m[1], line);
        else if ((m = line.match(/(?:^|[\s，,；;])校長\s*[：:]\s*([\u4e00-\u9fff]{2,4})(?![\u4e00-\u9fff])/)) || (m = line.match(/^校長\s+([\u4e00-\u9fff]{2,4})(?![\u4e00-\u9fff])/))) add(m[1], line);
      } else {
        var re = new RegExp(role + "\\s*[：:]?\\s*([\\u4e00-\\u9fff]{2,4})(?![\\u4e00-\\u9fff])", "g");
        while ((m = re.exec(line))) add(m[1], line);
      }
    });
    return out;
  }
  /* ---------- 「有哪些課程」：把選課公告裡的課程表整理成清單 ----------
     公告的課程總表被抓成一長串（「科技 1 APCS…實作(實驗)及探索體驗2 Android…」）；逐項拆開、去掉編號，
     依科別分組列出，不貼破碎的原文。 */
  var LIST_ASK = /有(?:什麼|哪些|那些|哪幾|啥|些什麼)|有幾(?:門|種|個)|哪些|列出|整理|大致|大概|都有|包含|包括/;
  var LIST_SUBJECT = /課程|選修|科目|課/;
  function rawDetailText(record) {
    var raw = [];
    if (!record || typeof record !== "object") return "";
    (record.blocks || []).forEach(function (block) {
      if (!block) return;
      if (block.text) raw.push(block.text);
      (block.items || []).forEach(function (item) { raw.push(item); });
      (block.rows || []).forEach(function (row) { raw.push((row || []).join(" ")); });
    });
    (record.attachments || []).forEach(function (file) { if (file && file.embedded_text) raw.push(file.embedded_text); });
    return raw.join("\n").replace(/\s+/g, " ");
  }
  function courseListOf(record) {
    var text = rawDetailText(record), m, items = [], seen = {};
    if (!text) return null;
    var types = {};
    var typeRe = /課程(?:屬性|種類|類別)[：:]\s*([^議師]{2,20}?)(?=議題融入|師資來源|學分)/g;
    while ((m = typeRe.exec(text))) types[clean(m[1])] = true;
    ["通識性課程", "實作(實驗)及探索體驗", "專題探究", "跨域整合課程", "自主學習", "充實(增廣)性課程", "補強性課程", "加深加廣課程"].forEach(function (t) { if (text.indexOf(t) !== -1) types[t] = true; });
    var header = text.search(/序號\s*課程名稱\s*(?:課程)?(?:種類|類別|屬性)/);
    var typeList = Object.keys(types).sort(function (a, b) { return b.length - a.length; });
    if (header !== -1 && typeList.length) {
      var body = text.slice(header).replace(/^序號\s*課程名稱\s*(?:課程)?(?:種類|類別|屬性)/, ""), cut = body.search(/課程編號[：:]/);
      if (cut > 0) body = body.slice(0, cut);
      var re = new RegExp("(?:^|[^\\d])(\\d{1,2})\\s+(.{2,80}?)(" + typeList.map(function (t) { return t.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"); }).join("|") + ")", "g"), prevEnd = 0, group = "";
      while ((m = re.exec(body))) {
        var numAt = m.index + m[0].search(/\d/), gap = clean(body.slice(prevEnd, numAt));
        if (/^[\u4e00-\u9fff]{2,5}$/.test(gap)) group = gap;
        var name = clean(m[2]);
        if (!seen[name]) { seen[name] = true; items.push({ name: name, kind: m[3], group: group }); }
        prevEnd = m.index + m[0].length;
        re.lastIndex = prevEnd - 1;
      }
    }
    if (items.length < 3) {
      items = []; seen = {};
      var nameRe = /課程名稱\s*[：:]\s*中文名稱\s*[：:]\s*(.{2,60}?)\s*英文名稱/g;
      while ((m = nameRe.exec(text))) { var nm = clean(m[1]); if (!seen[nm]) { seen[nm] = true; items.push({ name: nm, kind: "", group: "" }); } }
    }
    return items.length >= 3 ? items : null;
  }
  function courseListAnswer(query, all, details, options) {
    var q = clean(query);
    if (!LIST_ASK.test(q) || !LIST_SUBJECT.test(q) || /什麼時候|何時|哪裡|在哪|怎麼|如何|幾點|截止|費用|多少錢|規定|可以|能不能/.test(q.replace(/大致上會有什麼/, ""))) return null;
    var schoolId = options && options.schoolId || "";
    var pool = all.filter(function (item) { return item && !isSchoolDoc(item) && (!schoolId || item.school === schoolId); });
    var ranked = rank(q, pool, details, options).slice(0, 10);
    if (!ranked.length) return null;
    var asOfDay = options && /^\d{4}-\d{2}-\d{2}$/.test(String(options.asOf || "")) ? options.asOf : new Date().toLocaleDateString("en-CA", { timeZone: "Asia/Taipei" });
    var top = ranked[0].score, hits = [];
    ranked.forEach(function (row) {
      if (row.score < top * 0.5 || !row.detail) return;
      var courses = courseListOf(row.detail);
      if (courses) hits.push({ row: row, courses: courses, key: row.score * (1 + freshness(row.item, asOfDay) / 60) });
    });
    if (!hits.length) return null;
    hits.sort(function (a, b) { return b.key - a.key; });
    var best = hits[0], item = best.row.item, groups = [], byGroup = {};
    best.courses.forEach(function (c) {
      var g = c.group || "";
      if (!byGroup[g]) { byGroup[g] = { label: g, names: [] }; groups.push(byGroup[g]); }
      byGroup[g].names.push(c.name);
    });
    var bullets = groups.map(function (g) { return (g.label ? g.label + "：" : "") + g.names.join("、"); });
    var kinds = unique(best.courses.map(function (c) { return c.kind; }).filter(Boolean));
    if (kinds.length) bullets.push("課程種類：" + kinds.join("、"));
    var fields = noticeFields({ item: item, detail: best.row.detail }), slots = fields && fields.slots || {};
    var extra = [["audience", "選課對象"], ["time", "時間"], ["deadline", "期限"], ["signup", "選課方式"]];
    extra.forEach(function (pair) { var hit = slots[pair[0]]; if (hit && hit.src === "label" && hit.value && hit.value.length <= 80) bullets.push(pair[1] + "：" + hit.value); });
    var text = "課程總表上的課程共 " + best.courses.length + " 門，依類別整理如下：";
    return { status: "answered", mode: "course_list", query: query, evidence: [], key_points: [], related: [], summary: text + groups.map(function (g) { return (g.label ? g.label + "：" : "") + g.names.join("、"); }).join("；") + "。", course_bullets: bullets, course_lead: text,
      sources: [Object.assign({}, item)], limitation: "課程名稱取自選課公告的課程總表；開課與否以學校最新公告為準。", plan: questionPlan(query) };
  }
  /* ---------- 「去哪裡買制服」：跨 2–3 份來源整理廠商、地點、時間、方式 ----------
     標籤要對得上內容：「地點」只放真的像地點的值，不把「購買數量可視個人需求」這類句子當地點。 */
  var BUY_ASK = /(?:哪裡|哪邊|哪間|哪家|哪個地方|去哪|在哪|何處|哪).{0,4}(?:買|購|訂|採買|選購|訂購|訂做|量身|套量)|(?:買|購買|採購|選購|訂購|訂做|採買).{0,8}(?:哪裡|哪邊|哪家|去哪|在哪|何處)|怎麼買|如何購買|要買|想買|採買/;
  var BUY_ITEM = /制服|校服|運動服|體育服|運動外套|書包|體育服裝/;
  var BUY_CUE = /購買|訂購|選購|採購|販售|廠商|認購|代辦|義賣|領取|套量|量身|訂製|訂做|合作社|店家|商店/;
  var PLACE_WORD = /路|街|巷|弄|號|樓|館|室|廳|堂|場|店|社|處|所|中心|大樓|學校|本校|校內|校門|賣場|教室|操場|線上|網路|市|縣|區|園|院|棟|組|班|會議/;
  var CLAUSE_WORD = /購買數量|個人需求|自行比價|可視|請於|應於|須於|如有|需要|不得|必須|因應|以便|為了|依照|依據|得於|並於|前往|請至|及時/;
  /* A value labelled 「地點」 must look like a place: it names a building, room, address or store, and is not a clause. */
  function placeLike(value) {
    var v = clean(value);
    if (!v || v.length > 40 || CLAUSE_WORD.test(v) || /^[\d\s\-－()（）]+$/.test(v) || (v.match(/[，；。]/g) || []).length > 1) return false;
    return PLACE_WORD.test(v);
  }
  function rawDetailLines(record) {
    var raw = [];
    if (!record || typeof record !== "object") return raw;
    (record.blocks || []).forEach(function (block) {
      if (!block) return;
      if (block.text) raw.push(block.text);
      (block.items || []).forEach(function (item) { raw.push(item); });
      (block.rows || []).forEach(function (row) { raw.push((row || []).join(" ")); });
    });
    (record.attachments || []).forEach(function (file) { if (file && file.embedded_text) raw.push(file.embedded_text); });
    return raw.join("\n").split(/\n+/).map(function (line) {
      return clean(line).replace(/\s*([（）()、，。：:；\/—~])\s*/g, "$1").replace(/([一-鿿])\s+(?=[一-鿿\d(（])/g, "$1").replace(/(\d)\s+(?=[一-鿿])/g, "$1");
    }).filter(Boolean);
  }
  var MOBILE = /09\d{2}-?\d{3}-?\d{3}/;
  /* A sentence whose every M/D date is already behind us (the summer sale in August) is history, not advice. */
  function pastDated(text, asOfDay) {
    var days = [], m, re = /(\d{1,2})\/(\d{1,2})/g, year = Number(String(asOfDay).slice(0, 4));
    while ((m = re.exec(text))) { var mo = Number(m[1]), d = Number(m[2]); if (mo >= 1 && mo <= 12 && d >= 1 && d <= 31) days.push(year + "-" + ("0" + mo).slice(-2) + "-" + ("0" + d).slice(-2)); }
    return days.length > 0 && days.every(function (day) { return day < asOfDay; });
  }
  function purchaseFacts(record, asOfDay) {
    var lines = rawDetailLines(record), out = { ways: [], visits: [], shops: [], prices: [], notes: [], sentences: [] }, seen = {};
    function put(list, text, cap) { text = clean(text); var k = compact(text); if (!text || seen[list === out.ways ? "w" + k : k] || list.length >= cap) return; seen[list === out.ways ? "w" + k : k] = true; list.push(text); }
    var flat = lines.join(" ").replace(/品項參考單價建議購買數量/g, " ");
    var pm, priceRe = /([一-鿿][一-鿿()（）]{1,13}?)\s*(\d{2,4}(?:~\d{2,4})?)元\s*(\d+(?:-\d+)?)件/g;
    while ((pm = priceRe.exec(flat))) put(out.prices, pm[1] + " " + pm[2] + " 元（建議 " + pm[3] + " 件）", 10);
    lines.forEach(function (line, at) {
      var m;
      if ((m = line.match(/^\d+[.、]([^\/]{2,20}(?:\([^)]*\))?)\/([^\/]+)\/(.*)$/)) && /電話/.test(line)) {
        var parts = line.replace(/^\d+[.、]/, "").split("/").map(clean), name = parts[0], addr = parts[1] || "", phone = "", hours = "";
        parts.slice(2).forEach(function (part) {
          var ph = part.match(/電話[：:]\s*([\d\-()#分機轉]+)/);
          if (ph && !MOBILE.test(ph[1])) phone = ph[1];
          var hr = part.match(/營業時間[：:\-]*\s*(.+)$/);
          if (hr) hours = hr[1].split("。")[0];
        });
        put(out.shops, name + "：" + addr + (phone ? "，電話 " + phone : "") + (hours ? "，營業時間 " + hours : ""), 8);
        return;
      }
      if ((m = line.match(/^[(（]?[一二三四五六七八九十][)）]?([一-鿿]{2,10})[：:](.+)$/)) && /地點/.test(line + (lines[at + 1] || ""))) {
        var rest = m[2].replace(/[(（]電話[：:][^)）]*[)）]/g, "").replace(/，?地點[—\-:：]*/, "，地點：").replace(/^，/, "");
        var where = (rest.match(/地點[：:]\s*([^，。；]+)/) || [])[1];
        if (where && !placeLike(where)) rest = rest.replace(/，?地點[：:][^，。；]+/, "");
        put(out.visits, m[1] + "：" + rest.replace(/[。]+$/, "") + (asOfDay && pastDated(rest, asOfDay) ? "（已結束）" : ""), 6);
        return;
      }
      if (/^[(（]電話/.test(line)) return;
      var sentence = line.replace(/^(?:[一二三四五六七八九十]+、|\d+[.、])/, "");
      if (/^(?:各位|備註|廠商資訊|依筆順|後續如有)/.test(sentence)) return;
      if (/[：:]$/.test(sentence) || /購買數量可視|廠商資訊、參考價格/.test(sentence)) return;
      if (/無提供.{0,4}販售|自行在外訂購|自行(?:購買|訂購)|貨比三家|可在.{1,30}購買|起可在|到校提供.{0,6}選購|請於.{1,20}前.{0,10}購買|到店購買前|不代表.{0,6}(?:指定|推薦)|代辦|認購|義賣/.test(sentence) && sentence.length <= 140) {
        if (/不代表/.test(sentence)) put(out.notes, sentence.replace(/[；;。]+$/, ""), 2);
        else if (!(asOfDay && pastDated(sentence, asOfDay))) put(out.ways, sentence.replace(/[。；]+$/, ""), 6);
      }
    });
    return out;
  }
  function purchaseAnswer(query, all, details, options) {
    var q = clean(query);
    if (!BUY_ASK.test(q) || !BUY_ITEM.test(q) || /退貨|換貨|賠償|遺失|破損|多少錢|價格/.test(q)) return null;
    var schoolId = options && options.schoolId || "";
    var asOfDay = options && /^\d{4}-\d{2}-\d{2}$/.test(String(options.asOf || "")) ? options.asOf : new Date().toLocaleDateString("en-CA", { timeZone: "Asia/Taipei" });
    var newcomer = /新生|剛入學|入學|高一/.test(q);
    var pool = all.filter(function (item) { return item && (!schoolId || item.school === schoolId); });
    var cands = [], titles = {};
    pool.forEach(function (item) { titles[compact(item.title || "")] = true; });
    pool.forEach(function (item) {
      var detail = (details || {})[item.id], title = clean(item.title || "");
      var lines = detail ? rawDetailLines(detail) : [];
      var text = lines.join("\n");
      var inTitle = BUY_ITEM.test(title);
      if (!inTitle && !(BUY_ITEM.test(text) && BUY_CUE.test(text))) return;
      var day = String(item.date || "").slice(0, 10);
      if (/^\d{4}-\d{2}-\d{2}$/.test(day) && (Date.parse(asOfDay) - Date.parse(day)) / 86400000 > 330) return;
      if (/校慶|表揚|進修部|週年/.test(title)) return;
      var facts = detail ? purchaseFacts(detail, asOfDay) : null;
      var useful = facts && (facts.ways.length + facts.visits.length + facts.shops.length);
      var sentences = [];
      if (detail && !useful) text.split(/\n+/).forEach(function (line) { clean(line).split(/(?<=[。；])/).forEach(function (sen) { sen = clean(sen).replace(/^[一二三四五六七八九十]+、|^\d+[.、]/, ""); if (BUY_ITEM.test(sen) && BUY_CUE.test(sen) && /購|訂|領|代辦|販|義賣|認購|套量|量身/.test(sen) && sen.length >= 14 && sen.length <= 120 && !titles[compact(sen)] && sentences.indexOf(sen) === -1) sentences.push(sen.replace(/[；。]+$/, "")); }); });
      if (!useful && !sentences.length) return;
      var score = (inTitle ? 10 : 0) + (useful ? 8 : 0) + (newcomer && /新生/.test(title) ? 3 : 0) + (item.kind === "school_info" ? 0 : freshness(item, asOfDay) / 4);
      var dupKey = compact(title) + day;
      if (cands.some(function (c) { return c.dup === dupKey; })) return;
      cands.push({ dup: dupKey, item: item, facts: facts, sentences: sentences, useful: !!useful, score: score, day: day });
    });
    if (!cands.length) return null;
    var bySchool = {}, order = [];
    cands.sort(function (a, b) { return b.score - a.score; }).forEach(function (c) {
      var key = c.item.school || c.item.school_name || "";
      if (!bySchool[key]) { bySchool[key] = []; order.push(key); }
      if (bySchool[key].length < 3) bySchool[key].push(c);
    });
    var bullets = [], sources = [], names = [];
    order.forEach(function (key) {
      var group = bySchool[key], school = group[0].item.school_name || "", tag = order.length > 1 ? "【" + school + "】" : "";
      var merged = { ways: [], visits: [], shops: [], prices: [], notes: [], sentences: [] }, seen = {}, vendorSeen = {};
      group.forEach(function (c) {
        if (c.facts) ["ways", "visits", "shops", "prices", "notes"].forEach(function (k) {
          c.facts[k].forEach(function (v) {
            var id = k + compact(k === "shops" ? v.split("：")[0] : v);
            if (!seen[id]) { seen[id] = true; merged[k].push(v); }
          });
        });
        c.sentences.forEach(function (sen) { if (merged.sentences.indexOf(sen) === -1) merged.sentences.push(sen); });
        sources.push(Object.assign({}, c.item)); names.push((school ? school + "「" : "「") + clean(c.item.title).replace(/^[【\[][^】\]]{1,8}[】\]]/, "").slice(0, 24) + "」");
      });
      if (merged.ways.length) bullets.push(tag + "購買方式：" + merged.ways.slice(0, 5).join("；"));
      if (merged.visits.length) bullets.push(tag + "到校販售：" + merged.visits.join("；"));
      if (merged.shops.length) bullets.push(tag + "店家（依來源列出，僅供參考）：" + merged.shops.join("；"));
      if (merged.prices.length) bullets.push(tag + "參考價格與建議數量：" + merged.prices.join("、"));
      merged.sentences.forEach(function (v) { bullets.push(tag + "相關說明：" + v); });
      merged.notes.slice(0, 1).forEach(function (v) { bullets.push(tag + "備註：" + v); });
      if (!merged.shops.length && !merged.visits.length && !merged.ways.length) bullets.push(tag + "公告沒有寫明購買地點或廠商，建議洽詢學務處（生輔組）確認。");
    });
    var seenSource = {}; sources = sources.filter(function (it) { if (seenSource[it.id]) return false; seenSource[it.id] = true; return true; }).slice(0, 4);
    var lead = "購買" + (q.match(BUY_ITEM) || ["制服"])[0] + "的相關資訊整理如下：";
    return { status: "answered", mode: "purchase", query: query, evidence: [], key_points: [], related: [], summary: lead + bullets.join("；"), purchase_bullets: bullets, purchase_lead: lead,
      sources: sources, limitation: "店家與價格是學校公告提供的參考資訊，不代表學校指定特定廠商；實際以各店家與學校最新公告為準。", plan: questionPlan(query) };
  }
  function officialRoleAsk(query) {
    var q = clean(query), rm = q.match(OFFICIAL_ROLE);
    if (!rm || !OFFICIAL_WHO.test(q) || OFFICIAL_PAST.test(q) || /我的|導師|班導/.test(q)) return null;
    var role = rm[1];
    return { role: role, office: OFFICE_OF_ROLE[role] || (role === "校長" ? "校長室" : /組長$/.test(role) ? role.replace(/長$/, "") : /室主任$/.test(role) ? role.replace(/主任$/, "") : "") };
  }
  /* Pages that list people by title: the office's own pages, 成員, 聯絡資訊. */
  function officialPages(ask, items, schoolId) {
    return (items || []).filter(function (item) {
      if (!item || item.kind !== "school_info" || (schoolId && item.school !== schoolId)) return false;
      var title = String(item.title || "");
      return !/歷任|校史|會議|計畫|特色|法規|辦法|要點|表件|校友|成果|報名/.test(title) && (!!ask.office && title.indexOf(ask.office) !== -1 || /聯絡資訊|成員|組織|人員|簡介|職掌/.test(title));
    });
  }
  /* The people an answer named, kept for the next turn (「這兩個人差在哪裡」) and for side-by-side comparison.
     Only what the school's own page says: name, 學歷, 經歷, 分機. */
  function officialSegment(text, label, max) {
    var seg = String(text || "").match(new RegExp("【" + label + "】\\s*([\\s\\S]*?)(?=【|$)"));
    return seg ? seg[1].split(/\n/).map(clean).filter(Boolean).slice(0, max) : [];
  }
  function officialEntity(f, role) {
    var ext = String(f.text || "").match(new RegExp(role + "\\s+" + f.name + "\\s+(\\d{3,4})(?!\\d)"));
    return { school_id: String(f.item.school || ""), school: f.item.school_name || SCHOOL_SHORT[f.item.school] || "學校", role: role, name: f.name,
      edu: officialSegment(f.text, "學歷", 3), exp: officialSegment(f.text, "經歷", 3), tenure: officialSegment(f.text, "任期", 1), ext: ext ? ext[1] : "",
      page: clean(String(f.item.title || "").split("›").slice(-2).join("›")), url: /^https:\/\//.test(String(f.item.url || "")) ? f.item.url : "" };
  }
  function officialAnswer(query, all, details, options) {
    var ask = officialRoleAsk(query);
    if (!ask) return null;
    var role = ask.role, office = ask.office, schoolId = options && options.schoolId || "";
    var found = [], seenSchool = {};
    all.filter(function (item) { return item && item.kind === "school_info" && (!schoolId || item.school === schoolId); }).forEach(function (item) {
      var title = String(item.title || "");
      if (/歷任|校史|會議|計畫|特色|法規|辦法|要點|表件|校友|成果|報名/.test(title)) return;
      var detail = (details || {})[item.id];
      var text = detail ? detailSegments(detail).map(function (seg) { return seg.text; }).join("\n") : String(item.summary || "") + "\n" + String(item.snippet || "");
      var names = officialNames(text, role);
      if (!names.length) return;
      found.push({ item: item, name: names[0].name, text: text, rank: office && title.indexOf(office) !== -1 ? 1 : 0 });
    });
    if (!found.length) {
      /* The office's own page exists but names nobody (an empty 校長室 page): say so and point to it. */
      var own = office ? all.filter(function (item) { return item && item.kind === "school_info" && (!schoolId || item.school === schoolId) && String(item.title || "").replace(/\s+/g, "").slice(-office.length) === office; })
        .sort(function (a, b) { return String(a.title).length - String(b.title).length; })[0] : null;
      if (!own) return null;
      var ownUrl = /^https:\/\//.test(String(own.url || "")) ? own.url : "";
      return { status: "answered", mode: "official", query: query, evidence: [], key_points: [], related: [], official_bullets: [],
        summary: (own.school_name || "學校") + "的「" + office + "」頁面沒有寫出" + role + "的姓名，請點開頁面確認。",
        sources: [{ id: own.id, kind: ownUrl ? "service" : "", title: "學校網頁 › " + clean(String(own.title).split("›").slice(-2).join("›")), url: ownUrl, school_name: own.school_name || "", note: "學校網頁" }],
        limitation: "姓名取自學校官網的公開頁面；人事異動以學校最新公告為準。", plan: questionPlan(query) };
    }
    found = found.map(function (f, i) { return { f: f, i: i }; }).sort(function (a, b) { return b.f.rank - a.f.rank || a.i - b.i; }).map(function (x) { return x.f; });
    var bySchool = {};
    found = found.filter(function (f) { if (bySchool[f.item.school]) return false; bySchool[f.item.school] = true; return true; });
    var lines = found.map(function (f) { return (f.item.school_name ? f.item.school_name : "學校") + "的" + role + "是" + f.name + "。"; });
    var entities = found.map(function (f) { return officialEntity(f, role); });
    var bullets = [];
    if (role === "校長") found.forEach(function (f) {
      var seg = f.text.match(/【學歷】\s*([\s\S]*?)(?=【|$)/);
      var edu = seg ? seg[1].split(/\n/).map(clean).filter(Boolean).slice(0, 2) : [];
      if (edu.length) bullets.push((found.length > 1 ? f.item.school_name + " " : "") + "學歷：" + edu.join("；"));
    });
    return { status: "answered", mode: "official", query: query, evidence: [], key_points: [], related: [],
      summary: lines.join(""), official_bullets: bullets, entities: entities, role: role,
      sources: found.map(function (f) { var url = /^https:\/\//.test(String(f.item.url || "")) ? f.item.url : ""; return { id: f.item.id, kind: url ? "service" : "", title: "學校網頁 › " + clean(String(f.item.title).split("›").slice(-2).join("›")), url: url, school_name: f.item.school_name || "", note: "學校網頁" }; }),
      limitation: "姓名取自學校官網的公開頁面；人事異動以學校最新公告為準。", plan: questionPlan(query) };
  }
  /* ---- 「往常／通常／每年 X 什麼時候」: usual timing from this year's calendar entry, earlier years' calendar entries and past notices ---- */
  var USUAL_NOISE = /往常|通常|平常|每年|歷年|往年|一般|大多|大概都|什麼時候|何時|哪個月|幾月|月份|辦理|舉辦|舉行|開辦|開始|進行|請問|學校|本校|我們|大概|都是|都在|都會|是在|會在|在|都|是|辦|的|呢|嗎|啊|吧|[？?！!。，,\s]/g;
  /* Notices that only orbit the event (poster contest, volunteers, results) are not the event. */
  var EVENT_SIDE = /海報|徵選|徵稿|攝影|志工|招募|紀錄表|成績|名單|得獎|獲獎|優勝|預演|預賽|彩排|練習|籌備|裁判|檢錄|補假|補課|補行|調整|倒數|報名|賽程表|行程概要|晚會/;
  function academicYearOfDay(iso) { var y = Number(iso.slice(0, 4)), m = Number(iso.slice(5, 7)); return (m >= 8 ? y : y - 1) - 1911; }
  function monthPhase(days) {
    var months = unique(days.map(function (d) { return Number(d.slice(5, 7)); }));
    if (months.length !== 1) return "";
    var avg = days.reduce(function (n, d) { return n + Number(d.slice(8, 10)); }, 0) / days.length;
    return months[0] + " 月" + (avg <= 10 ? "上旬" : avg <= 20 ? "中旬" : "下旬");
  }
  function usualWhenAnswer(query, items, details, options) {
    options = options || {};
    if (!usualWhenAsk(query)) return null;
    var subject = clean(query).replace(USUAL_NOISE, "");
    if (subject.length < 2 || !Synonyms) return null;
    var forms = unique(Synonyms.expand(subject, { includes: false }).concat([compact(subject)])).filter(function (f) { return f.length >= 2; });
    var asOf = options.asOf || new Date().toLocaleDateString("en-CA", { timeZone: "Asia/Taipei" }), thisYear = currentAcademicYear(asOf);
    var isEvent = function (title) {
      var c = compact(Synonyms.ownEventText ? Synonyms.ownEventText(subject, title) : title);
      return forms.some(function (f) { return c.indexOf(f) !== -1; });
    };
    var asksOutside = ASKS_OUTSIDE.test(query), byYear = {};
    function slot(year) { return byYear[year] || (byYear[year] = { year: year, cal: null, notices: [] }); }
    (options.calendarEvents || []).forEach(function (ev) {
      var from = String(ev && (ev.start_date || ev.date) || "").slice(0, 10), to = String(ev && (ev.end_date || ev.endDate) || from).slice(0, 10), title = clean(ev && ev.title || "");
      if (!/^\d{4}-\d{2}-\d{2}$/.test(from) || !title || title.length > 30 || !isEvent(title) || EVENT_SIDE.test(title) || DATE_STAFF.test(title)) return;
      var row = { from: from, to: to < from ? from : to, title: title, ev: ev }, y = academicYearOfDay(from), cur = slot(y).cal;
      /* The entry named most plainly (the shortest title) stands for that year. */
      if (!cur || title.length < cur.title.length) slot(y).cal = row;
    });
    (items || []).forEach(function (item) {
      var title = clean(item && item.title || ""), day = String(item && (item.date || item.first_seen) || "").slice(0, 10);
      if (!item || item.kind || item.link_status === "gone" || !title || !/^\d{4}-\d{2}-\d{2}$/.test(day) || !isEvent(title)) return;
      if (EVENT_SIDE.test(title) || TITLE_RESULT.test(title) || DATE_STAFF.test(title) || (!asksOutside && OUTSIDE_TITLE.test(title))) return;
      /* The event day, when the notice's date labels give it (a date within a year after the notice). */
      var days = [];
      (((item.tokens || {}).segments) || []).forEach(function (seg) { if ((seg.k || []).indexOf("time") !== -1) (seg.d || []).forEach(function (d) { if (d >= day && d <= isoAdd(day, 240)) days.push(d); }); });
      days.sort();
      slot(academicYearOfDay(day)).notices.push({ item: item, title: title, day: day, from: days[0] || "", to: days[days.length - 1] || "" });
    });
    var years = Object.keys(byYear).map(Number).sort(function (a, b) { return b - a; });
    if (!years.length) return null;
    var span = function (from, to) { return shortDay(from) + (to && to !== from ? "–" + shortDay(to) : ""); };
    var label = options.scopeLabel || "學校", dated = [], parts = [], sources = [], current = "", known = [];
    years.forEach(function (y) {
      var rec = byYear[y], notice = rec.notices.slice().sort(function (a, b) { return (b.from ? 1 : 0) - (a.from ? 1 : 0) || a.day.localeCompare(b.day); })[0];
      var from = rec.cal ? rec.cal.from : notice && notice.from, to = rec.cal ? rec.cal.to : notice && notice.to, text;
      if (from) {
        dated.push(from);
        var state = y === thisYear ? (to < asOf ? "，已經辦完了" : from > asOf ? "，還沒到" : "，正在進行") : "";
        text = (y === thisYear ? "今年（" + y + " 學年）是 " : y + " 學年 ") + span(from, to) + state + (rec.cal ? "" : "（依公告）");
      } else if (notice) text = y + " 學年有公告「" + notice.title + "」（" + notice.day + " 發布，日期見公告）";
      else return;
      known.push(y);
      if (y === thisYear) current = text; else parts.push(text);
      if (rec.cal) sources.push({ id: "calendar:" + (rec.cal.ev.id || rec.cal.from + rec.cal.title), kind: "calendar", title: rec.cal.title, school_id: rec.cal.ev.school_id || "", school_name: rec.cal.ev.school_name || options.scopeLabel || "", url: rec.cal.ev.source_url || "", date: rec.cal.from, category: "行事曆", note: y + " 學年 · " + span(rec.cal.from, rec.cal.to) + " · 學校行事曆" });
      else if (notice) sources.push({ id: notice.item.id, title: notice.title, school_id: notice.item.school || "", school_name: notice.item.school_name || "", url: notice.item.url || "", date: notice.day, category: notice.item.category || "", note: y + " 學年 · 歷年公告" });
    });
    if (!known.length) return null;
    var phase = dated.length >= 2 ? monthPhase(dated) : "";
    var lead = label + "的" + subject;
    var body = known.length === 1 ? (current || parts[0]) : [current].concat(parts.length ? ["往年：" + parts.join("；")] : []).filter(Boolean).join("；");
    var summary;
    if (known.length >= 2 && dated.length >= 2) summary = lead + (phase ? "通常在 " + phase + "舉行" : "每年日期不太一樣") + "：" + body + "。";
    else if (known.length >= 2) summary = lead + "目前能對照的日期不多：" + body + "。";
    else summary = lead + "目前只找到 " + known[0] + " 學年這一年的資料，還沒辦法說往年通常在什麼時候：" + body + "。";
    return { status: "answered", mode: "browse", list_label: "行事曆", query: query, headline: "", summary: summary, evidence: [], sources: sources.slice(0, 6), related: [], key_points: [],
      usual_when: { subject: subject, years: known, months: unique(dated.map(function (d) { return Number(d.slice(5, 7)); })), phase: phase, current: current, earlier: parts },
      plan: questionPlan(query), limitation: "日期來自學校行事曆與歷年公告；每年實際日期以學校公告為準。" };
  }
  /* Support, the same test for every answer quoted from an announcement: a shared word is not enough. When the
     semantic ranking is at hand, the quoted notice must be among the documents closest in meaning to the question,
     or its title must carry the question's subject (topicGate: covers the subject words and at least half of the
     specific words). Otherwise the notice is only a related link and the other layers (rules, calendar, the chapter
     ladder, the semantic pointer) answer. Without a semantic ranking (offline, before the model loads) nothing changes. */
  function supported(query, layer, options, asOfDay) {
    var plan = options && options.semantic;
    if (!plan || !plan.rank || !layer || layer.status !== "answered" || layer.weak) return layer;
    var src = (layer.sources || [])[0];
    if (!src || !src.id || isSchoolDoc(src)) return layer;
    if (Object.prototype.hasOwnProperty.call(plan.rank, String(src.id))) return layer;
    var gate = topicGate(query, corpusStats), title = String(src.title || "");
    if (gate && gate.coversSubject(title) && gate.cover(title) >= 0.5) return layer;
    var related = [{ id: src.id, title: src.title, date: String(src.date || "").slice(0, 10), school_name: src.school_name || "", url: src.url || "", note: "" }]
      .concat((layer.related || []).filter(function (row) { return row && row.id !== src.id; })).slice(0, 3);
    return { status: "insufficient", query: layer.query || query, evidence: [], sources: [], related: related, key_points: [], unsupported: true,
      summary: insufficientSummary(related, asOfDay, query, options && options.scopeLabel) };
  }
  function answerCore(query, items, details, options) {
    var asOfDay = options && /^\d{4}-\d{2}-\d{2}$/.test(String(options.asOf || "")) ? options.asOf : new Date().toLocaleDateString("en-CA", { timeZone: "Asia/Taipei" });
    /* 「最近有什麼新消息」 is a list of announcements, not a question for the three layers. */
    var all = Array.isArray(items) ? items : [];
    /* A when-question is not answered by (nor pointed to) a school page that lists records/results or masked names; unless results are what is asked. */
    if ((WHEN_ASK.test(query) || usualWhenAsk(query)) && !RECORDS_TITLE.test(query)) all = all.filter(function (item) { return !(isSchoolDoc(item) && recordsPage(item, details)); });
    var official = officialAnswer(query, all, details, options);
    if (official) return official;
    var courses = courseListAnswer(query, all, details, options);
    if (courses) return courses;
    var purchase = purchaseAnswer(query, all, details, options);
    if (purchase) return purchase;
    var calendar = calendarLayer(query, all, options, asOfDay);
    /* The calendar gives days, not clock times: 「社團活動幾點開始」 is not answered by the dates of 社團 periods. */
    if (calendar && calendar.status === "answered" && calendar.mode === "browse" && CLOCK_ASK.test(query) && !CLOCK_TEXT.test(calendar.summary || "")) calendar = Object.assign({}, calendar, { weak: true });
    var browse = browsePlan(query);
    if (browse && !calendar) return browseAnswer(query, items, browse, options);
    /* A class timetable or a day's schedule is the whole answer. */
    if (calendar && (calendar.mode === "timetable" || datePlan(query, asOfDay))) return calendar;
    var ruled = personalDataQuery(query) ? null : ruleLayer(query, all.filter(isSchoolDoc), details, options);
    /* A rule chapter that only mentions the subject in passing (〈圖書館閱覽規定〉 says the library
       closes on 段考 days) is not the answer to 「什麼時候段考」. */
    if (ruled && ruled.mode === "rule" && !ruled.named && !chapterAbout(ruled.sources && ruled.sources[0], query) &&
        !(asksPenalty(query) && penaltyDocs(ruled.sources || [], query).length)) ruled = null;
    /* A long message names many specific things (運動賽事 招募 志工): a page that carries only one common word of them is not about it. */
    var longGate = ruled ? topicGate(query, corpusStats) : null;
    if (ruled && longGate && longGate.units.length >= 4 && compact(query).length >= 30 && !asksPenalty(query) && longGate.cover(clean((ruled.sources || []).map(function (src) { return src.title || ""; }).join(" ") + " " + (ruled.summary || ""))) < 0.34) ruled = null;
    /* A school page that only lists announcement titles (選課資訊、結果及上課地點) is a list of old links, not an answer, when an announcement can answer. */
    if (ruled && ruled.mode === "rule" && onlyNoticeTitles(ruled, all)) ruled = null;
    var layers = {
      rule: ruled,
      calendar: calendar,
      announcement: supported(query, announcementLayer(query, all, details, options), options, asOfDay)
    };
    /* A school page that is only a list of link titles with dates (得獎名單 …) is no answer when a notice or the calendar has one. */
    if (layers.rule && layers.rule.mode === "rule" && onlyLinkTitles(layers.rule, details) &&
        ((layers.announcement && layers.announcement.status === "answered") || (layers.calendar && layers.calendar.status === "answered"))) layers.rule = null;
    /* A records/results table page (運動會各項紀錄保持者紀錄表) is never the answer to a when-question the calendar answers. */
    if (layers.rule && layers.calendar && layers.calendar.status === "answered" && !layers.calendar.weak && (WHEN_ASK.test(query) || datePlan(query, asOfDay)) &&
        (layers.rule.sources || []).length && (layers.rule.sources || []).every(function (src) { return RECORDS_TITLE.test(String(src.title || "").split("›").pop()); })) layers.rule = null;
    var order = ["rule", "calendar", "announcement"];
    var hijack0 = topicGate(query, corpusStats);
    /* Activities (營隊、比賽、講座、研習…) are announced, not written in the rules: 「防災營」 is the
       教育部 camp notice, not the 校園安全檢查規定. The rules come after the announcements then. */
    if (EVENT_ASK.test(query) && !asksPenalty(query)) order = ["announcement", "calendar", "rule"];
    /* A rule clause without any date does not answer 「什麼時候」: the calendar goes first then. */
    var asksWhen = WHEN_ASK.test(query) || !!datePlan(query, asOfDay);
    if (asksWhen && layers.rule && !HAS_TIME.test(layers.rule.summary || "")) order = ["calendar", "rule", "announcement"];
    /* 「期中考成績何時能查」: a rule that never gives a date does not beat a notice that does, when the notice is about the asked thing (成績校對). */
    if (asksWhen && layers.rule && layers.announcement && layers.announcement.status === "answered" && !layers.announcement.weak && layers.announcement.mode !== "token" &&
        !HAS_TIME.test(layers.rule.summary || "") && hijack0 && (layers.announcement.sources || []).some(function (src) { return hijack0.cover(src.title || "") >= 0.5; })) order = ["calendar", "announcement", "rule"];
    /* 「圖書館時間」: a rule page that never mentions opening hours (借書辦法) is not the hours. */
    if (HOURS_ASK.test(clean(query)) && layers.rule && layers.rule.mode === "rule" && !HOURS_CUE.test(clean((layers.rule.summary || "") + " " + (layers.rule.answer_lines || []).join(" ")))) layers.rule = null;
    /* 「校運會什麼時候」「校運」: an entry on the school calendar that is on now or still ahead beats a
       rule page about it (運動競賽成績) and an old notice (113學年 海報比賽). */
    if (layers.calendar && layers.calendar.status === "answered" && !layers.calendar.weak && layers.calendar.mode === "browse" &&
        !(layers.rule && layers.rule.mode === "rule" && !EVENT_ASK.test(query) && !asksWhen)) order = ["calendar"].concat(order.filter(function (k) { return k !== "calendar"; }));
    /* A notice whose title covers what was asked (聯大, 餘卷) beats a rule page or calendar entry that does not. */
    var hijack = topicGate(query, corpusStats);
    if (hijack && layers.announcement && layers.announcement.status === "answered" && layers.announcement.mode !== "token") {
      var best = function (layer) { return (layer.sources || []).reduce(function (m, src) { return Math.max(m, hijack.cover(src.title || "")); }, 0); };
      /* A teachers' workshop or staff notice never takes the place of the school's own calendar or rules. */
      var STAFF_NOTICE = /研習|工作坊|教師|教職員|營隊|講座|增能|培訓/;
      var noticeCover = (layers.announcement.sources || []).reduce(function (m, src) {
        var t = src.title || "";
        return STAFF_NOTICE.test(t) && !STAFF_NOTICE.test(query) || NARROW_AUDIENCE.test(t) && !NARROW_AUDIENCE.test(query) ? m : Math.max(m, hijack.cover(t));
      }, 0);
      var offTarget = noticeCover >= 0.5 && ["rule", "calendar"].some(function (key) {
        var layer = layers[key];
        return layer && !layer.named && layer.status === "answered" && Math.max(best(layer), 0) < noticeCover && hijack.cover(layer.summary || "") < noticeCover;
      });
      if (offTarget) order = ["announcement"].concat(order.filter(function (key) { return key !== "announcement"; }));
    }
    /* The notice about it is already past (「11/4 開放領取餘卷」) and the calendar only has a different 模考: say the notice's story. */
    if (hijack && layers.announcement && layers.announcement.status !== "answered" && (layers.announcement.related || []).length) {
      var relCover = layers.announcement.related.reduce(function (m, row) { return Math.max(m, hijack.cover(row.title || "")); }, 0);
      var otherCover = ["calendar"].reduce(function (m, key) {
        var layer = layers[key];
        return layer && layer.status === "answered" ? Math.max(m, (layer.sources || []).reduce(function (x, src) { return Math.max(x, hijack.cover(src.title || "")); }, 0)) : m;
      }, 0);
      if (relCover >= 0.75 && relCover > otherCover && layers.calendar && layers.calendar.status === "answered") return layers.announcement;
    }
    var answered = order.filter(function (key) { return layers[key] && layers[key].status === "answered" && !layers[key].weak; });
    var weak = order.filter(function (key) { return layers[key] && layers[key].status === "answered" && layers[key].weak; });
    if (!answered.length && !weak.length) return layers.calendar || layers.announcement || layers.rule;
    /* Only a calendar date for a question about something else (「期末考範圍」): the date is
       a side note under the announcements' answer, not the answer. */
    var main = answered.length ? Object.assign({}, layers[answered[0]], { layer: answered[0] })
      : Object.assign({}, layers.announcement || layers.rule || { status: "insufficient", query: query, summary: "", evidence: [], sources: [] }, { layer: "announcement" });
    var rest = (answered.length ? answered.slice(1) : []).concat(weak);
    var shown = {};
    (main.sources || []).forEach(function (source) { shown[source.id] = true; });
    (main.related || []).forEach(function (row) { shown[row.id] = true; });
    main.also = rest.map(function (key) {
      var layer = layers[key], sources = (layer.sources || []).filter(function (source) { return !shown[source.id]; }).slice(0, 3);
      sources.forEach(function (source) { shown[source.id] = true; });
      return { layer: key, label: LAYER_LABELS[key], summary: clean(layer.summary || ""), text: "另外，" + alsoSentence(LAYER_LABELS[key], clean(layer.summary || "")), sources: sources };
    }).filter(function (row) { return row.summary && row.sources.length && informativeAside(row, main); });
    /* 「防災營」: a rule adds something only when it is about the activity asked (營、比賽…). */
    var eventWords = (clean(query).match(new RegExp(EVENT_ASK.source, "g")) || []);
    if (eventWords.length && !asksPenalty(query)) main.also = main.also.filter(function (row) {
      return row.layer !== "rule" || eventWords.some(function (w) { return String(row.summary).indexOf(w) !== -1; });
    });
    /* A rule that only names the exam (考試要點) while the notice answers about its 成績 adds nothing. */
    if (main.layer === "announcement" && hijack0 && !asksPenalty(query)) main.also = main.also.filter(function (row) { return row.layer !== "rule" || hijack0.cover(row.summary || "") > 0.5; });
    /* 「校運會什麼時候」: a results notice (成績公告、得獎名單) says nothing about when, so it is no side note. */
    if (!/成績|名次|得獎|獲獎|結果|名單|榜|錄取|排名/.test(query) && /時候|日期|哪天|幾號|何時|幾月|哪一天|差異/.test(query)) main.also = main.also.filter(function (row) {
      return row.layer !== "announcement" || !(row.sources || []).length || !(row.sources || []).every(function (src) { return TITLE_RESULT.test(src.title || "") || /成績/.test(src.title || ""); });
    });
    /* A penalty answer from the handbook: a notice adds something only when it states a penalty
       for the same act (not a firewall notice that says 竊取, nor an award's conditions). */
    if (main.layer === "rule" && main.mode === "rule" && asksPenalty(query)) {
      var act = ruleTerms(query).groups;
      main.also = main.also.filter(function (row) {
        if (row.layer !== "announcement") return true;
        var c = compact(row.summary);
        return CONCRETE_PENALTY.test(row.summary) && act.every(function (g) { return g.forms.some(function (f) { return c.indexOf(f) !== -1; }); });
      });
    }
    /* No direct answer in the announcements, but related ones exist: list them to open. */
    var notices = layers.announcement;
    if (main.status === "answered" && answered.indexOf("announcement") === -1 && notices && (notices.related || []).length) {
      /* Must share a real subject word (3+ characters, or a synonym of one): 「手機」 alone
         pulls in 手機互動遊戲 and 1campus 手機 app notices. */
      var subjectForms = subjectWords(query);
      var more = notices.related.filter(function (row) { var t = compact(row.title || ""); return !shown[row.id] && subjectForms.some(function (f) { return t.indexOf(f) !== -1; }); }).slice(0, 2);
      if (more.length) main.also.push({ layer: "announcement", label: "公告", summary: "", text: "還有相關公告，放在下方「參考資料」裡。", sources: more });
    }
    main.layers_checked = order.slice();
    return main;
  }
  /* True when a rule answer is quoted from a page that is a list of link titles, each followed by its date line
     (圖書館「閱讀心得」頁: 得獎名單 …): the quoted line is a title, not a statement. */
  function onlyLinkTitles(layer, details) {
    var src = (layer.sources || [])[0], rec = src && details && details[src.id];
    if (!rec || !Array.isArray(rec.blocks)) return false;
    var texts = rec.blocks.map(function (b) { return clean(b && b.text || ""); }).filter(Boolean);
    var dates = texts.filter(function (t) { return /^\d{4}-\d{2}-\d{2}$/.test(t); }).length;
    var prose = texts.filter(function (t) { return t.length > 40 && /[，。；]/.test(t); }).length;
    return dates >= 3 && dates * 2 >= texts.length - 3 && !prose;
  }
  /* True when every line of a rule answer is just the title of an announcement (a menu page's link list). */
  function onlyNoticeTitles(layer, all) {
    var lines = (layer.answer_lines || []).map(function (line) { return compact(String(line).replace(/\s*\d{4}-\d{2}-\d{2}\s*$/, "").replace(/[。.]$/, "")); }).filter(function (line) { return line.length >= 6; });
    if (!lines.length || lines.length !== (layer.answer_lines || []).length) return false;
    var titles = {};
    (all || []).forEach(function (item) { if (item && !isSchoolDoc(item) && item.kind !== "school_service") titles[compact(item.title || "")] = true; });
    return lines.every(function (line) { return titles[line]; });
  }
  /* 「選課結果出來了嗎」: when a public notice with that very title exists, the notice is the answer;
     the login system is only where one's own record is. */
  var ASKS_PUBLISHED = /出來了嗎|公布了嗎|公佈了嗎|公告了嗎|出爐|放榜了嗎|有沒有出來|發布了嗎|出來沒|公布了沒|公告了沒/;
  function noticeAnswersAvailability(query, result, services) {
    if (!result || result.status !== "answered" || !ASKS_PUBLISHED.test(clean(query))) return false;
    var src = (result.sources || [])[0];
    if (!src || isSchoolDoc(src) || src.kind === "school_service") return false;
    var title = compact(src.title || "");
    return (services || []).some(function (s) { return (s.hits || []).some(function (k) { return title.indexOf(k) !== -1; }); });
  }
  /* A notice that is only a few lines long is told whole: the line that answers comes first and the
     remaining lines (who to ask, by when) follow, so no detail of a three-line notice is left out. */
  var SIGNATURE_LINE = /^[\u4e00-\u9fff]{2,8}\s*\d{6,8}$/;
  function withShortNoticeRest(evidence, ranked) {
    var lead = evidence[0];
    if (!lead || !lead.announcement_id || (lead.source_meta && lead.source_meta.source_type === "title") || lead.fragment) return evidence;
    var row = (ranked || []).filter(function (r) { return r.item.id === lead.announcement_id; })[0];
    if (!row || !row.detail || isSchoolDoc(row.item)) return evidence;
    var units = quoteUnits(detailSegments(row.detail)).filter(function (u) { return !(u.meta && u.meta.source_type === "attachment") && compact(u.text).length >= 6 && !SIGNATURE_LINE.test(clean(u.text)); });
    if (units.length < 2 || units.length > 4 || units.some(function (u) { return u.text.length > 120 || ROSTER_TEXT.test(u.text); })) return evidence;
    var have = {}; evidence.forEach(function (e) { have[compact(e.text)] = true; });
    var leadKey = compact(lead.text), leadMarked = Object.assign({}, lead, { rest: true, at: -1 });
    units.forEach(function (u, i) { if (compact(u.text).indexOf(leadKey) !== -1 || leadKey.indexOf(compact(u.text)) !== -1) leadMarked.at = i; });
    var extra = units.filter(function (u) { return !have[compact(u.text)]; }).map(function (u, i) {
      return { text: u.text.slice(0, 220), announcement_id: lead.announcement_id, title: lead.title, score: lead.score - 1 - i, validity: lead.validity, source_meta: u.meta || {}, rest: true, at: units.indexOf(u) };
    });
    return [leadMarked].concat(extra, evidence.filter(function (e) { return e !== lead && e.announcement_id !== lead.announcement_id; }));
  }
  var HOURS_ASK = /幾點|開到|開放時間|營業時間|服務時間|開館時間|(?:圖書館|自習室|自修室|合作社|福利社|保健室|健康中心|游泳池|體育館|輔導室|教務處|學務處|總務處|圖書室)(?:的)?時間\s*[？?]?$/;
  var HOURS_CUE = /\d{1,2}\s*[:：]\s*\d{2}|[0-9一二三四五六七八九十]+\s*[點時](?!間)|開放時間|開館|閉館|早上|上午|下午|晚上|中午|星期|週[一二三四五六日]/;
  function chapterAbout(item, query) {
    if (!item) return false;
    var chapter = compact(String(item.title || "").split("›").pop());
    var words = subjectWords(query).concat((function () {
      var terms = ruleTerms(query), out = [];
      /* 病假 is a kind of 請假: the chapter 〈請假規定〉 is about it. */
      terms.literal.concat(terms.rest).forEach(function (t) { out = out.concat(Synonyms ? Synonyms.concepts(t).concat(Synonyms.broader ? Synonyms.broader(t) : []) : [t]); });
      return out.concat(terms.related);   // same topic: 還書 → 圖書館、借書
    })()).filter(function (w) { return w.length >= 2 && (ALWAYS_GENERIC.indexOf(w) === -1 || (w === "考試" && /段考|定期考|期中考|期末考|考試|補考/.test(query))); });
    /* 「週末輔導」 is the chapter 〈週末生活輔導實施要點〉: the letters of a 4+ character word in order count. */
    var inOrder = function (w) { var at = 0; for (var i = 0; i < w.length; i++) { at = chapter.indexOf(w[i], at); if (at === -1) return false; at++; } return true; };
    return !words.length || words.some(function (w) { w = compact(w); return chapter.indexOf(w) !== -1 || (w.length >= 4 && w.length <= 6 && inOrder(w)); });
  }
  var ruleSemantic = null;   // the semantic ranking of the question being answered, read by ruleAnswer
  function ruleLayer(query, docs, details, options) {
    if (!docs.length) return null;
    ruleSemantic = options && options.semantic || null;
    var ranked = rank(query, docs, details, options).slice(0, 8);
    ranked = eveningFilter(query, ranked, function (row) { return row.item; });
    /* 「遲到會被記過嗎」: the answer is in 〈學生獎懲規定〉 even though its title says nothing about 遲到. */
    if (asksPenalty(query)) {
      var have = {}; ranked.forEach(function (row) { have[row.item.id] = true; });
      penaltyDocs(docs, query).forEach(function (item) { if (!have[item.id] && (details || {})[item.id]) ranked.push({ item: item, detail: details[item.id], score: 0, penaltyDoc: true }); });
    }
    var base = ruleAnswer(query, ranked, details || {});
    /* A chapter named after the subject (〈請假規定〉 for 病假) is where to look; no other rule stands in for it. */
    var named = !base || !chapterAbout(base.sources && base.sources[0], query) ? (docs.some(function (doc) { return chapterAbout(doc, query) && compact(String(doc.title || "").split("›").pop()) !== ""; }) ? null : namedRuleAnswer(query, docs, details || {})) : null;
    return named || base || handbookPointer(query, ranked, details || {}, options);
  }
  /* 「忘記帶學生證怎麼辦」 at a school whose handbook has no such rule: the 獎懲 chapter may still name the rule that
     governs it (違反本校「試場規則及違規處理辦法」…記警告). Quote that, and say plainly that the named rule's own
     text is not in the handbook, instead of answering with an unrelated notice. */
  function namedRuleAnswer(query, docs, details) {
    if (!PROCEDURE_ASK.test(query)) return null;
    var terms = ruleTerms(query), groups = (terms.groups || []).filter(function (g) { return !/^(?:學生證|證件|身分證|健保卡|識別證)$/.test(g.word); });
    if (!groups.length) return null;
    var out = null;
    penaltyDocs(docs, query).forEach(function (item) {
      if (out || !details[item.id]) return;
      var framed = withHeadings(ruleClauses(ruleText(details[item.id]))), lines = [];
      framed.forEach(function (f) {
        var named = compact((f.text.match(/「[^」]{2,24}」/g) || []).join(" "));
        if (lines.length < 3 && named && groups.some(function (g) { return g.forms.concat(g.loose || []).some(function (x) { return x.length >= 2 && named.indexOf(x) !== -1; }); })) lines.push(framedText(f));
      });
      if (!lines.length) return;
      var rule = (lines[0].match(/「([^」]{2,24})」/) || [])[1] || "相關辦法";
      var thing = /學生證|證件/.test(query) ? "忘記帶學生證" : clean(groups[0].word);
      var notice = "學生規定裡沒有寫" + thing + "時怎麼處理，只提到違反《" + rule + "》會依情節懲處；該辦法的全文本站讀不到，請洽教務處確認。";
      out = { status: "answered", query: query, mode: "rule", named: true, key_points: [], answer_lines: lines.concat([notice]), evidence: lines.map(function (text) { return { text: text, announcement_id: item.id, title: item.title, score: 10, source_meta: { source_type: "school_doc" } }; }),
        notes: [],
        summary: "依" + (item.school_name || "學校") + "「" + clean(item.title) + "」：" + lines.join(" ") + " 提醒：學生規定裡沒有寫" + thing + "時怎麼處理，請洽教務處確認。",
        sources: [Object.assign({}, item, { note: "學校規定原文" })], related: [], confidence: "medium",
        limitation: "引用學校官網公告的規定原文；規定可能修訂，以學校最新公告為準。", plan: questionPlan(query) };
    });
    return out;
  }
  /* The handbook chapter named after the question (學生在校作息時間規定 for 「幾點放學」), when
     its text cannot be quoted here (guests) or no single clause answers: point to that chapter. */
  function handbookPointer(query, ranked, details, options) {
    var terms = ruleTerms(query), wanted = terms.literal.concat(terms.rest);
    var forms = unique([].concat.apply([], wanted.map(function (t) { return Synonyms ? Synonyms.concepts(t) : [t]; })).concat(wanted))
      .filter(function (t) { return t.length >= 2 && ALWAYS_GENERIC.indexOf(t) === -1 && !/^(?:規定|辦法|要點|怎麼|如何|可以|時間)$/.test(t); });
    if (!forms.length) return null;
    var hit = ranked.filter(function (row) {
      if (!isSchoolDoc(row.item)) return false;
      var chapter = compact(String(row.item.title || "").split("›").pop());
      return !STAFF_DOC.test(chapter) && forms.some(function (t) { return chapter.indexOf(t) !== -1; });
    })[0];
    if (!hit) return null;
    var item = hit.item, chapter = clean(String(item.title || "").split("›").pop());
    var pages = Array.isArray(item.page_range) ? "第 " + item.page_range[0] + (item.page_range[1] !== item.page_range[0] ? "–" + item.page_range[1] : "") + " 頁" : "";
    var url = /^https:\/\//.test(String(item.url || "")) ? item.url : "";
    return { status: "answered", mode: "rule_pointer", pointer_kind: item.kind, query: query, evidence: [], key_points: [], related: [],
      summary: (item.school_name || "學校") + bookName(item) + "的「" + chapter + "」" + (pages ? "（" + pages + "）" : "") + "就是在講這個，點開看原文" + (details[item.id] ? "。" : "；登入後我可以直接引用條文。"),
      sources: [{ id: item.id, kind: url ? "service" : "", title: bookName(item) + " › " + chapter, url: url, school_name: item.school_name || "", note: pages || bookName(item) }],
      limitation: bookName(item) + "來自學校官網；規定可能修訂，以學校最新公告為準。", plan: questionPlan(query) };
  }
  function calendarLayer(query, items, options, asOfDay) {
    var opts = Object.assign({}, options, { asOf: asOfDay });
    var timed = timetableAnswer(query, opts);
    if (timed) return timed;
    var dated = datePlan(query, asOfDay);
    if (dated) return dateAnswer(query, items, dated, options);
    return whenAnswer(query, items, opts) || calendarMentions(query, opts);
  }
  /* Not a 「什麼時候」 question, but the topic is on the calendar (「校慶」「家長日」): list the
     upcoming entries whose titles name it, through the synonym database. */
  /* Asking about something of the event (its 範圍, rules, what happens if…), not when it is. */
  var ATTRIBUTE_ASK = /範圍|幾科|科目|規定|怎麼|如何|可以|能不能|能否|會怎樣|怎樣|要帶|帶什麼|資格|費用|多少|分數|地點|哪裡|在哪|去哪|流程|方式|嗎|為什麼|誰/;
  function calendarMentions(query, options) {
    var calendar = options.calendarEvents || [];
    if (!calendar.length || !SearchQuery || !SearchQuery.queryPlan || !Synonyms || WHEN_SKIP.test(query)) return null;
    var plan = SearchQuery.queryPlan(query), wanted = [];
    (plan.term_matches || []).forEach(function (row) { if (row.kind === "topic") wanted.push(row.term); });
    (plan.remainder_terms || []).forEach(function (term) { Synonyms.find(term).forEach(function (t) { wanted.push(t); }); });
    wanted = unique(wanted.map(compact)).filter(function (t) { return t.length >= 2 && ALWAYS_GENERIC.indexOf(t) === -1; });
    if (!wanted.length) return null;
    var groups = wanted.map(synonymsOf);
    var asOf = options.asOf, rows = [], past = [], gate = topicGate(query, corpusStats);
    /* 「校運會預演」: an entry whose title has the whole asked phrase beats one with only part of it,
       and when that entry is already over, say so instead of naming another entry. */
    var phrases = [compact(plan.value || query)].filter(function (t) { return t.length >= 3; });
    calendar.forEach(function (ev) {
      var from = String(ev && (ev.start_date || ev.date) || "").slice(0, 10), to = String(ev && ev.end_date || from).slice(0, 10), title = clean(ev && ev.title || "");
      if (!/^\d{4}-\d{2}-\d{2}$/.test(from) || DATE_STAFF.test(title)) return;
      /* The question names something specific (診斷式, 電競): a calendar entry that never says it is not the answer. */
      if (gate && !gate.test(title)) return;
      if (to < asOf) { if (phrases.some(function (p) { return compact(title).indexOf(p) !== -1; }) && to >= isoAdd(asOf, -45)) past.push({ from: from, to: to, title: title, ev: ev }); return; }
      var t = compact(title);
      /* Every subject asked must be in the title. */
      if (!groups.every(function (forms) { return forms.some(function (f) { return t.indexOf(f) !== -1; }); })) return;
      rows.push({ from: from, to: to < from ? from : to, title: title, ev: ev });
    });
    var whole = rows.filter(function (r) { return phrases.some(function (p) { return compact(r.title).indexOf(p) !== -1; }); });
    if (whole.length) rows = whole;
    else if (past.length) {
      var last = past.sort(function (a, b) { return b.to.localeCompare(a.to); })[0], whereLabel = options.scopeLabel ? options.scopeLabel + "行事曆" : "學校行事曆";
      return { status: "answered", mode: "browse", list_label: "行事曆", query: query, weak: ATTRIBUTE_ASK.test(query),
        summary: "已經過了：依" + whereLabel + "，「" + last.title + "」在 " + rangeLabel(last.from, last.to) + "。",
        sources: [{ id: "calendar:" + (last.ev.id || last.from + last.title), kind: "calendar", title: last.title, school_id: last.ev.school_id || "", school_name: last.ev.school_name || options.scopeLabel || "", url: last.ev.source_url || "", date: last.from, category: "行事曆", note: shortDay(last.from) + " · 學校行事曆" }],
        evidence: [], related: [], key_points: [], plan: questionPlan(query), limitation: "日期來自學校行事曆；學校臨時調整時以最新公告為準。" };
    }
    if (!rows.length) return null;
    rows.sort(function (a, b) { return a.from.localeCompare(b.from); });
    var picked = rows.slice(0, 3), where = options.scopeLabel ? options.scopeLabel + "行事曆" : "學校行事曆";
    return { status: "answered", mode: "browse", list_label: "行事曆", query: query, weak: ATTRIBUTE_ASK.test(query),
      summary: "依" + where + "，" + picked.map(function (r) { return rangeLabel(r.from, r.to) + "「" + r.title + "」" + (r.from <= asOf && asOf <= r.to ? "（就是今天）" : ""); }).join("、") + "。",
      sources: picked.map(function (r) { return { id: "calendar:" + (r.ev.id || r.from + r.title), kind: "calendar", title: r.title, school_id: r.ev.school_id || "", school_name: r.ev.school_name || options.scopeLabel || "", url: r.ev.source_url || "", date: r.from, category: "行事曆", note: (r.from === r.to ? shortDay(r.from) : shortDay(r.from) + "～" + shortDay(r.to)) + " · 學校行事曆" }; }),
      evidence: [], related: [], key_points: [], plan: questionPlan(query), limitation: "日期來自學校行事曆；學校臨時調整時以最新公告為準。" };
  }
  var KIND_WORD = { deadline: "截止日", time: "時間", place: "地點", audience: "對象", required: "要準備的東西", fee: "費用", method: "做法", contact: "聯絡方式", penalty: "罰則", allow: "可以的情況", deny: "禁止的事" };
  function tokenAnswer(query, asked, ranked, options) {
    if (!asked || !asked.kinds.length) return null;
    /* 「校慶什麼時候」 asks about this school's, not a university's open day. */
    var outsideOff = CAMPUS_LIFE.test(query) && !ASKS_OUTSIDE.test(query);
    /* A rule's 「實施依據：…函」 or 「98年1月19日校務會議修訂」 line carries dates but is not the date asked for. */
    var plainSegment = function (row) {
      if (!row.detail || !row.token.segment) return true;
      var unit = quoteUnits(detailSegments(row.detail)).filter(function (u) { return u.index === row.token.segment.s; })[0];
      return !(unit && boilerplate(unit.text, query));
    };
    var hits = (ranked || []).filter(function (row) { var t = clean(row.item.title || ""); return row.token && row.token.segment && row.token.topics && row.token.kinds && plainSegment(row) && !TITLE_RESULT.test(t) && (!/成績/.test(query) || /成績/.test(t)) && !(outsideOff && OUTSIDE_TITLE.test(t)); });
    /* A title that says the asked word (段考) beats a narrower kind (複習考); a date still ahead beats a past one. */
    var words = deepWords(query), today = options && options.asOf || new Date().toLocaleDateString("en-CA", { timeZone: "Asia/Taipei" });
    var rankOf = function (row) {
      var t = compact(row.item.title || ""), d = (row.token.segment.d || []).slice().sort();
      return (words.length && words.every(function (w) { return mentionsWord(t, w); }) ? 2 : 0) + (d.length && d[d.length - 1] >= today ? 1 : 0);
    };
    var hit = hits.map(function (row, i) { return { row: row, r: rankOf(row), i: i }; }).sort(function (a, b) { return b.r - a.r || a.i - b.i; }).map(function (x) { return x.row; })[0];
    if (!hit) return null;
    var seg = hit.token.segment, item = hit.item, kind = asked.kinds.filter(function (k) { return seg.k.indexOf(k) !== -1; })[0];
    /* 「什麼時候」 means the day it happens: a segment labelled as a deadline is not it. */
    if (asksEventDate(query) && kind === "time" && seg.k.indexOf("deadline") !== -1 && item.tokens && Array.isArray(item.tokens.segments)) {
      var alt = item.tokens.segments.filter(function (g) { return g.k.indexOf("time") !== -1 && g.k.indexOf("deadline") === -1 && g.d && g.d.length; })[0];
      if (alt) seg = alt;
    }
    var label = sourceLabel(item).replace(/^根據/, "");
    var asOf = options && options.asOf || new Date().toLocaleDateString("en-CA", { timeZone: "Asia/Taipei" });
    var summary;
    if ((kind === "deadline" || kind === "time") && seg.d && seg.d.length) {
      var ds = seg.d.slice().sort(), day = ds[ds.length - 1], past = day < asOf;
      /* An event on several days: the next day still ahead (the first, when it has not started). */
      if (kind === "time" && asksEventDate(query)) { var ahead = ds.filter(function (d) { return d >= asOf; }); if (ahead.length) { day = ahead[0]; past = false; } }
      summary = "依" + label + "，" + KIND_WORD[kind] + "是 " + dayLabel(day) + (past ? "（已經過了）" : "") + "。";
    } else if (hit.detail) {
      /* The member text is loaded: quote the segment the labels point to instead of telling them to log in. */
      var unit = quoteUnits(detailSegments(hit.detail)).filter(function (u) { return u.index === seg.s; })[0];
      if (!unit) return null;
      summary = label + "，" + KIND_WORD[kind] + "：" + endSentence(unit.text.slice(0, 160));
    } else {
      summary = label + "的第 " + (seg.s + 1) + " 段寫到" + (KIND_WORD[kind] || "這件事") + "，點開原文就看得到；登入後我可以直接引用。";
    }
    return { status: "answered", query: query, mode: "token", headline: (kind === "deadline" || kind === "time") && seg.d && seg.d.length ? KIND_WORD[kind] + "：" + dayLabel(day) : "",
      summary: summary, evidence: [], key_points: [], related: [], plan: questionPlan(query),
      sources: [Object.assign({}, item, { note: "第 " + (seg.s + 1) + " 段・" + (KIND_WORD[kind] || "相關") })],
      limitation: "依公告的分段標籤（日期與類型）回答；內文細節以公告原文為準。" };
  }
  /* Among notices that answer equally well, the newer one and the one still open win
     (「半導體營」: this winter's camp, not August's). */
  function freshness(item, asOf) {
    var day = String(item && (item.date || item.first_seen) || "").slice(0, 10);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(day) || !/^\d{4}-\d{2}-\d{2}$/.test(asOf)) return 0;
    var age = (Date.parse(asOf) - Date.parse(day)) / 86400000, bonus = age <= 14 ? 14 : age <= 45 ? 6 : age > 120 ? -6 : 0;
    var deadlines = (item.calendar_events || []).filter(function (e) { return e && e.kind === "deadline" && /^\d{4}-\d{2}-\d{2}$/.test(e.date || ""); }).map(function (e) { return e.date; }).sort();
    if (deadlines.length) bonus += deadlines[deadlines.length - 1] >= asOf ? 8 : -10;
    return bonus;
  }
  /* ---------- 公告內容層：問什麼就答公告裡的那一欄 ----------
     把公告（及附件）的正文拆成欄位（時間、地點、對象、報名、攜帶、費用、聯絡、內容），依問題類型
     回答該欄位的值；問「X是什麼」或只打活動名稱，就給 1–2 句內容摘要；公告沒寫該欄位就直說沒寫，
     不再把標題換個說法講一遍。欄位規則在 answer-composer.js，標籤字典在 qa-synonyms.js。 */
  var FIELD_CACHE = typeof WeakMap !== "undefined" ? new WeakMap() : null;
  var HEADER_LINE = /(?:承辦人|聯絡人|電話|電子信箱|電子郵件)\s*[:：]/;
  function noticeFields(row) {
    var detail = row.detail, item = row.item || {};
    var cached = detail && typeof detail === "object" && FIELD_CACHE ? FIELD_CACHE.get(detail) : null;
    if (cached && cached.id === item.id) return cached.fields;
    var lines = [], attachment = [], header = [];
    if (detail) {
      var segments = detailSegments(detail);
      quoteUnits(segments).forEach(function (unit) { (unit.meta && unit.meta.source_type === "attachment" ? attachment : lines).push(unit.text); });
      segments.forEach(function (segment) { if (HEADER_LINE.test(segment.text) && segment.text.length < 160) header.push(segment.text); });
    }
    if (!lines.length && !attachment.length) sentences(clean((item.summary || "") + " " + (item.snippet || ""))).forEach(function (text) { lines.push(text); });
    var fields = Composer.fieldsOf({ lines: lines, attachmentLines: attachment, headerLines: header, title: item.title || "", posted: String(item.date || item.first_seen || "").slice(0, 10) });
    if (detail && typeof detail === "object" && FIELD_CACHE) FIELD_CACHE.set(detail, { id: item.id, fields: fields });
    return fields;
  }
  /* 巨細靡遺: whatever is asked, the notice's other facts about taking part come with it, in a fixed order. */
  var FACT_ORDER = {};
  ["time", "deadline", "place", "quota", "audience", "signup", "fee", "bring", "contact", "summary", ""].forEach(function (slot) {
    FACT_ORDER[slot] = ["time", "deadline", "place", "quota", "audience", "signup", "fee", "bring", "contact"].filter(function (k) { return k !== slot; });
  });
  function contentLayer(query, ranked, evidence, asOfDay, plan) {
    if (!Composer || !Composer.fieldsOf || !evidence.length) return null;
    var top = evidence[0], row = ranked.filter(function (r) { return r.item.id === top.announcement_id; })[0];
    if (!row || row.penaltyDoc || isSchoolDoc(row.item) || TITLE_RESULT.test(clean(row.item.title || "")) || (top.fragment && top.fragment.status)) return null;
    var title = clean(row.item.title || "");
    /* Where to hand something in, which class room, whether it is compulsory: the sentence layer answers those. */
    if (plan && /^(?:destination|class_place|requirement)$/.test(plan.answer_slot || "")) return null;
    var slot = Composer.askedSlot(query), general = Composer.isGeneralAsk(query, title);
    /* A notice that is itself a change (改期, 取消) states the new date in its own sentence. */
    if (/改期|延期|取消|停辦|更正|更改|異動|順延|暫停|補充/.test(title) && (general || slot === "time" || slot === "deadline")) return null;
    var shortLead = clean(top.text).replace(/^[^：:]{2,14}[：:]\s*(?=.{6,})/, "");
    var echo = (top.source_meta && top.source_meta.source_type === "title") || Composer.noveltyOf(shortLead, title) < 8;
    /* No particular field is asked and the best sentence only repeats the title: tell what the notice is about. */
    if (!slot && echo) general = true;
    var fields = noticeFields(row), seed = query, found, kind;
    if (slot && slot !== "summary" && !general) {
      found = Composer.slotAnswer(slot, fields, seed);
      if (found.found) kind = "slot";
      else if (echo) kind = "missing";
      else return null;
    } else if (general || slot === "summary") {
      found = Composer.slotAnswer("summary", fields, seed);
      if (found.found) { kind = "summary"; slot = "summary"; }
      else return null;
    } else return null;
    var text = found.text;
    if (kind === "slot" && (slot === "time" || slot === "deadline")) {
      var last = Composer.isoOf(found.value, String(row.item.date || row.item.first_seen || "").slice(0, 10), "last");
      if (last && last < asOfDay) text += "這個日期已經過了。";
    }
    return { kind: kind, slot: slot, found: !!found.found, text: text, value: found.value || "", url: found.url || "", from: found.from || "", row: row,
      facts: Composer.otherFacts(fields, slot === "summary" ? "" : slot).filter(function (f) { return (FACT_ORDER[slot] || []).indexOf(f.slot) !== -1; })
        .sort(function (a, b) { return FACT_ORDER[slot].indexOf(a.slot) - FACT_ORDER[slot].indexOf(b.slot); }),
      fields: fields,
      evidence: { text: text, announcement_id: row.item.id, title: row.item.title, score: (top.score || 0) + 1000, validity: row.validity, source_meta: { source_type: "content", slot: slot } } };
  }
  var POINT_OF_SLOT = { time: "時間", deadline: "截止", place: "地點", quota: "名額", signup: "方式", audience: "對象", fee: "費用", bring: "攜帶", contact: "聯絡" };
  /* Labelled fields beat the guesses keyPoints() makes from running text. */
  function mergeFieldPoints(points, fields) {
    var out = (points || []).slice();
    Object.keys(POINT_OF_SLOT).forEach(function (slot) {
      var hit = fields && fields.slots && fields.slots[slot], label = POINT_OF_SLOT[slot];
      if (!hit) return;
      var at = -1; out.forEach(function (p, i) { if (p.label === label && at < 0) at = i; });
      if (at >= 0) { if (hit.src === "label") out[at] = { label: label, value: hit.value }; }
      else out.push({ label: label, value: hit.value });
    });
    var order = ["截止", "時間", "地點", "名額", "方式", "對象", "費用", "獎金", "攜帶", "聯絡"];
    return out.sort(function (a, b) { return order.indexOf(a.label) - order.indexOf(b.label); }).slice(0, 9);
  }
  function announcementLayer(query, items, details, options) {
    var asked = askedTokensFor(query, options);
    var asOfDay = options && /^\d{4}-\d{2}-\d{2}$/.test(String(options.asOf || "")) ? options.asOf : new Date().toLocaleDateString("en-CA", { timeZone: "Asia/Taipei" });
    /* Activities come and go: for 「半導體營」 this winter's camp matters more than August's. */
    var eventAsk = EVENT_ASK.test(query);
    var deep = !!(options && options.deep);
    var queryTokens = tokens(query), plan = questionPlan(query), wanted = plan.intents, ranked = rank(query, items, details, options).slice(0, deep ? 20 : 8);
    /* 學生手冊 has day-school and 進修部 versions of the same rules; use 進修部 only when asked. */
    if (!eveningScope(query, items) && ranked.some(function (row) { return !/進修部/.test(row.item.title || ""); })) {
      ranked = ranked.filter(function (row) { return !/進修部/.test(row.item.title || ""); });
    }
    /* An activity question is about the one that is on now: among close matches the newer,
       still-open notice goes first, and its sentences are preferred below. */
    if (eventAsk && ranked.length > 1) {
      ranked = ranked.map(function (row, i) { return { row: row, key: row.score * (1 + freshness(row.item, asOfDay) / 60), i: i }; })
        .sort(function (a, b) { return b.key - a.key || a.i - b.i; }).map(function (x) { return x.row; });
    }
    var position = {}; ranked.forEach(function (row, i) { position[row.item.id] = i; });
    if (ranked.length) {
      var relevanceFloor = Math.max(8, ranked[0].score * (deep ? 0.25 : 0.35));
      ranked = ranked.filter(function (row) { return row.score >= relevanceFloor; }).slice(0, deep ? 12 : 5);
      /* 深度判斷: a notice that covers every word of the subject beats one that covers part of it. */
      if (deep && ranked.length > 1) {
        var subject = deepWords(query);
        if (subject.length) {
          var cover = function (row) { var t = compact((row.item.title || "") + " " + detailText(row.detail)); return subject.filter(function (w) { return mentionsWord(t, w); }).length; };
          var best = Math.max.apply(null, ranked.map(cover));
          if (best >= 1) ranked = ranked.filter(function (row) { return cover(row) === best; }).concat(ranked.filter(function (row) { return cover(row) < best; })).slice(0, 12);
        }
      }
    }
    if (!query || !queryTokens.length || !ranked.length) return { status: "insufficient", query: query, summary: query && queryTokens.length ? insufficientSummary([], options && options.asOf, query, options && options.scopeLabel) : "請再多說一點，例如「期中考是哪幾天」或「獎學金怎麼申請」。", evidence: [], sources: [] };
    if(personalDataQuery(query))return personalDataAnswer(query,ranked,options);
    /* 「得獎名單什麼時候公布」 is a schedule question, but a notice that is itself the list is only pointed to. */
    if (PERSONAL_DATA_QUERY.test(query) && ranked[0] && TITLE_RESULT.test(clean(ranked[0].item.title || "")) ) return personalDataAnswer(query, ranked, options);
    if (PERSONAL_DATA_QUERY.test(query)) ranked = ranked.filter(function (row) { return !TITLE_RESULT.test(clean(row.item.title || "")); });
    /* 只說主題（「音樂比賽」）、沒有問結果也沒有問時間地點方法：用報名、簡章、時程回答，得獎名單不引用；只剩名單時只給入口，不把名單內文（學生姓名）貼出來。 */
    if (!ASKS_RESULT.test(query) && ranked.length && !plan.intents.length && !plan.answer_slot) {
      var isResult = function (row) { return TITLE_RESULT.test(clean(row.item.title || "")); };
      if (ranked.some(function (row) { return !isResult(row); })) ranked = ranked.filter(function (row) { return !isResult(row); });
      else if (ROSTER_TITLE.test(clean(ranked[0].item.title || ""))) return personalDataAnswer(query, ranked, options, true);
    }
    if (!ranked.length) return { status: "insufficient", query: query, summary: insufficientSummary([], options && options.asOf, query, options && options.scopeLabel), evidence: [], sources: [], related: [] };
    ranked.forEach(function (row) { row.validity = validityFor(row, options); });
    var currentSensitive = Validity && Validity.requiresCurrentStatus(query);
    var openWindow = Validity && Validity.requiresOpenWindow(query);
    function unusableForCurrentAnswer(row){var has=row.validity.fragments&&row.validity.fragments.length;return row.validity.answer_policy==="exclude"||(openWindow&&row.validity.stale_sensitive&&!has);}
    var expiredRows = currentSensitive ? ranked.filter(unusableForCurrentAnswer) : [];
    if (currentSensitive) ranked = ranked.filter(function (row) { return !unusableForCurrentAnswer(row); });
    if (!ranked.length && expiredRows.length) return expiredAnswer(query, expiredRows);
    var evidence = [], seen = {};
    ranked.forEach(function (row) {
      var reviewedCandidates=fragmentEvidence(row,queryTokens,wanted,query,plan);if(reviewedCandidates.length){reviewedCandidates.slice(0,4).forEach(function(c){var k=compact(c.text);if(!seen[k]&&evidence.length<6){seen[k]=true;evidence.push({text:c.text.slice(0,220),announcement_id:c.item.id,title:c.item.title,score:c.score,validity:row.validity,fragment:c.fragment});}});return;}
      var segments = quoteUnits(detailSegments(row.detail));
      /* The segment whose labels hold the asked topic and the asked kind (截止、罰則…). */
      var labelled = row.detail && Tokens && asked ? Tokens.match(Tokens.tokenize(row.detail, { title: row.item.title, date: String(row.item.date || "").slice(0, 10) }), asked) : null;
      var pointed = labelled && labelled.segment && labelled.kinds ? labelled.segment.s : -1;
      if (!segments.length) segments = sentences(clean((row.item.summary || "") + " " + (row.item.snippet || ""))).map(function (text) { return { text: text, meta: { source_type: "summary" } }; });
      /* 「(一)考試舞弊者」 under 「…記大過：」 is quoted with its heading. */
      var framed = withHeadings(segments.map(function (segment) { return segment.text; }));
      segments.map(function (segment, index) {
        var f = framed[index], text = f && framedText({ heading: f && f.heading, headings: f && f.headings, text: segment.text });
        var at = segment.index == null ? index : segment.index;
        return { text: text, meta: segment.meta || {}, score: evidenceScore(text, queryTokens, wanted, plan, row.item) + (at === pointed ? (plan.answer_slot === "deadline" && !TIME_PHRASE.test(text) ? 10 : plan.event_date && (DEADLINE_CUE.test(text) || NOTICE_CUE.test(text)) && !EVENT_CUE.test(text) ? 0 : 60) : 0) + freshness(row.item, asOfDay) * (eventAsk ? 2 : 1) + (eventAsk ? Math.max(0, 24 - 12 * (position[row.item.id] || 0)) : Math.max(0, 30 - 15 * (position[row.item.id] || 0))), item: row.item };
      }).filter(function (candidate) {
        return candidateQualifies(candidate, plan) && (!Validity || Validity.sentencePolicy(candidate.text, row.validity, query) !== "exclude");
      }).map(function (candidate) { candidate.score -= echoPenalty(candidate.text, candidate.item.title); return candidate; }).sort(function (a, b) { return b.score - a.score; }).slice(0, 2).forEach(function (candidate) {
        var key = compact(candidate.text);
        if (!seen[key] && evidence.length < 6) {
          seen[key] = true;
          evidence.push({ text: candidate.text.slice(0,220), announcement_id: candidate.item.id, title: candidate.item.title, score: candidate.score, validity: row.validity, source_meta: candidate.meta });
        }
      });
    });
    /* Evidence must be about the question's subject, not just share a common word
       (學生證遺失 was answered with a 學生音樂比賽 notice). */
    var stats = pieceStats(items);
    /* The sentence that is quoted has to be about the asked words itself (or sit in a notice whose title is). */
    /* 「期中考成績什麼時候查」 is about the grades; the exam timetable does not answer it. */
    if (/成績/.test(query)) evidence = evidence.filter(function (row) { return /成績/.test((row.text || "") + (row.title || "")); });
    /* 「圖書館時間」 asks for opening hours: only a sentence that names hours can answer it. */
    if (HOURS_ASK.test(clean(query))) evidence = evidence.filter(function (row) { return HOURS_CUE.test(row.text || ""); });
    var gateEv = topicGate(query, stats);
    if (gateEv) evidence = evidence.filter(function (row) { return row.source_meta && row.source_meta.source_type === "title" || gateEv.cover((PROGRAM_ASK.test(query) ? "" : row.text || "") + " " + (row.title || "")) > ((gateEv.units.length >= 4 && compact(query).length >= 30) ? 0.3 : (gateEv.units.length >= 2 && compact(query).length >= 24) ? 0.5 : 0) && gateEv.chainTest((row.text || "") + " " + (row.title || "")); });
    /* 「微課程後八週」: a sentence from a notice about a different kind of course (充實補強) or the other half (前八週) is not the answer while the right kind has one. */
    var offKind = function (row) { return exclusivePenalty(query, (row.title || "") + " " + (row.text || "")); };
    if (evidence.length > 1 && evidence.some(function (row) { return !offKind(row); })) evidence = evidence.filter(function (row) { return !offKind(row); });
    evidence = evidence.filter(function (row) { return topicScore((row.title || "") + " " + (row.text || "") + " " + (row.fragment && row.fragment.keywords || ""), query, stats) >= 0.5; });
    /* No text to quote (guests), but a notice's labels say which segment holds the asked kind:
       answer the date from it, or say where it is written. */
    /* 「諾貝爾演講」: the newest matching activity's sentences never repeat the title's words, so none
       qualified, and an older notice's sentence took its place. Its title is the answer then. */
    var topRow = ranked[0];
    if (eventAsk && !plan.answer_slot && !wanted.length && !WHEN_ASK.test(query) && !YEAR_ASK.test(query) && topRow && !evidence.some(function (e) { return e.announcement_id === topRow.item.id; }) &&
        topicScore(clean(topRow.item.title || ""), query, stats) >= 0.8 && !TITLE_RESULT.test(clean(topRow.item.title || ""))) {
      var bestScore = evidence.reduce(function (m, e) { return Math.max(m, e.score); }, 0);
      evidence.unshift({ text: clean(topRow.item.title).replace(/^(?:轉知|檢送|【[^】]{1,8}】)\s*[：:]?\s*/, ""), announcement_id: topRow.item.id, title: topRow.item.title, score: bestScore + 1, validity: topRow.validity, source_meta: { source_type: "title" } });
    }
    /* A bare activity question (「半導體營」) is about the newest matching activity: its sentence leads,
       the others follow as related notices. */
    if (eventAsk && !plan.answer_slot && !wanted.length && topRow) evidence.forEach(function (e) { if (e.announcement_id === topRow.item.id) e.score += 500; });
    /* With several specific things asked (運動賽事 招募 志工), a notice that carries only one of them is no answer from labels either. */
    var labelGate = !evidence.length ? topicGate(query, stats) : null;
    var labelFloor = labelGate && compact(query).length >= 24 ? (labelGate.units.length >= 4 ? 0.34 : labelGate.units.length >= 2 ? 0.51 : 0) : 0;
    var labelRanked = labelFloor ? ranked.filter(function (row) { return labelGate.cover(clean(row.item.title || "") + " " + overview(row.item)) >= labelFloor; }) : ranked;
    if (!evidence.length && labelRanked.length) { var fromLabels = tokenAnswer(query, asked, labelRanked, options); if (fromLabels) return fromLabels; }
    /* 「中研講堂」: the page has no text beyond its title, but the title says what, when and where. */
    if (!evidence.length && eventAsk && !wanted.length && !plan.answer_slot && !WHEN_ASK.test(query) && !YEAR_ASK.test(query)) {
      var titled = ranked.filter(function (row) { var t = clean(row.item.title || ""); return t.length >= 16 && topicScore(t, query, stats) >= 0.8 && !TITLE_RESULT.test(t); })
        .sort(function (a, b) { return freshness(b.item, asOfDay) - freshness(a.item, asOfDay); })[0];
      if (titled) evidence.push({ text: clean(titled.item.title).replace(/^(?:轉知|檢送|【[^】]{1,8}】)\s*[：:]?\s*/, ""), announcement_id: titled.item.id, title: titled.item.title, score: 1, validity: titled.validity, source_meta: { source_type: "title" } });
    }
    /* The notice's title is what was asked (「六感重生課程」, 「政府與公共事務碩士在職專班」) but its body is
       empty or lives in an attachment: answer with that notice and say where the rest is. */
    var titleOnly = false;
    if (!evidence.length && !personalDataQuery(query) && plan.answer_slot !== "requirement" && !PROBLEM_ASK.test(query) && !wantsLink(query) && !YEAR_ASK.test(query) && !askedYearNow && !yearOfQuestion) {
      var gateNow = topicGate(query, stats);
      var byTitle = !gateNow ? [] : ranked.filter(function (row) {
        var t = clean(row.item.title || "");
        var ty = Number((periodToken(t).match(/^\d+/) || [])[0]);
        if (ty >= 90 && ty < currentAcademicYear(asOfDay)) return false;   // last year's notice is not this year's answer
        var postedDay = String(row.item.date || row.item.first_seen || "").slice(0, 10);
        if (/^\d{4}-\d{2}-\d{2}$/.test(postedDay) && (Date.parse(asOfDay) - Date.parse(postedDay)) / 86400000 > 365) return false;
        /* A 「什麼時候／截止」 question needs a date, and a title can only give one that is still ahead. */
        if (WHEN_ASK.test(query) || plan.answer_slot === "deadline") {
          if (!titleTime(t)) return false;
          var td = titleDates(row.item);
          if (td.length && td.every(function (d) { return d.to < asOfDay; })) return false;
        }
        return !(NARROW_AUDIENCE.test(t) && !NARROW_AUDIENCE.test(query)) && !(CAMPUS_LIFE.test(query) && !ASKS_OUTSIDE.test(query) && OUTSIDE_TITLE.test(t));
      }).map(function (row, i) {
        var t = clean(row.item.title || "");
        return { row: row, i: i, c: TITLE_RESULT.test(t) && !ASKS_RESULT.test(query) || !gateNow.coversSubject(t) ? 0 : gateNow.cover(t) };
      }).filter(function (x) { return x.c >= 0.6; }).sort(function (a, b) { return b.c - a.c || a.i - b.i; });
      /* Several notices carry the asked words about equally (three GEPT notices): do not guess one of them. */
      byTitle = byTitle.length && !byTitle.slice(1).some(function (x) { return x.c >= byTitle[0].c - 0.15 && familySimilarity(x.row, byTitle[0].row) >= 0.6; }) ? byTitle[0] : null;
      if (byTitle) {
        var tr = byTitle.row;
        evidence.push({ text: clean(tr.item.title).replace(/^(?:轉知|檢送|【[^】]{1,8}】)\s*[：:]?\s*/, ""), announcement_id: tr.item.id, title: tr.item.title, score: 1, validity: tr.validity, source_meta: { source_type: "title" } });
        titleOnly = true;
      }
    }
    if (!evidence.length) { var relatedRows = relatedAnnouncements(query, ranked, options, stats); return { status: "insufficient", query: query, summary: insufficientSummary(relatedRows, options && options.asOf || new Date().toLocaleDateString("en-CA", { timeZone: "Asia/Taipei" }), query, options && options.scopeLabel), evidence: [], sources: [], related: relatedRows }; }
    var sourceIds = {};
    evidence.forEach(function (row) { sourceIds[row.announcement_id] = true; });
    var sources = ranked.filter(function (row) { return sourceIds[row.item.id]; }).map(function (row) {
      return Object.assign({}, row.item, { validity: row.validity });
    }).slice(0, 4);
    var validityWarnings = [];
    ranked.forEach(function (row) { (row.validity.warnings || []).forEach(function (warning) { validityWarnings.push(warning); }); });
    evidence.sort(function(a,b){return b.score-a.score;});
    evidence = withShortNoticeRest(evidence, ranked);
    /* The notice the answer quotes is the first source. */
    sources.sort(function (a, b) { return (b.id === evidence[0].announcement_id ? 1 : 0) - (a.id === evidence[0].announcement_id ? 1 : 0); });
    var content = sources.length > 1 && sources.some(function (i) { return i.validity && i.validity.relations && i.validity.relations.length; }) ? null : contentLayer(query, ranked, evidence, asOfDay, plan);
    if (content) { evidence.unshift(content.evidence); titleOnly = false; }
    /* The sources are the notices the answer used. An older edition of the same event (第19屆 when the
       answer is the 第20屆) is history: it is mentioned, not offered as a source. */
    var pastEditions = [];
    if (content && sources.length > 1) {
      var leadSrc = sources[0], leadDay = String(leadSrc.date || leadSrc.first_seen || "").slice(0, 10);
      sources = sources.filter(function (src, i) {
        if (i === 0) return true;
        var day = String(src.date || src.first_seen || "").slice(0, 10);
        /* Only an earlier edition of the same event is 「歷屆」: a different notice that happens to be older is not. */
        var older = /^\d{4}-\d{2}-\d{2}$/.test(day) && /^\d{4}-\d{2}-\d{2}$/.test(leadDay) && (Date.parse(leadDay) - Date.parse(day)) / 86400000 > 30;
        if (older && familySimilarity({ item: src }, { item: leadSrc }) >= 0.5) pastEditions.push(src);
        return !older;
      });
    }
    var lines = answerLines(evidence, sources);
    var pointRow = ranked.filter(function (row) { return evidence[0] && row.item.id === evidence[0].announcement_id; })[0];
    var pointText = pointRow ? (detailText(pointRow.detail) || clean((pointRow.item.summary || "") + " " + (pointRow.item.snippet || ""))) : "";
    var points = keyPoints(pointText || evidence.filter(function (row) { return evidence[0] && row.announcement_id === evidence[0].announcement_id; }).map(function (row) { return row.text; }).join("。"), { published: pointRow && pointRow.item.date, asksWhen: WHEN_ASK.test(query) });
    /* 「…閱覽規定 94年2月訂定」 is a revision note, not a place or a time. */
    points = points.filter(function (p) { return !/訂定|修訂|修正/.test(p && p.value || ""); });
    if (content) points = mergeFieldPoints(points, content.fields);
    var links = wantsLink(query) ? answerLinks(pointRow || { item: sources[0] || {} }) : [];
    var summaryText = composeSummary(evidence, sources, wanted, plan, options && options.asOf || new Date().toLocaleDateString("en-CA", { timeZone: "Asia/Taipei" }), content);
    if (pastEditions.length) summaryText += "歷屆：另有較早的公告「" + clean(pastEditions[0].title || "").replace(/^[【\[][^】\]]{1,12}[】\]]\s*/, "").slice(0, 24) + "」（" + String(pastEditions[0].date || "").slice(0, 10) + "），是前一屆的資料，沒有列入來源。";
    /* Asked when it happens: the event date leads, and the sign-up deadline (if the notice has one) follows. */
    if (plan.event_date && evidence[0] && pointText && !content && !DEADLINE_CUE.test(evidence[0].text) && !(sources.length > 1)) {
      var lead0 = compact(evidence[0].text);
      var dl = sentences(pointText).filter(function (sentence) { return /截止|[日號)）點時]\s*(?:以)?前|前(?:完成|繳交|回覆|報名|上傳|送交|申請)|止[。，；]?$|至.{0,20}止|開放索票|開放報名/.test(sentence) && !EVENT_CUE.test(sentence) && ONE_DATE.test(sentence) && sentence.length <= 140 && lead0.indexOf(compact(sentence)) === -1; })[0];
      if (dl) summaryText += "另外，" + endSentence(dl.replace(/^(?:[一二三四五六七八九十]+、|\(?\d{1,2}\)?[、.．])\s*/, ""));
    }
    return { status: "answered", query: query, key_points: points, links: links, summary: summaryText,
      content: content ? { kind: content.kind, slot: content.slot, found: content.found, text: content.text, value: content.value, url: content.url, from: content.from, facts: content.facts } : undefined,
      as_of: asOfDay, answer_lines: lines, limitation: titleOnly ? "公告內文沒有直接回答這題，細節在公告附件或原文連結，請點開公告查看。" : evidenceLimitation(evidence, sources, plan, validityWarnings), confidence: validityWarnings.length ? "medium" : (lines.length >= 2 ? "high" : "medium"),
      plan: plan, evidence: evidence, sources: sources, validity_warnings: unique(validityWarnings) };
  }
  return { crisis: crisis, crisisAnswer: crisisAnswer, topicScore: topicScore, topicGate: topicGate, pieceStats: pieceStats, tokens: tokens, anchors: anchors, literalAnchors:literalAnchors, intent: intent, answerSlot:answerSlot, subjectTerms:subjectTerms, questionPlan: questionPlan, detailText: detailText, detailSegments:detailSegments, rank: rank, semanticPlan: semanticPlan, factAnswer: factAnswer, factVerdict: factVerdict, readList: readList, asksPenalty: asksPenalty, penaltyDocs: penaltyDocs,
    smoothEvidence: smoothEvidence, quoteUnits: quoteUnits, answerLines: answerLines, evidenceLimitation: evidenceLimitation, composeSummary: composeSummary,
    isPersonalDataQuery:personalDataQuery, ruleClauses: ruleClauses, ruleAnswer: ruleAnswer, normalizeVariants: normalizeVariants, semanticQuery: semanticQuery, contradicts: contradicts, serviceLinks: serviceLinks, documentLinks: documentLinks, timetableAnswer: timetableAnswer, conversational: conversational, tidyClause: tidyClause, resolveFollowUp: resolveFollowUp, correction: correction, comparePlan: comparePlan, compareResults: compareResults, turnSummary: turnSummary, referenceFollowUp: referenceFollowUp, smallTalk: smallTalk, wantsLink: wantsLink, answerLinks: answerLinks, scoreClause: scoreClause, ruleTerms: ruleTerms, withHeadings: withHeadings, keyPoints: keyPoints, browsePlan: browsePlan, datePlan: datePlan, dateTarget: dateTarget, titleDates: titleDates, titleDeadline: titleDeadline,answer: answer };
});
