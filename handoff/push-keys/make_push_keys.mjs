// 產生一組網頁推播金鑰（VAPID，P-256），只用 Node 內建功能，不下載任何東西、不連網路。
//   產生：node make_push_keys.mjs          檢查：node make_push_keys.mjs --check
// 金鑰只寫進「使用者資料夾/cynews-push-keys/」，畫面上永遠不印金鑰。已經有檔案就停，不會蓋掉。
import { createECDH, randomBytes } from "node:crypto"
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs"
import { homedir } from "node:os"
import path from "node:path"

const DIR = path.join(process.env.CYNEWS_KEY_HOME || homedir(), "cynews-push-keys")
const PRIVATE_FILE = path.join(DIR, "PRIVATE-do-not-share.txt")
const PUBLIC_FILE = path.join(DIR, "public-key.txt")
const SUBJECT = "https://tsaibohau.github.io/cy-school-news/"
const stop = (why) => { console.log("STOP: " + why); process.exit(1) }

function publicFrom(privateBytes) {
  const ecdh = createECDH("prime256v1")
  ecdh.setPrivateKey(privateBytes)
  return ecdh.getPublicKey()
}
function check() {
  if (!existsSync(PRIVATE_FILE) || !existsSync(PUBLIC_FILE)) stop("files not found, generate first")
  const lines = readFileSync(PRIVATE_FILE, "utf8").split(/\r?\n/)
  const value = (name) => lines[lines.indexOf(name) + 1] ?? ""
  const pub = value("VAPID_PUBLIC_KEY"), priv = value("VAPID_PRIVATE_KEY")
  const url = /^[A-Za-z0-9_-]+$/
  if (!url.test(pub) || pub.length !== 87) stop("public key format is wrong")
  if (!url.test(priv) || priv.length !== 43) stop("private key format is wrong")
  const pubBytes = Buffer.from(pub, "base64url"), privBytes = Buffer.from(priv, "base64url")
  if (pubBytes.length !== 65 || pubBytes[0] !== 4 || privBytes.length !== 32) stop("key length is wrong")
  if (!publicFrom(privBytes).equals(pubBytes)) stop("public and private keys do not match")
  if (value("VAPID_SUBJECT") !== SUBJECT) stop("subject is wrong")
  if (readFileSync(PUBLIC_FILE, "utf8").trim() !== pub) stop("public-key.txt does not match")
  console.log("CHECK PASSED (keys are not shown on purpose)")
}
function generate() {
  if (/onedrive|dropbox|google drive/i.test(DIR)) stop("home folder is synced to a cloud drive, ask Bohau first")
  for (let at = DIR; ; at = path.dirname(at)) {
    if (existsSync(path.join(at, ".git"))) stop("this folder is inside a git repo")
    if (path.dirname(at) === at) break
  }
  if (existsSync(PRIVATE_FILE) || existsSync(PUBLIC_FILE)) stop("key files already exist, nothing was changed")
  let priv, pub
  do { priv = randomBytes(32); try { pub = publicFrom(priv) } catch { pub = null } } while (!pub)
  mkdirSync(DIR, { recursive: true, mode: 0o700 })
  const pubText = pub.toString("base64url")
  writeFileSync(PRIVATE_FILE, ["VAPID_PUBLIC_KEY", pubText, "", "VAPID_PRIVATE_KEY", priv.toString("base64url"), "", "VAPID_SUBJECT", SUBJECT, ""].join("\n"), { mode: 0o600, flag: "wx" })
  writeFileSync(PUBLIC_FILE, pubText + "\n", { mode: 0o600, flag: "wx" })
  console.log("KEYS SAVED in the folder cynews-push-keys (keys are not shown on purpose)")
  check()
}
process.argv.includes("--check") ? check() : generate()
