/**
 * Z.ai chat client (OpenAI-compatible) — keys server-only.
 * Base: https://api.z.ai/api/paas/v4
 */

const DEFAULT_BASE = 'https://api.z.ai/api/paas/v4'
const DEFAULT_MODEL = 'glm-4.6'
const ALLOWED_MODELS = new Set(['glm-4.6'])

export function zaiConfig() {
  const key = (process.env.ZAI_API_KEY || '').trim()
  const base = (process.env.ZAI_BASE_URL || DEFAULT_BASE).trim().replace(/\/$/, '')
  const rawModel = (process.env.ZAI_MODEL || DEFAULT_MODEL).trim() || DEFAULT_MODEL
  const model = ALLOWED_MODELS.has(rawModel) ? rawModel : DEFAULT_MODEL
  return { key, base, model, configured: Boolean(key) }
}

export async function zaiChat(opts: {
  messages: Array<{ role: 'system' | 'user' | 'assistant'; content: string }>
  maxTokens?: number
  temperature?: number
}): Promise<{ ok: boolean; text: string; error?: string; simulated?: boolean }> {
  const c = zaiConfig()
  if (!c.key) {
    return {
      ok: false,
      simulated: true,
      text: '',
      error: 'missing_key',
    }
  }

  const maxTokens = Math.min(Math.max(Number(opts.maxTokens) || 768, 64), 8192)
  const temperature =
    typeof opts.temperature === 'number' ? opts.temperature : 0.2

  let res: Response
  let raw: string
  try {
    res = await fetch(`${c.base}/chat/completions`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${c.key}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        model: c.model,
        messages: opts.messages,
        max_tokens: maxTokens,
        temperature,
        stream: false,
        thinking: { type: 'disabled' },
      }),
      signal: AbortSignal.timeout(20_000),
    })
    raw = await res.text()
  } catch (e) {
    return {
      ok: false,
      simulated: false,
      text: '',
      error: e instanceof Error ? e.message : String(e),
    }
  }

  let data: {
    choices?: Array<{ message?: { content?: string }; delta?: { content?: string } }>
    error?: { message?: string }
    message?: string
  } | null
  try {
    data = JSON.parse(raw) as typeof data
  } catch {
    data = null
  }

  if (!res.ok) {
    const msg =
      data?.error?.message ||
      data?.message ||
      `Z.ai HTTP ${res.status}`
    return {
      ok: false,
      simulated: false,
      text: '',
      error: msg,
    }
  }

  const text =
    data?.choices?.[0]?.message?.content ||
    data?.choices?.[0]?.delta?.content ||
    ''
  return {
    ok: true,
    simulated: false,
    text: String(text).trim(),
  }
}

export { DEFAULT_BASE, DEFAULT_MODEL, ALLOWED_MODELS }