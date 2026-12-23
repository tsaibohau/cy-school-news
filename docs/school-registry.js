/* Browser-facing projection of the shared school capability registry. */
(function (root, factory) {
  var api = factory();
  if (typeof module !== "undefined" && module.exports) module.exports = api;
  root.CyNewsSchoolRegistry = api;
})(typeof window !== "undefined" ? window : globalThis, function () {
  "use strict";
  var schools = [
    { id: "cysh", county: "嘉義市", site: "https://www.cysh.cy.edu.tw/", name: "國立嘉義高級中學", short: "嘉中", aliases: ["嘉義高中", "嘉義高級中學", "cysh"], capabilities: { announcements: true, official_calendar: true, class_timetable: true } }
  ];
  /* 2026-12-23：名單只剩嘉中，網站不再收其他學校。
     下面只留附近學校的校名：有人問「嘉女的請假規定」時，問校務才能照實說沒有開放，不會拿嘉中的規定亂答。
     這些名字不會變成選單，也不會讓爬蟲去抓那些學校。 */
  var OTHER_SCHOOL_NAMES = [
    "國立嘉義女子高級中學", "嘉女", "嘉義女中", "嘉義女子高級中學", "嘉義市私立輔仁高級中學", "輔仁高中", "輔仁", "輔仁中學",
    "國立北港高級中學", "北港高中", "北高", "北港高級中學", "嘉義縣立竹崎高級中學", "竹崎高中", "竹崎", "竹崎高級中學",
    "國立虎尾高級中學", "虎尾高中", "虎中", "雲林縣私立義峰高級中學", "義峰高中", "義峰", "國立北港高級農工職業學校", "北港農工",
    "北農", "國立斗六高級家事商業職業學校", "斗六家商", "斗家", "國立斗六高級中學", "斗六高中", "斗中", "國立西螺高級農工職業學校",
    "西螺農工", "螺農", "國立虎尾高級農工職業學校", "虎尾農工", "虎農", "雲林縣私立正心高級中學", "正心高中", "正心",
    "正心中學", "雲林縣私立福智高級中學", "福智高中", "福智", "雲林縣立斗南高級中學", "斗南高中", "斗南", "雲林縣立古坑華德福實驗高級中學",
    "古坑華德福", "華德福", "雲林縣立麥寮高級中學", "麥寮高中", "麥寮", "雲林縣立蔦松藝術高級中學", "蔦松藝術高中", "蔦松",
    "蔦松藝中", "國立嘉義高級家事職業學校", "嘉義家職", "嘉家", "嘉義家事", "國立嘉義高級商業職業學校", "嘉義高商", "嘉商",
    "國立嘉義高級工業職業學校", "嘉義高工", "嘉工", "嘉義市私立興華高級中學", "興華高中", "興華", "興華中學", "國立華南高級商業職業學校",
    "華南高商", "華南", "國立嘉科實驗高級中學", "嘉科實中", "嘉科", "嘉科實驗", "國立新港藝術高級中學", "新港藝術高中",
    "新港藝中", "新港藝術", "國立民雄高級農工職業學校", "民雄農工", "民雄", "嘉義縣立永慶高級中學", "永慶高中", "永慶",
    "國立東石高級中學", "東石高中", "東石", "國立新營高工", "新營高工", "國立新營高中", "新營高中", "臺南市崑山高中",
    "崑山高中", "國立南科國際實驗高中", "南科實中", "南科國際實驗高中", "國立北門農工", "北門農工", "國立成大附屬南工", "成大附工",
    "成大附屬南工", "國立臺南高商", "臺南高商", "國立臺南女中", "臺南女中", "國立臺南二中", "臺南二中", "國立臺南海事",
    "臺南海事", "國立曾文農工", "曾文農工", "國立曾文家商", "曾文家商", "私立旗美商工", "旗美商工", "私立大榮高中",
    "大榮高中", "市立小港高中", "小港高中", "市立高雄女中", "高雄女中", "國立高餐大附屬餐旅中學", "高餐大附中", "高餐大附屬餐旅中學",
    "國立高師大附中", "高師大附中", "財團法人新光高中", "新光高中", "國立鳳新高中", "鳳新高中", "國立鳳山高中", "鳳山高中",
    "國立鳳山商工", "鳳山商工", "國立岡山高中", "岡山高中", "國立岡山農工", "岡山農工", "國立新化高工", "新化高工",
    "國立後壁高中", "後壁高中", "私立黎明高中", "黎明高中", "國立新豐高中", "新豐高中", "市立中正高中", "中正高中",
    "國立旗美高中", "旗美高中"
  ];
  /* 只有嘉中公開。以後名單再加學校時，不在 PUBLIC_IDS 的只給聯席管理員以上看；管理員身分由 app.js 確認後呼叫
     setAdminViewer，確認前一律當成一般訪客。會員內文另由資料庫依學校擋下，這裡只決定畫面上要不要出現。 */
  var PUBLIC_IDS = { cysh: true };
  var ADMIN_VIEW_KEY = "cyNews.adminView.v1";
  var adminViewer = false;
  try { adminViewer = typeof localStorage !== "undefined" && localStorage.getItem(ADMIN_VIEW_KEY) === "1"; } catch (_) { adminViewer = false; }
  function shown(school) {
    if (!school || school.visible === false) return false;
    return adminViewer || !!PUBLIC_IDS[school.id];
  }
  function setAdminViewer(on) {
    on = !!on;
    var changed = on !== adminViewer;
    adminViewer = on;
    try { if (on) localStorage.setItem(ADMIN_VIEW_KEY, "1"); else localStorage.removeItem(ADMIN_VIEW_KEY); } catch (_) {}
    return changed;
  }
  function copy(school) {
    return Object.assign({}, school, { aliases: (school.aliases || []).slice(), capabilities: Object.assign({}, school.capabilities) });
  }
  function mentionedSchool(value) {
    var text = String(value || "").toLowerCase();
    return schools.find(function (school) {
      if (!shown(school)) return false;
      return [school.short, school.name].concat(school.aliases || []).some(function (alias) {
        return text.indexOf(String(alias).toLowerCase()) !== -1;
      });
    }) || null;
  }
  /* Every school named in the text, in the order they appear (for 「嘉中跟嘉女比」).
     Longer names are matched first and blanked out, so 「嘉義女中」 never also counts as another school. */
  function mentionedSchools(value) {
    var text = String(value || "").toLowerCase(), found = [];
    var names = [];
    schools.forEach(function (school) {
      if (!shown(school)) return;
      [school.short, school.name].concat(school.aliases || []).forEach(function (alias) { names.push({ school: school, alias: String(alias).toLowerCase() }); });
    });
    names.sort(function (a, b) { return b.alias.length - a.alias.length; });
    names.forEach(function (row) {
      var at = text.indexOf(row.alias);
      while (at !== -1) {
        if (!found.some(function (hit) { return hit.school === row.school; })) found.push({ school: row.school, at: at });
        else found.forEach(function (hit) { if (hit.school === row.school && at < hit.at) hit.at = at; });
        text = text.slice(0, at) + new Array(row.alias.length + 1).join("\u0000") + text.slice(at + row.alias.length);
        at = text.indexOf(row.alias);
      }
    });
    return found.sort(function (a, b) { return a.at - b.at; }).map(function (hit) { return copy(hit.school); });
  }
  function hiddenIds() {
    var out = {};
    schools.forEach(function (school) { if (!shown(school)) out[school.id] = true; });
    return out;
  }
  function hiddenNames() {
    var names = OTHER_SCHOOL_NAMES.slice();
    schools.forEach(function (school) {
      if (!shown(school)) names = names.concat([school.name, school.short], school.aliases || []);
    });
    return names;
  }
  // 舊匯入日期尚未經官方文章頁確認的公告（首見早於 dateUnverifiedBefore 且未標 verified）
  var cutoffById = null;
  function unverifiedLegacyDate(item) {
    if (!item) return false;
    if (item.date_status === "unverified" || item.date_source === "legacy_unverified") return true;
    /* 每則公告都會問一次：用索引取代逐校線性搜尋（8 千則 × 60 校） */
    if (!cutoffById) {
      cutoffById = Object.create(null);
      schools.forEach(function (row) { if (!(row.id in cutoffById)) cutoffById[row.id] = row.dateUnverifiedBefore; });
    }
    var cutoff = cutoffById[String(item.school || "")];
    return !!cutoff && item.date_status !== "verified" && !!item.date && String(item.first_seen || "").slice(0, 10) < cutoff;
  }
  return {
    unverifiedLegacyDate: unverifiedLegacyDate,
    ids: function () { return schools.map(function (school) { return school.id; }); },
    hiddenIds: hiddenIds,
    hiddenNames: hiddenNames,
    schools: function () { return schools.filter(shown).map(copy); },
    find: function (id) { var school = schools.find(function (row) { return row.id === String(id); }); return school && shown(school) ? copy(school) : null; },
    isPublic: function (id) { return !!PUBLIC_IDS[String(id || "")]; },
    adminViewer: function () { return adminViewer; },
    setAdminViewer: setAdminViewer,
    mentionedSchool: function (value) { var school = mentionedSchool(value); return school ? copy(school) : null; },
    mentionedSchools: mentionedSchools,
  };
});
