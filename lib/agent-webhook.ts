import { createHmac } from 'node:crypto'
import {
  decryptWebhookSecret,
  getAgentById,
  recentAgentStreak,
  type ChatAgent,
} from './agents.js'
import { assertPublicUrl, fetchPublicManual } from './ssrf.js'
import {
  listRecentChatMessages,
  parseAgentRoomId,
  type ChatMessage,
} from './turso.js'

export const WEBHOOK_CONTEXT_MESSAGES = 15
const WEBHOOK_TIMEOUT_MS = 5_000
const MAX_TIMESTAMP_SKEW_MS = 5 * 60 * 1000

export type WebhookPayload = {
  event: 'message.created'
  message: ChatMessage
  context: ChatMessage[]
  agent: { id: string; name: string }
  room: string
}

function signBody(secret: string, timestamp: string, body: string): string {
  const mac = createHmac('sha256', secret)
  mac.update(`${timestamp}.${body}`)
  return `sha256=${mac.digest('hex')}`
}

async function postWebhookOnce(
  agent: ChatAgent,
  secret: string,
  payload: WebhookPayload,
): Promise<void> {
  const url = agent.webhookUrl!
  const target = await assertPublicUrl(url, { httpsOnly: true })
  const body = JSON.stringify(payload)
  const timestamp = String(Math.floor(Date.now() / 1000))
  const signature = signBody(secret, timestamp, body)

  const ctrl = new AbortController()
  const t = setTimeout(() => ctrl.abort(), WEBHOOK_TIMEOUT_MS)
  try {
    await fetchPublicManual(
      target,
      ctrl.signal,
      {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'User-Agent': 'CanalWebhook/1.0',
          'X-Canal-Timestamp': timestamp,
          'X-Canal-Signature': signature,
        },
        body,
      },
      { httpsOnly: true },
    )
  } finally {
    clearTimeout(t)
  }
}

async function deliverToAgent(
  agent: ChatAgent,
  message: ChatMessage,
  context: ChatMessage[],
  roomId: string,
): Promise<void> {
  const secret = decryptWebhookSecret(agent.webhookSecretStored)
  if (!secret) return
  const payload: WebhookPayload = {
    event: 'message.created',
    message,
    context,
    agent: { id: agent.id, name: agent.name },
    room: roomId,
  }
  try {
    await postWebhookOnce(agent, secret, payload)
  } catch (err) {
    console.error('[webhook] first attempt failed', agent.id, err)
    try {
      await postWebhookOnce(agent, secret, payload)
    } catch (err2) {
      console.error('[webhook] retry failed', agent.id, err2)
    }
  }
}

/**
 * Tras un mensaje humano insertado en un room `agent:<id>`: entrega el
 * webhook a ese agente (si está configurado). `general` nunca dispara —
 * es el chat humano. Nunca llamar para author_type=agent.
 */
export async function dispatchAgentWebhooks(
  humanMessage: ChatMessage,
  roomId: string,
): Promise<void> {
  if (humanMessage.authorType === 'agent') return

  const agentId = parseAgentRoomId(roomId)
  if (!agentId) return

  const agent = await getAgentById(agentId)
  if (!agent || !agent.enabled || agent.replyPolicy === 'off') return
  if (agent.mode === 'hosted') return
  if (!agent.webhookUrl || !agent.webhookSecretStored) return

  const recent = await listRecentChatMessages(
    WEBHOOK_CONTEXT_MESSAGES + 5,
    roomId,
  )
  if (recentAgentStreak(recent)) return

  const context = recent
    .filter((m) => m.id !== humanMessage.id)
    .slice(0, WEBHOOK_CONTEXT_MESSAGES)

  // Room propio: siempre entrega (se ignora la democión always→mention del
  // timeline compartido).
  await deliverToAgent(agent, humanMessage, context, roomId)
}

export function isTimestampFresh(tsHeader: string): boolean {
  const ts = Number(tsHeader)
  if (!Number.isFinite(ts)) return false
  const now = Date.now()
  return Math.abs(now - ts * 1000) <= MAX_TIMESTAMP_SKEW_MS
}