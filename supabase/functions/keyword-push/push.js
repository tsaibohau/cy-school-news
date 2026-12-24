// 關鍵字推播的純邏輯：不連網路、不讀環境變數，Edge Function 和 Node 測試用同一份。

export const LOOKBACK_HOURS = 72 // 抓取或寄送失敗過，三天內還會補寄；更舊的不再打擾
export const QUIET_FROM = 22 // 台北時間晚上 10 點到早上 7 點不寄，留到早上第一次抓公告時一起寄
export const QUIET_UNTIL = 7

export function isQuiet(now) {
  const hour = new Date(now.getTime() + 8 * 3600000).getUTCHours()
  return hour >= QUIET_FROM || hour < QUIET_UNTIL
}

// 跟網頁 docs/notification-state.js 的 keywordMatches 同一條規則；tests/test_keyword_push.js 會逐則比對兩份。
export function keywordMatches(item, keyword) {
  const word = String(keyword ?? "").trim().toLowerCase()
  if (!item || !word) return false
  if (String(item.title || "").toLowerCase().includes(word)) return true
  if (word.length < 2) return false
  return [item.category, ...(Array.isArray(item.categories) ? item.categories : [])]
    .some((name) => String(name || "").toLowerCase().startsWith(word))
}

// 只收需要的欄位，格式不對的整則丟掉。
export function cleanNotices(value) {
  const seen = new Set()
  return (Array.isArray(value) ? value : []).slice(0, 300).flatMap((row) => {
    const id = String(row?.id || ""), title = String(row?.title || "").replace(/\s+/g, " ").trim()
    if (!/^cysh-[A-Za-z0-9_-]{1,100}$/.test(id) || !title || Number.isNaN(Date.parse(row.first_seen)) || seen.has(id)) return []
    seen.add(id)
    return [{ id, title, category: row.category, categories: row.categories, first_seen: row.first_seen }]
  })
}

// 這台裝置該收到哪幾則，新的在前。關鍵字加入前、裝置開啟前、寄過的都不算。
export function pickNotices(notices, device, now) {
  const sent = new Set(device.sent_ids || [])
  const floor = Math.max(Date.parse(device.activated_at) || now.getTime(), now.getTime() - LOOKBACK_HOURS * 3600000)
  return notices.flatMap((item) => {
    const seenAt = Date.parse(item.first_seen)
    if (sent.has(item.id) || !(seenAt > floor)) return []
    const words = (device.keywords || []).filter((row) => seenAt > (Date.parse(row.since) || now.getTime()) && keywordMatches(item, row.keyword))
    return words.length ? [{ item, keyword: String(words[0].keyword).trim(), seenAt }] : []
  }).sort((a, b) => b.seenAt - a.seenAt)
}

// 一則：標題寫是哪個關鍵字，點了打開那則公告。多則：合併成一則通知，點了打開符合追蹤的列表。
export function buildPayload(picked) {
  const first = picked[0].item
  if (picked.length === 1) {
    return { title: `「${picked[0].keyword}」有新公告`, body: first.title.slice(0, 120), tag: `keyword:${first.id}`, url: `./#notice=${encodeURIComponent(first.id)}` }
  }
  return { title: `${picked.length} 則符合追蹤的新公告`, body: picked.slice(0, 3).map(({ item }) => item.title.slice(0, 45)).join("\n"), tag: `keyword:${first.id}:${picked.length}`, url: "./#tracked" }
}

// 404、410：裝置已經取消訂閱。其他錯誤都放回去，下次再試。
export function outcomeFor(status) {
  return status === 404 || status === 410 ? "invalid" : "retry"
}

export function sameSecret(given, expected) {
  const a = String(given || ""), b = String(expected || "")
  let diff = a.length ^ b.length
  for (let i = 0; i < b.length; i += 1) diff |= (a.charCodeAt(i) || 0) ^ b.charCodeAt(i)
  return b.length > 0 && diff === 0
}
