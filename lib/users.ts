import type { Client } from '@libsql/client/web'
import { getTurso } from './turso.js'

let usersSchemaReady: Promise<void> | null = null

export type ChatUser = {
  id: string
  email: string
  passwordHash: string
  /** Vacío = PIN todavía no seteado por el usuario. */
  pinHash: string
  createdAt: string
  lastLoginAt: string | null
}

export function userHasPin(user: ChatUser): boolean {
  return Boolean(user.pinHash && user.pinHash.length > 0)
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
    })().catch((err) => {
      usersSchemaReady = null
      throw err
    })
  }
  await usersSchemaReady
}

function mapRow(row: Record<string, unknown>): ChatUser {
  return {
    id: String(row.id),
    email: String(row.email),
    passwordHash: String(row.password_hash),
    pinHash: row.pin_hash == null ? '' : String(row.pin_hash),
    createdAt: String(row.created_at),
    lastLoginAt: row.last_login_at == null ? null : String(row.last_login_at),
  }
}

export async function findUserByEmail(
  email: string,
): Promise<ChatUser | null> {
  const db = getTurso()
  await ensureUsersSchema(db)
  const result = await db.execute({
    sql: `
      SELECT id, email, password_hash, pin_hash, created_at, last_login_at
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
    passwordHash: input.passwordHash,
    pinHash: '',
    createdAt,
    lastLoginAt: null,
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
