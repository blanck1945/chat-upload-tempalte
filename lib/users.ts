import type { Client } from '@libsql/client/web'
import { agentNameTaken } from './agents.js'
import { getTurso } from './turso.js'

let usersSchemaReady: Promise<void> | null = null

export const USERNAME_PATTERN = /^[a-z][a-z0-9_]{4,31}$/

const RESERVED_USERNAMES = new Set([
  'admin',
  'canal',
  'support',
  'system',
  'everyone',
  'here',
])

export type ChatUser = {
  id: string
  email: string
  username: string | null
  passwordHash: string
  /** Vacío = PIN todavía no seteado por el usuario. */
  pinHash: string
  createdAt: string
  lastLoginAt: string | null
}

export class UsernameValidationError extends Error {
  readonly code: 'invalid' | 'reserved' | 'agent'

  constructor(
    message: string,
    code: 'invalid' | 'reserved' | 'agent',
  ) {
    super(message)
    this.code = code
  }
}

export class UsernameTakenError extends Error {
  constructor() {
    super('Ese alias ya está en uso.')
  }
}

/** Strip optional leading `@`, lowercase; empty → null (clear). */
export function normalizeUsername(input: string): string | null {
  let s = input.trim()
  if (s.startsWith('@')) s = s.slice(1).trim()
  if (!s) return null
  return s.toLowerCase()
}

export function validateUsername(normalized: string): void {
  if (!USERNAME_PATTERN.test(normalized)) {
    throw new UsernameValidationError(
      'Alias inválido: 5–32 caracteres, empieza con letra (a-z, 0-9, _).',
      'invalid',
    )
  }
  if (RESERVED_USERNAMES.has(normalized)) {
    throw new UsernameValidationError('Ese alias está reservado.', 'reserved')
  }
}

export function userHasPin(user: ChatUser): boolean {
  return Boolean(user.pinHash && user.pinHash.length > 0)
}

async function tryAlterUserColumn(db: Client, sql: string): Promise<void> {
  try {
    await db.execute(sql)
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err)
    if (!/duplicate column|already exists/i.test(msg)) throw err
  }
}

export async function ensureUsersSchema(
  db: Client = getTurso(),
): Promise<void> {
  if (!usersSchemaReady) {
    usersSchemaReady = (async () => {
      await db.execute(`
        CREATE TABLE IF NOT EXISTS chat_users (
          id TEXT PRIMARY KEY,
          email TEXT NOT NULL UNIQUE,
          password_hash TEXT NOT NULL,
          pin_hash TEXT NOT NULL DEFAULT '',
          created_at TEXT NOT NULL,
          last_login_at TEXT
        )
      `)
      await db.execute(`
        CREATE UNIQUE INDEX IF NOT EXISTS idx_chat_users_email
        ON chat_users (email)
      `)
      await tryAlterUserColumn(db, `ALTER TABLE chat_users ADD COLUMN username TEXT`)
      await db.execute(`
        CREATE UNIQUE INDEX IF NOT EXISTS idx_chat_users_username
        ON chat_users (username)
      `)
    })().catch((err) => {
      usersSchemaReady = null
      throw err
    })
  }
  await usersSchemaReady
}

const USER_SELECT = `
  id, email, username, password_hash, pin_hash, created_at, last_login_at
`

function mapRow(row: Record<string, unknown>): ChatUser {
  return {
    id: String(row.id),
    email: String(row.email),
    username: row.username == null ? null : String(row.username),
    passwordHash: String(row.password_hash),
    pinHash: row.pin_hash == null ? '' : String(row.pin_hash),
    createdAt: String(row.created_at),
    lastLoginAt: row.last_login_at == null ? null : String(row.last_login_at),
  }
}

export async function findUserById(id: string): Promise<ChatUser | null> {
  const db = getTurso()
  await ensureUsersSchema(db)
  const result = await db.execute({
    sql: `
      SELECT ${USER_SELECT}
      FROM chat_users
      WHERE id = ?
      LIMIT 1
    `,
    args: [id],
  })
  const row = result.rows[0] as Record<string, unknown> | undefined
  return row ? mapRow(row) : null
}

export async function findUserByEmail(
  email: string,
): Promise<ChatUser | null> {
  const db = getTurso()
  await ensureUsersSchema(db)
  const result = await db.execute({
    sql: `
      SELECT ${USER_SELECT}
      FROM chat_users
      WHERE email = ?
      LIMIT 1
    `,
    args: [email],
  })
  const row = result.rows[0] as Record<string, unknown> | undefined
  return row ? mapRow(row) : null
}

export async function createUser(input: {
  email: string
  passwordHash: string
}): Promise<ChatUser> {
  const db = getTurso()
  await ensureUsersSchema(db)
  const id = crypto.randomUUID()
  const createdAt = new Date().toISOString()
  await db.execute({
    sql: `
      INSERT INTO chat_users (id, email, password_hash, pin_hash, created_at, last_login_at)
      VALUES (?, ?, ?, '', ?, NULL)
    `,
    args: [id, input.email, input.passwordHash, createdAt],
  })
  return {
    id,
    email: input.email,
    username: null,
    passwordHash: input.passwordHash,
    pinHash: '',
    createdAt,
    lastLoginAt: null,
  }
}

export async function findUserByUsername(
  username: string,
): Promise<ChatUser | null> {
  const normalized = normalizeUsername(username)
  if (!normalized) return null
  const db = getTurso()
  await ensureUsersSchema(db)
  const result = await db.execute({
    sql: `
      SELECT ${USER_SELECT}
      FROM chat_users
      WHERE username = ?
      LIMIT 1
    `,
    args: [normalized],
  })
  const row = result.rows[0] as Record<string, unknown> | undefined
  return row ? mapRow(row) : null
}

export async function setUserUsername(
  userId: string,
  username: string | null,
): Promise<void> {
  const db = getTurso()
  await ensureUsersSchema(db)

  if (username === null) {
    await db.execute({
      sql: `UPDATE chat_users SET username = NULL WHERE id = ?`,
      args: [userId],
    })
    return
  }

  const normalized = normalizeUsername(username)
  if (!normalized) {
    await db.execute({
      sql: `UPDATE chat_users SET username = NULL WHERE id = ?`,
      args: [userId],
    })
    return
  }

  validateUsername(normalized)

  if (await agentNameTaken(normalized)) {
    throw new UsernameValidationError(
      'Ese nombre ya lo usa un agente.',
      'agent',
    )
  }

  const taken = await db.execute({
    sql: `
      SELECT id FROM chat_users
      WHERE username = ? AND id != ?
      LIMIT 1
    `,
    args: [normalized, userId],
  })
  if (taken.rows.length > 0) {
    throw new UsernameTakenError()
  }

  try {
    await db.execute({
      sql: `UPDATE chat_users SET username = ? WHERE id = ?`,
      args: [normalized, userId],
    })
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err)
    if (/unique|constraint/i.test(msg)) {
      throw new UsernameTakenError()
    }
    throw err
  }
}

export async function setUserPinHash(
  userId: string,
  pinHash: string,
): Promise<void> {
  const db = getTurso()
  await ensureUsersSchema(db)
  await db.execute({
    sql: `UPDATE chat_users SET pin_hash = ? WHERE id = ?`,
    args: [pinHash, userId],
  })
}

export async function touchLastLogin(userId: string): Promise<void> {
  const db = getTurso()
  await ensureUsersSchema(db)
  await db.execute({
    sql: `UPDATE chat_users SET last_login_at = ? WHERE id = ?`,
    args: [new Date().toISOString(), userId],
  })
}

export async function setUserPasswordHash(
  userId: string,
  passwordHash: string,
): Promise<void> {
  const db = getTurso()
  await ensureUsersSchema(db)
  await db.execute({
    sql: `UPDATE chat_users SET password_hash = ? WHERE id = ?`,
    args: [passwordHash, userId],
  })
}

export async function clearUserPin(userId: string): Promise<void> {
  const db = getTurso()
  await ensureUsersSchema(db)
  await db.execute({
    sql: `UPDATE chat_users SET pin_hash = '' WHERE id = ?`,
    args: [userId],
  })
}
