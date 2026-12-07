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

export const DEFAULT_ROOM = 'general'
const AGENT_ROOM_RE =
  /^agent:([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})$/i

/** Room id del chat 1:1 de un agente. */
export function agentRoomId(agentId: string): string {
  return `agent:${agentId.toLowerCase()}`
}

/** Extrae el agentId de un room `agent:<uuid>`; null si no matchea (p. ej. `general`). */
export function parseAgentRoomId(roomId: string): string | null {
  const m = AGENT_ROOM_RE.exec(roomId)
  return m ? m[1]!.toLowerCase() : null
}

/**
 * Normaliza un room crudo (query/body) a `general` o `agent:<uuid>`.
 * `null`/`undefined`/vacío → `general`. Formato inválido → null (400 en la API).
 */
export function normalizeRoomId(raw: unknown): string | null {
  if (raw == null) return DEFAULT_ROOM
  const v = typeof raw === 'string' ? raw.trim() : ''
  if (!v) return DEFAULT_ROOM
  if (v === DEFAULT_ROOM) return DEFAULT_ROOM
  const agentId = parseAgentRoomId(v)
  return agentId ? agentRoomId(agentId) : null
}

export type ChatMessage = {
  id: string
  author: string
  authorType: AuthorType
  authorId: string | null
  body: string
  attachments: ChatAttachment[]
  replyToId: string | null
  roomId: string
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
      await tryAlter(
        db,
        `ALTER TABLE chat_messages ADD COLUMN room_id TEXT NOT NULL DEFAULT '${DEFAULT_ROOM}'`,
      )
      await db.execute(`
        CREATE INDEX IF NOT EXISTS idx_chat_messages_room_created
        ON chat_messages (room_id, created_at DESC)
      `)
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
  author_type, author_id, reply_to_id, room_id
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
    roomId: row.room_id == null ? DEFAULT_ROOM : String(row.room_id),
    createdAt: String(row.created_at),
  }))
}

export async function listChatMessages(opts?: {
  limit?: number
  before?: string
  roomId?: string
}): Promise<ListChatResult> {
  const db = getTurso()
  await ensureChatSchema(db)
  const capped = Math.min(
    MAX_CHAT_LIMIT,
    Math.max(1, opts?.limit ?? DEFAULT_CHAT_LIMIT),
  )
  const before = opts?.before?.trim() || ''
  const roomId = opts?.roomId?.trim() || DEFAULT_ROOM
  const fetchCount = capped + 1

  const result = before
    ? await db.execute({
        sql: `
          SELECT ${MESSAGE_SELECT}
          FROM chat_messages
          WHERE room_id = ? AND created_at < ?
          ORDER BY created_at DESC
          LIMIT ?
        `,
        args: [roomId, before, fetchCount],
      })
    : await db.execute({
        sql: `
          SELECT ${MESSAGE_SELECT}
          FROM chat_messages
          WHERE room_id = ?
          ORDER BY created_at DESC
          LIMIT ?
        `,
        args: [roomId, fetchCount],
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
  roomId: string = DEFAULT_ROOM,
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
      WHERE room_id = ? AND created_at > ?
      ORDER BY created_at DESC
      LIMIT ?
    `,
    args: [roomId, since, fetchCount],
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

/** Últimos N mensajes (newest first) para contexto de webhook/agente, por room. */
export async function listRecentChatMessages(
  limit: number,
  roomId: string = DEFAULT_ROOM,
): Promise<ChatMessage[]> {
  const db = getTurso()
  await ensureChatSchema(db)
  const capped = Math.min(MAX_CHAT_LIMIT, Math.max(1, limit))
  const result = await db.execute({
    sql: `
      SELECT ${MESSAGE_SELECT}
      FROM chat_messages
      WHERE room_id = ?
      ORDER BY created_at DESC
      LIMIT ?
    `,
    args: [roomId, capped],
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
  roomId?: string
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
  const roomId = input.roomId?.trim() || DEFAULT_ROOM

  if (input.id) {
    await db.execute({
      sql: `
        INSERT OR IGNORE INTO chat_messages
          (id, author, body, attachments, created_at, author_type, author_id, reply_to_id, room_id)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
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
        roomId,
      ],
    })
    const existing = await getChatMessageById(id)
    if (existing) return existing
  } else {
    await db.execute({
      sql: `
        INSERT INTO chat_messages
          (id, author, body, attachments, created_at, author_type, author_id, reply_to_id, room_id)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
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
        roomId,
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
    roomId,
    createdAt,
  }
}