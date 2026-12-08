import type { VercelRequest, VercelResponse } from '@vercel/node'
import { dispatchHostedAgents } from '../lib/agent-hosted.js'
import { dispatchAgentWebhooks } from '../lib/agent-webhook.js'

export const config = { maxDuration: 30 }
import { requireUser } from '../lib/auth.js'
import { findUserByEmail } from '../lib/users.js'
import { normalizeAttachments } from '../lib/attachments.js'
import { applyCors } from '../lib/cors.js'
import {
  DEFAULT_CHAT_LIMIT,
  insertChatMessage,
  listChatMessages,
  MAX_AUTHOR_LEN,
  MAX_BODY_LEN,
  normalizeRoomId,
  type ChatAttachment,
} from '../lib/turso.js'

type PostBody = {
  author?: string
  body?: string
  nombre?: string
  mensaje?: string
  attachments?: ChatAttachment[]
  room?: string
}

async function scheduleAgentDispatch(
  message: Awaited<ReturnType<typeof insertChatMessage>>,
  roomId: string,
): Promise<void> {
  const work = Promise.allSettled([
    dispatchAgentWebhooks(message, roomId),
    dispatchHostedAgents(message, roomId),
  ])
  try {
    const { waitUntil } = await import('@vercel/functions')
    waitUntil(work)
  } catch {
    void work
  }
}

export default async function handler(
  req: VercelRequest,
  res: VercelResponse,
): Promise<void> {
  applyCors(req, res, 'GET, POST, OPTIONS')

  if (req.method === 'OPTIONS') {
    res.status(204).end()
    return
  }

  const session = await requireUser(req, res)
  if (!session) return

  try {
    if (req.method === 'GET') {
      const rawLimit = Number(req.query.limit)
      const limit = Number.isFinite(rawLimit) ? rawLimit : DEFAULT_CHAT_LIMIT
      const before =
        typeof req.query.before === 'string' ? req.query.before : undefined
      const roomId = normalizeRoomId(req.query.room)
      if (roomId === null) {
        res.status(400).json({ ok: false, error: 'room inválido' })
        return
      }
      const dbStart = Date.now()
      const { messages, hasMore } = await listChatMessages({
        limit,
        before,
        roomId,
      })
      res.setHeader('Server-Timing', `db;dur=${Date.now() - dbStart}`)
      res.status(200).json({ ok: true, messages, hasMore, room: roomId })
      return
    }

    if (req.method === 'POST') {
      const payload = (req.body ?? {}) as PostBody
      const roomId = normalizeRoomId(payload.room)
      if (roomId === null) {
        res.status(400).json({ ok: false, error: 'room inválido' })
        return
      }
      const chatUser = await findUserByEmail(session.email)
      const displayAuthor =
        chatUser?.username != null ? `@${chatUser.username}` : session.email
      const author = displayAuthor.slice(0, MAX_AUTHOR_LEN)
      const body = (payload.body ?? payload.mensaje ?? '').trim()
      const attachments = normalizeAttachments(payload.attachments)

      if (!body && attachments.length === 0) {
        res.status(400).json({
          ok: false,
          error: 'Mensaje o archivo requerido',
        })
        return
      }
      if (body.length > MAX_BODY_LEN) {
        res.status(400).json({
          ok: false,
          error: `Mensaje demasiado largo (máx ${MAX_BODY_LEN} caracteres).`,
        })
        return
      }

      const dbStart = Date.now()
      const message = await insertChatMessage({
        author,
        body,
        attachments,
        authorType: 'human',
        authorId: session.id,
        roomId,
      })
      res.setHeader('Server-Timing', `db;dur=${Date.now() - dbStart}`)

      void scheduleAgentDispatch(message, roomId)

      res.status(201).json({ ok: true, message })
      return
    }

    res.status(405).json({ ok: false, error: 'Método no permitido' })
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err)
    const status = message.includes('Turso no configurado') ? 503 : 500
    res.status(status).json({ ok: false, error: message })
  }
}