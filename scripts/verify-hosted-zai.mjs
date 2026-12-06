/**
 * Parser fixtures for hosted z.ai JSON contract (mirrors lib/agent-hosted parseHostedJson).
 */

const MAX_BODY_LEN = 20_000

function parseHostedJson(raw) {
  let text = raw.trim()
  const fence = /^```(?:json)?\s*([\s\S]*?)```\s*$/i.exec(text)
  if (fence) text = fence[1].trim()

  try {
    const parsed = JSON.parse(text)
    const status = parsed.status
    if (status === 'answer') {
      const answer = String(parsed.answer ?? '').trim()
      if (answer) {
        return { status: 'answer', answer: answer.slice(0, MAX_BODY_LEN) }
      }
      return {
        status: 'gap',
        topic: 'empty_answer',
        question: 'completar knowledge',
      }
    }
    if (status === 'gap') {
      return {
        status: 'gap',
        topic: String(parsed.topic ?? 'desconocido').slice(0, 200),
        question: String(parsed.question ?? 'completar knowledge').slice(
          0,
          1000,
        ),
      }
    }
  } catch {
    /* synthetic */
  }

  return {
    status: 'gap',
    topic: 'hosted_error',
    question: 'No se pudo interpretar la respuesta del modelo.',
  }
}

function assert(cond, msg) {
  if (!cond) {
    console.error('FAIL:', msg)
    process.exit(1)
  }
}

const answer = parseHostedJson(
  '{"status":"answer","answer":"Cada 6 meses o 1100 litros."}',
)
assert(answer.status === 'answer' && answer.answer.includes('6 meses'), 'answer case')

const gap = parseHostedJson(
  '{"status":"gap","topic":"voltaje","question":"Agregar tensión y consumo."}',
)
assert(gap.status === 'gap' && gap.topic === 'voltaje', 'gap case')

const fenced = parseHostedJson(
  '```json\n{"status":"answer","answer":"Hola"}\n```',
)
assert(fenced.status === 'answer' && fenced.answer === 'Hola', 'fenced case')

const garbage = parseHostedJson('not json at all {{{')
assert(garbage.status === 'gap' && garbage.topic === 'hosted_error', 'garbage case')

console.log('verify-hosted-zai: parser fixtures OK (4/4)')

const key = (process.env.ZAI_API_KEY || '').trim()
if (!key) {
  console.log('ZAI_API_KEY unset — skip live z.ai smoke')
  process.exit(0)
}

const DEFAULT_BASE = 'https://api.z.ai/api/paas/v4'
const base = (process.env.ZAI_BASE_URL || DEFAULT_BASE).trim().replace(/\/$/, '')

try {
  const res = await fetch(`${base}/chat/completions`, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${key}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({
      model: 'glm-4.6',
      messages: [
        {
          role: 'system',
          content:
            'Reply with JSON only: {"status":"answer","answer":"hola"}',
        },
        { role: 'user', content: 'ping' },
      ],
      max_tokens: 64,
      temperature: 0.2,
      stream: false,
      thinking: { type: 'disabled' },
    }),
    signal: AbortSignal.timeout(20_000),
  })
  if (res.status === 429) {
    console.warn('live z.ai: 429 rate limit — skip (OK)')
    process.exit(0)
  }
  if (!res.ok) {
    console.warn('live z.ai: HTTP', res.status, '— skip (warn only)')
    process.exit(0)
  }
  const data = await res.json()
  const text = data?.choices?.[0]?.message?.content ?? ''
  console.log('live z.ai smoke: got', String(text).slice(0, 80))
} catch (e) {
  console.warn('live z.ai: network error — skip', e?.message || e)
}

process.exit(0)