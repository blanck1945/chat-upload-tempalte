import type { VercelRequest, VercelResponse } from '@vercel/node'
import { requireUser } from '../lib/auth.js'
import { applyCors } from '../lib/cors.js'
import { listChatMessagesSince, normalizeRoomId } from '../lib/turso.js'

export const config = {
  maxDuration: 30,
}

const POLL_MS = 1000
const HOLD_MS = 25_000

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms))
}

/**
 * SSE: empuja mensajes nuevos mientras la conexión vive (~25s), luego el
 * cliente reconecta. Sustituto de WebSocket en Vercel Functions.
 */
export default async function handler(
  req: VercelRequest,
  res: VercelResponse,
): Promise<void> {
  applyCors(req, res, 'GET, OPTIONS')

  if (req.method === 'OPTIONS') {
    res.status(204).end()
    return
  }
  if (req.method !== 'GET') {
    res.status(405).json({ ok: false, error: 'Método no permitido' })
    return
  }

  const user = await requireUser(req, res)
  if (!user) return

  const roomId = normalizeRoomId(req.query.room)
  if (roomId === null) {
    res.status(400).json({ ok: false, error: 'room inválido' })
    return
  }

  let after =
    typeof req.query.after === 'string' && req.query.after.trim()
      ? req.query.after.trim()
      : new Date().toISOString()

  res.writeHead(200, {
    'Content-Type': 'text/event-stream; charset=utf-8',
    'Cache-Control': 'no-cache, no-transform',
    Connection: 'keep-alive',
    'X-Accel-Buffering': 'no',
  })

  const writeEvent = (event: string, data: unknown) => {
    res.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`)
  }

  writeEvent('ready', { ok: true, after })

  const started = Date.now()
  try {
    while (Date.now() - started < HOLD_MS) {
      if (res.writableEnded || res.destroyed) break
      const { messages } = await listChatMessagesSince(after, 20, roomId)
      if (messages.length > 0) {
        // messages[0] es el más reciente
        after = messages[0].createdAt
        writeEvent('messages', { ok: true, messages })
      } else {
        writeEvent('ping', { t: Date.now() })
      }
      await sleep(POLL_MS)
    }
    writeEvent('bye', { ok: true, after })
  } catch (err) {
    writeEvent('error', {
      ok: false,
      error: err instanceof Error ? err.message : String(err),
    })
  } finally {
    res.end()
  }
}
