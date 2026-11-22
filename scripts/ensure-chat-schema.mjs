import { createClient } from '@libsql/client'

const url = process.env.TURSO_DATABASE_URL
const authToken = process.env.TURSO_AUTH_TOKEN
if (!url || !authToken) {
  console.error('missing TURSO_DATABASE_URL / TURSO_AUTH_TOKEN')
  process.exit(1)
}

const db = createClient({ url, authToken })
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
try {
  await db.execute(`ALTER TABLE chat_messages ADD COLUMN attachments TEXT`)
  console.log('added attachments column')
} catch (err) {
  const msg = err instanceof Error ? err.message : String(err)
  if (/duplicate column|already exists/i.test(msg)) {
    console.log('attachments column already present')
  } else {
    throw err
  }
}
const r = await db.execute('SELECT COUNT(*) AS c FROM chat_messages')
console.log('ok', r.rows[0])
