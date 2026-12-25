# -*- coding: utf-8 -*-
"""共用工具：授權資訊、JSONL 寫出、安全解壓檢查。只用 Python 標準函式庫。"""
import hashlib
import json
import os
import re
import zipfile

LICENSE_NAME = "政府資料開放授權條款-第1版"
LICENSE_URL = "https://data.gov.tw/license"
COPYRIGHT_BASIS = ("著作權法第9條第1項第1款：憲法、法律、命令或公文不得為著作權之標的；"
                   "判決書依實務見解屬公文。")

DATASETS = {
    "moj_law": {
        "name": "中文法規_法律資料檔下載（法務部）",
        "page": "https://data.gov.tw/dataset/18289",
        "download": "https://sendlaw.moj.gov.tw/PublicData/GetFile.ashx?DType=XML&AuData=CF",
        "attribution": "資料來源：法務部全國法規資料庫",
    },
    "moj_order": {
        "name": "中文法規_命令資料檔下載（法務部）",
        "page": "https://data.gov.tw/dataset/18290",
        "download": "https://sendlaw.moj.gov.tw/PublicData/GetFile.ashx?DType=XML&AuData=CM",
        "attribution": "資料來源：法務部全國法規資料庫",
    },
    "judicial_judgment": {
        "name": "司法院各級法院裁判書（司法院資料開放平臺）",
        "page": "https://opendata.judicial.gov.tw/",
        "download": "請在司法院資料開放平臺下載每月裁判書壓縮檔（見 README）",
        "attribution": "資料來源：司法院裁判書開放資料",
    },
    "constitutional": {
        "name": "大法官解釋／憲法法庭判決（司法院憲法法庭網站）",
        "page": "https://cons.judicial.gov.tw/",
        "download": "逐號從憲法法庭官方網站存成文字檔（見 README）",
        "attribution": "資料來源：司法院憲法法庭",
    },
}

MAX_UNZIPPED = 3 * 1024 ** 3  # 3 GB 上限，防止壓縮炸彈


def sha256_file(path):
    h = hashlib.sha256()
    with open(path, "rb") as f:
        for chunk in iter(lambda: f.read(1 << 20), b""):
            h.update(chunk)
    return h.hexdigest()


def check_zip(path):
    """回傳 zip 內的成員清單；拒絕路徑穿越與過大的壓縮檔。"""
    with zipfile.ZipFile(path) as z:
        total = 0
        names = []
        for info in z.infolist():
            n = info.filename
            if n.startswith("/") or ".." in n.replace("\\", "/").split("/"):
                raise ValueError("壓縮檔內有可疑路徑：%r" % n)
            total += info.file_size
            names.append(n)
        if total > MAX_UNZIPPED:
            raise ValueError("解壓後超過 3 GB，停止（%d bytes）" % total)
        return names


def clean_text(s):
    if s is None:
        return ""
    s = s.replace("\r\n", "\n").replace("\r", "\n").replace("\ufeff", "")
    s = re.sub(r"[ \t\u3000]+\n", "\n", s)
    s = re.sub(r"\n{3,}", "\n\n", s)
    return s.strip()


class JsonlWriter:
    def __init__(self, path):
        os.makedirs(os.path.dirname(os.path.abspath(path)), exist_ok=True)
        self.path = path
        self.f = open(path, "w", encoding="utf-8", newline="\n")
        self.count = 0

    def write(self, rec):
        self.f.write(json.dumps(rec, ensure_ascii=False, sort_keys=False) + "\n")
        self.count += 1

    def close(self):
        self.f.close()


def write_sha256sums(folder, out_name="SHA256SUMS"):
    lines = []
    for root, _, files in os.walk(folder):
        for fn in sorted(files):
            if fn == out_name:
                continue
            p = os.path.join(root, fn)
            rel = os.path.relpath(p, folder).replace(os.sep, "/")
            lines.append("%s  %s" % (sha256_file(p), rel))
    lines.sort(key=lambda l: l.split("  ", 1)[1])
    with open(os.path.join(folder, out_name), "w", encoding="utf-8", newline="\n") as f:
        f.write("\n".join(lines) + "\n")
    return len(lines)
