import "@supabase/functions-js/edge-runtime.d.ts"
import Anthropic from "@anthropic-ai/sdk"
import { createClient } from "@supabase/supabase-js"
import { MODEL, OUTPUT_SCHEMA, SYSTEM_PROMPT, checkOutput, userMessage, validateInput } from "./logic.js"

// 問校務：語言模型理解層（實驗中，只開放管理員）。
// 金鑰只存在 Supabase 的 Edge Function secrets（ANTHROPIC_API_KEY），不進程式碼庫、不送到瀏覽器。
// 任何失敗都回錯誤碼，由瀏覽器改用原本的規則引擎（含安全規則）回答。

const CORS = {
  "access-control-allow-origin": "*",
  "access-control-allow-headers": "authorization, apikey, content-type",
  "access-control-allow-methods": "POST, OPTIONS",
}
const fail = (error: string, status: number) => Response.json({ error }, { status, headers: CORS })

function required(name: string): string {
  const value = Deno.env.get(name)
  if (!value) throw new Error(`missing_${name.toLowerCase()}`)
  return value
}

const anthropic = new Anthropic({ timeout: 30_000, maxRetries: 1 })

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response(null, { headers: CORS })
  if (req.method !== "POST") return fail("method_not_allowed", 405)
  try {
    // verify_jwt 已驗證登入；這裡再確認是管理員。
    const authorization = req.headers.get("authorization") || ""
    const userClient = createClient(required("SUPABASE_URL"), required("SUPABASE_ANON_KEY"), {
      global: { headers: { authorization } },
      auth: { persistSession: false, autoRefreshToken: false },
    })
    const { data: isAdmin, error: adminError } = await userClient.rpc("is_app_admin")
    if (adminError || isAdmin !== true) return fail("admin_only", 403)

    const input = validateInput(await req.json().catch(() => null))
    if ("error" in input) return fail(input.error as string, 400)

    const response = await anthropic.messages.create({
      model: MODEL,
      max_tokens: 4000,
      output_config: { effort: "low", format: { type: "json_schema", schema: OUTPUT_SCHEMA } },
      system: [{ type: "text", text: SYSTEM_PROMPT, cache_control: { type: "ephemeral" } }],
      messages: [{ role: "user", content: userMessage(input) }],
    })
    if (response.stop_reason === "refusal") return fail("model_refused", 502)
    if (response.stop_reason === "max_tokens") return fail("model_truncated", 502)
    const text = response.content.find((b) => b.type === "text")
    let parsed: unknown = null
    try { parsed = text && text.type === "text" ? JSON.parse(text.text) : null } catch (_e) { parsed = null }
    const out = checkOutput(parsed, input)
    if (!out) return fail("model_output_invalid", 502)
    return Response.json({ ...out, model: response.model, usage: { input: response.usage.input_tokens, output: response.usage.output_tokens, cache_read: response.usage.cache_read_input_tokens ?? 0 } }, { headers: CORS })
  } catch (error) {
    if (error instanceof Anthropic.RateLimitError) return fail("model_rate_limited", 503)
    if (error instanceof Anthropic.APIConnectionError) return fail("model_unreachable", 503)
    if (error instanceof Anthropic.APIError) return fail("model_error", 502)
    return fail(error instanceof Error && error.message.startsWith("missing_") ? error.message : "internal_error", 500)
  }
})
