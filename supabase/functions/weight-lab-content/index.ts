import "@supabase/functions-js/edge-runtime.d.ts"
import { createClient } from "@supabase/supabase-js"

/* Read-only export of 嘉中 member content for the weight lab (.github/workflows/weight-lab.yml).
   The caller needs the publishable key and the separate WEIGHT_LAB_TOKEN; the data comes from
   public.weight_lab_member_content(), which only service_role may run. Nothing is written.
   Responses never echo the token; errors carry a code, not a message from the database. */

const MAX_PAGE = 200

function required(name: string): string {
  const value = Deno.env.get(name)
  if (!value) throw new Error(`missing_${name.toLowerCase()}`)
  return value
}

function validCallerKey(req: Request): boolean {
  const supplied = req.headers.get("apikey")
  if (!supplied) return false
  const configured = new Set<string>()
  const publishableKeys = Deno.env.get("SUPABASE_PUBLISHABLE_KEYS")
  if (publishableKeys) {
    for (const value of Object.values(JSON.parse(publishableKeys) as Record<string, string>)) {
      if (value) configured.add(value)
    }
  }
  const legacyAnonKey = Deno.env.get("SUPABASE_ANON_KEY")
  if (legacyAnonKey) configured.add(legacyAnonKey)
  return configured.has(supplied)
}

function secretKey(): string {
  const legacyServiceRoleKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")
  if (legacyServiceRoleKey) return legacyServiceRoleKey
  const keys = Deno.env.get("SUPABASE_SECRET_KEYS")
  if (keys) {
    const parsed = JSON.parse(keys) as Record<string, string>
    if (parsed.default) return parsed.default
  }
  throw new Error("missing_supabase_admin_key")
}

/* Same length and every byte equal, without stopping at the first difference. */
function sameSecret(supplied: string, configured: string): boolean {
  const a = new TextEncoder().encode(supplied)
  const b = new TextEncoder().encode(configured)
  let diff = a.length ^ b.length
  for (let i = 0; i < Math.max(a.length, b.length); i++) diff |= (a[i] ?? 0) ^ (b[i] ?? 0)
  return diff === 0
}

function validLabCaller(req: Request): boolean {
  const configured = Deno.env.get("WEIGHT_LAB_TOKEN")
  const supplied = req.headers.get("x-weight-lab-token")
  /* No token configured means the export is off. */
  if (!configured || configured.length < 32 || !supplied) return false
  return sameSecret(supplied, configured)
}

Deno.serve(async (req) => {
  try {
    if (req.method !== "GET") return Response.json({ error: "method_not_allowed" }, { status: 405 })
    if (!validCallerKey(req)) return Response.json({ error: "invalid_apikey" }, { status: 401 })
    if (!validLabCaller(req)) return Response.json({ error: "invalid_lab_caller" }, { status: 401 })

    const url = new URL(req.url)
    const limit = Math.min(MAX_PAGE, Math.max(1, Number(url.searchParams.get("limit")) || MAX_PAGE))
    const after = String(url.searchParams.get("after") || "")
    if (after.length > 180 || (after && !/^[A-Za-z0-9._-]+$/.test(after))) {
      return Response.json({ error: "invalid_cursor" }, { status: 400 })
    }

    const client = createClient(required("SUPABASE_URL"), secretKey(), { auth: { persistSession: false, autoRefreshToken: false } })
    const { data, error } = await client.rpc("weight_lab_member_content", { page_size: limit, after_id: after })
    if (error) return Response.json({ error: "read_failed", code: error.code || "unknown" }, { status: 500 })
    const records = (data || []) as { announcement_id: string }[]
    const next = records.length === limit ? records[records.length - 1].announcement_id : null
    return Response.json({ schema_version: 1, records, next_after: next })
  } catch (error) {
    const message = error instanceof Error ? error.message : "internal_error"
    const safe = message.startsWith("missing_") ? message : "internal_error"
    return Response.json({ error: safe }, { status: 500 })
  }
})
