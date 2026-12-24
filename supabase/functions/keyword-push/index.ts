import "@supabase/functions-js/edge-runtime.d.ts"
import { createClient } from "@supabase/supabase-js"
import webpush from "web-push"
import { buildPayload, cleanNotices, isQuiet, outcomeFor, pickNotices, sameSecret } from "./push.js"

type Device = {
  device_id: string
  endpoint: string
  p256dh: string
  auth: string
  activated_at: string
  keywords: { keyword: string; since: string }[]
  sent_ids: string[]
}

type Picked = { item: { id: string }; keyword: string; seenAt: number }

function required(name: string): string {
  const value = Deno.env.get(name)
  if (!value) throw new Error(`missing_${name.toLowerCase()}`)
  return value
}

function secretKey(): string {
  const keys = Deno.env.get("SUPABASE_SECRET_KEYS")
  if (keys) {
    const parsed = JSON.parse(keys) as Record<string, string>
    if (parsed.default) return parsed.default
  }
  return required("SUPABASE_SERVICE_ROLE_KEY")
}

async function run(body: { notices?: unknown }): Promise<Response> {
  const now = new Date()
  if (isQuiet(now)) return Response.json({ quiet: true })
  const notices = cleanNotices(body.notices)
  const summary = { notices: notices.length, devices: 0, sent: 0, invalid: 0, retry: 0 }
  if (!notices.length) return Response.json(summary)

  webpush.setVapidDetails(required("VAPID_SUBJECT"), required("VAPID_PUBLIC_KEY"), required("VAPID_PRIVATE_KEY"))
  const client = createClient(required("SUPABASE_URL"), secretKey(), {
    auth: { persistSession: false, autoRefreshToken: false },
  })
  const { data, error } = await client.rpc("keyword_push_devices")
  if (error) throw new Error(`devices_failed:${error.code || "unknown"}`)
  const devices = (data || []) as Device[]
  summary.devices = devices.length

  async function deliver(device: Device) {
    const wanted = pickNotices(notices, device, now) as Picked[]
    if (!wanted.length) return
    const { data: claimed, error: claimError } = await client.rpc("claim_keyword_push", {
      p_device: device.device_id,
      p_ids: wanted.map(({ item }) => item.id),
    })
    if (claimError) { summary.retry += 1; return }
    const mine = new Set(claimed as string[])
    const picked = wanted.filter(({ item }) => mine.has(item.id))
    if (!picked.length) return
    let outcome: "sent" | "invalid" | "retry" = "sent"
    try {
      await webpush.sendNotification(
        { endpoint: device.endpoint, keys: { p256dh: device.p256dh, auth: device.auth } },
        JSON.stringify(buildPayload(picked)),
        { TTL: 86400, timeout: 15000, urgency: "normal" },
      )
    } catch (failure) {
      outcome = outcomeFor((failure as { statusCode?: number }).statusCode)
    }
    await client.rpc("finish_keyword_push", { p_device: device.device_id, p_ids: picked.map(({ item }) => item.id), p_outcome: outcome })
    summary[outcome] += 1
  }
  for (let i = 0; i < devices.length; i += 10) await Promise.all(devices.slice(i, i + 10).map(deliver))
  return Response.json(summary)
}

Deno.serve(async (req) => {
  if (req.method !== "POST") return Response.json({ error: "method_not_allowed" }, { status: 405 })
  // 跟抓公告的流程同步內文時用的是同一把鑰匙（GitHub 和 Supabase 兩邊都已經設定好），不用再多一把。
  if (!sameSecret(req.headers.get("x-announcement-content-sync-token"), required("ANNOUNCEMENT_CONTENT_SYNC_TOKEN"))) {
    return Response.json({ error: "unauthorized" }, { status: 401 })
  }
  try {
    return await run(await req.json().catch(() => ({})))
  } catch (error) {
    return Response.json({ error: error instanceof Error ? error.message : "keyword_push_failed" }, { status: 500 })
  }
})
