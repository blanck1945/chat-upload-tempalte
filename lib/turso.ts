import { createClient, type Client } from '@libsql/client/web'

export const MAX_AUTHOR_LEN = 80
export const MAX_BODY_LEN = 20_000
export const DEFAULT_CHAT_LIMIT = 10
export const MAX_CHAT_LIMIT = 50
export const MAX_ATTACHMENTS = 5

let client: Client | null = null
let schemaReady: Promise<void> | null = null

export type ChatAttachment = {
  url: string
  name: string
  contentType: string
  bytes: number
}

export type AuthorType = 'human' | 'agent' | 'legacy'

export type ChatMessage = {
  id: string
  author: string
  authorType: AuthorType
  authorId: string | null
  body: string
  attachments: ChatAttachment[]
  replyToId: string | null
  createdAt: string
}

export type ListChatResult = {
  messages: ChatMessage[]
  hasMore: boolean
}

export function getTurso(): Client {
  const url = process.env.TURSO_DATABASE_URL?.trim()
  const authToken = process.env.TURSO_AUTH_TOKEN?.trim()
  if (!url || !authToken) {
    throw new Error(
      'Turso no configurado (faltan TURSO_DATABASE_URL / TURSO_AUTH_TOKEN).',
    )
  }
  if (!client) {
    client = createClient({ url, authToken })
  }
  return client
}

async function tryAlter(db: Client, sql: string): Promise<void> {
  try {
    await db.execute(sql)
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err)
    if (!/duplicate column|already exists/i.test(msg)) throw err
  }
}

export async function ensureChatSchema(db: Client = getTurso()): Promise<void> {
  if (!schemaReady) {
    schemaReady = (async () => {
      await db.execute(`
        CREATE TABLE IF NOT EXISTS chat_messages (
          id TEXT PRIMARY KEY,
          author TEXT NOT NULL,
          body TEXT NOT NULL,
          created_at TEXT NOT NULL
        )
      `)
      await db.execute(`
        CREATE INDEX IF NOT EXISTS idx_chat_messages_created_at
        ON chat_messages (created_at DESC)
      `)
      await tryAlter(db, `ALTER TABLE chat_messages ADD COLUMN attachments TEXT`)
      await tryAlter(db, `ALTER TABLE chat_messages ADD COLUMN author_type TEXT`)
      await tryAlter(db, `ALTER TABLE chat_messages ADD COLUMN author_id TEXT`)
      await tryAlter(db, `ALTER TABLE chat_messages ADD COLUMN reply_to_id TEXT`)
    })().catch((err) => {
      schemaReady = null
      throw err
    })
  }
  await schemaReady
}

function parseAttachments(raw: unknown): ChatAttachment[] {
  if (raw == null || raw === '') return []
  try {
    const parsed = typeof raw === 'string' ? JSON.parse(raw) : raw
    if (!Array.isArray(parsed)) return []
    return parsed
      .filter(
        (a) =>
          a &&
          typeof a === 'object' &&
          typeof a.url === 'string' &&
          typeof a.name === 'string',
      )
      .map((a) => ({
        url: String(a.url),
        name: String(a.name),
        contentType: String(a.contentType || 'application/octet-stream'),
        bytes: Number(a.bytes) || 0,
      }))
  } catch {
    return []
  }
}

function mapAuthorType(raw: unknown): AuthorType {
  if (raw === 'human' || raw === 'agent') return raw
  return 'legacy'
}

const MESSAGE_SELECT = `
  id, author, body, attachments, created_at,
  author_type, author_id, reply_to_id
`

function mapRows(rows: Array<Record<string, unknown>>): ChatMessage[] {
  return rows.map((row) => ({
    id: String(row.id),
    author: String(row.author),
    authorType: mapAuthorType(row.author_type),
    authorId: row.author_id == null ? null : String(row.author_id),
    body: String(row.body ?? ''),
    attachments: parseAttachments(row.attachments),
    replyToId: row.reply_to_id == null ? null : String(row.reply_to_id),
    createdAt: String(row.created_at),
  }))
}

export async function listChatMessages(opts?: {
  limit?: number
  before?: string
}): Promise<ListChatResult> {
  const db = getTurso()
  await ensureChatSchema(db)
  const capped = Math.min(
    MAX_CHAT_LIMIT,
    Math.max(1, opts?.limit ?? DEFAULT_CHAT_LIMIT),
  )
  const before = opts?.before?.trim() || ''
  const fetchCount = capped + 1

  const result = before
    ? await db.execute({
        sql: `
          SELECT ${MESSAGE_SELECT}
          FROM chat_messages
          WHERE created_at < ?
          ORDER BY created_at DESC
          LIMIT ?
        `,
        args: [before, fetchCount],
      })
    : await db.execute({
        sql: `
          SELECT ${MESSAGE_SELECT}
          FROM chat_messages
          ORDER BY created_at DESC
          LIMIT ?
        `,
        args: [fetchCount],
      })

  const mapped = mapRows(result.rows as Array<Record<string, unknown>>)
  const hasMore = mapped.length > capped
  return {
    messages: mapped.slice(0, capped),
    hasMore,
  }
}

/** Mensajes más nuevos que `after` (ISO), más reciente primero. */
export async function listChatMessagesSince(
  after: string,
  limit = 20,
): Promise<ListChatResult> {
  const db = getTurso()
  await ensureChatSchema(db)
  const capped = Math.min(MAX_CHAT_LIMIT, Math.max(1, limit))
  const since = after.trim()
  if (!since) return { messages: [], hasMore: false }
  const fetchCount = capped + 1
  const result = await db.execute({
    sql: `
      SELECT ${MESSAGE_SELECT}
      FROM chat_messages
      WHERE created_at > ?
      ORDER BY created_at DESC
      LIMIT ?
    `,
    args: [since, fetchCount],
  })
  const mapped = mapRows(result.rows as Array<Record<string, unknown>>)
  const hasMore = mapped.length > capped
  return {
    messages: mapped.slice(0, capped),
    hasMore,
  }
}

export async function getChatMessageById(
  id: string,
): Promise<ChatMessage | null> {
  const db = getTurso()
  await ensureChatSchema(db)
  const result = await db.execute({
    sql: `SELECT ${MESSAGE_SELECT} FROM chat_messages WHERE id = ? LIMIT 1`,
    args: [id.trim()],
  })
  const row = result.rows[0] as Record<string, unknown> | undefined
  return row ? mapRows([row])[0]! : null
}

/** Últimos N mensajes (newest first) para contexto de webhook. */
export async function listRecentChatMessages(
  limit: number,
): Promise<ChatMessage[]> {
  const db = getTurso()
  await ensureChatSchema(db)
  const capped = Math.min(MAX_CHAT_LIMIT, Math.max(1, limit))
  const result = await db.execute({
    sql: `
      SELECT ${MESSAGE_SELECT}
      FROM chat_messages
      ORDER BY created_at DESC
      LIMIT ?
    `,
    args: [capped],
  })
  return mapRows(result.rows as Array<Record<string, unknown>>)
}

export async function countAgentWritesLastMinute(): Promise<number> {
  const db = getTurso()
  await ensureChatSchema(db)
  const since = new Date(Date.now() - 60_000).toISOString()
  const result = await db.execute({
    sql: `
      SELECT COUNT(*) AS c FROM chat_messages
      WHERE author_type = 'agent' AND created_at >= ?
    `,
    args: [since],
  })
  const row = result.rows[0] as Record<string, unknown> | undefined
  return Number(row?.c ?? 0)
}

export async function insertChatMessage(input: {
  author: string
  body: string
  attachments?: ChatAttachment[]
  authorType?: 'human' | 'agent'
  authorId?: string | null
  replyToId?: string | null
  id?: string
}): Promise<ChatMessage> {
  const db = getTurso()
  await ensureChatSchema(db)
  const id = input.id?.trim() || crypto.randomUUID()
  const createdAt = new Date().toISOString()
  const attachments = (input.attachments ?? []).slice(0, MAX_ATTACHMENTS)
  const authorType = input.authorType ?? null
  const authorId = input.authorId ?? null
  const replyToId = input.replyToId ?? null

  if (input.id) {
    await db.execute({
      sql: `
        INSERT OR IGNORE INTO chat_messages
          (id, author, body, attachments, created_at, author_type, author_id, reply_to_id)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?)
      `,
      args: [
        id,
        input.author,
        input.body,
        attachments.length ? JSON.stringify(attachments) : null,
        createdAt,
        authorType,
        authorId,
        replyToId,
      ],
    })
    const existing = await getChatMessageById(id)
    if (existing) return existing
  } else {
    await db.execute({
      sql: `
        INSERT INTO chat_messages
          (id, author, body, attachments, created_at, author_type, author_id, reply_to_id)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?)
      `,
      args: [
        id,
        input.author,
        input.body,
        attachments.length ? JSON.stringify(attachments) : null,
        createdAt,
        authorType,
        authorId,
        replyToId,
      ],
    })
  }

  return {
    id,
    author: input.author,
    authorType: authorType ?? 'legacy',
    authorId,
    body: input.body,
    attachments,
    replyToId,
    createdAt,
  }
}