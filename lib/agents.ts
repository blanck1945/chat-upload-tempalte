import {
  createCipheriv,
  createDecipheriv,
  createHash,
  randomBytes,
  timingSafeEqual,
} from 'node:crypto'
import type { Client } from '@libsql/client/web'
import type { VercelRequest, VercelResponse } from '@vercel/node'
import { getTurso } from './turso.js'
import { parseReplyTone, type ReplyTone } from './reply-tones.js'

/** On-the-fly agents + bench suites need headroom (was 3 for early MVP). */
export const MAX_AGENTS_PER_USER = 20
export const RATE_READ_PER_MIN = 120
export const RATE_WRITE_PER_MIN = 20
export const RATE_HOSTED_PER_MIN = 8
export const GLOBAL_HOSTED_PER_MIN = 20
export const GLOBAL_AGENT_WRITES_PER_MIN = 60
export const MAX_KNOWLEDGE_LEN = 12_000
export const MAX_SYSTEM_PROMPT_LEN = 4_000
export const AGENT_NAME_PATTERN = /^[a-z0-9-]{2,32}$/

export type ReplyPolicy = 'off' | 'always' | 'keywords' | 'mention'
export type FollowupPolicy = 'off' | 'ask_me' | 'auto'
export type AgentMode = 'external' | 'hosted'

export type ChatAgent = {
  id: string
  ownerUserId: string
  name: string
  description: string
  enabled: boolean
  replyPolicy: ReplyPolicy
  replyKeywords: string[]
  webhookUrl: string | null
  webhookSecretStored: string | null
  mode: AgentMode
  model: string | null
  systemPrompt: string
  knowledge: string
  /** Owner-picked voice for hosted replies. */
  replyTone: ReplyTone
  followupPolicy: FollowupPolicy
  createdAt: string
  updatedAt: string
}

export type ChatAgentGap = {
  id: string
  agentId: string
  questionMessageId: string
  askerAuthor: string
  askerAuthorId: string | null
  questionBody: string
  gapTopic: string
  gapDetail: string
  status: 'open' | 'notified' | 'answered' | 'dismissed'
  createdAt: string
  resolvedAt: string | null
}

export type AgentKeyMeta = {
  id: string
  agentId: string
  scopes: string[]
  label: string
  createdAt: string
  lastUsedAt: string | null
  revokedAt: string | null
}

export type AuthenticatedAgent = {
  agent: ChatAgent
  scopes: string[]
  keyId: string
}

let agentsSchemaReady: Promise<void> | null = null

async function tryAlterAgentColumn(db: Client, sql: string): Promise<void> {
  try {
    await db.execute(sql)
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err)
    if (!/duplicate column|already exists/i.test(msg)) throw err
  }
}

function parseFollowupPolicy(raw: unknown): FollowupPolicy {
  const v = String(raw ?? 'off')
  if (v === 'ask_me' || v === 'auto') return v
  return 'off'
}

function parseAgentMode(raw: unknown): AgentMode {
  return String(raw ?? 'external') === 'hosted' ? 'hosted' : 'external'
}

function authSecretKey(): Buffer {
  const secret = process.env.CHAT_AUTH_SECRET?.trim()
  if (!secret || secret.length < 16) {
    throw new Error('CHAT_AUTH_SECRET no configurado')
  }
  return createHash('sha256').update(secret).digest()
}

export function encryptWebhookSecret(plain: string): string {
  const key = authSecretKey()
  const iv = randomBytes(12)
  const cipher = createCipheriv('aes-256-gcm', key, iv)
  const enc = Buffer.concat([cipher.update(plain, 'utf8'), cipher.final()])
  const tag = cipher.getAuthTag()
  return `enc$${iv.toString('base64url')}$${enc.toString('base64url')}$${tag.toString('base64url')}`
}

export function decryptWebhookSecret(stored: string | null): string | null {
  if (!stored?.startsWith('enc$')) return null
  const parts = stored.split('$')
  if (parts.length !== 4) return null
  try {
    const iv = Buffer.from(parts[1]!, 'base64url')
    const enc = Buffer.from(parts[2]!, 'base64url')
    const tag = Buffer.from(parts[3]!, 'base64url')
    const key = authSecretKey()
    const decipher = createDecipheriv('aes-256-gcm', key, iv)
    decipher.setAuthTag(tag)
    return Buffer.concat([decipher.update(enc), decipher.final()]).toString(
      'utf8',
    )
  } catch {
    return null
  }
}

function parseKeywords(raw: unknown): string[] {
  if (raw == null || raw === '') return []
  if (typeof raw === 'string') {
    const t = raw.trim()
    if (!t) return []
    if (t.startsWith('[')) {
      try {
        const parsed = JSON.parse(t) as unknown
        if (Array.isArray(parsed)) {
          return parsed
            .map((x) => String(x).trim())
            .filter(Boolean)
            .slice(0, 32)
        }
      } catch {
        /* fall through CSV */
      }
    }
    return t
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean)
      .slice(0, 32)
  }
  return []
}

function keywordsToStorage(keywords: string[]): string {
  return keywords
    .map((k) => k.trim())
    .filter(Boolean)
    .slice(0, 32)
    .join(',')
}

function mapAgentRow(row: Record<string, unknown>): ChatAgent {
  const policy = String(row.reply_policy || 'off') as ReplyPolicy
  const validPolicy: ReplyPolicy =
    policy === 'always' ||
    policy === 'keywords' ||
    policy === 'mention' ||
    policy === 'off'
      ? policy
      : 'off'
  return {
    id: String(row.id),
    ownerUserId: String(row.owner_user_id),
    name: String(row.name),
    description: String(row.description ?? ''),
    enabled: Number(row.enabled) !== 0,
    replyPolicy: validPolicy,
    replyKeywords: parseKeywords(row.reply_keywords),
    webhookUrl: row.webhook_url == null ? null : String(row.webhook_url),
    webhookSecretStored:
      row.webhook_secret_hash == null ? null : String(row.webhook_secret_hash),
    mode: parseAgentMode(row.mode),
    model: row.model == null ? null : String(row.model),
    systemPrompt: String(row.system_prompt ?? ''),
    knowledge: String(row.knowledge ?? ''),
    replyTone: parseReplyTone(row.reply_tone),
    followupPolicy: parseFollowupPolicy(row.followup_policy),
    createdAt: String(row.created_at),
    updatedAt: String(row.updated_at),
  }
}

export async function ensureAgentsSchema(
  db: Client = getTurso(),
): Promise<void> {
  if (!agentsSchemaReady) {
    agentsSchemaReady = (async () => {
      await db.execute(`
        CREATE TABLE IF NOT EXISTS chat_agents (
          id TEXT PRIMARY KEY,
          owner_user_id TEXT NOT NULL,
          name TEXT NOT NULL UNIQUE,
          description TEXT NOT NULL DEFAULT '',
          enabled INTEGER NOT NULL DEFAULT 1,
          reply_policy TEXT NOT NULL DEFAULT 'off',
          reply_keywords TEXT NOT NULL DEFAULT '',
          webhook_url TEXT,
          webhook_secret_hash TEXT,
          mode TEXT NOT NULL DEFAULT 'external',
          model TEXT,
          system_prompt TEXT NOT NULL DEFAULT '',
          created_at TEXT NOT NULL,
          updated_at TEXT NOT NULL
        )
      `)
      await db.execute(`
        CREATE INDEX IF NOT EXISTS idx_chat_agents_owner
        ON chat_agents (owner_user_id)
      `)
      await db.execute(`
        CREATE TABLE IF NOT EXISTS chat_agent_keys (
          id TEXT PRIMARY KEY,
          agent_id TEXT NOT NULL,
          secret_hash TEXT NOT NULL,
          scopes TEXT NOT NULL,
          label TEXT NOT NULL DEFAULT '',
          created_at TEXT NOT NULL,
          last_used_at TEXT,
          revoked_at TEXT
        )
      `)
      await db.execute(`
        CREATE INDEX IF NOT EXISTS idx_chat_agent_keys_agent
        ON chat_agent_keys (agent_id)
      `)
      await db.execute(`
        CREATE TABLE IF NOT EXISTS chat_agent_rate (
          agent_id TEXT NOT NULL,
          bucket TEXT NOT NULL,
          window_start TEXT NOT NULL,
          count INTEGER NOT NULL,
          PRIMARY KEY (agent_id, bucket, window_start)
        )
      `)
      await tryAlterAgentColumn(
        db,
        `ALTER TABLE chat_agents ADD COLUMN knowledge TEXT NOT NULL DEFAULT ''`,
      )
      await tryAlterAgentColumn(
        db,
        `ALTER TABLE chat_agents ADD COLUMN followup_policy TEXT NOT NULL DEFAULT 'off'`,
      )
      await tryAlterAgentColumn(
        db,
        `ALTER TABLE chat_agents ADD COLUMN reply_tone TEXT NOT NULL DEFAULT 'natural'`,
      )
      await db.execute(`
        CREATE TABLE IF NOT EXISTS chat_agent_gaps (
          id TEXT PRIMARY KEY,
          agent_id TEXT NOT NULL,
          question_message_id TEXT NOT NULL,
          asker_author TEXT NOT NULL,
          asker_author_id TEXT,
          question_body TEXT NOT NULL,
          gap_topic TEXT NOT NULL,
          gap_detail TEXT NOT NULL DEFAULT '',
          status TEXT NOT NULL DEFAULT 'open',
          created_at TEXT NOT NULL,
          resolved_at TEXT
        )
      `)
      await db.execute(`
        CREATE INDEX IF NOT EXISTS idx_chat_agent_gaps_agent_status
        ON chat_agent_gaps (agent_id, status)
      `)
      await db.execute(`
        CREATE TABLE IF NOT EXISTS chat_widget_sites (
          id TEXT PRIMARY KEY,
          agent_id TEXT NOT NULL,
          owner_user_id TEXT NOT NULL,
          name TEXT NOT NULL,
          secret_hash TEXT NOT NULL,
          allowed_origins TEXT NOT NULL DEFAULT '',
          cta_url TEXT NOT NULL,
          cta_label TEXT NOT NULL DEFAULT 'Abrir en Bridge',
          created_at TEXT NOT NULL,
          revoked_at TEXT
        )
      `)
      await db.execute(`
        CREATE INDEX IF NOT EXISTS idx_chat_widget_sites_agent
        ON chat_widget_sites (agent_id)
      `)
      await tryAlterAgentColumn(
        db,
        `ALTER TABLE chat_widget_sites ADD COLUMN public_slug TEXT`,
      )
      await tryAlterAgentColumn(
        db,
        `ALTER TABLE chat_widget_sites ADD COLUMN public_site_key TEXT`,
      )
      // Vanity slug is optional and scoped per owner (multi-tenant). Canonical
      // share URL is always /p/{siteId}. Global unique slug blocked product use.
      await db.execute(
        `DROP INDEX IF EXISTS idx_chat_widget_sites_public_slug`,
      )
      await db.execute(`
        CREATE UNIQUE INDEX IF NOT EXISTS idx_chat_widget_sites_owner_public_slug
        ON chat_widget_sites (owner_user_id, public_slug)
      `)
      await db.execute(`
        CREATE TABLE IF NOT EXISTS chat_widget_messages (
          id TEXT PRIMARY KEY,
          site_id TEXT NOT NULL,
          thread_id TEXT NOT NULL,
          author_type TEXT NOT NULL,
          author TEXT NOT NULL,
          body TEXT NOT NULL,
          reply_to_id TEXT,
          created_at TEXT NOT NULL
        )
      `)
      await db.execute(`
        CREATE INDEX IF NOT EXISTS idx_chat_widget_messages_thread
        ON chat_widget_messages (site_id, thread_id, created_at DESC)
      `)
      await db.execute(`
        CREATE TABLE IF NOT EXISTS chat_widget_threads (
          site_id TEXT NOT NULL,
          thread_id TEXT NOT NULL,
          claimed_user_id TEXT,
          created_at TEXT NOT NULL,
          last_at TEXT NOT NULL,
          PRIMARY KEY (site_id, thread_id)
        )
      `)
      await db.execute(`
        CREATE INDEX IF NOT EXISTS idx_chat_widget_threads_claimed
        ON chat_widget_threads (claimed_user_id, last_at DESC)
      `)
    })().catch((err) => {
      agentsSchemaReady = null
      throw err
    })
  }
  await agentsSchemaReady
}

export function publicAgentShape(agent: ChatAgent) {
  return {
    id: agent.id,
    name: agent.name,
    description: agent.description,
    enabled: agent.enabled,
    replyPolicy: agent.replyPolicy,
    replyKeywords: agent.replyKeywords,
    webhookUrl: agent.webhookUrl,
    hasWebhookSecret: Boolean(agent.webhookSecretStored),
    mode: agent.mode,
    model: agent.model,
    systemPrompt: agent.systemPrompt,
    knowledge: agent.knowledge,
    replyTone: agent.replyTone,
    followupPolicy: agent.followupPolicy,
    createdAt: agent.createdAt,
    updatedAt: agent.updatedAt,
  }
}

export function hostedReady(): boolean {
  return Boolean(process.env.ZAI_API_KEY?.trim())
}

export async function countAgentsByOwner(ownerUserId: string): Promise<number> {
  const db = getTurso()
  await ensureAgentsSchema(db)
  const r = await db.execute({
    sql: `SELECT COUNT(*) AS c FROM chat_agents WHERE owner_user_id = ?`,
    args: [ownerUserId],
  })
  return Number((r.rows[0] as Record<string, unknown>)?.c ?? 0)
}

export async function listAgentsByOwner(
  ownerUserId: string,
): Promise<ChatAgent[]> {
  const db = getTurso()
  await ensureAgentsSchema(db)
  const r = await db.execute({
    sql: `SELECT * FROM chat_agents WHERE owner_user_id = ? ORDER BY created_at ASC`,
    args: [ownerUserId],
  })
  return (r.rows as Array<Record<string, unknown>>).map(mapAgentRow)
}

export async function listWebhookCandidates(): Promise<ChatAgent[]> {
  const db = getTurso()
  await ensureAgentsSchema(db)
  const r = await db.execute({
    sql: `
      SELECT * FROM chat_agents
      WHERE enabled = 1
        AND reply_policy != 'off'
        AND (mode IS NULL OR mode = '' OR mode = 'external')
        AND webhook_url IS NOT NULL
        AND webhook_url != ''
        AND webhook_secret_hash IS NOT NULL
    `,
  })
  return (r.rows as Array<Record<string, unknown>>).map(mapAgentRow)
}

export async function listHostedCandidates(): Promise<ChatAgent[]> {
  const db = getTurso()
  await ensureAgentsSchema(db)
  const r = await db.execute({
    sql: `
      SELECT * FROM chat_agents
      WHERE enabled = 1
        AND reply_policy != 'off'
        AND mode = 'hosted'
    `,
  })
  return (r.rows as Array<Record<string, unknown>>).map(mapAgentRow)
}

function mapGapRow(row: Record<string, unknown>): ChatAgentGap {
  const status = String(row.status ?? 'open')
  const validStatus =
    status === 'notified' ||
    status === 'answered' ||
    status === 'dismissed' ||
    status === 'open'
      ? status
      : 'open'
  return {
    id: String(row.id),
    agentId: String(row.agent_id),
    questionMessageId: String(row.question_message_id),
    askerAuthor: String(row.asker_author),
    askerAuthorId:
      row.asker_author_id == null ? null : String(row.asker_author_id),
    questionBody: String(row.question_body),
    gapTopic: String(row.gap_topic),
    gapDetail: String(row.gap_detail ?? ''),
    status: validStatus,
    createdAt: String(row.created_at),
    resolvedAt: row.resolved_at == null ? null : String(row.resolved_at),
  }
}

export async function insertAgentGap(gap: {
  agentId: string
  questionMessageId: string
  askerAuthor: string
  askerAuthorId: string | null
  questionBody: string
  gapTopic: string
  gapDetail: string
}): Promise<ChatAgentGap> {
  const db = getTurso()
  await ensureAgentsSchema(db)
  const id = crypto.randomUUID()
  const now = new Date().toISOString()
  await db.execute({
    sql: `
      INSERT INTO chat_agent_gaps (
        id, agent_id, question_message_id, asker_author, asker_author_id,
        question_body, gap_topic, gap_detail, status, created_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'open', ?)
    `,
    args: [
      id,
      gap.agentId,
      gap.questionMessageId,
      gap.askerAuthor,
      gap.askerAuthorId,
      gap.questionBody.slice(0, 1000),
      gap.gapTopic.slice(0, 200),
      gap.gapDetail.slice(0, 1000),
      now,
    ],
  })
  return {
    id,
    agentId: gap.agentId,
    questionMessageId: gap.questionMessageId,
    askerAuthor: gap.askerAuthor,
    askerAuthorId: gap.askerAuthorId,
    questionBody: gap.questionBody.slice(0, 1000),
    gapTopic: gap.gapTopic.slice(0, 200),
    gapDetail: gap.gapDetail.slice(0, 1000),
    status: 'open',
    createdAt: now,
    resolvedAt: null,
  }
}

export async function listOpenGapsForAgent(
  agentId: string,
  limit = 10,
): Promise<ChatAgentGap[]> {
  const db = getTurso()
  await ensureAgentsSchema(db)
  const r = await db.execute({
    sql: `
      SELECT * FROM chat_agent_gaps
      WHERE agent_id = ? AND status = 'open'
      ORDER BY created_at ASC
      LIMIT ?
    `,
    args: [agentId, limit],
  })
  return (r.rows as Array<Record<string, unknown>>).map(mapGapRow)
}

export async function updateGapStatus(
  gapId: string,
  status: ChatAgentGap['status'],
): Promise<void> {
  const db = getTurso()
  await ensureAgentsSchema(db)
  const resolvedAt =
    status === 'answered' || status === 'dismissed'
      ? new Date().toISOString()
      : null
  await db.execute({
    sql: `UPDATE chat_agent_gaps SET status = ?, resolved_at = ? WHERE id = ?`,
    args: [status, resolvedAt, gapId],
  })
}

export async function markGapsNotified(gapIds: string[]): Promise<void> {
  if (!gapIds.length) return
  const db = getTurso()
  await ensureAgentsSchema(db)
  for (const id of gapIds) {
    await db.execute({
      sql: `UPDATE chat_agent_gaps SET status = 'notified' WHERE id = ? AND status = 'open'`,
      args: [id],
    })
  }
}

export async function getAgentForOwner(
  id: string,
  ownerUserId: string,
): Promise<ChatAgent | null> {
  const db = getTurso()
  await ensureAgentsSchema(db)
  const r = await db.execute({
    sql: `SELECT * FROM chat_agents WHERE id = ? AND owner_user_id = ? LIMIT 1`,
    args: [id, ownerUserId],
  })
  const row = r.rows[0] as Record<string, unknown> | undefined
  return row ? mapAgentRow(row) : null
}

export async function getAgentById(id: string): Promise<ChatAgent | null> {
  const db = getTurso()
  await ensureAgentsSchema(db)
  const r = await db.execute({
    sql: `SELECT * FROM chat_agents WHERE id = ? LIMIT 1`,
    args: [id],
  })
  const row = r.rows[0] as Record<string, unknown> | undefined
  return row ? mapAgentRow(row) : null
}

export async function agentNameTaken(name: string): Promise<boolean> {
  const normalized = name.trim().toLowerCase()
  if (!normalized) return false
  const db = getTurso()
  await ensureAgentsSchema(db)
  const r = await db.execute({
    sql: `SELECT 1 AS n FROM chat_agents WHERE name = ? LIMIT 1`,
    args: [normalized],
  })
  return r.rows.length > 0
}

async function userAliasTaken(name: string): Promise<boolean> {
  // Dynamic import avoids circular dependency with lib/users.ts (agentNameTaken).
  const { findUserByUsername } = await import('./users.js')
  return Boolean(await findUserByUsername(name))
}

export async function createAgent(input: {
  ownerUserId: string
  name: string
  description?: string
  mode?: AgentMode
  replyPolicy?: ReplyPolicy
  knowledge?: string
  systemPrompt?: string
  replyTone?: ReplyTone
  enabled?: boolean
}): Promise<ChatAgent> {
  const db = getTurso()
  await ensureAgentsSchema(db)
  const name = input.name.trim().toLowerCase()
  if (!AGENT_NAME_PATTERN.test(name)) {
    throw new Error('Nombre de agente inválido (a-z, 0-9, guión, 2–32 chars).')
  }
  if (name.includes('@') || name.includes('.')) {
    throw new Error('El nombre no puede parecerse a un email.')
  }
  if (await userAliasTaken(name)) {
    throw new Error('Ese nombre ya lo usa un usuario (@alias).')
  }
  const count = await countAgentsByOwner(input.ownerUserId)
  if (count >= MAX_AGENTS_PER_USER) {
    throw new Error(`Máximo ${MAX_AGENTS_PER_USER} agentes por usuario.`)
  }
  const mode: AgentMode =
    input.mode === 'hosted' || input.mode === 'external'
      ? input.mode
      : 'external'
  const replyPolicy: ReplyPolicy =
    input.replyPolicy === 'off' ||
    input.replyPolicy === 'always' ||
    input.replyPolicy === 'keywords' ||
    input.replyPolicy === 'mention'
      ? input.replyPolicy
      : 'off'
  const enabled = input.enabled === false ? 0 : 1
  const knowledge = (input.knowledge ?? '').slice(0, 12_000)
  const systemPrompt = (input.systemPrompt ?? '').slice(0, 4_000)
  const replyTone = parseReplyTone(input.replyTone)
  const model = mode === 'hosted' ? 'glm-4.6' : null
  const id = crypto.randomUUID()
  const now = new Date().toISOString()
  await db.execute({
    sql: `
      INSERT INTO chat_agents (
        id, owner_user_id, name, description, enabled,
        reply_policy, reply_keywords, mode, model, system_prompt, knowledge,
        reply_tone, created_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, '', ?, ?, ?, ?, ?, ?, ?)
    `,
    args: [
      id,
      input.ownerUserId,
      name,
      (input.description ?? '').slice(0, 500),
      enabled,
      replyPolicy,
      mode,
      model,
      systemPrompt,
      knowledge,
      replyTone,
      now,
      now,
    ],
  })
  return (await getAgentById(id))!
}

export async function updateAgent(
  id: string,
  ownerUserId: string,
  patch: {
    name?: string
    description?: string
    enabled?: boolean
    replyPolicy?: ReplyPolicy
    replyKeywords?: string[]
    webhookUrl?: string | null
    clearWebhook?: boolean
    mode?: AgentMode
    knowledge?: string
    systemPrompt?: string
    replyTone?: ReplyTone
    followupPolicy?: FollowupPolicy
  },
): Promise<{
  agent: ChatAgent
  webhookSecret?: string
  knowledgeChanged: boolean
  prevKnowledge: string
}> {
  const existing = await getAgentForOwner(id, ownerUserId)
  if (!existing) throw new Error('NOT_FOUND')

  let webhookSecret: string | undefined
  let webhookUrl = existing.webhookUrl
  let webhookSecretStored = existing.webhookSecretStored

  if (patch.clearWebhook) {
    webhookUrl = null
    webhookSecretStored = null
  } else if (patch.webhookUrl !== undefined) {
    const url = patch.webhookUrl?.trim() || null
    if (url !== existing.webhookUrl) {
      webhookUrl = url
      if (url) {
        webhookSecret = randomBytes(32).toString('base64url')
        webhookSecretStored = encryptWebhookSecret(webhookSecret)
      } else {
        webhookSecretStored = null
      }
    }
  }

  let name = existing.name
  if (patch.name !== undefined) {
    name = patch.name.trim().toLowerCase()
    if (!AGENT_NAME_PATTERN.test(name)) {
      throw new Error('Nombre de agente inválido.')
    }
    if (name !== existing.name && (await userAliasTaken(name))) {
      throw new Error('Ese nombre ya lo usa un usuario (@alias).')
    }
  }

  const replyPolicy = patch.replyPolicy ?? existing.replyPolicy
  const replyKeywords =
    patch.replyKeywords !== undefined
      ? patch.replyKeywords
      : existing.replyKeywords

  let mode = patch.mode ?? existing.mode
  if (mode !== 'hosted' && mode !== 'external') mode = 'external'

  let model = existing.model
  if (patch.mode === 'hosted') {
    model = 'glm-4.6'
  }

  const knowledge =
    patch.knowledge !== undefined
      ? patch.knowledge.slice(0, MAX_KNOWLEDGE_LEN)
      : existing.knowledge
  const prevKnowledge = existing.knowledge.trim()
  const newKnowledgeTrim = knowledge.trim()
  const knowledgeChanged =
    patch.knowledge !== undefined && newKnowledgeTrim !== prevKnowledge

  const systemPrompt =
    patch.systemPrompt !== undefined
      ? patch.systemPrompt.slice(0, MAX_SYSTEM_PROMPT_LEN)
      : existing.systemPrompt

  const replyTone =
    patch.replyTone !== undefined
      ? parseReplyTone(patch.replyTone)
      : existing.replyTone

  let followupPolicy = patch.followupPolicy ?? existing.followupPolicy
  if (
    followupPolicy !== 'off' &&
    followupPolicy !== 'ask_me' &&
    followupPolicy !== 'auto'
  ) {
    followupPolicy = 'off'
  }

  const db = getTurso()
  await db.execute({
    sql: `
      UPDATE chat_agents SET
        name = ?,
        description = ?,
        enabled = ?,
        reply_policy = ?,
        reply_keywords = ?,
        webhook_url = ?,
        webhook_secret_hash = ?,
        mode = ?,
        model = ?,
        system_prompt = ?,
        knowledge = ?,
        reply_tone = ?,
        followup_policy = ?,
        updated_at = ?
      WHERE id = ? AND owner_user_id = ?
    `,
    args: [
      name,
      (patch.description ?? existing.description).slice(0, 500),
      patch.enabled === undefined ? (existing.enabled ? 1 : 0) : patch.enabled ? 1 : 0,
      replyPolicy,
      keywordsToStorage(replyKeywords),
      webhookUrl,
      webhookSecretStored,
      mode,
      model,
      systemPrompt,
      knowledge,
      replyTone,
      followupPolicy,
      new Date().toISOString(),
      id,
      ownerUserId,
    ],
  })

  const agent = (await getAgentForOwner(id, ownerUserId))!
  return { agent, webhookSecret, knowledgeChanged, prevKnowledge }
}

export async function deleteAgent(
  id: string,
  ownerUserId: string,
): Promise<boolean> {
  const existing = await getAgentForOwner(id, ownerUserId)
  if (!existing) return false
  const db = getTurso()
  await db.execute({
    sql: `UPDATE chat_agent_keys SET revoked_at = ? WHERE agent_id = ? AND revoked_at IS NULL`,
    args: [new Date().toISOString(), id],
  })
  await db.execute({
    sql: `DELETE FROM chat_agents WHERE id = ? AND owner_user_id = ?`,
    args: [id, ownerUserId],
  })
  return true
}

function hashKeySecret(secret: string): string {
  return createHash('sha256').update(secret).digest('hex')
}

function generateKeyParts(): { keyId: string; secret: string; plaintext: string } {
  const keyId = randomBytes(9).toString('base64url').slice(0, 12)
  const secret = randomBytes(32).toString('base64url')
  const plaintext = `canal_ak_${keyId}_${secret}`
  return { keyId, secret, plaintext }
}

export async function createAgentKey(
  agentId: string,
  ownerUserId: string,
  opts?: { label?: string; scopes?: string[] },
): Promise<{ keyId: string; key: string } | null> {
  const agent = await getAgentForOwner(agentId, ownerUserId)
  if (!agent) return null
  const scopes = (opts?.scopes?.length ? opts.scopes : ['messages:read', 'messages:write'])
    .map((s) => s.trim())
    .filter(Boolean)
    .join(',')
  const { keyId, secret, plaintext } = generateKeyParts()
  const db = getTurso()
  await ensureAgentsSchema(db)
  await db.execute({
    sql: `
      INSERT INTO chat_agent_keys (id, agent_id, secret_hash, scopes, label, created_at)
      VALUES (?, ?, ?, ?, ?, ?)
    `,
    args: [
      keyId,
      agentId,
      hashKeySecret(secret),
      scopes,
      (opts?.label ?? '').slice(0, 80),
      new Date().toISOString(),
    ],
  })
  return { keyId, key: plaintext }
}

export async function listAgentKeys(
  agentId: string,
  ownerUserId: string,
): Promise<AgentKeyMeta[] | null> {
  const agent = await getAgentForOwner(agentId, ownerUserId)
  if (!agent) return null
  const db = getTurso()
  const r = await db.execute({
    sql: `
      SELECT id, agent_id, scopes, label, created_at, last_used_at, revoked_at
      FROM chat_agent_keys WHERE agent_id = ? ORDER BY created_at DESC
    `,
    args: [agentId],
  })
  return (r.rows as Array<Record<string, unknown>>).map((row) => ({
    id: String(row.id),
    agentId: String(row.agent_id),
    scopes: String(row.scopes).split(',').filter(Boolean),
    label: String(row.label ?? ''),
    createdAt: String(row.created_at),
    lastUsedAt: row.last_used_at == null ? null : String(row.last_used_at),
    revokedAt: row.revoked_at == null ? null : String(row.revoked_at),
  }))
}

export async function revokeAgentKey(
  agentId: string,
  ownerUserId: string,
  keyId: string,
): Promise<boolean> {
  const agent = await getAgentForOwner(agentId, ownerUserId)
  if (!agent) return false
  const db = getTurso()
  const r = await db.execute({
    sql: `
      UPDATE chat_agent_keys SET revoked_at = ?
      WHERE id = ? AND agent_id = ? AND revoked_at IS NULL
    `,
    args: [new Date().toISOString(), keyId, agentId],
  })
  return r.rowsAffected > 0
}

const KEY_PARSE = /^canal_ak_([A-Za-z0-9_-]{12})_([A-Za-z0-9_-]{43})$/

export function parseAgentApiKey(header: string | undefined): {
  keyId: string
  secret: string
} | null {
  if (!header?.startsWith('Bearer ')) return null
  const token = header.slice(7).trim()
  const m = KEY_PARSE.exec(token)
  if (!m) return null
  return { keyId: m[1]!, secret: m[2]! }
}

export async function authenticateAgent(
  req: VercelRequest,
): Promise<AuthenticatedAgent | null> {
  const parsed = parseAgentApiKey(
    typeof req.headers.authorization === 'string'
      ? req.headers.authorization
      : undefined,
  )
  if (!parsed) return null

  const db = getTurso()
  await ensureAgentsSchema(db)
  const kr = await db.execute({
    sql: `
      SELECT k.id, k.agent_id, k.secret_hash, k.scopes, k.revoked_at, k.last_used_at
      FROM chat_agent_keys k
      INNER JOIN chat_agents a ON a.id = k.agent_id
      WHERE k.id = ? AND k.revoked_at IS NULL AND a.enabled = 1
      LIMIT 1
    `,
    args: [parsed.keyId],
  })
  const row = kr.rows[0] as Record<string, unknown> | undefined
  if (!row) return null

  const expected = Buffer.from(String(row.secret_hash), 'hex')
  const actual = Buffer.from(hashKeySecret(parsed.secret), 'hex')
  if (
    expected.length !== actual.length ||
    !timingSafeEqual(expected, actual)
  ) {
    return null
  }

  const agent = await getAgentById(String(row.agent_id))
  if (!agent) return null

  const lastUsed = row.last_used_at == null ? null : String(row.last_used_at)
  const now = Date.now()
  const lastMs = lastUsed ? new Date(lastUsed).getTime() : 0
  if (!lastUsed || now - lastMs > 60_000) {
    void db.execute({
      sql: `UPDATE chat_agent_keys SET last_used_at = ? WHERE id = ?`,
      args: [new Date().toISOString(), parsed.keyId],
    })
  }

  return {
    agent,
    scopes: String(row.scopes).split(',').filter(Boolean),
    keyId: parsed.keyId,
  }
}

function windowStartIso(): string {
  const d = new Date()
  d.setUTCSeconds(0, 0)
  return d.toISOString()
}

export const RATE_WIDGET_READ_PER_MIN = 60
export const RATE_WIDGET_WRITE_PER_MIN = 20

export async function checkRateLimit(
  agentId: string,
  bucket: 'read' | 'write' | 'hosted' | 'widget_read' | 'widget_write',
): Promise<{ ok: boolean; retryAfterSec?: number }> {
  let limit: number
  if (bucket === 'read') limit = RATE_READ_PER_MIN
  else if (bucket === 'widget_read') limit = RATE_WIDGET_READ_PER_MIN
  else if (bucket === 'widget_write') limit = RATE_WIDGET_WRITE_PER_MIN
  else if (bucket === 'hosted') {
    limit =
      agentId === '__global__' ? GLOBAL_HOSTED_PER_MIN : RATE_HOSTED_PER_MIN
  } else limit = RATE_WRITE_PER_MIN
  const db = getTurso()
  await ensureAgentsSchema(db)
  const ws = windowStartIso()

  const r = await db.execute({
    sql: `
      INSERT INTO chat_agent_rate (agent_id, bucket, window_start, count)
      VALUES (?, ?, ?, 1)
      ON CONFLICT(agent_id, bucket, window_start) DO UPDATE SET count = count + 1
      RETURNING count
    `,
    args: [agentId, bucket, ws],
  })
  const count = Number((r.rows[0] as Record<string, unknown>)?.count ?? 1)
  if (count > limit) {
    return { ok: false, retryAfterSec: 60 }
  }
  return { ok: true }
}

export async function requireAgent(
  req: VercelRequest,
  res: VercelResponse,
  scope: string,
): Promise<AuthenticatedAgent | null> {
  const auth = await authenticateAgent(req)
  if (!auth) {
    res.status(401).json({ ok: false, error: 'API key inválida' })
    return null
  }
  if (!auth.scopes.includes(scope)) {
    res.status(403).json({ ok: false, error: 'Scope insuficiente' })
    return null
  }
  const bucket = scope === 'messages:write' ? 'write' : 'read'
  const rl = await checkRateLimit(auth.agent.id, bucket)
  if (!rl.ok) {
    res.setHeader('Retry-After', String(rl.retryAfterSec ?? 60))
    res.status(429).json({ ok: false, error: 'Rate limit' })
    return null
  }
  return auth
}

/** Bearer válido sin exigir scope (p. ej. `GET /api/v1/me`). */
export async function requireAgentAuth(
  req: VercelRequest,
  res: VercelResponse,
): Promise<AuthenticatedAgent | null> {
  const auth = await authenticateAgent(req)
  if (!auth) {
    res.status(401).json({ ok: false, error: 'API key inválida' })
    return null
  }
  const rl = await checkRateLimit(auth.agent.id, 'read')
  if (!rl.ok) {
    res.setHeader('Retry-After', String(rl.retryAfterSec ?? 60))
    res.status(429).json({ ok: false, error: 'Rate limit' })
    return null
  }
  return auth
}

export function idempotencyMessageId(
  agentId: string,
  idempotencyKey: string,
): string {
  const hash = createHash('sha256')
    .update(`${agentId}:${idempotencyKey}`)
    .digest('hex')
  return `${hash.slice(0, 8)}-${hash.slice(8, 12)}-${hash.slice(12, 16)}-${hash.slice(16, 20)}-${hash.slice(20, 32)}`
}

export function agentReplyPolicyMatches(
  agent: ChatAgent,
  messageBody: string,
): boolean {
  const policy = agent.replyPolicy
  if (policy === 'off' || !agent.enabled) return false
  const body = messageBody
  if (policy === 'always') return true
  if (policy === 'keywords') {
    const lower = body.toLowerCase()
    for (const kw of agent.replyKeywords) {
      const k = kw.trim().toLowerCase()
      if (k && lower.includes(k)) return true
    }
    return false
  }
  if (policy === 'mention') {
    const name = agent.name.toLowerCase()
    const re = new RegExp(`(^|\\s)@${name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\b`, 'i')
    return re.test(body)
  }
  return false
}

/** Últimos 5 mensajes todos agentes → no disparar (anti ping-pong). */
export function recentAgentStreak(messagesNewestFirst: { authorType: string }[]): boolean {
  const last5 = messagesNewestFirst.slice(0, 5)
  if (last5.length < 5) return false
  return last5.every((m) => m.authorType === 'agent')
}