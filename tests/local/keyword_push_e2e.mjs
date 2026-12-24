/* 關鍵字推播整條流程的本機測試：真的跑 Edge Function、真的加密，但資料庫和推播服務都是假的，什麼都不會寄出去。
   用法（deno 和 web-push、http_ece 裝在 repo 外面的資料夾，例如 /tmp/dn）：
     NODE_PATH=/tmp/dn/node_modules DENO=/tmp/dn/node_modules/.bin/deno node tests/local/keyword_push_e2e.mjs
   台北時間 07:00–22:00 之間才會走完整流程，其他時間只驗證「晚上不寄」。 */
import assert from "node:assert/strict"
import crypto from "node:crypto"
import http from "node:http"
import https from "node:https"
import { execFileSync, spawn } from "node:child_process"
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs"
import { createRequire } from "node:module"
import { tmpdir } from "node:os"
import path from "node:path"
const require = createRequire(path.join(process.env.NODE_PATH, "x.js"))
const webpush = require("web-push"), ece = require("http_ece")
const root = path.join(import.meta.dirname, "..", ".."), dir = mkdtempSync(path.join(tmpdir(), "kp-"))
const openssl = (...args) => execFileSync("openssl", args, { stdio: "ignore", cwd: dir })
openssl("req", "-x509", "-newkey", "rsa:2048", "-nodes", "-days", "1", "-subj", "/CN=fake-ca", "-keyout", "ca.key", "-out", "ca.pem")
openssl("req", "-newkey", "rsa:2048", "-nodes", "-subj", "/CN=localhost", "-keyout", "k.pem", "-out", "k.csr")
writeFileSync(dir + "/ext", "subjectAltName=DNS:localhost\nbasicConstraints=CA:FALSE\nextendedKeyUsage=serverAuth\n")
openssl("x509", "-req", "-in", "k.csr", "-CA", "ca.pem", "-CAkey", "ca.key", "-CAcreateserial", "-days", "1", "-extfile", "ext", "-out", "c.pem")

const vapid = webpush.generateVAPIDKeys(), now = Date.now(), iso = (h) => new Date(now + h * 3600000).toISOString()
const phone = (id, more) => {
  const ecdh = crypto.createECDH("prime256v1"), auth = crypto.randomBytes(16); ecdh.generateKeys()
  return Object.assign({ ecdh, secret: auth, device_id: id, endpoint: "https://localhost:9443/" + id, p256dh: ecdh.getPublicKey("base64url"), auth: auth.toString("base64url"), activated_at: iso(-48), keywords: [{ keyword: "競賽", since: iso(-48) }], sent_ids: [] }, more)
}
const phones = [phone("one", { keywords: [{ keyword: "物理", since: iso(-48) }] }), phone("two"), phone("gone"), phone("busy"), phone("late", { activated_at: iso(0) })]
const status = { one: 201, two: 201, gone: 410, busy: 503, late: 201 }, received = [], finished = []

const push = https.createServer({ key: readFileSync(dir + "/k.pem"), cert: readFileSync(dir + "/c.pem") }, (req, res) => {
  const chunks = []; req.on("data", (c) => chunks.push(c)).on("end", () => {
    const target = phones.find((p) => "/" + p.device_id === req.url)
    assert.match(req.headers.authorization, new RegExp("k=" + vapid.publicKey)); assert.equal(req.headers["content-encoding"], "aes128gcm")
    const text = ece.decrypt(Buffer.concat(chunks), { version: "aes128gcm", privateKey: target.ecdh, authSecret: target.secret.toString("base64url") }).toString()
    received.push([target.device_id, JSON.parse(text)]); res.writeHead(status[target.device_id]).end()
  })
}).listen(9443)
const db = http.createServer((req, res) => {
  let raw = ""; req.on("data", (c) => (raw += c)).on("end", () => {
    const name = req.url.split("/").pop(), args = raw ? JSON.parse(raw) : {}, row = phones.find((p) => p.device_id === args.p_device)
    let out = null
    if (name === "keyword_push_devices") out = phones.filter((p) => !p.off).map(({ ecdh, secret, off, ...rest }) => rest)
    if (name === "claim_keyword_push") { out = args.p_ids.filter((id) => !row.sent_ids.includes(id)); row.sent_ids.push(...out) }
    if (name === "finish_keyword_push") {
      finished.push([args.p_device, args.p_outcome])
      if (args.p_outcome === "retry") row.sent_ids = row.sent_ids.filter((id) => !args.p_ids.includes(id))
      if (args.p_outcome === "invalid") row.off = true
    }
    res.writeHead(200, { "content-type": "application/json" }).end(JSON.stringify(out))
  })
}).listen(9444)
const worker = spawn(process.env.DENO || "deno", ["run", "-A", "--no-lock", "--config", root + "/supabase/functions/keyword-push/deno.json", root + "/supabase/functions/keyword-push/index.ts"],
  { stdio: ["ignore", "inherit", "inherit"], env: { ...process.env, DENO_CERT: dir + "/ca.pem", NODE_EXTRA_CA_CERTS: dir + "/ca.pem", NO_PROXY: "localhost,127.0.0.1", no_proxy: "localhost,127.0.0.1", PORT: "8000", SUPABASE_URL: "http://localhost:9444", SUPABASE_SERVICE_ROLE_KEY: "fake", ANNOUNCEMENT_CONTENT_SYNC_TOKEN: "fake-token", VAPID_SUBJECT: "https://site.test/", VAPID_PUBLIC_KEY: vapid.publicKey, VAPID_PRIVATE_KEY: vapid.privateKey } })
const call = (token, method = "POST") => fetch("http://localhost:8000/", { method, headers: { "x-announcement-content-sync-token": token }, body: method === "POST" ? JSON.stringify({ notices: [
  { id: "cysh-1", title: "物理競賽報名", category: "競賽", first_seen: iso(-2) }, { id: "cysh-2", title: "英文競賽", category: "競賽", first_seen: iso(-3) }] }) : undefined })
try {
  for (let i = 0; ; i += 1) { try { await fetch("http://localhost:8000/", { method: "GET" }); break } catch (e) { if (i > 80) throw e; await new Promise((r) => setTimeout(r, 500)) } }
  assert.equal((await call("", "GET")).status, 405); assert.equal((await call("wrong")).status, 401); assert.equal(received.length, 0)
  const first = await (await call("fake-token")).json(); console.log("first run", first)
  if (first.quiet) { assert.equal(received.length, 0); console.log("quiet hours: nothing sent") } else {
    assert.deepEqual([first.sent, first.invalid, first.retry], [2, 1, 1])
    const got = Object.fromEntries(received)
    assert.equal(got.one.title, "「物理」有新公告"); assert.equal(got.one.body, "物理競賽報名"); assert.equal(got.one.url, "./#notice=cysh-1")
    assert.equal(got.two.title, "2 則符合追蹤的新公告"); assert.equal(got.late, undefined, "just switched on: no old notices")
    received.length = 0; status.busy = 201
    const second = await (await call("fake-token")).json(); console.log("second run", second)
    assert.deepEqual(received.map(([id]) => id), ["busy"], "only the one that failed is sent again; the dead device is off")
    received.length = 0; await call("fake-token"); assert.equal(received.length, 0, "third run sends nothing")
  }
  console.log("keyword push end-to-end test passed")
} finally { worker.kill(); push.close(); db.close() }
