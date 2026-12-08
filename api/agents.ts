import type { VercelRequest, VercelResponse } from '@vercel/node'
import { requireUser } from '../lib/auth.js'
import { applyCors } from '../lib/cors.js'
import { processKnowledgeFollowup } from '../lib/agent-hosted.js'
import {
  createAgent,
  createAgentKey,
  deleteAgent,
  getAgentForOwner,
  hostedReady,
  listAgentKeys,
  listAgentsByOwner,
  publicAgentShape,
  revokeAgentKey,
  updateAgent,
  type FollowupPolicy,
  type ReplyPolicy,
} from '../lib/agents.js'
import { MAX_BODY_LEN } from '../lib/turso.js'
import {
  createWidgetSite,
  insertOwnerWidgetReply,
  listWidgetMessagesForOwner,
  listWidgetSitesForAgent,
  listWidgetThreadsForSite,
  publicWidgetMessage,
  publicWidgetSiteShape,
  revokeWidgetSite,
} from '../lib/widget.js'

const THREAD_ID_RE = /^[0-9a-f-]{36}$/i

const VALID_POLICY = new Set<ReplyPolicy>([
  'off',
  'always',
  'keywords',
  'mention',
])

const VALID_FOLLOWUP = new Set<FollowupPolicy>(['off', 'ask_me', 'auto'])
const VALID_MODE = new Set(['external', 'hosted'])

export default async function handler(
  req: VercelRequest,
  res: VercelResponse,
): Promise<void> {
  applyCors(req, res, 'GET, POST, PATCH, DELETE, OPTIONS')

  if (req.method === 'OPTIONS') {
    res.status(204).end()
    return
  }

  const user = await requireUser(req, res)
  if (!user) return

  const agentId = typeof req.query.id === 'string' ? req.query.id.trim() : ''
  const action =
    typeof req.query.action === 'string' ? req.query.action.trim() : ''

  try {
    if (req.method === 'GET' && !agentId) {
      const agents = await listAgentsByOwner(user.id)
      res.status(200).json({
        ok: true,
        hostedReady: hostedReady(),
        agents: agents.map(publicAgentShape),
      })
      return
    }

    if (req.method === 'POST' && !agentId) {
      const body = (req.body ?? {}) as {
        name?: string
        description?: string
        mode?: string
        replyPolicy?: string
        knowledge?: string
        systemPrompt?: string
        enabled?: boolean
      }
      const name = String(body.name ?? '').trim()
      if (!name) {
        res.status(400).json({ ok: false, error: 'Nombre requerido' })
        return
      }
      if (body.mode !== undefined && !VALID_MODE.has(body.mode)) {
        res.status(400).json({ ok: false, error: 'mode inválido' })
        return
      }
      if (
        body.replyPolicy !== undefined &&
        !VALID_POLICY.has(body.replyPolicy as ReplyPolicy)
      ) {
        res.status(400).json({ ok: false, error: 'replyPolicy inválida' })
        return
      }
      try {
        const agent = await createAgent({
          ownerUserId: user.id,
          name,
          description: body.description,
          mode:
            body.mode === 'hosted' || body.mode === 'external'
              ? body.mode
              : undefined,
          replyPolicy: body.replyPolicy as ReplyPolicy | undefined,
          knowledge: body.knowledge,
          systemPrompt: body.systemPrompt,
          enabled: body.enabled,
        })
        res.status(201).json({ ok: true, agent: publicAgentShape(agent) })
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err)
        res.status(400).json({ ok: false, error: msg })
      }
      return
    }

    if (agentId && action === 'widget-sites') {
      if (req.method === 'GET') {
        const sites = await listWidgetSitesForAgent(agentId, user.id)
        if (!sites) {
          res.status(404).json({ ok: false, error: 'No encontrado' })
          return
        }
        res.status(200).json({
          ok: true,
          sites: sites.map(publicWidgetSiteShape),
        })
        return
      }
      if (req.method === 'POST') {
        const agent = await getAgentForOwner(agentId, user.id)
        if (!agent) {
          res.status(404).json({ ok: false, error: 'No encontrado' })
          return
        }
        const body = (req.body ?? {}) as {
          name?: string
          allowedOrigins?: string[] | string
          ctaUrl?: string
          ctaLabel?: string
        }
        let origins: string[] = []
        if (Array.isArray(body.allowedOrigins)) {
          origins = body.allowedOrigins
        } else if (typeof body.allowedOrigins === 'string') {
          origins = body.allowedOrigins
            .split(',')
            .map((s) => s.trim())
            .filter(Boolean)
        }
        const created = await createWidgetSite({
          agentId,
          ownerUserId: user.id,
          name: String(body.name ?? `${agent.name} widget`),
          allowedOrigins: origins,
          ctaUrl: body.ctaUrl,
          ctaLabel: body.ctaLabel,
        })
        if (!created) {
          res.status(404).json({ ok: false, error: 'No encontrado' })
          return
        }
        res.status(201).json({
          ok: true,
          site: publicWidgetSiteShape(created.site),
          siteKey: created.siteKey,
        })
        return
      }
      if (req.method === 'DELETE') {
        const siteId =
          typeof req.query.siteId === 'string' ? req.query.siteId.trim() : ''
        if (!siteId) {
          res.status(400).json({ ok: false, error: 'siteId requerido' })
          return
        }
        const ok = await revokeWidgetSite(siteId, agentId, user.id)
        if (!ok) {
          res.status(404).json({ ok: false, error: 'No encontrado' })
          return
        }
        res.status(200).json({ ok: true })
        return
      }
    }

    if (agentId && action === 'widget-threads' && req.method === 'GET') {
      const siteId =
        typeof req.query.siteId === 'string' ? req.query.siteId.trim() : ''
      if (!siteId) {
        res.status(400).json({ ok: false, error: 'siteId requerido' })
        return
      }
      const threads = await listWidgetThreadsForSite(siteId, agentId, user.id)
      if (!threads) {
        res.status(404).json({ ok: false, error: 'No encontrado' })
        return
      }
      res.status(200).json({ ok: true, threads })
      return
    }

    if (agentId && action === 'widget-thread-messages') {
      const siteId =
        typeof req.query.siteId === 'string' ? req.query.siteId.trim() : ''
      if (!siteId) {
        res.status(400).json({ ok: false, error: 'siteId requerido' })
        return
      }

      if (req.method === 'GET') {
        const thread =
          typeof req.query.thread === 'string' ? req.query.thread.trim() : ''
        if (!thread) {
          res.status(400).json({ ok: false, error: 'thread requerido' })
          return
        }
        const rawLimit = Number(req.query.limit)
        const limit = Number.isFinite(rawLimit) ? rawLimit : 50
        const result = await listWidgetMessagesForOwner(
          siteId,
          agentId,
          user.id,
          thread,
          limit,
        )
        if (!result) {
          res.status(404).json({ ok: false, error: 'No encontrado' })
          return
        }
        res.status(200).json({
          ok: true,
          messages: result.messages.map((m) => publicWidgetMessage(m)),
        })
        return
      }

      if (req.method === 'POST') {
        const agent = await getAgentForOwner(agentId, user.id)
        if (!agent) {
          res.status(404).json({ ok: false, error: 'No encontrado' })
          return
        }
        const body = (req.body ?? {}) as { threadId?: string; body?: string }
        const threadId = String(body.threadId ?? '').trim()
        const text = String(body.body ?? '').trim()
        if (!threadId || !THREAD_ID_RE.test(threadId)) {
          res.status(400).json({ ok: false, error: 'threadId inválido' })
          return
        }
        if (!text) {
          res.status(400).json({ ok: false, error: 'Mensaje requerido' })
          return
        }
        if (text.length > MAX_BODY_LEN) {
          res.status(413).json({
            ok: false,
            error: `Mensaje demasiado largo (máx ${MAX_BODY_LEN}).`,
          })
          return
        }
        const message = await insertOwnerWidgetReply({
          siteId,
          agentId,
          ownerUserId: user.id,
          threadId,
          agent,
          body: text,
        })
        if (!message) {
          res.status(404).json({ ok: false, error: 'No encontrado' })
          return
        }
        res.status(201).json({
          ok: true,
          message: publicWidgetMessage(message),
        })
        return
      }
    }

    if (agentId && action === 'keys') {
      if (req.method === 'GET') {
        const keys = await listAgentKeys(agentId, user.id)
        if (!keys) {
          res.status(404).json({ ok: false, error: 'No encontrado' })
          return
        }
        res.status(200).json({ ok: true, keys })
        return
      }
      if (req.method === 'POST') {
        const body = (req.body ?? {}) as { label?: string; scopes?: string[] }
        const created = await createAgentKey(agentId, user.id, body)
        if (!created) {
          res.status(404).json({ ok: false, error: 'No encontrado' })
          return
        }
        res.status(201).json({
          ok: true,
          keyId: created.keyId,
          key: created.key,
        })
        return
      }
      if (req.method === 'DELETE') {
        const keyId =
          typeof req.query.keyId === 'string' ? req.query.keyId.trim() : ''
        if (!keyId) {
          res.status(400).json({ ok: false, error: 'keyId requerido' })
          return
        }
        const ok = await revokeAgentKey(agentId, user.id, keyId)
        if (!ok) {
          res.status(404).json({ ok: false, error: 'No encontrado' })
          return
        }
        res.status(200).json({ ok: true })
        return
      }
    }

    if (agentId && req.method === 'PATCH') {
      const body = (req.body ?? {}) as {
        name?: string
        description?: string
        enabled?: boolean
        replyPolicy?: string
        replyKeywords?: string[]
        webhookUrl?: string | null
        clearWebhook?: boolean
        mode?: string
        knowledge?: string
        systemPrompt?: string
        followupPolicy?: string
      }
      let replyPolicy: ReplyPolicy | undefined
      if (body.replyPolicy !== undefined) {
        const p = body.replyPolicy as ReplyPolicy
        if (!VALID_POLICY.has(p)) {
          res.status(400).json({ ok: false, error: 'replyPolicy inválida' })
          return
        }
        replyPolicy = p
      }
      if (body.mode !== undefined && !VALID_MODE.has(body.mode)) {
        res.status(400).json({ ok: false, error: 'mode inválido' })
        return
      }
      if (
        body.followupPolicy !== undefined &&
        !VALID_FOLLOWUP.has(body.followupPolicy as FollowupPolicy)
      ) {
        res.status(400).json({ ok: false, error: 'followupPolicy inválida' })
        return
      }
      try {
        const {
          agent,
          webhookSecret,
          knowledgeChanged,
          prevKnowledge,
        } = await updateAgent(agentId, user.id, {
          name: body.name,
          description: body.description,
          enabled: body.enabled,
          replyPolicy,
          replyKeywords: body.replyKeywords,
          webhookUrl: body.webhookUrl,
          clearWebhook: body.clearWebhook,
          mode:
            body.mode === 'hosted' || body.mode === 'external'
              ? body.mode
              : undefined,
          knowledge: body.knowledge,
          systemPrompt: body.systemPrompt,
          followupPolicy:
            body.followupPolicy === 'off' ||
            body.followupPolicy === 'ask_me' ||
            body.followupPolicy === 'auto'
              ? body.followupPolicy
              : undefined,
        })

        if (knowledgeChanged) {
          const followWork = processKnowledgeFollowup(agent, prevKnowledge)
          try {
            const { waitUntil } = await import('@vercel/functions')
            waitUntil(followWork)
          } catch {
            void followWork
          }
        }

        res.status(200).json({
          ok: true,
          agent: publicAgentShape(agent),
          ...(webhookSecret ? { webhookSecret } : {}),
        })
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err)
        if (msg === 'NOT_FOUND') {
          res.status(404).json({ ok: false, error: 'No encontrado' })
          return
        }
        res.status(400).json({ ok: false, error: msg })
      }
      return
    }

    if (agentId && req.method === 'DELETE' && !action) {
      const ok = await deleteAgent(agentId, user.id)
      if (!ok) {
        res.status(404).json({ ok: false, error: 'No encontrado' })
        return
      }
      res.status(200).json({ ok: true })
      return
    }

    res.status(405).json({ ok: false, error: 'Método no permitido' })
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err)
    const status = message.includes('Turso no configurado') ? 503 : 500
    res.status(status).json({ ok: false, error: message })
  }
}