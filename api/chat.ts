import type { VercelRequest, VercelResponse } from '@vercel/node'
import {
  DEFAULT_CHAT_LIMIT,
  insertChatMessage,
  listChatMessages,
  MAX_ATTACHMENTS,
  MAX_AUTHOR_LEN,
  MAX_BODY_LEN,
  type ChatAttachment,
} from '../lib/turso.js'

type PostBody = {
  author?: string
  body?: string
  nombre?: string
  mensaje?: string
  attachments?: ChatAttachment[]
}

function cors(res: VercelResponse): void {
  res.setHeader('Access-Control-Allow-Origin', '*')
  res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS')
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type')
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
    .filter((a) => a.url.startsWith('https://') && a.name)
}

export default async function handler(
  req: VercelRequest,
  res: VercelResponse,
): Promise<void> {
  cors(res)

  if (req.method === 'OPTIONS') {
    res.status(204).end()
    return
  }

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
      const author = (payload.author ?? payload.nombre ?? '').trim()
      const body = (payload.body ?? payload.mensaje ?? '').trim()
      const attachments = normalizeAttachments(payload.attachments)

      if (!author) {
        res.status(400).json({ ok: false, error: 'Nombre requerido' })
        return
      }
      if (author.length > MAX_AUTHOR_LEN) {
        res.status(400).json({
          ok: false,
          error: `Nombre demasiado largo (máx ${MAX_AUTHOR_LEN}).`,
        })
        return
      }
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
