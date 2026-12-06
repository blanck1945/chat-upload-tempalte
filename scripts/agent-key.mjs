#!/usr/bin/env node
/**
 * Crea agente (si no existe) y emite API key — imprime la key una sola vez.
 *
 *   node scripts/agent-key.mjs --owner user@example.com --name bot-prueba [--label dev]
 */
import { createHash, randomBytes, timingSafeEqual } from 'node:crypto'
import { createClient } from '@libsql/client'

function arg(name) {
  const i = process.argv.indexOf(name)
  return i >= 0 && process.argv[i + 1] ? process.argv[i + 1] : ''
}

const ownerEmail = arg('--owner').trim().toLowerCase()
const agentName = arg('--name').trim().toLowerCase()
const label = arg('--label').trim()

if (!ownerEmail || !agentName) {
  console.error('Uso: --owner <email> --name <agent-name> [--label x]')
  process.exit(1)
}

if (!/^[a-z0-9-]{2,32}$/.test(agentName)) {
  console.error('name inválido (a-z, 0-9, guión, 2–32)')
  process.exit(1)
}

const url = process.env.TURSO_DATABASE_URL
const authToken = process.env.TURSO_AUTH_TOKEN
if (!url || !authToken) {
  console.error('missing TURSO_DATABASE_URL / TURSO_AUTH_TOKEN')
  process.exit(1)
}

const db = createClient({ url, authToken })

const userRow = await db.execute({
  sql: `SELECT id FROM chat_users WHERE email = ? LIMIT 1`,
  args: [ownerEmail],
})
const userId = userRow.rows[0]?.id
if (!userId) {
  console.error('usuario no encontrado:', ownerEmail)
  process.exit(1)
}

let agentRow = await db.execute({
  sql: `SELECT id, owner_user_id FROM chat_agents WHERE name = ? LIMIT 1`,
  args: [agentName],
})
let agentId = agentRow.rows[0]?.id
const existingOwner = agentRow.rows[0]?.owner_user_id

if (agentId && String(existingOwner) !== String(userId)) {
  console.error(
    'nombre de agente ya usado por otro usuario; elegí otro --name o usá el --owner dueño',
  )
  process.exit(1)
}

if (!agentId) {
  const aliasHit = await db.execute({
    sql: `SELECT id FROM chat_users WHERE username = ? LIMIT 1`,
    args: [agentName],
  })
  if (aliasHit.rows[0]?.id) {
    console.error('nombre ya usado como @alias de un usuario; elegí otro --name')
    process.exit(1)
  }
  agentId = crypto.randomUUID()
  const now = new Date().toISOString()
  await db.execute({
    sql: `
      INSERT INTO chat_agents (
        id, owner_user_id, name, description, enabled,
        reply_policy, reply_keywords, mode, system_prompt, created_at, updated_at
      ) VALUES (?, ?, ?, '', 1, 'off', '', 'external', '', ?, ?)
    `,
    args: [agentId, String(userId), agentName, now, now],
  })
  console.error('agente creado:', agentId, agentName)
} else {
  console.error('agente existente (mismo owner):', agentId)
}

const keyId = randomBytes(9).toString('base64url').slice(0, 12)
const secret = randomBytes(32).toString('base64url')
const plaintext = `canal_ak_${keyId}_${secret}`
const secretHash = createHash('sha256').update(secret).digest('hex')

await db.execute({
  sql: `
    INSERT INTO chat_agent_keys (id, agent_id, secret_hash, scopes, label, created_at)
    VALUES (?, ?, ?, 'messages:read,messages:write', ?, ?)
  `,
  args: [keyId, String(agentId), secretHash, label, new Date().toISOString()],
})

// sanity
const check = createHash('sha256').update(secret).digest('hex')
const a = Buffer.from(secretHash, 'hex')
const b = Buffer.from(check, 'hex')
if (!timingSafeEqual(a, b)) {
  console.error('hash mismatch (bug)')
  process.exit(1)
}

console.log(plaintext)