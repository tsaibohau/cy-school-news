# -*- coding: utf-8 -*-
"""判決書個資再清一次。司法院公開前已遮掉大部分當事人姓名（例如「甲○○」「王○明」），
這裡再補抓漏網的：身分證號、電話、Email、地址、出生日期、角色欄位後面的人名（含法官、律師、書記官），
並把抓到的人名在全文其他地方也換掉。寧可多遮，不要少遮。"""
import re

CJK = "\u4e00-\u9fff"
NAME_CHARS = "[%s○ＯOＸX＊*]" % CJK

ROLES = ("原告|被告|上訴人|被上訴人|抗告人|再抗告人|相對人|聲請人|再審原告|再審被告|參加人|"
         "代表人|法定代理人|訴訟代理人|複代理人|代理人|輔佐人|選任辯護人|辯護人|"
         "審判長法官|審判長|陪席法官|受命法官|法官|司法事務官|書記官|"
         "被付懲戒人|被移送人|移送機關|告訴人|證人|鑑定人")

# 組織名稱結尾：這些不是自然人，保留
ORG_SUFFIX = re.compile(r"(學校|中學|小學|大學|學院|高中|高職|國中|國小|幼兒園|部|署|局|處|府|會|所|院|廳|隊|公司|協會|基金會|中心|委員會|法院|檢察署|辦公室|分局|教育局|教育處)$")

ID_RE = re.compile(r"(?<![A-Za-z0-9])[A-Z][12489○ＯO][0-9○ＯO]{8}(?![0-9])")
PHONE_RE = re.compile(r"(?<![0-9])(?:\(?0\d{1,2}\)?[-\s]?\d{3,4}[-\s]?\d{3,4}|09\d{2}[-\s]?\d{3}[-\s]?\d{3})(?![0-9])")
EMAIL_RE = re.compile(r"[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}")
BIRTH_RE = re.compile(r"(?:民國)?[0-9０-９○一二三四五六七八九十]{1,3}年[0-9０-９○一二三四五六七八九十]{1,2}月[0-9０-９○一二三四五六七八九十]{1,3}日生")
ADDR_RE = re.compile(r"((?:住|居|住所|居所|住居所|設|送達代收人|送達處所)[\s　:：]*)"
                     r"([%s0-9０-９○ＯO\-－之樓號巷弄段路街村里鄰市縣區鄉鎮]{4,40}?(?:號|樓|室|之\d+))" % CJK)
STUDENT_NO_RE = re.compile(r"(學號|座號)[\s　:：]*[A-Za-z0-9０-９○]{3,12}")
# 「角色 + 空白 + 人名」，人名 2–4 字，可夾全形空白（例：法　官　王小明、訴訟代理人 陳大文律師）
# 判決常把角色寫成「原　　告」「法　官」，字中間有空白，所以每個字之間都允許空白
_ROLES_SPACED = "|".join("[ 　]*".join(map(re.escape, r)) for r in ROLES.split("|"))
ROLE_NAME_RE = re.compile(r"(?m)(^|[\s，,、。])(%s)([ 　]+)((?:%s[ 　]?){2,4}?)(?=$|[ 　\n]|律師|（|\(|，|,|、|。)" % (_ROLES_SPACED, NAME_CHARS))


# 常見姓氏（台灣前 100 多個＋複姓）。角色後面那串字要以姓氏開頭才當成人名，避免把「起訴主張」這類字誤遮。
SURNAMES = set("陳林黃張李王吳劉蔡楊許鄭謝洪郭邱曾廖賴徐周葉蘇莊呂江何蕭羅高潘簡朱鍾彭游詹胡施沈余盧梁趙顏柯翁魏孫戴范方宋鄧杜傅侯曹薛丁卓阮馬董温温唐藍石蔣古紀姚連馮歐程湯黃田康姜白汪鄒尤巫鐘黎涂龔嚴韓袁金童陸夏柳凃邵錢伍倪溫于譚駱熊任甘秦顧毛章史官萬俞雷粘饒張闕凌崔尹孔辛武辜陶段龍韋葛池孟褚殷麥賀賈莫文管關向包丘梅華利裴樊房全佘左花魯安鮑郝穆塗邢蒲成谷常閻練盛鄔耿聶符申祝繆陽解曲岳齊籃應單舒畢喬龎翟牛鄞留季覃卜項凃喻商滕焦車買虞苗戚牟雲巴力艾樂臧司")
COMPOUND_SURNAMES = ("歐陽", "司馬", "張簡", "范姜", "諸葛", "上官", "東方", "皇甫", "端木", "公孫", "周黃", "張廖", "陳黃", "江謝", "簡林")


def _looks_like_person(name):
    if name.startswith(COMPOUND_SURNAMES):
        return True
    return name[0] in SURNAMES


def _is_masked(name):
    return all(ch in "○ＯOＸX＊*　 甲乙丙丁戊己庚辛" for ch in name) or re.fullmatch(r"[甲乙丙丁戊己庚辛壬癸][○ＯO]{1,3}", name)


def scrub(text):
    stats = {"id": 0, "phone": 0, "email": 0, "birth": 0, "address": 0, "student_no": 0, "name": 0}
    if not text:
        return text, stats

    def sub(rx, repl, s, key):
        new, n = rx.subn(repl, s)
        stats[key] += n
        return new

    t = text
    t = sub(EMAIL_RE, "[Email]", t, "email")
    t = sub(ID_RE, "[身分證號]", t, "id")
    t = sub(BIRTH_RE, "[出生日期]", t, "birth")
    t = sub(PHONE_RE, "[電話]", t, "phone")
    t = sub(ADDR_RE, lambda m: m.group(1) + "[地址]", t, "address")
    t = sub(STUDENT_NO_RE, lambda m: m.group(1) + "[編號]", t, "student_no")

    names = set()
    for m in ROLE_NAME_RE.finditer(t):
        raw = m.group(4)
        name = re.sub(r"[ 　]", "", raw)
        if len(name) < 2 or _is_masked(name) or ORG_SUFFIX.search(name) or not _looks_like_person(name):
            continue
        names.add(name)
    # 先換長的名字，再換短的
    for name in sorted(names, key=len, reverse=True):
        spaced = "[ 　]?".join(re.escape(ch) for ch in name)
        t, n = re.subn(spaced, "[姓名]", t)
        stats["name"] += n
    return t, stats


# 清完之後再檢查一次：抓上面規則沒涵蓋的寫法（全形數字、欄位名稱後面直接接號碼）
RESIDUAL_CHECKS = {
    "id_fullwidth": re.compile(r"[Ａ-Ｚ][１２][０-９]{8}"),
    "phone_fullwidth": re.compile(r"０[０-９]{1,2}[－\-]?[０-９]{6,8}"),
    "labelled_number": re.compile(r"(身分證(?:統一編號|字號)?|電話|手機|行動電話)[\s　:：]*[0-9０-９A-Za-zＡ-Ｚ]{6,}"),
    "email_like": EMAIL_RE,
}


def residual(text):
    """清完之後還像個資的東西（給報告用）。"""
    return {k: len(rx.findall(text)) for k, rx in RESIDUAL_CHECKS.items() if rx.search(text)}
