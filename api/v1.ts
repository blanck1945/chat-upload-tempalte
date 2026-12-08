import type { VercelRequest, VercelResponse } from '@vercel/node'
import { normalizeAttachments } from '../lib/attachments.js'
import {
  idempotencyMessageId,
  requireAgent,
  requireAgentAuth,
} from '../lib/agents.js'
import { applyCors } from '../lib/cors.js'
import { requireUser } from '../lib/auth.js'
import {
  agentRoomId,
  countAgentWritesLastMinute,
  getChatMessageById,
  insertChatMessage,
  listChatMessages,
  listChatMessagesSince,
  MAX_AUTHOR_LEN,
  MAX_BODY_LEN,
} from '../lib/turso.js'
import { GLOBAL_AGENT_WRITES_PER_MIN as GLOBAL_CAP } from '../lib/agents.js'
import {
  claimWidgetThread,
  getPublicLandingBySlug,
  listClaimedWidgetThreads,
  listWidgetMessages,
  publicWidgetMessage,
  renderPublicLandingHtml,
  requireWidgetSite,
  sanitizeCtaUrl,
} from '../lib/widget.js'
import { postVisitorWidgetMessage } from '../lib/widget-hosted.js'

const WIDGET_THREAD_ID_RE = /^[0-9a-f-]{36}$/i

function applyMachineCors(
  req: VercelRequest,
  res: VercelResponse,
  methods: string,
): void {
  applyCors(req, res, methods)
  res.setHeader(
    'Access-Control-Allow-Headers',
    'Authorization, Content-Type, Idempotency-Key',
  )
}

function pathSegments(req: VercelRequest): string[] {
  const raw = req.query.path
  if (Array.isArray(raw)) return raw.map(String)
  if (typeof raw === 'string' && raw.length) return raw.split('/').filter(Boolean)
  return []
}

function publicMessage(m: Awaited<ReturnType<typeof getChatMessageById>>) {
  if (!m) return null
  return {
    id: m.id,
    author: m.author,
    authorType: m.authorType,
    authorId: m.authorId,
    body: m.body,
    attachments: m.attachments,
    replyToId: m.replyToId,
    createdAt: m.createdAt,
  }
}

export default async function handler(
  req: VercelRequest,
  res: VercelResponse,
): Promise<void> {
  applyMachineCors(req, res, 'GET, POST, OPTIONS')

  const segs = pathSegments(req)
  const resource = segs[0] ?? ''

  if (req.method === 'OPTIONS' && resource !== 'widget') {
    res.status(204).end()
    return
  }

  try {
    if (resource === 'widget') {
      const widgetSub = segs[1] ?? ''

      if (req.method === 'OPTIONS') {
        // Preflight has no Authorization; reflect Origin so embeds work.
        // Real GET/POST still enforce site-key + origin allowlist.
        const origin =
          typeof req.headers.origin === 'string' ? req.headers.origin : ''
        res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS')
        res.setHeader(
          'Access-Control-Allow-Headers',
          'Authorization, Content-Type, X-Bridge-Site-Key',
        )
        res.setHeader('Access-Control-Max-Age', '86400')
        if (origin) {
          res.setHeader('Access-Control-Allow-Origin', origin)
          res.setHeader('Vary', 'Origin')
        } else {
          res.setHeader('Access-Control-Allow-Origin', '*')
        }
        res.status(204).end()
        return
      }

      if (widgetSub === 'me' && req.method === 'GET') {
        const auth = await requireWidgetSite(req, res, 'widget_read')
        if (!auth) return
        // Preserve empty ctaUrl (no CTA); do not force DEFAULT when site has "".
        const ctaUrl =
          auth.site.ctaUrl === ''
            ? ''
            : sanitizeCtaUrl(auth.site.ctaUrl)
        res.status(200).json({
          ok: true,
          siteName: auth.site.name,
          agentName: auth.agent.name,
          ctaUrl,
          ctaLabel: auth.site.ctaLabel,
        })
        return
      }

      // Pretty share page for IG / WhatsApp — HTML with OG tags. No auth.
      if (widgetSub === 'landing' && req.method === 'GET') {
        const slug =
          typeof req.query.slug === 'string' ? req.query.slug : segs[2]
        const landing = await getPublicLandingBySlug(slug)
        if (!landing) {
          res.status(404).setHeader('Content-Type', 'text/html; charset=utf-8')
          res.end(
            '<!DOCTYPE html><html lang="es"><meta charset="utf-8"><title>No encontrado</title><body style="font-family:system-ui;background:#0b1416;color:#ccc;padding:2rem">Este link no existe o el chat público está desactivado.</body></html>',
          )
          return
        }
        res.status(200)
        res.setHeader('Content-Type', 'text/html; charset=utf-8')
        res.setHeader('Cache-Control', 'public, max-age=60')
        res.end(renderPublicLandingHtml(landing))
        return
      }

      // Bridge account claims the visitor's current thread so it survives a
      // lost hash/localStorage. Dual auth: Bearer site key identifies the
      // site/thread; the session cookie identifies *which* Bridge account is
      // claiming (the visitor, not the agent owner — same origin only).
      if (widgetSub === 'claim' && req.method === 'POST') {
        const auth = await requireWidgetSite(req, res, 'widget_write')
        if (!auth) return
        const user = await requireUser(req, res)
        if (!user) return
        const payload = (req.body ?? {}) as { threadId?: string }
        const threadId = String(payload.threadId ?? '').trim()
        if (!threadId || !WIDGET_THREAD_ID_RE.test(threadId)) {
          res.status(400).json({ ok: false, error: 'threadId inválido' })
          return
        }
        const claimed = await claimWidgetThread(auth.site.id, threadId, user.id)
        if (!claimed) {
          res
            .status(409)
            .json({ ok: false, error: 'Ya vinculado a otra cuenta Bridge' })
          return
        }
        res.status(200).json({ ok: true })
        return
      }

      // Bridge account's own claimed threads — cookie only (no site key: a
      // visitor may have claimed threads across several sites/agents).
      if (widgetSub === 'mine' && req.method === 'GET') {
        const user = await requireUser(req, res)
        if (!user) return
        const threads = await listClaimedWidgetThreads(user.id)
        res.status(200).json({ ok: true, threads })
        return
      }

      if (widgetSub === 'messages') {
        if (req.method === 'GET') {
          const auth = await requireWidgetSite(req, res, 'widget_read')
          if (!auth) return
          const thread =
            typeof req.query.thread === 'string' ? req.query.thread.trim() : ''
          if (!thread) {
            res.status(400).json({ ok: false, error: 'thread requerido' })
            return
          }
          const rawLimit = Number(req.query.limit)
          const limit = Number.isFinite(rawLimit) ? rawLimit : 30
          const { messages } = await listWidgetMessages(
            auth.site.id,
            thread,
            limit,
          )
          res.status(200).json({
            ok: true,
            messages: messages.map((m) => publicWidgetMessage(m)),
          })
          return
        }

        if (req.method === 'POST') {
          const auth = await requireWidgetSite(req, res, 'widget_write')
          if (!auth) return
          const payload = (req.body ?? {}) as {
            threadId?: string
            body?: string
          }
          const threadId = String(payload.threadId ?? '').trim()
          const body = String(payload.body ?? '').trim()
          if (!threadId || !/^[0-9a-f-]{36}$/i.test(threadId)) {
            res.status(400).json({ ok: false, error: 'threadId inválido' })
            return
          }
          if (!body) {
            res.status(400).json({ ok: false, error: 'Mensaje requerido' })
            return
          }
          if (body.length > MAX_BODY_LEN) {
            res.status(413).json({
              ok: false,
              error: `Mensaje demasiado largo (máx ${MAX_BODY_LEN}).`,
            })
            return
          }
          const message = await postVisitorWidgetMessage(auth, threadId, body)
          res.status(201).json({
            ok: true,
            message: publicWidgetMessage(message),
          })
          return
        }
      }

      res.status(404).json({ ok: false, error: 'No encontrado' })
      return
    }

    if (resource === 'me' && req.method === 'GET') {
      const auth = await requireAgentAuth(req, res)
      if (!auth) return
      res.status(200).json({
        ok: true,
        agent: {
          id: auth.agent.id,
          name: auth.agent.name,
          description: auth.agent.description,
          scopes: auth.scopes,
        },
      })
      return
    }

    if (resource === 'messages') {
      const subId = segs[1]

      if (subId && req.method === 'GET') {
        const auth = await requireAgent(req, res, 'messages:read')
        if (!auth) return
        const message = await getChatMessageById(subId)
        if (!message) {
          res.status(404).json({ ok: false, error: 'No encontrado' })
          return
        }
        res.status(200).json({ ok: true, message: publicMessage(message) })
        return
      }

      if (!subId && req.method === 'GET') {
        const auth = await requireAgent(req, res, 'messages:read')
        if (!auth) return
        const roomId = agentRoomId(auth.agent.id)

        const rawLimit = Number(req.query.limit)
        const limit = Number.isFinite(rawLimit) ? rawLimit : 20
        const before =
          typeof req.query.before === 'string' ? req.query.before : undefined
        const after =
          typeof req.query.after === 'string' ? req.query.after : undefined

        if (before && after) {
          res.status(400).json({
            ok: false,
            error: 'Usá sólo before o after',
          })
          return
        }

        if (after) {
          const { messages, hasMore } = await listChatMessagesSince(
            after,
            limit,
            roomId,
          )
          res.status(200).json({
            ok: true,
            messages: messages.map((m) => publicMessage(m)!),
            hasMore,
          })
          return
        }

        const { messages, hasMore } = await listChatMessages({
          limit,
          before,
          roomId,
        })
        res.status(200).json({
          ok: true,
          messages: messages.map((m) => publicMessage(m)!),
          hasMore,
        })
        return
      }

      if (!subId && req.method === 'POST') {
        const auth = await requireAgent(req, res, 'messages:write')
        if (!auth) return

        const globalWrites = await countAgentWritesLastMinute()
        if (globalWrites >= GLOBAL_CAP) {
          res.setHeader('Retry-After', '60')
          res.status(429).json({ ok: false, error: 'Rate limit' })
          return
        }

        const payload = (req.body ?? {}) as {
          body?: string
          attachments?: unknown
          replyToId?: string
        }
        const body = String(payload.body ?? '').trim()
        const attachments = normalizeAttachments(payload.attachments)
        const replyToId =
          typeof payload.replyToId === 'string' && payload.replyToId.trim()
            ? payload.replyToId.trim()
            : null

        if (!body && attachments.length === 0) {
          res.status(400).json({ ok: false, error: 'Mensaje requerido' })
          return
        }
        if (body.length > MAX_BODY_LEN) {
          res.status(413).json({
            ok: false,
            error: `Mensaje demasiado largo (máx ${MAX_BODY_LEN}).`,
          })
          return
        }

        if (replyToId) {
          const parent = await getChatMessageById(replyToId)
          if (!parent) {
            res.status(400).json({ ok: false, error: 'replyToId inválido' })
            return
          }
        }

        const author = auth.agent.name.slice(0, MAX_AUTHOR_LEN)
        const idemKey =
          typeof req.headers['idempotency-key'] === 'string'
            ? req.headers['idempotency-key'].trim()
            : ''

        const message = await insertChatMessage({
          author,
          body,
          attachments,
          authorType: 'agent',
          authorId: auth.agent.id,
          replyToId,
          roomId: agentRoomId(auth.agent.id),
          id: idemKey
            ? idempotencyMessageId(auth.agent.id, idemKey)
            : undefined,
        })

        res.status(201).json({ ok: true, message: publicMessage(message) })
        return
      }
    }

    res.status(404).json({ ok: false, error: 'No encontrado' })
  } catch {
    res.status(500).json({ ok: false, error: 'Error interno' })
  }
}