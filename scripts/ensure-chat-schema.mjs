import { createClient } from '@libsql/client'

const url = process.env.TURSO_DATABASE_URL
const authToken = process.env.TURSO_AUTH_TOKEN
if (!url || !authToken) {
  console.error('missing TURSO_DATABASE_URL / TURSO_AUTH_TOKEN')
  process.exit(1)
}

const db = createClient({ url, authToken })

async function tryAlter(sql) {
  try {
    await db.execute(sql)
    console.log('ok', sql.slice(0, 60))
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err)
    if (/duplicate column|already exists/i.test(msg)) {
      console.log('skip', sql.slice(0, 60))
    } else {
      throw err
    }
  }
}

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
await tryAlter(`ALTER TABLE chat_messages ADD COLUMN attachments TEXT`)
await tryAlter(`ALTER TABLE chat_messages ADD COLUMN author_type TEXT`)
await tryAlter(`ALTER TABLE chat_messages ADD COLUMN author_id TEXT`)
await tryAlter(`ALTER TABLE chat_messages ADD COLUMN reply_to_id TEXT`)
await tryAlter(
  `ALTER TABLE chat_messages ADD COLUMN room_id TEXT NOT NULL DEFAULT 'general'`,
)
await db.execute(`
  CREATE INDEX IF NOT EXISTS idx_chat_messages_room_created
  ON chat_messages (room_id, created_at DESC)
`)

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
await tryAlter(`ALTER TABLE chat_agents ADD COLUMN knowledge TEXT NOT NULL DEFAULT ''`)
await tryAlter(
  `ALTER TABLE chat_agents ADD COLUMN followup_policy TEXT NOT NULL DEFAULT 'off'`,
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

const r = await db.execute('SELECT COUNT(*) AS c FROM chat_messages')
console.log('chat_messages', r.rows[0])