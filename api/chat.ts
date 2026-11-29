import type { VercelRequest, VercelResponse } from '@vercel/node'
import { requireUser } from '../lib/auth.js'
import { applyCors } from '../lib/cors.js'
import {
  DEFAULT_CHAT_LIMIT,
  insertChatMessage,
  listChatMessages,
  MAX_ATTACHMENTS,
  MAX_AUTHOR_LEN,
  MAX_BODY_LEN,
  type ChatAttachment,
} from '../lib/turso.js'

const DEFAULT_BUCKET = 'boogiepop-email-builder-653876198281'
const DEFAULT_REGION = 'us-east-1'
const DEFAULT_PREFIX = 'chat-attachments'

type PostBody = {
  author?: string
  body?: string
  nombre?: string
  mensaje?: string
  attachments?: ChatAttachment[]
}

function allowedAttachmentUrl(url: string): boolean {
  try {
    const u = new URL(url)
    if (u.protocol !== 'https:') return false
    const bucket = process.env.EMAIL_S3_BUCKET?.trim() || DEFAULT_BUCKET
    const region = process.env.EMAIL_S3_REGION?.trim() || DEFAULT_REGION
    const prefix = (
      process.env.EMAIL_S3_PREFIX?.trim() || DEFAULT_PREFIX
    ).replace(/^\/+|\/+$/g, '')
    const expectedHost = `${bucket}.s3.${region}.amazonaws.com`
    if (u.hostname !== expectedHost) return false
    const path = decodeURIComponent(u.pathname.replace(/^\//, ''))
    return path.startsWith(`${prefix}/`)
  } catch {
    return false
  }
}

function normalizeAttachments(raw: unknown): ChatAttachment[] {
  if (!Array.isArray(raw)) return []
  return raw
    .filter(
      (a) =>
        a &&
        typeof a === 'object' &&
        typeof (a as ChatAttachment).url === 'string' &&
        typeof (a as ChatAttachment).name === 'string',
    )
    .slice(0, MAX_ATTACHMENTS)
    .map((a) => {
      const item = a as ChatAttachment
      return {
        url: String(item.url).trim(),
        name: String(item.name).trim().slice(0, 200),
        contentType: String(item.contentType || 'application/octet-stream'),
        bytes: Number(item.bytes) || 0,
      }
    })
    .filter((a) => allowedAttachmentUrl(a.url) && a.name)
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

  const user = await requireUser(req, res)
  if (!user) return

  try {
    if (req.method === 'GET') {
      const rawLimit = Number(req.query.limit)
      const limit = Number.isFinite(rawLimit) ? rawLimit : DEFAULT_CHAT_LIMIT
      const before =
        typeof req.query.before === 'string' ? req.query.before : undefined
      const { messages, hasMore } = await listChatMessages({ limit, before })
      res.status(200).json({ ok: true, messages, hasMore })
      return
    }

    if (req.method === 'POST') {
      const payload = (req.body ?? {}) as PostBody
      // Autor = email de la sesión (no se confía en el body).
      const author = user.email.slice(0, MAX_AUTHOR_LEN)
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

      const message = await insertChatMessage({ author, body, attachments })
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
