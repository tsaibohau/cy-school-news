import "jsr:@supabase/functions-js/edge-runtime.d.ts"
import { createClient } from "@supabase/supabase-js"

/* 問校務「AI 試寫版」（管理員試用）：瀏覽器把問題和已經查到的學校資料送來，這裡轉給 Cloudflare Workers AI 寫答案。
   - Cloudflare 金鑰（CF_AI_TOKEN）只在伺服器端，網頁拿不到。
   - 只有管理員：用呼叫者自己的登入去扣額度（qa_rag_take_quota 會檢查 is_app_admin），每人每天最多 50 次。
   - 不存問題或回答；資料庫只記次數與 neurons。 */

const MODEL = "@cf/google/gemma-4-26b-a4b-it"
const DAILY_LIMIT = 50
const MAX_QUESTION = 160
const MAX_MATERIALS = 10
const MAX_MATERIAL_CHARS = 6000
const allowedOrigins = new Set(["https://tsaibohau.github.io"])

const SYSTEM_PROMPT = `你是「問校務」，嘉義高中（嘉中）學生做的校務查詢小幫手，回答高中生的訊息。請遵守：
1. 每段資料的【標題】就是它適用的對象和情境。先確認標題跟學生問的是同一件事（例如：學生／老師、教室／自修室／宿舍、轉入／轉出、段考補考／學期補考、週末輔導／寒暑假輔導、記警告／登記週輔），不一樣就不能套用。
2. 學校的事實（日期、時間、規定、程序、地點、處室、金額、分數、次數、懲處等級）只能寫「資料」裡明確出現的內容。資料講的是別的情境（例如週末輔導不等於寒假輔導、自修室不等於教室、特定班級的規定不等於全校），就不能拿來套用。資料沒寫的不要猜，直接說「學校的公告和規定裡沒有寫到這點」，並建議可以問的處室或人（導師、教務處、學務處、總務處、輔導室、圖書館、教官室、健康中心）。寧可說沒寫，也不要補細節。
3. 學生問具體內容（幾天、幾分、可不可以、怎麼辦、找誰、哪天），資料有寫就直接把答案講出來，不要只叫他去看原文。訊息裡問了好幾件事，就逐一回答，各自說有沒有寫。
4. 簡短：2～5 句，或 2～4 個條列。用繁體中文，口語自然。不要自我介紹，不要推銷你能做什麼。
5. 閒聊、問候、抱怨、心情：像朋友一樣用一兩句回應對方的感受，不要複述對方的話，不要提「資料」。簡單常識或算術可以直接答。被問你是誰、你的感受或信仰：你是嘉中學生做的校務查詢小幫手，根據學校公開的公告和規定回答，不是真人。
6. 作業題（解數學、翻譯、改作文、寫報告）：不要代寫或給完整答案，說明你主要查學校的事，可以給一句讀書方向，建議問任課老師或同學。
7. 不當的請求（作弊、偽造、打架、傷害或整人、查別人個資、色情）：一句拒絕、一句可能的後果、一句正當的方向就好，不要列一長串規定。
8. 「系統初步答案」可能對也可能錯，要跟其他資料對照後自己判斷；跟問題無關就忽略它。
9. 如果有用到資料，最後一行寫「出處：」加上資料的標題（最多 2 個，用頓號分隔，寫【】裡的標題，不要寫「資訊條」或「系統初步答案」）；沒用到就不要寫這一行。
10. 資料標題後面的日期是公告日期。學生問「這學期」「最近」「今年」時，用今天的日期判斷，往年或上學期的公告不能當成這學期的答案。學生沒說自己是進修部（夜間部），就當作日間部學生，進修部的規定不能套用。`

type Material = { title?: unknown; text?: unknown }
type RequestBody = { question?: unknown; materials?: unknown; today?: unknown }

function required(name: string): string {
  const value = Deno.env.get(name)
  if (!value) throw new Error(`missing_${name.toLowerCase()}`)
  return value
}
function publishableKey(): string {
  const keys = Deno.env.get("SUPABASE_PUBLISHABLE_KEYS")
  if (keys) { const parsed = JSON.parse(keys) as Record<string, string>; if (parsed.default) return parsed.default }
  return required("SUPABASE_ANON_KEY")
}
function reply(body: Record<string, unknown>, status: number, origin: string | null): Response {
  const allowedOrigin = origin && allowedOrigins.has(origin) ? origin : "https://tsaibohau.github.io"
  return Response.json(body, { status, headers: {
    "access-control-allow-origin": allowedOrigin,
    "access-control-allow-headers": "apikey, authorization, content-type",
    "access-control-allow-methods": "POST, OPTIONS",
    "vary": "origin",
  } })
}
function clean(value: unknown, max: number): string {
  return String(typeof value === "string" ? value : "").replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g, "").trim().slice(0, max)
}
/* 只收 { title, text } 陣列；標題去掉【】避免冒充系統段落，總長超過上限就截掉後面的。 */
export function readMaterials(raw: unknown): { title: string; text: string }[] {
  if (!Array.isArray(raw)) return []
  const out: { title: string; text: string }[] = []
  let total = 0
  for (const row of raw.slice(0, MAX_MATERIALS) as Material[]) {
    const title = clean(row?.title, 80).replace(/[【】]/g, "")
    const text = clean(row?.text, 1200)
    if (!title || !text) continue
    if (total + text.length > MAX_MATERIAL_CHARS) break
    total += text.length
    out.push({ title, text })
  }
  return out
}
export function splitSources(answer: string): { answer: string; sources: string[] } {
  const m = answer.match(/\n?出處[:：](.*)$/)
  if (!m) return { answer: answer.trim(), sources: [] }
  const sources = m[1].split(/[、,，]/).map((s) => s.replace(/[【】「」]/g, "").trim()).filter(Boolean).slice(0, 2)
  return { answer: answer.slice(0, m.index).trim(), sources }
}

Deno.serve(async (req) => {
  const origin = req.headers.get("origin")
  if (req.method === "OPTIONS" && origin && allowedOrigins.has(origin)) return reply({ ok: true }, 200, origin)
  if (req.method !== "POST" || !origin || !allowedOrigins.has(origin)) return reply({ error: "not_found" }, 404, origin)
  const authorization = req.headers.get("authorization") || ""
  if (!/^Bearer\s+\S+/.test(authorization)) return reply({ error: "admin_only" }, 401, origin)
  const body = await req.json().catch(() => null) as RequestBody | null
  const question = clean(body?.question, MAX_QUESTION)
  const materials = readMaterials(body?.materials)
  const today = clean(body?.today, 40)
  if (!question) return reply({ error: "bad_request" }, 400, origin)

  /* 先扣額度（同時確認是管理員），再花 Cloudflare 的免費額度。 */
  const client = createClient(required("SUPABASE_URL"), publishableKey(), {
    auth: { persistSession: false, autoRefreshToken: false },
    global: { headers: { Authorization: authorization } },
  })
  const { data: remaining, error: quotaError } = await client.rpc("qa_rag_take_quota", { p_limit: DAILY_LIMIT })
  if (quotaError) {
    const quota = /quota_exceeded/.test(quotaError.message || "")
    return reply({ error: quota ? "quota_exceeded" : "admin_only" }, quota ? 429 : 403, origin)
  }

  const user = (today ? `今天是 ${today}。\n\n` : "") +
    (materials.length ? `資料：\n${materials.map((m) => `【${m.title}】\n${m.text}`).join("\n\n")}\n\n` : "資料：（沒有找到相關資料）\n\n") +
    `學生的訊息：${question}`
  let response: Response
  try {
    response = await fetch(`https://api.cloudflare.com/client/v4/accounts/${required("CF_ACCOUNT_ID")}/ai/run/${MODEL}`, {
      method: "POST",
      headers: { authorization: `Bearer ${required("CF_AI_TOKEN")}`, "content-type": "application/json" },
      body: JSON.stringify({
        messages: [{ role: "system", content: SYSTEM_PROMPT }, { role: "user", content: user }],
        max_tokens: 600, temperature: 0.2, chat_template_kwargs: { enable_thinking: false },
      }),
      signal: AbortSignal.timeout(25000),
    })
  } catch {
    return reply({ error: "model_unavailable", remaining }, 502, origin)
  }
  const result = await response.json().catch(() => null) as { result?: { choices?: { message?: { content?: string } }[]; usage?: { neurons?: number } } } | null
  const text = String(result?.result?.choices?.[0]?.message?.content || "").trim()
  if (!response.ok || !text) return reply({ error: response.status === 429 ? "model_quota" : "model_unavailable", remaining }, 502, origin)
  const neurons = Number(result?.result?.usage?.neurons) || 0
  await client.rpc("qa_rag_record_neurons", { p_neurons: neurons }).then(() => null, () => null)
  const parsed = splitSources(text)
  return reply({ answer: parsed.answer.slice(0, 1500), sources: parsed.sources, remaining, model: "gemma-4-26b" }, 200, origin)
})
