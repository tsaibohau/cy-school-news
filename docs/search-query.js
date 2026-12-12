/* Metadata-first retrieval shared by the announcement library and school Q&A. */
(function (root, factory) {
  var taxonomy = root.CyNewsSearchTaxonomy;
  if (!taxonomy && typeof module !== "undefined" && module.exports) taxonomy = require("./search-taxonomy.js");
  var synonyms = root.CyNewsSynonyms;
  if (!synonyms && typeof module !== "undefined" && module.exports) synonyms = require("./qa-synonyms.js");
  var api = factory(taxonomy || { version: 0, topics: [], actions: [] }, root, synonyms || null);
  if (typeof module !== "undefined" && module.exports) module.exports = api;
  root.CyNewsSearchQuery = api;
})(typeof window !== "undefined" ? window : this, function (taxonomy, root, Synonyms) {
  "use strict";

  function clean(value) { return String(value == null ? "" : value).replace(/\s+/g, " ").trim(); }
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
  var planCache = {};
  var fieldCache = typeof WeakMap !== "undefined" ? new WeakMap() : null;
  var labelCache = typeof WeakMap !== "undefined" ? new WeakMap() : null;
  var validityCache = typeof WeakMap !== "undefined" ? new WeakMap() : null;
  var STUDENT_TERMS = ["學生", "新生", "住宿生", "入住", "報到", "家長", "寢室", "床位", "舍監", "工讀生"];
  /* Hiring words. 「甄選」「面試」 alone are not: students have 校內甄選 and 大學面試
     (「地科奧林匹亞校內甄選」 was ranked as a job posting). */
  var STAFF_TERMS = ["職缺", "徵才", "教師甄選", "人員甄選", "甄選人員", "代理教師", "代課教師", "遞補", "人員", "幹事", "任用"];
  var FACETS = [
    { id: "regulation", terms: ["規定", "辦法", "要點", "規範", "準則", "標準"] },
    { id: "procedure", terms: ["流程", "步驟", "操作", "說明", "指南"] },
    { id: "result", terms: ["結果", "名單", "錄取", "分發"] },
    { id: "location", terms: ["地點", "位置", "哪裡", "教室", "站牌"] },
    { id: "availability", terms: ["開放時間", "開館時間", "營業時間", "開放", "開館"] }
  ];
  /* The synonym database widens each topic: 行動電話 is the 行動載具 topic too. Only same-meaning
     words are added (not the narrower ones), so topics do not spread into each other. */
  if (Synonyms && !taxonomy.__synonyms) {
    taxonomy = Object.assign({}, taxonomy, { __synonyms: true, topics: (taxonomy.topics || []).map(function (row) {
      var terms = row.terms.slice();
      row.terms.forEach(function (term) { Synonyms.expand(term, { includes: false }).forEach(function (alt) { if (alt.length >= 2 && terms.map(compact).indexOf(alt) === -1) terms.push(alt); }); });
      return Object.assign({}, row, { terms: terms });
    }) });
  }
  /* The taxonomy is fixed once loaded: build the rule list and its id index once
     (hasRule ran allRules() for every notice × topic). */
  var RULES = (taxonomy.topics || []).map(function (row) { return { kind: "topic", row: row }; })
    .concat((taxonomy.actions || []).map(function (row) { return { kind: "action", row: row }; }));
  var RULE_INDEX = {};
  RULES.forEach(function (rule) { var k = rule.kind + ":" + rule.row.id; if (!RULE_INDEX[k]) RULE_INDEX[k] = rule; });
  function allRules() { return RULES; }
  /* Words that contain a term without meaning it: 選課輔導 is not 課輔, 愛校服務 is not
     校服, 社團法人 is not a school club. */
  var FALSE_FRIENDS = { "課輔": ["選課輔導"], "校服": ["愛校服務"], "社團": ["社團法人"], "輔導課": ["輔導課程"] };
  function termIn(value, term) {
    term = compact(term);
    if (value.indexOf(term) === -1) return false;
    var traps = FALSE_FRIENDS[term];
    if (!traps || !traps.length) return true;
    traps.forEach(function (trap) { value = value.split(trap).join("\u0001"); });
    return value.indexOf(term) !== -1;
  }
  function findTerms(value, choices) { return (choices || []).filter(function (term) { return termIn(value, term); })
    .sort(function (a, b) { return compact(b).length - compact(a).length; }); }
  /* Verb-object words students turn around in a question: 「書怎麼還」 means 還書, 「假要怎麼請」
     means 請假, 「書可以借多久」 means 借書. Without this the question words are stripped and the
     rest glues into a non-word (書還), which matches nothing. Only a one-character object at the
     start of the question is turned around, and only when verb+object is a known word (synonym
     database or search taxonomy) and object+verb is not. */
  var KNOWN_WORDS = (function () {
    var set = {};
    function add(term) { term = compact(term); if (term.length === 2) set[term] = true; }
    RULES.forEach(function (rule) { (rule.row.terms || []).forEach(add); });
    if (Synonyms) {
      (Synonyms.SAME || []).forEach(function (group) { group.forEach(add); });
      Object.keys(Synonyms.INCLUDES || {}).forEach(function (k) { add(k); (Synonyms.INCLUDES[k] || []).forEach(add); });
    }
    return set;
  })();
  var REPHRASE_LEAD = /^(?:請問一下|請問|想問一下|想問|我想問)?/;
  var REPHRASE_RE = /^([一-鿿])(要|該|應該|得|可以|能|能不能|可不可以|需要|是)?(要怎麼|要如何|要怎樣|怎麼|如何|怎樣|去哪裡|去哪|在哪裡|在哪)?([一-鿿])(.*)$/;
  function rephrase(query) {
    var text = clean(query), lead = (text.match(REPHRASE_LEAD) || [""])[0], body = text.slice(lead.length).replace(/^(?:那個|我的|那)/, "");
    var m = body.match(REPHRASE_RE);
    if (!m || (!m[2] && !m[3])) return text;
    var object = m[1], modal = m[2] || "", ask = m[3] || "", verb = m[4], rest = m[5] || "";
    if (!KNOWN_WORDS[verb + object] || KNOWN_WORDS[object + verb]) return text;
    /* 「書(要)怎麼還」→「怎麼還書」；「書可以借多久」→「借書可以借多久」；「書可以還嗎」→「還書可以嗎」. */
    if (ask) return lead + ask.replace(/^要(?=怎|如)/, "") + verb + object + rest;
    return lead + verb + object + modal + (/^[嗎呢吧啊？?！!。\s]*$/.test(rest) ? "" : verb) + rest;
  }
  function queryPlan(query) {
    query = rephrase(query);
    var cacheKey = clean(query), cached = planCache[cacheKey];
    if (cached) return cached;
    var original = compact(query), value = original, topics = [], actions = [], matched = [], termMatches = [], facets = [];
    FACETS.forEach(function (facet) {
      var found = findTerms(original, facet.terms);
      if (!found.length) return;
      facets.push(facet.id);
      found.forEach(function (term) { termMatches.push({ kind: "facet", id: facet.id, term: compact(term) }); });
    });
    ["會怎麼樣", "會怎樣", "怎麼樣", "怎樣", "要不要交", "要不要", "不交", "沒交", "要交", "後果", "請問", "幫我", "我想知道", "有沒有", "有什麼", "有哪些", "怎麼辦", "如何", "怎麼", "辦法", "規定", "公告", "相關", "現在", "目前", "最新", "什麼時候", "何時", "日期", "截止", "期限", "時間", "流程", "方式", "需不需要", "需要", "上繳", "可以", "可否", "能否", "還能不能", "能不能", "還能", "是否", "會不會", "使用", "一下", "這個", "這", "嗎", "呢"].forEach(function (word) {
      value = value.split(compact(word)).join("");
    });
    /* 資訊 and 能 are filler in 「相關資訊」「能報名嗎」 but part of names such as
       數理及資訊學科能力競賽. */
    value = value.replace(/資訊(?!學科|科|工程|安全|社|能力|月|展|教育|研究)/g, "").replace(/能(?!力|源)/g, "");
    var remainder = value;
    termMatches.filter(function (row) { return row.kind === "facet"; }).forEach(function (row) {
      remainder = remainder.split(row.term).join("");
    });
    /* Longest term first: 愛校服務 is about volunteering, so the 校服 inside it must not
       also pull in uniform notices. */
    var masked = value, hit = {};
    allRules().map(function (rule) { return rule.row.terms.map(compact); }).reduce(function (all, rows) { return all.concat(rows); }, [])
      .sort(function (a, b) { return b.length - a.length; }).forEach(function (term) {
        if (term && masked.indexOf(term) !== -1) { hit[term] = true; masked = masked.split(term).join("\u0001"); }
      });
    allRules().forEach(function (rule) {
      var found = rule.row.terms.filter(function (term) { return hit[compact(term)]; }).sort(function (a, b) { return compact(b).length - compact(a).length; });
      if (!found.length) return;
      (rule.kind === "topic" ? topics : actions).push(rule.row.id);
      found.forEach(function (term) {
        remainder = remainder.split(compact(term)).join("");
        termMatches.push({ kind: rule.kind, id: rule.row.id, term: compact(term) });
      });
      matched = matched.concat(found);
    });
    ["以及", "還有", "或者", "與", "和", "或", "的", "之", "是"].forEach(function (word) {
      remainder = remainder.split(compact(word)).join("");
    });
    var remainderTerms = clean(remainder).split(/\s+/).map(compact).filter(function (word) { return word.length >= 2; });
    if (!remainderTerms.length && remainder.length >= 2) remainderTerms = [remainder];
    var plan = { value: value, topics: unique(topics), actions: unique(actions), facets: unique(facets),
      terms: unique(matched), term_matches: termMatches, remainder_terms: unique(remainderTerms),
      remainder: remainderTerms.join("") };
    planCache[cacheKey] = plan;
    return plan;
  }
  function itemFields(item) {
    item = item || {};
    /* Signing in fills summary/snippet into the same notice object: a cached entry made before
       that is rebuilt. */
    var cached = fieldCache && fieldCache.get(item);
    if (cached && cached.__summary === item.summary && cached.__snippet === item.snippet && cached.__category === item.category && cached.__vocab === item.vocab) return cached;
    var fields = {
      title: compact(item.title),
      /* A school page's most frequent index words describe what it is about, like a title. */
      primary: compact([item.title, item.category, item.source_category].concat(Array.isArray(item.categories) ? item.categories.slice(1, 2) : [],Array.isArray(item.keywords) ? item.keywords.slice(0, 8) : []).filter(Boolean).join(" ")),
      /* keywords: index words of a school page or handbook chapter (no body text). */
      supporting: compact([item.summary, item.snippet].concat(Array.isArray(item.keywords) ? item.keywords : [],
        Array.isArray(item.attachment_names) ? item.attachment_names : [],
        /* vocab: words students use for this page (qa-vocab.js 詞彙卡); only school pages and handbook chapters have them. */
        Array.isArray(item.vocab) ? item.vocab : []).filter(Boolean).join(" "))
    };
    if (fieldCache && item && typeof item === "object") {
      Object.defineProperty(fields, "__summary", { value: item.summary });
      Object.defineProperty(fields, "__snippet", { value: item.snippet });
      Object.defineProperty(fields, "__category", { value: item.category });
      Object.defineProperty(fields, "__vocab", { value: item.vocab });
      fieldCache.set(item, fields);
    }
    return fields;
  }
  function primaryText(item) { return itemFields(item).primary; }
  function titleText(item) { return itemFields(item).title; }
  function supportingText(item) { return itemFields(item).supporting; }
  function labelsFromPrimary(item, kind) {
    var field = kind === "topic" ? "topics" : "actions", stored = item && item[field];
    if (Array.isArray(stored) && Number(item.classification_version) === Number(taxonomy.version)) return stored;
    var cached = labelCache && labelCache.get(item);
    if (cached && cached[kind]) return cached[kind];
    var primary = primaryText(item), rules = kind === "topic" ? (taxonomy.topics || []) : (taxonomy.actions || []);
    var labels = rules.filter(function (row) { return findTerms(primary, row.terms).length; }).map(function (row) { return row.id; });
    if (labelCache && item && typeof item === "object") {
      cached = cached || {};
      cached[kind] = labels;
      labelCache.set(item, cached);
    }
    return labels;
  }
  function hasWord(text, word) { return !word || text.indexOf(word) !== -1; }
  function hasAny(text, words) { return (words || []).some(function (word) { return text.indexOf(compact(word)) !== -1; }); }
  function ruleById(kind, id) { return RULE_INDEX[kind + ":" + id]; }
  function hasRule(text, kind, id) {
    var rule = ruleById(kind, id);
    return !!(rule && findTerms(text, rule.row.terms).length);
  }
  var EXACT_CACHE = typeof WeakMap !== "undefined" ? new WeakMap() : null;
  /* Asked for every notice × topic with the same (cached) plan: keep the answer on the plan. */
  function exactTermsFor(plan, kind, id) {
    var memo = EXACT_CACHE ? EXACT_CACHE.get(plan) : null, key = kind + ":" + id;
    if (!memo) { memo = {}; if (EXACT_CACHE) EXACT_CACHE.set(plan, memo); }
    if (!memo[key]) memo[key] = unique((plan.term_matches || []).filter(function (row) { return row.kind === kind && row.id === id; })
      .map(function (row) { return row.term; }));
    return memo[key];
  }
  function facetById(id) { return FACETS.filter(function (row) { return row.id === id; })[0]; }
  function fieldHit(text, words) { return (words || []).some(function (word) { return hasWord(text, word); }); }
  /* Read-only result, cached per phrase (phraseCoverage asks again for every notice field). */
  var BIGRAM_CACHE = new Map();
  function bigrams(value) {
    value = compact(value);
    var hit = BIGRAM_CACHE.get(value);
    if (hit) return hit;
    var out = [];
    for (var i = 0; i < value.length - 1; i += 1) out.push(value.slice(i, i + 2));
    if (BIGRAM_CACHE.size > 20000) BIGRAM_CACHE.clear();
    BIGRAM_CACHE.set(value, out = unique(out));
    return out;
  }
  function phraseCoverage(text, phrase) {
    phrase = compact(phrase);
    if (!phrase) return 1;
    if (hasWord(text, phrase)) return 1;
    if (phrase.length < 4) return 0;
    var grams = bigrams(phrase);
    if (!grams.length) return 0;
    return grams.filter(function (gram) { return hasWord(text, gram); }).length / grams.length;
  }
  function actionRequired(id) {
    var rule = ruleById("action", id);
    return !!(rule && rule.row.retrieval === "required");
  }
  function terms(query) {
    var plan = queryPlan(query), rows = [];
    allRules().forEach(function (rule) {
      var selected = rule.kind === "topic" ? plan.topics : plan.actions;
      if (selected.indexOf(rule.row.id) !== -1) rows = rows.concat(rule.row.terms);
    });
    (plan.remainder_terms || []).forEach(function (term) { rows = rows.concat(Synonyms ? Synonyms.variants(term, 6) : [term]); });
    return unique(rows.map(compact));
  }
  function concepts(query) { return terms(query).map(function (term) { return [term]; }); }
  function matches(text, query) {
    var plan = queryPlan(query), value = compact(text);
    if (!plan.value) return true;
    return plan.topics.every(function (id) { return allRules().some(function (rule) { return rule.kind === "topic" && rule.row.id === id && findTerms(value, rule.row.terms).length; }); }) &&
      hasWord(value, plan.remainder);
  }
  function reviewedSearchText(item, options) {
    var validity = validityApi(options), record = validity && validity.reviewedRecord ? validity.reviewedRecord(item) : null;
    if (!record) return "";
    return compact((record.fragments || []).map(function (fragment) {
      return clean(fragment.keywords) + " " + clean(fragment.text);
    }).join(" "));
  }
  /* A term written another way in the title (閱讀心得報告 ↔ 讀書心得) still counts: the best
     score over the term's synonym variants (qa-synonyms.js). */
  function termEvidenceScore(fields, reviewed, term) {
    var forms = Synonyms ? Synonyms.variants(term, 8) : [term];
    return forms.reduce(function (best, form) { return Math.max(best, termEvidenceScoreOne(fields, reviewed, form)); }, 0);
  }
  function termEvidenceScoreOne(fields, reviewed, term) {
    var titleCoverage = phraseCoverage(fields.title, term);
    var primaryCoverage = phraseCoverage(fields.primary, term);
    var reviewedCoverage = phraseCoverage(reviewed, term);
    var supportingCoverage = phraseCoverage(fields.supporting, term);
    if (titleCoverage >= 0.6) return 310 * titleCoverage;
    if (primaryCoverage >= 0.6) return 190 * primaryCoverage;
    if (reviewedCoverage >= 0.6) return 235 * reviewedCoverage;
    if (supportingCoverage >= 0.72) return 35 * supportingCoverage;
    return 0;
  }
  /* Without options the score depends only on the notice and the question; 問校務 asks for it
     for every notice in both readList and answer, so the second pass is a lookup. */
  var SCORE_CACHE = typeof WeakMap !== "undefined" ? new WeakMap() : null;
  function announcementScore(item, query, options) {
    if (options || !SCORE_CACHE || !item || typeof item !== "object") return announcementScoreRaw(item, query, options);
    var byQuery = SCORE_CACHE.get(item), key = String(query == null ? "" : query);
    if (!byQuery || byQuery.summary !== item.summary || byQuery.snippet !== item.snippet || byQuery.vocab !== item.vocab) {
      byQuery = new Map(); byQuery.summary = item.summary; byQuery.snippet = item.snippet; byQuery.vocab = item.vocab; SCORE_CACHE.set(item, byQuery);
    }
    if (byQuery.has(key)) return byQuery.get(key);
    if (byQuery.size > 64) byQuery.clear();
    var score = announcementScoreRaw(item, query);
    byQuery.set(key, score);
    return score;
  }
  function announcementScoreRaw(item, query, options) {
    var plan = queryPlan(query), title = titleText(item), primary = primaryText(item), supporting = supportingText(item);
    if (!plan.value) return 1;
    var fields = itemFields(item), reviewed = reviewedSearchText(item, options);
    var primaryTopics = labelsFromPrimary(item, "topic"), score = 0, topicInPrimary = false, weakTopic = false;

    /* Fielded retrieval: all evidence contributes a score.  Strong title and
       source matches rank first; a summary-only hit remains a low-confidence
       fallback so imperfect classifications never turn a search into zero. */
    var missingTopics = 0;
    plan.topics.forEach(function (id) {
      var exactTopicTerms = exactTermsFor(plan, "topic", id);
      if (hasRule(title, "topic", id)) { score += 220; topicInPrimary = true; }
      else if (hasRule(primary, "topic", id)) { score += 160; topicInPrimary = true; }
      else if (hasRule(supporting, "topic", id)) { score += 40; weakTopic = true; }
      else { score -= 220; missingTopics += 1; }
      if (fieldHit(title, exactTopicTerms)) score += 150;
      else if (fieldHit(primary, exactTopicTerms)) score += 80;
      else if (fieldHit(supporting, exactTopicTerms)) score += 18;
    });

    /* Unknown subjects can also be found in a summary, but rank below an
       explicit title/category/source match. */
    (plan.remainder_terms || []).forEach(function (term) {
      var evidence = termEvidenceScore(fields, reviewed, term);
      if (evidence) score += evidence;
      else score -= plan.topics.length ? 95 : 150;
    });

    /* Process words are ranking signals.  Specific processes receive a
       larger penalty when absent, but do not erase a related result. */
    plan.actions.forEach(function (id) {
      var exactActionTerms = exactTermsFor(plan, "action", id);
      if (hasRule(title, "action", id)) score += 70;
      else if (hasRule(primary, "action", id)) score += 42;
      else if (hasRule(supporting, "action", id)) score += 10;
      else score -= actionRequired(id) ? 180 : 32;
      if (fieldHit(title, exactActionTerms)) score += 95;
      else if (fieldHit(primary, exactActionTerms)) score += 45;
      else if (fieldHit(supporting, exactActionTerms)) score += 10;
    });

    plan.facets.forEach(function (id) {
      var facet = facetById(id), words = facet ? facet.terms : [];
      if (fieldHit(title, words)) score += 185;
      else if (fieldHit(primary, words)) score += 110;
      else if (fieldHit(supporting, words)) score += 28;
      else score -= 75;
    });
    if (plan.topics.length && plan.facets.length &&
        plan.topics.every(function (id) { return hasRule(title, "topic", id); }) &&
        plan.facets.every(function (id) { var facet = facetById(id); return facet && fieldHit(title, facet.terms); })) score += 220;

    if (plan.topics.length && plan.actions.length) {
      var titleHasTopic = plan.topics.every(function (id) { return hasRule(title, "topic", id); });
      var titleHasAction = plan.actions.every(function (id) { return hasRule(title, "action", id); });
      if (titleHasTopic && titleHasAction) score += 110;
      else if (titleHasTopic && plan.actions.some(function (id) { return hasRule(supporting, "action", id); })) score += 35;
    }

    /* A different known subject in a title is a conflict signal, not an
       absolute rejection.  It leaves a weak fallback available only when
       there are no better source-level matches. */
    if (weakTopic && primaryTopics.some(function (id) { return plan.topics.indexOf(id) === -1; })) score -= 90;

    /* This is a student-facing service.  A query that does not explicitly
       ask about staff work prefers student-service notices, while still
       leaving staff notices searchable when words such as 職缺 or 幹事 are
       supplied by the user. */
    var queryAsksStaff = hasAny(plan.value, STAFF_TERMS);
    if (plan.topics.length && !queryAsksStaff) {
      if (hasAny(primary + " " + supporting, STUDENT_TERMS)) score += 85;
      if (hasAny(primary + " " + supporting, STAFF_TERMS)) score -= 140;
    }

    if (missingTopics && plan.topics.length) score = Math.min(score, weakTopic ? 75 : 25);
    if (hasWord(title, plan.value)) score += 260;
    else if (hasWord(primary, plan.value)) score += 120;
    else if (hasWord(supporting, plan.value)) score += 35;
    return Math.max(0, score);
  }
  function queryExactTerms(plan) {
    return unique((plan.term_matches || []).map(function (row) { return row.term; }).concat(plan.remainder_terms || []));
  }
  function specificityBonuses(items, plan) {
    var words = queryExactTerms(plan), total = Math.max(1, items.length), out = {};
    words.forEach(function (word) {
      var count = items.reduce(function (sum, item) {
        return sum + (hasWord(primaryText(item) + supportingText(item), word) ? 1 : 0);
      }, 0);
      out[word] = Math.min(3.5, 1 + Math.log((total + 1) / (count + 1)));
    });
    return out;
  }
  function validityApi(options) {
    if (options && options.validity) return options.validity;
    if (root && root.CyNewsAnnouncementValidity) return root.CyNewsAnnouncementValidity;
    if (typeof module !== "undefined" && module.exports) {
      try { return require("./announcement-validity.js"); } catch (_) { return null; }
    }
    return null;
  }
  function temporalScore(item, query, plan, score, options) {
    var validity = validityApi(options);
    if (!validity) return { score: score, validity: null };
    var current = validity.requiresCurrentStatus(query), actionSensitive = !!plan.actions.length;
    if (!current && !actionSensitive) return { score: score, validity: null };
    var detail = options && options.details && options.details[item.id], asOf = options && options.asOf || "";
    var cached = !detail && validityCache && validityCache.get(item);
    var analysis = cached && cached.asOf === asOf ? cached.analysis : validity.analyze(item, detail, { asOf: asOf });
    if (!detail && validityCache) validityCache.set(item, { asOf: asOf, analysis: analysis });
    var open = validity.requiresOpenWindow(query), status = analysis.status;
    if (status === "ACTIVE_WINDOW") score += open ? 140 : (current ? 85 : 55);
    else if (status === "ACTIVE") score += current ? 65 : 35;
    else if (status === "PARTIAL_ACTIVE") {
      var currentNegative = open && (analysis.fragments || []).some(function (fragment) { return fragment.answer_policy === "current_negative"; });
      score = currentNegative ? score + 180 : score * (open ? 0.52 : 0.78);
    }
    else if (status === "FUTURE") score = score * (open ? 0.42 : 0.72);
    else if (status === "EXPIRED") score = score * (open ? 0.14 : (current ? 0.25 : 0.34));
    else if (status === "UNCONFIRMED") score -= 12;
    return { score: Math.max(1, score), validity: analysis };
  }
  function publicationTimestamp(item) {
    var direct = clean(item && (item.date || item.published_at || ""));
    var match = direct.match(/(20\d{2})[-\/.](\d{1,2})[-\/.](\d{1,2})/);
    if (!match) match = clean(item && item.snippet).match(/發佈日期\s*[:：]?\s*(20\d{2})[-\/.](\d{1,2})[-\/.](\d{1,2})/);
    if (!match) return 0;
    return Date.UTC(Number(match[1]), Number(match[2]) - 1, Number(match[3]));
  }
  function academicYear(item) {
    var match = clean(item && item.title).match(/(?:^|\D)(1\d{2})(?:學年度|學年)/);
    return match ? Number(match[1]) : 0;
  }
  function freshnessScore(item, query, options) {
    var validity = validityApi(options), current = validity && validity.requiresCurrentStatus ? validity.requiresCurrentStatus(query) : /現在|目前|最新|本學期|這學期/.test(query);
    if (!current) return 0;
    var published = publicationTimestamp(item), asOf = Date.parse(options && options.asOf || "");
    if (!published || !Number.isFinite(asOf)) return 0;
    var days = Math.max(0, (asOf - published) / 86400000);
    if (days <= 180) return 210;
    if (days <= 365) return 110;
    if (days <= 730) return 30;
    if (days > 1095) return -45;
    return 0;
  }
  function rank(items, query, options) {
    items = Array.isArray(items) ? items : [];
    var plan = queryPlan(query), idf = specificityBonuses(items, plan);
    return items.map(function (item) {
      var score = announcementScore(item, query, options || {}), fields = itemFields(item), title = fields.title, primary = fields.primary, supporting = fields.supporting;
      if (!score) return null;
      queryExactTerms(plan).forEach(function (word) {
        var weight = idf[word] || 1;
        if (hasWord(title, word)) score += 60 * weight;
        else if (hasWord(primary, word)) score += 30 * weight;
        else if (hasWord(supporting, word)) score += 8 * weight;
      });
      var queryAsksStaff = hasAny(plan.value, STAFF_TERMS);
      if (plan.topics.length && !queryAsksStaff && hasAny(primary, STAFF_TERMS)) score *= 0.22;
      score += freshnessScore(item, query, options || {});
      var temporal = temporalScore(item, query, plan, score, options || {});
      return { item: item, score: Math.round(temporal.score * 100) / 100, validity: temporal.validity };
    }).filter(Boolean).sort(function (a, b) {
      var scoreGap = b.score - a.score;
      var nearTie = Math.abs(scoreGap) <= Math.max(a.score, b.score) * 0.015;
      if (!nearTie) return scoreGap;
      return academicYear(b.item) - academicYear(a.item) || publicationTimestamp(b.item) - publicationTimestamp(a.item) || scoreGap || String(b.item.date || "").localeCompare(String(a.item.date || ""));
    });
  }
  function cutoff(scores) {
    var best = Math.max.apply(null, scores.length ? scores : [0]);
    return best >= 120 ? Math.max(55, best * 0.50) : 1;
  }
  function select(items, query, options) {
    var rows = rank(items, query, options), plan = queryPlan(query), validity = validityApi(options);
    var broadOpenQuery = validity && validity.requiresOpenWindow(query) && !(plan.remainder_terms || []).length;
    if (broadOpenQuery && rows.some(function (row) { return row.validity && row.validity.status === "ACTIVE_WINDOW"; })) {
      rows = rows.filter(function (row) {
        if (row.validity && row.validity.status === "ACTIVE_WINDOW") return true;
        return !!(row.validity && (row.validity.fragments || []).some(function (fragment) { return fragment.answer_policy === "current_negative"; }));
      });
    }
    var floor = cutoff(rows.map(function (row) { return row.score; }));
    return rows.filter(function (row) { return row.score >= floor; });
  }
  function taxonomyTopics() { return taxonomy.topics || []; }
  return { compact: compact, rephrase: rephrase, concepts: concepts, taxonomyTopics: taxonomyTopics, findTerms: findTerms, terms: terms, matches: matches, queryPlan: queryPlan,
    announcementScore: announcementScore, cutoff: cutoff, rank: rank, select: select, taxonomyVersion: taxonomy.version };
});
