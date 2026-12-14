/* 問校務的學科與法律題：「洋流是什麼」「騎車沒戴安全帽會怎樣」。
   校務資料找不到答案時才查這裡：
   - 課綱（十二年國教，教育部令發布）：指出題目屬於哪一科、哪個單元，引出課綱寫的內容，再請學生問該科老師。
   - 法規（全國法規資料庫，學生常碰到的 38 部）：引出法條原文，再請學生問導師或教官。
   兩者都是著作權法第 9 條不受保護的法律、命令；資料由 tools/build_knowledge_index.py 產生。
   課綱只列「學什麼」，不是完整的解釋，所以一律請學生再去問老師。 */
(function (root, factory) {
  var api = factory();
  if (typeof module !== "undefined" && module.exports) module.exports = api;
  root.CyNewsKnowledge = api;
})(typeof window !== "undefined" ? window : this, function () {
  "use strict";

  /* 問句的虛詞與問法：拿掉後剩下的才是要比對的詞。 */
  var ASKING = /請問|想問|我想知道|想知道|可以告訴我|告訴我|幫我|解釋一下|解釋|說明一下|說明|介紹一下|介紹|什麼是|是什麼|是甚麼|什麼|甚麼|啥|怎麼算|怎麼看|怎麼|如何|為什麼|為何|差在哪裡|差在哪|差別|區別|不一樣|不同|有哪些|哪些|是誰|多少|幾個|嗎|呢|啊|吧|喔|呀|耶|嘛|一下|意思|原理|定義|指的是|是指|課本|老師說|老師|上課|今天|剛剛|我們|我|你|請|的|了|和|跟|與|及|或|是|在|有|會|要|可以|能|就|都|也|還|很|那|這|個/g;
  /* 校務題：交給原本的校務資料，不在這裡回答。 */
  var SCHOOL = /學校|本校|嘉中|嘉義高中|嘉女|段考|期中考|期末考|模擬考|請假|假單|社團|福利社|合作社|教官室|導師|班會|校規|週輔|記過|記警告|銷過|畢業典禮|註冊|選課|課表|行事曆|報名|午餐|團膳|宿舍|學生證|制服|服儀|校慶|放假|開學|補考|重補修|學習歷程|自主學習|多元選修|獎學金|圖書館|健康中心|輔導室|升學|大學|學測|統測|霸凌|性騷擾|性平|輔導課|適性輔導/;
  /* 校務程序的問法：「什麼時候」「在哪」「怎麼申請」「找誰」是在問學校怎麼做，學科題與法律條文都不是答案。 */
  var PROCEDURE = /怎麼辦|通報|申請|申訴|去哪|找誰|什麼時候|幾點|在哪|哪裡|可以不|會被記|記什麼|評分|怎麼選|及格|選舉|委員會|代表|公約|實施|上課|下課|放學|手機|營隊|科學營|講座|比賽|競賽/;
  /* 明確在問法律效果：即使提到學校也查法規（「在學校抽菸違法嗎」）。 */
  var STRONG_LAW = /違法|犯法|合法|觸法|罰|判刑|坐牢|刑責|法律|法條|條例|會被抓|報警|告我|告他|提告|犯罪/;
  /* 法律題的線索：有這些字時先查法規。 */
  var LAW_CUE = /法律|法條|違法|犯法|合法|犯罪|罰|判刑|坐牢|關幾年|刑責|吃上官司|告我|告他|被告|提告|成年|未成年|幾歲可以|滿幾歲|條例|憲法|民法|刑法|會被抓|抓去關|觸法|報警|警察|檢舉|退貨|退費|消費者|契約|打工|薪水|工資|當兵|兵役|投票|選舉|駕照|無照|酒駕|安全帽|闖紅燈|抽菸|抽煙|吸菸|電子煙|毒品|吸毒|偷東西|偷竊|竊盜|打人|傷害罪|跟蹤|偷拍|個資|個人資料|著作權|盜版|版權|性騷擾|性侵|家暴|霸凌|賭博/;
  /* 法律題的問法（「違法嗎」「會被抓嗎」）：是線索，不是要比對的內容。 */
  var LAW_ASKING = /違法|犯法|合法|觸法|判刑|會被抓|被抓|會怎樣|怎麼樣|怎麼辦|可以報警|報警|法律上|法律|規定|有罪|刑責/g;
  /* 只有學科才會這樣問：「差在哪」「原理」「怎麼算」。「是什麼」「為什麼」校務題也常用（「畢聯會是什麼」），不算。 */
  var ACADEMIC_ASK = /差在哪|差別|有什麼不同|原理|定義|公式|怎麼算|怎麼計算|如何計算|怎麼解|怎麼證明|幫我算|算一下|怎麼形成|如何形成/;
  var STAGE = { 4: "國中", 5: "高中" };
  var STRONG = 0.75, SUBJECT_ONLY = 0.5;

  function clean(text) { return String(text || "").toLowerCase().replace(/[\s　]+/g, " ").trim(); }

  /* 中文切成雙字詞（一個字的片段保留單字），英文與數字保留整個字。 */
  function grams(text, asQuery) {
    var out = [], parts = clean(text).split(/[^一-鿿a-z0-9]+/);
    parts.forEach(function (part) {
      part.replace(/[a-z0-9]+/g, function (word) { if (word.length > 1) out.push(word); return " "; })
        .split(/[a-z0-9 ]+/).forEach(function (han) {
          if (!han) return;
          if (han.length === 1) { out.push(han); return; }
          for (var i = 0; i + 1 < han.length; i++) out.push(han.slice(i, i + 2));
          if (!asQuery) for (var j = 0; j < han.length; j++) out.push(han[j]);
        });
    });
    return out;
  }
  /* 口語 → 法規與課綱的用詞（只在比對時加進問題，不改寫學生的話）。 */
  var PLAIN = [
    [/電子煙|電子菸|加熱菸|加熱煙/, "類菸品 使用"], [/抽菸|抽煙|吸煙/, "吸菸"], [/偷東西|偷竊|偷錢|順手牽羊/, "竊盜 竊取"], [/打人|打架|揍人/, "傷害人之身體"],
    [/當兵/, "兵役 服役"], [/盜版|非法下載/, "重製 侵害著作權"], [/投票/, "選舉 投票"], [/打工/, "工作 童工"],
    [/退貨/, "解除契約 退回"], [/無照/, "未領有駕駛執照"], [/腳踏車|單車|自行車|騎車騎/, "慢車 自行車"], [/酒駕/, "酒精濃度"], [/沒戴|不戴|沒有戴/, "未依規定戴"], [/喝酒/, "飲酒"],
    [/罰多少|罰幾|罰錢/, "罰鍰"], [/會被關|坐牢|關幾年|判幾年/, "有期徒刑"], [/亂丟垃圾/, "廢棄物"],
    [/心肺復甦術|心肺復甦/, "cpr"], [/偷拍/, "竊錄 攝錄"], [/幾歲成年|成年是幾歲/, "成年"], [/嗑藥|吸毒/, "毒品"], [/排列組合/, "排列與組合 計數"]
  ];
  /* 回傳 { segs: [中文片段], words: [英數字] } */
  function queryParts(question) {
    var text = clean(question);
    PLAIN.forEach(function (pair) { text = text.replace(new RegExp(pair[0].source, "g"), " " + pair[1] + " "); });
    text = text.replace(LAW_ASKING, " ").replace(ASKING, " ").replace(/幾|多少/g, " ");
    var segs = [], words = [], seen = {};
    text.split(/[^\u4e00-\u9fffa-z0-9]+/).forEach(function (part) {
      part.replace(/[a-z0-9]+/g, function (word) { if (word.length > 1 && !seen[word]) { seen[word] = 1; words.push(word); } return " "; })
        .split(/[a-z0-9 ]+/).forEach(function (han) { if (han && !seen[han]) { seen[han] = 1; segs.push(han); } });
    });
    return { segs: segs, words: words };
  }
  function queryGrams(question) {
    var p = queryParts(question), out = p.words.slice();
    p.segs.forEach(function (seg) {
      if (seg.length === 1) out.push(seg);
      for (var i = 0; i + 1 < seg.length; i++) if (out.indexOf(seg.slice(i, i + 2)) < 0) out.push(seg.slice(i, i + 2));
    });
    return out;
  }

  function buildPart(rows, textOf) {
    var df = {}, docs = [], total = 0;
    rows.forEach(function (row) {
      var tf = {}, list = grams(textOf(row));
      list.forEach(function (g) { tf[g] = (tf[g] || 0) + 1; });
      Object.keys(tf).forEach(function (g) { df[g] = (df[g] || 0) + 1; });
      docs.push({ tf: tf, len: list.length });
      total += list.length;
    });
    return { rows: rows, docs: docs, df: df, n: rows.length, avg: total / Math.max(1, rows.length) };
  }
  /* syllabus、laws：tools/build_knowledge_index.py 產生的 JSON。 */
  function build(syllabus, laws) {
    return {
      syllabus: syllabus && buildPart(syllabus.rows, function (r) { return r[0] + " " + r[2] + " " + r[3]; }),
      syllabusAsk: syllabus && syllabus.ask || {}, syllabusSources: syllabus && syllabus.sources || [],
      laws: laws && buildPart(laws.rows, function (r) { return r[0] + " " + r[2]; }),
      lawCodes: laws && laws.pcodes || {}, lawsDate: laws && laws.data || ""
    };
  }

  function idf(part, g) { var d = part.df[g] || 0; return d ? Math.log(1 + (part.n - d + 0.5) / (d + 0.5)) : 0; }
  /* 問題拆成「字」：每個字的權重取含它的雙字詞中最稀有的那個（都查不到就用單字的稀有度）。
     一個字算「蓋到」：含它的某個雙字詞出現在這一條（單字片段則看單字）。
     跨詞邊界的雙字詞（「氣候類型」的「候類」）本來就查不到，不會被當成沒蓋到；
     但整個詞都查不到（「積雨雲」）時，那幾個字就是沒蓋到。 */
  function plan(part, question) {
    var p = typeof question === "string" ? queryParts(question) : question, chars = [];
    p.segs.forEach(function (seg) {
      for (var i = 0; i < seg.length; i++) {
        var around = [];
        if (i > 0) around.push(seg.slice(i - 1, i + 1));
        if (i + 1 < seg.length) around.push(seg.slice(i, i + 2));
        if (seg.length === 1) around.push(seg);
        var known = around.filter(function (g) { return part.df[g]; });
        var w = known.length ? Math.max.apply(null, known.map(function (g) { return idf(part, g); })) : Math.log(1 + part.n / ((part.df[seg[i]] || 0) + 0.5));
        chars.push({ grams: known, w: w });
      }
    });
    p.words.forEach(function (word) { chars.push({ grams: part.df[word] ? [word] : [], w: part.df[word] ? idf(part, word) : Math.log(1 + part.n) }); });
    var grams = [];
    chars.forEach(function (c) { c.grams.forEach(function (g) { if (grams.indexOf(g) < 0) grams.push(g); }); });
    return { chars: chars, grams: grams, whole: chars.reduce(function (a, c) { return a + c.w; }, 0) };
  }
  /* 回傳前幾名：score 是 BM25，cover 是問題的字（依稀有度加權）被這一條蓋到的比例。 */
  function search(part, question, limit) {
    if (!part) return [];
    var q = plan(part, question);
    if (!q.grams.length || !q.whole) return [];
    var gw = q.grams.map(function (g) { return idf(part, g); });
    var hits = [];
    part.docs.forEach(function (doc, i) {
      var score = 0;
      q.grams.forEach(function (g, k) {
        var tf = doc.tf[g];
        if (tf) score += gw[k] * tf * 2.2 / (tf + 1.2 * (0.25 + 0.75 * doc.len / part.avg));
      });
      if (!score) return;
      var covered = 0;
      q.chars.forEach(function (c) { if (c.grams.some(function (g) { return doc.tf[g]; })) covered += c.w; });
      hits.push({ i: i, score: score, cover: covered / q.whole });
    });
    hits.sort(function (a, b) { return b.score - a.score || a.i - b.i; });
    return hits.slice(0, limit || 8);
  }

  function lawUrl(index, law, article) {
    var code = index.lawCodes[law], no = String(article || "").replace(/^第|條$/g, "");
    return code ? "https://law.moj.gov.tw/LawClass/LawSingle.aspx?pcode=" + code + "&flno=" + encodeURIComponent(no) : "https://law.moj.gov.tw/";
  }
  function trim(text, max) { text = String(text || "").replace(/\s*\n\s*/g, " "); return text.length > max ? text.slice(0, max - 1) + "…" : text; }

  function cite(r) { return r[1] + (r[3] ? "第" + r[3] + "項" : ""); }
  function lawAnswer(question, index, hits) {
    var rows = index.laws.rows, top = hits[0], row = rows[top.i];
    var more = hits.slice(1).filter(function (h) { return h.cover >= STRONG && h.score >= top.score * 0.8 && rows[h.i][0] === row[0] && cite(rows[h.i]) !== cite(row); }).slice(0, 1);
    var picked = [top].concat(more).map(function (h) { return rows[h.i]; });
    /* 問題裡的詞沒有全部對到（「腳踏車安全帽」對到的是微型電動二輪車）：老實說是「最接近的」，不說成「就是這樣規定」。 */
    var exact = top.cover >= STRONG;
    var text = exact
      ? "《" + row[0] + "》" + picked.map(cite).join("、") + "這樣規定："
      : "我找到最接近的是《" + row[0] + "》" + picked.map(cite).join("、") + "，但不一定完全對應你問的情況：";
    var close = "以上是法條原文。實際情況怎麼適用，可以先問導師或教官；如果真的遇到法律糾紛，也可以找法律扶助基金會免費諮詢。";
    return {
      status: "answered", mode: "knowledge", knowledge: "law", law: row[0], query: question,
      summary: text, reply: { text: text, bullets: picked.map(function (r) { return cite(r) + "：" + trim(r[2], 260); }), tail: close },
      answer_lines: [text].concat(picked.map(function (r) { return trim(r[2], 260); })).concat([close]),
      evidence: [], related: [], key_points: [],
      sources: picked.map(function (r) { return { id: "law:" + r[0] + cite(r), kind: "service", title: "全國法規資料庫：" + r[0] + " " + r[1], url: lawUrl(index, r[0], r[1]), note: "法條原文" }; }),
      document_links: picked.slice(0, 1).map(function (r) { return { name: r[0] + " " + r[1] + "（全國法規資料庫）", url: lawUrl(index, r[0], r[1]) }; }),
      limitation: "法條原文取自全國法規資料庫" + (index.lawsDate ? "（資料日期 " + index.lawsDate + "；最新版本以連結為準）" : "") + "；個案怎麼適用要看實際情況。"
    };
  }

  function syllabusAnswer(question, index, hits, strong) {
    var rows = index.syllabus.rows, top = hits[0], row = rows[top.i];
    var subject = row[0], stage = row[1];
    var same = hits.filter(function (h) { return rows[h.i][0] === subject && rows[h.i][1] === stage && h.score >= top.score * 0.6; }).slice(0, 3);
    var picked = same.map(function (h) { return rows[h.i]; });
    var unit = row[2] ? "「" + row[2] + "」" : "";
    var ask = index.syllabusAsk[subject] || "任課老師";
    var text = strong
      ? "這是" + STAGE[stage] + subject + unit + "的內容。課綱裡相關的學習內容："
      : "這題應該屬於" + STAGE[stage] + subject + "的範圍，課綱裡最接近的是：";
    var close = "我是校務助理，沒辦法把學科概念完整講清楚；詳細的解釋請問" + ask + "，或翻課本裡這個單元。";
    var source = index.syllabusSources[row[4]] || { title: "十二年國教課程綱要", url: "https://www.naer.edu.tw/PageSyllabus?fid=52" };
    return {
      status: "answered", mode: "knowledge", knowledge: "syllabus", subject: subject, stage: stage, query: question,
      summary: text, reply: { text: text, bullets: picked.map(function (r) { return trim(r[3], 200); }), tail: close },
      answer_lines: [text].concat(picked.map(function (r) { return trim(r[3], 200); })).concat([close]),
      evidence: [], related: [], key_points: [],
      sources: [{ id: "syllabus:" + row[4], kind: "service", title: "十二年國教課綱：" + source.title.replace(/^十二年國民基本教育課程綱要/, ""), url: source.url, note: "教育部發布" }],
      document_links: [{ name: "十二年國教課綱（國家教育研究院）", url: source.url }],
      limitation: "課綱只列出要學的內容，不是完整的解釋。"
    };
  }

  var GENERIC = /等於|時間|原因|作用|關係|問題|方法|東西|事情|地方|內容|情形|方式|結果|部分|影響|意義|功能|目的|發展|生活|學習|能力|知識|概念|東西|重點|觀念/;
  /* 只剩兩個字的問題（「洋流」「等於」）：那兩個字要夠少見才算吻合，「1+1等於多少」不能答成物理。 */
  function specific(part, parts) {
    var han = parts.segs.join("");
    if (han.length + parts.words.join("").length > 2) return true;
    return han.length === 2 && !GENERIC.test(han) && (part.df[han] || 0) > 0 && part.df[han] <= 60;
  }
  function hasSchoolWord(text, words) {
    if (!words) return false;
    var list = Array.isArray(words) ? words : Object.keys(words);
    for (var i = 0; i < list.length; i++) if (text.indexOf(list[i]) >= 0) return true;
    return false;
  }
  /* 學校自己的用詞：同義詞庫（CyNewsSynonyms）加上公告與學校資訊的詞彙，2～8 個中文字。 */
  function schoolWords(synonyms, items) {
    var set = {};
    function add(w) { w = String(w || "").trim(); if (/^[\u4e00-\u9fff]{2,8}$/.test(w)) set[w] = 1; }
    if (synonyms) {
      (synonyms.SAME || []).forEach(function (group) { group.forEach(add); });
      var inc = synonyms.INCLUDES || {};
      Object.keys(inc).forEach(function (k) { add(k); (inc[k] || []).forEach(add); });
    }
    (items || []).forEach(function (it) {
      (it.keywords || []).forEach(add);
      var t = it.tokens;
      if (t) { (t.title || []).forEach(add); (t.segments || []).forEach(function (seg) { (seg.t || []).forEach(add); }); }
    });
    return Object.keys(set);
  }
  /* 找得到就回傳答案物件，找不到回傳 null（照原本的「找不到」處理）。
     opts.strongOnly：主引擎回答前先查，只收高度吻合的；opts.schoolWords：學校自己的用詞（schoolWords() 產生）。 */
  function answer(question, index, opts) {
    opts = opts || {};
    if (!index || !question) return null;
    var text = clean(question);
    var wantsLaw = LAW_CUE.test(text);
    /* 「差在哪裡」的「哪裡」是學科問法，不是在問地點：先拿掉再判斷校務程序。 */
    var asked = text.replace(new RegExp(ACADEMIC_ASK.source + "裡?", "g"), " ");
    if ((SCHOOL.test(text) || PROCEDURE.test(asked)) && !STRONG_LAW.test(text)) return null;
    var parts = queryParts(text);
    if (parts.segs.join("").length + parts.words.join("").length < 2) return null;
    var law = search(index.laws, parts, 12), course = search(index.syllabus, parts, 12);
    /* 完全吻合的那一項優先於分數較高、但只蓋到一部分的（長條文逐項切開後，吻合的那項常常比較長）。 */
    law.sort(function (a, b) {
      var ca = a.cover >= STRONG ? Math.round(a.cover * 10) : 0, cb = b.cover >= STRONG ? Math.round(b.cover * 10) : 0;
      return cb - ca || b.score - a.score || a.i - b.i;
    });
    /* 嘉中是高中：蓋得一樣好時，高中的條目排前面。 */
    course.sort(function (a, b) {
      var sa = a.cover >= STRONG ? 1 : 0, sb = b.cover >= STRONG ? 1 : 0;
      if (sa !== sb) return sb - sa;
      if (sa && sb) {
        var ha = index.syllabus.rows[a.i][1] === 5 ? 1 : 0, hb = index.syllabus.rows[b.i][1] === 5 ? 1 : 0;
        if (ha !== hb) return hb - ha;
      }
      return b.score - a.score || a.i - b.i;
    });
    /* 法規只在問題有法律線索時才查：「圖書館幾點關」不能答成著作權法。 */
    var lawOk = wantsLaw && law.length && law[0].cover >= STRONG;
    var courseOk = course.length && course[0].cover >= STRONG && specific(index.syllabus, parts);
    /* 問題裡有學校自己的用詞（「留校察看是什麼」「學期成績怎麼算」）：是校務題，不說成學科題；
       只有明確問法律效果的（「在學校抽菸違法嗎」）例外。 */
    var schoolish = hasSchoolWord(text, opts.schoolWords);
    if (lawOk && (!schoolish || STRONG_LAW.test(text))) return lawAnswer(question, index, law);
    /* 明說「違法嗎」「會被罰嗎」：法條只蓋到大半也照答（學校在不在場不影響法律效果），但不搶學校用詞。 */
    if (wantsLaw && STRONG_LAW.test(text) && law.length && law[0].cover >= SUBJECT_ONLY) return lawAnswer(question, index, law);
    if (schoolish) return null;
    if (courseOk) return syllabusAnswer(question, index, course, true);
    /* 先查（主引擎還沒回答）：高度吻合的，或一看就是學科問法（「怎麼算」「差在哪」）；其餘等主引擎找不到才用。 */
    if (opts.strongOnly) return ACADEMIC_ASK.test(text) && !wantsLaw ? generalAnswer(question) : null;
    if (wantsLaw && law.length && law[0].cover >= SUBJECT_ONLY) return lawAnswer(question, index, law);
    /* 蓋到一半：前幾名幾乎都是同一科，才說「應該屬於哪一科」。 */
    if (course.length >= 3 && course[0].cover >= SUBJECT_ONLY && specific(index.syllabus, parts)) {
      var subject = course[0].subject = index.syllabus.rows[course[0].i][0];
      var agree = course.slice(0, 5).filter(function (h) { return index.syllabus.rows[h.i][0] === subject; }).length;
      if (agree >= 4) return syllabusAnswer(question, index, course, false);
    }
    if (ACADEMIC_ASK.test(text) && !wantsLaw) return generalAnswer(question);
    return null;
  }

  function generalAnswer(question) {
    var text = "這比較像是學科知識的問題。我是校務助理，手邊的學校公告、學生手冊、課綱和法規裡都找不到可靠的說明，所以不亂猜。";
    var close = "建議直接問任課老師，或查課本、學校圖書館的參考書；老師講解會比我更準確。";
    return {
      status: "answered", mode: "knowledge", knowledge: "general", query: question,
      summary: text, reply: { text: text, bullets: [], tail: close }, answer_lines: [text, close],
      evidence: [], related: [], key_points: [], sources: [],
      limitation: "學科內容不在問校務的資料範圍內。"
    };
  }

  return { build: build, answer: answer, schoolWords: schoolWords, search: search, queryGrams: queryGrams, queryParts: queryParts, SCHOOL: SCHOOL, LAW_CUE: LAW_CUE };
});
