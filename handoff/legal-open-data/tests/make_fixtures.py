# -*- coding: utf-8 -*-
"""產生測試用的「假」資料（全部是 Claude 編的，只測程式，不是法律內容，也絕不拿去訓練）。"""
import json
import os
import sys
import zipfile

out = sys.argv[1]
os.makedirs(out, exist_ok=True)

xml = """<?xml version="1.0" encoding="utf-8"?>
<LAWS>
 <法規>
  <法規性質>法律</法規性質>
  <法規名稱>教育基本法</法規名稱>
  <法規網址>https://law.moj.gov.tw/LawClass/LawAll.aspx?pcode=H0020045</法規網址>
  <法規類別>行政＞教育部＞教育目</法規類別>
  <最新異動日期>20990101</最新異動日期>
  <生效日期></生效日期>
  <廢止註記></廢止註記>
  <前言></前言>
  <法規內容>
   <編章節>第 一 章 測試章</編章節>
   <條文><條號>第 1 條</條號><條文內容>（假條文）這是測試第一條。</條文內容></條文>
   <條文><條號>第 2 條</條號><條文內容>（假條文）這是測試第二條。
第二項。</條文內容></條文>
  </法規內容>
 </法規>
 <法規>
  <法規性質>法律</法規性質>
  <法規名稱>測試已廢止法</法規名稱>
  <法規網址>https://law.moj.gov.tw/LawClass/LawAll.aspx?pcode=Z0000001</法規網址>
  <法規類別>行政＞測試部</法規類別>
  <最新異動日期>20000101</最新異動日期>
  <廢止註記>廢</廢止註記>
  <法規內容><條號>第 1 條</條號><條文內容>（假）已廢止。</條文內容></法規內容>
 </法規>
</LAWS>"""
with zipfile.ZipFile(os.path.join(out, "ChLaw.zip"), "w") as z:
    z.writestr("FalV.xml", xml.encode("utf-8"))

order_json = {"UpdateDate": "2099/1/1", "Laws": [{
    "LawLevel": "命令", "LawName": "測試學生申訴辦法",
    "LawURL": "https://law.moj.gov.tw/LawClass/LawAll.aspx?pcode=H0000002",
    "LawCategory": "行政＞教育部＞學生事務目", "LawModifiedDate": "20990102",
    "LawEffectiveDate": "", "LawAbandonNote": "", "LawForeword": "",
    "LawArticles": [
        {"ArticleType": "C", "ArticleNo": "", "ArticleContent": "第 一 章 總則"},
        {"ArticleType": "A", "ArticleNo": "第 1 條", "ArticleContent": "（假條文）申訴測試。"}]}]}
with zipfile.ZipFile(os.path.join(out, "ChOrder.zip"), "w") as z:
    z.writestr("FalVMingLing.json", ("\ufeff" + json.dumps(order_json, ensure_ascii=False)).encode("utf-8"))

jd = os.path.join(out, "judgments", "209901", "TPBA")
os.makedirs(jd, exist_ok=True)
filler = "（假）" * 120
cases = [
    ("TPBA,99,訴,1,20990101,1", "TPBA", "訴", "學生懲處", """臺北高等行政法院判決
原      告  林志豪
            住臺北市中正區假名路一段100號
訴訟代理人  張文華律師
被      告  臺北市立測試高級中學
代  表  人  甲○○
上列當事人間學生懲處事件，原告不服申訴評議，提起行政訴訟。
主  文
原告之訴駁回。
訴訟費用由原告負擔。
事實及理由
一、原告林志豪就讀被告學校，因故遭記大過一次。電話0912-345-678，身分證A123456789。
二、%s
法  官  陳美玲
書記官  王○明
""" % filler),
    ("TPSM,99,台上,2,20990102,1", "TPSM", "台上", "傷害", """最高法院刑事判決
上  訴  人  黃大衛
主  文
原判決撤銷。
理  由
本件%s
審判長法官  李正義
""" % filler),
    ("TPSV,99,台上大,3,20990103,1", "TPSV", "台上大", "損害賠償", """最高法院民事大法庭裁定
主  文
法律爭議如何（假）。
理  由
%s
""" % filler),
    ("TPBA,99,訴,4,20990104,1", "TPBA", "訴", "學生懲處", """判決
原  告  甲○○
主  文
原告之訴駁回。
理  由
原告為學生，遭學校記過，行動電話０９１２３４５６７８。%s
""" % filler),
]
for jid, code, cw, title, full in cases:
    with open(os.path.join(jd, jid.replace(",", "_") + ".json"), "w", encoding="utf-8") as f:
        json.dump({"JID": jid, "JYEAR": "99", "JCASE": cw, "JNO": jid.split(",")[3],
                   "JDATE": jid.split(",")[4], "JTITLE": title, "JFULL": full}, f, ensure_ascii=False)
with open(os.path.join(out, "delete_list.txt"), "w", encoding="utf-8") as f:
    f.write("應刪除：TPSM,99,台上,2,20990102,1\n")

cd = os.path.join(out, "constitutional")
os.makedirs(cd, exist_ok=True)
with open(os.path.join(cd, "釋字第999號.txt"), "w", encoding="utf-8") as f:
    f.write("（假解釋）測試用解釋文。\n")
with open(os.path.join(cd, "sources.tsv"), "w", encoding="utf-8") as f:
    f.write("釋字第999號.txt\thttps://cons.judicial.gov.tw/example\n")
print("fixtures ok")
