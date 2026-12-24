"""產生一組網頁推播金鑰（VAPID，P-256）。沒有 Node 時才用這支；只用 Python 內建功能，不下載、不連網路。
  產生：python make_push_keys.py          檢查：python make_push_keys.py --check
金鑰只寫進「使用者資料夾/cynews-push-keys/」，畫面上永遠不印金鑰。已經有檔案就停，不會蓋掉。"""
import base64, os, re, secrets, sys
from pathlib import Path

DIR = Path(os.environ.get("CYNEWS_KEY_HOME") or Path.home()) / "cynews-push-keys"
PRIVATE_FILE, PUBLIC_FILE = DIR / "PRIVATE-do-not-share.txt", DIR / "public-key.txt"
SUBJECT = "https://tsaibohau.github.io/cy-school-news/"
P = 2**256 - 2**224 + 2**192 + 2**96 - 1
N = 0xFFFFFFFF00000000FFFFFFFFFFFFFFFFBCE6FAADA7179E84F3B9CAC2FC632551
G = (0x6B17D1F2E12C4247F8BCE6E563A440F277037D812DEB33A0F4A13945D898C296,
     0x4FE342E2FE1A7F9B8EE7EB4A7C0F9E162BCE33576B315ECECBB6406837BF51F5)


def stop(why):
    print("STOP: " + why)
    sys.exit(1)


def add(a, b):
    if a is None or b is None:
        return b if a is None else a
    if a[0] == b[0] and (a[1] + b[1]) % P == 0:
        return None
    s = (3 * a[0] * a[0] - 3) * pow(2 * a[1], -1, P) if a == b else (b[1] - a[1]) * pow(b[0] - a[0], -1, P)
    x = (s * s - a[0] - b[0]) % P
    return x, (s * (a[0] - x) - a[1]) % P


def public_from(d):
    total, step = None, G
    while d:
        if d & 1:
            total = add(total, step)
        step, d = add(step, step), d >> 1
    return b"\x04" + total[0].to_bytes(32, "big") + total[1].to_bytes(32, "big")


def b64(data):
    return base64.urlsafe_b64encode(data).rstrip(b"=").decode()


def check():
    if not PRIVATE_FILE.exists() or not PUBLIC_FILE.exists():
        stop("files not found, generate first")
    lines = PRIVATE_FILE.read_text("utf-8").splitlines()
    value = lambda name: lines[lines.index(name) + 1] if name in lines else ""
    pub, priv = value("VAPID_PUBLIC_KEY"), value("VAPID_PRIVATE_KEY")
    if not re.fullmatch(r"[A-Za-z0-9_-]{87}", pub) or not re.fullmatch(r"[A-Za-z0-9_-]{43}", priv):
        stop("key format is wrong")
    if b64(public_from(int.from_bytes(base64.urlsafe_b64decode(priv + "="), "big"))) != pub:
        stop("public and private keys do not match")
    if value("VAPID_SUBJECT") != SUBJECT or PUBLIC_FILE.read_text("utf-8").strip() != pub:
        stop("subject or public-key.txt is wrong")
    print("CHECK PASSED (keys are not shown on purpose)")


def save(file, text):
    with open(os.open(file, os.O_WRONLY | os.O_CREAT | os.O_EXCL, 0o600), "w", encoding="utf-8", newline="\n") as out:
        out.write(text)


def generate():
    if re.search("onedrive|dropbox|google drive", str(DIR), re.I):
        stop("home folder is synced to a cloud drive, ask Bohau first")
    if any((at / ".git").exists() for at in [DIR, *DIR.parents]):
        stop("this folder is inside a git repo")
    if PRIVATE_FILE.exists() or PUBLIC_FILE.exists():
        stop("key files already exist, nothing was changed")
    d = secrets.randbelow(N - 1) + 1
    pub = b64(public_from(d))
    DIR.mkdir(mode=0o700, parents=True, exist_ok=True)
    save(PRIVATE_FILE, "\n".join(["VAPID_PUBLIC_KEY", pub, "", "VAPID_PRIVATE_KEY", b64(d.to_bytes(32, "big")), "", "VAPID_SUBJECT", SUBJECT, ""]))
    save(PUBLIC_FILE, pub + "\n")
    print("KEYS SAVED in the folder cynews-push-keys (keys are not shown on purpose)")
    check()


check() if "--check" in sys.argv else generate()
