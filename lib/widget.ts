import {
  createHash,
  randomBytes,
  timingSafeEqual,
} from 'node:crypto'
import type { VercelRequest, VercelResponse } from '@vercel/node'
import {
  checkRateLimit,
  ensureAgentsSchema,
  getAgentById,
  getAgentForOwner,
  type ChatAgent,
} from './agents.js'
import { getTurso, MAX_BODY_LEN } from './turso.js'

export const DEFAULT_WIDGET_CTA_URL =
  'https://chat-upload-tempalte.vercel.app'

/**
 * Only http(s) absolute URLs; rejects javascript:/data:/etc.
 * Empty string or null → "" (no CTA). Undefined → fallback (create without field).
 */
export function sanitizeCtaUrl(
  raw: string | undefined | null,
  fallback = DEFAULT_WIDGET_CTA_URL,
): string {
  if (raw === null) return ''
  if (raw === undefined) return fallback
  const trimmed = raw.trim()
  if (!trimmed) return ''
  try {
    const u = new URL(trimmed)
    if (u.protocol !== 'http:' && u.protocol !== 'https:') return fallback
    return u.toString()
  } catch {
    return fallback
  }
}

export type WidgetSite = {
  id: string
  agentId: string
  ownerUserId: string
  name: string
  allowedOrigins: string[]
  ctaUrl: string
  ctaLabel: string
  createdAt: string
  revokedAt: string | null
  publicSlug: string | null
  /** Full canal_wk_… for pretty /p/:slug landings only; never list in public JSON. */
  publicSiteKey: string | null
}

const PUBLIC_SLUG_RE = /^[a-z0-9](?:[a-z0-9-]{0,38}[a-z0-9])?$/

export function normalizePublicSlug(raw: unknown): string | null {
  const s = String(raw ?? '')
    .trim()
    .toLowerCase()
  if (!s || !PUBLIC_SLUG_RE.test(s)) return null
  return s
}

function escapeHtml(s: string): string {
  return s
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;')
}

export type WidgetMessage = {
  id: string
  siteId: string
  threadId: string
  authorType: 'visitor' | 'agent'
  author: string
  body: string
  replyToId: string | null
  createdAt: string
}

export type AuthenticatedWidgetSite = {
  site: WidgetSite
  agent: ChatAgent
}

const SITE_KEY_PARSE = /^canal_wk_([A-Za-z0-9_-]{12})_([A-Za-z0-9_-]{43})$/

function hashSiteSecret(secret: string): string {
  return createHash('sha256').update(secret).digest('hex')
}

function mapSiteRow(row: Record<string, unknown>): WidgetSite {
  let allowedOrigins: string[] = []
  const raw = String(row.allowed_origins ?? '').trim()
  if (raw) {
    if (raw.startsWith('[')) {
      try {
        const parsed = JSON.parse(raw) as unknown
        if (Array.isArray(parsed)) {
          allowedOrigins = parsed.map((x) => String(x).trim()).filter(Boolean)
        }
      } catch {
        allowedOrigins = raw
          .split(',')
          .map((s) => s.trim())
          .filter(Boolean)
      }
    } else {
      allowedOrigins = raw
        .split(',')
        .map((s) => s.trim())
        .filter(Boolean)
    }
  }
  return {
    id: String(row.id),
    agentId: String(row.agent_id),
    ownerUserId: String(row.owner_user_id),
    name: String(row.name),
    allowedOrigins,
    // Empty string stays empty (no CTA); null/undefined column → default URL.
    ctaUrl:
      row.cta_url == null
        ? DEFAULT_WIDGET_CTA_URL
        : String(row.cta_url),
    ctaLabel: String(row.cta_label ?? 'Abrir en Bridge'),
    createdAt: String(row.created_at),
    revokedAt: row.revoked_at == null ? null : String(row.revoked_at),
    publicSlug:
      row.public_slug == null || String(row.public_slug).trim() === ''
        ? null
        : String(row.public_slug),
    publicSiteKey:
      row.public_site_key == null || String(row.public_site_key).trim() === ''
        ? null
        : String(row.public_site_key),
  }
}

function mapMessageRow(row: Record<string, unknown>): WidgetMessage {
  const authorType = String(row.author_type)
  return {
    id: String(row.id),
    siteId: String(row.site_id),
    threadId: String(row.thread_id),
    authorType: authorType === 'agent' ? 'agent' : 'visitor',
    author: String(row.author),
    body: String(row.body),
    replyToId: row.reply_to_id == null ? null : String(row.reply_to_id),
    createdAt: String(row.created_at),
  }
}

function siteKeyPrefix(siteId: string): string {
  return `canal_wk_${siteId}_…`
}

export function parseWidgetSiteKey(req: VercelRequest): {
  siteId: string
  secret: string
} | null {
  const authHeader =
    typeof req.headers.authorization === 'string'
      ? req.headers.authorization
      : ''
  let token = ''
  if (authHeader.startsWith('Bearer ')) {
    token = authHeader.slice(7).trim()
  } else {
    const xKey = req.headers['x-bridge-site-key']
    if (typeof xKey === 'string') token = xKey.trim()
    else if (Array.isArray(xKey) && xKey[0]) token = String(xKey[0]).trim()
  }
  const m = SITE_KEY_PARSE.exec(token)
  if (!m) return null
  return { siteId: m[1]!, secret: m[2]! }
}

function normalizeOrigin(origin: string): string {
  try {
    const u = new URL(origin)
    return `${u.protocol}//${u.host}`
  } catch {
    return origin.trim()
  }
}

export function originAllowed(site: WidgetSite, origin: string | undefined): boolean {
  if (!site.allowedOrigins.length) {
    return !origin
  }
  if (!origin) return true
  const norm = normalizeOrigin(origin)
  return site.allowedOrigins.some((o) => normalizeOrigin(o) === norm)
}

export function applyWidgetCors(
  req: VercelRequest,
  res: VercelResponse,
  site: WidgetSite,
  methods: string,
): boolean {
  const origin =
    typeof req.headers.origin === 'string' ? req.headers.origin : undefined
  res.setHeader('Access-Control-Allow-Methods', methods)
  res.setHeader(
    'Access-Control-Allow-Headers',
    'Authorization, Content-Type, X-Bridge-Site-Key',
  )
  if (origin && originAllowed(site, origin)) {
    res.setHeader('Access-Control-Allow-Origin', origin)
    res.setHeader('Vary', 'Origin')
    return true
  }
  if (!origin) return true
  return false
}

export async function authenticateWidgetSite(
  req: VercelRequest,
): Promise<AuthenticatedWidgetSite | null> {
  const parsed = parseWidgetSiteKey(req)
  if (!parsed) return null

  const db = getTurso()
  await ensureAgentsSchema(db)
  const r = await db.execute({
    sql: `
      SELECT * FROM chat_widget_sites
      WHERE id = ? AND revoked_at IS NULL
      LIMIT 1
    `,
    args: [parsed.siteId],
  })
  const row = r.rows[0] as Record<string, unknown> | undefined
  if (!row) return null

  const expected = Buffer.from(String(row.secret_hash), 'hex')
  const actual = Buffer.from(hashSiteSecret(parsed.secret), 'hex')
  if (
    expected.length !== actual.length ||
    !timingSafeEqual(expected, actual)
  ) {
    return null
  }

  const site = mapSiteRow(row)
  const agent = await getAgentById(site.agentId)
  if (!agent || !agent.enabled) return null

  return { site, agent }
}

export async function requireWidgetSite(
  req: VercelRequest,
  res: VercelResponse,
  bucket: 'widget_read' | 'widget_write',
): Promise<AuthenticatedWidgetSite | null> {
  const auth = await authenticateWidgetSite(req)
  if (!auth) {
    res.status(401).json({ ok: false, error: 'Site key inválida' })
    return null
  }

  const origin =
    typeof req.headers.origin === 'string' ? req.headers.origin : undefined
  if (!originAllowed(auth.site, origin)) {
    res.status(403).json({ ok: false, error: 'Origin no permitido' })
    return null
  }

  if (
    !applyWidgetCors(req, res, auth.site, bucket === 'widget_write' ? 'GET, POST, OPTIONS' : 'GET, OPTIONS')
  ) {
    res.status(403).json({ ok: false, error: 'Origin no permitido' })
    return null
  }

  const rl = await checkRateLimit(auth.site.id, bucket)
  if (!rl.ok) {
    res.setHeader('Retry-After', String(rl.retryAfterSec ?? 60))
    res.status(429).json({ ok: false, error: 'Rate limit' })
    return null
  }

  return auth
}

export function publicWidgetMessage(m: WidgetMessage) {
  return {
    id: m.id,
    author: m.author,
    authorType: m.authorType,
    body: m.body,
    replyToId: m.replyToId,
    createdAt: m.createdAt,
  }
}

export async function listWidgetSitesForAgent(
  agentId: string,
  ownerUserId: string,
): Promise<WidgetSite[] | null> {
  const agent = await getAgentForOwner(agentId, ownerUserId)
  if (!agent) return null
  const db = getTurso()
  await ensureAgentsSchema(db)
  const r = await db.execute({
    sql: `
      SELECT * FROM chat_widget_sites
      WHERE agent_id = ? AND revoked_at IS NULL
      ORDER BY created_at DESC
    `,
    args: [agentId],
  })
  return (r.rows as Array<Record<string, unknown>>).map(mapSiteRow)
}

export function publicWidgetSiteShape(site: WidgetSite) {
  return {
    id: site.id,
    name: site.name,
    keyPrefix: siteKeyPrefix(site.id),
    allowedOrigins: site.allowedOrigins,
    ctaUrl: site.ctaUrl,
    ctaLabel: site.ctaLabel,
    createdAt: site.createdAt,
    publicSlug: site.publicSlug,
    /** Canonical multi-tenant share URL path — unique per site, not vanity. */
    publicPath: `/p/${site.id}`,
  }
}

export async function createWidgetSite(input: {
  agentId: string
  ownerUserId: string
  name: string
  allowedOrigins: string[]
  /** Omit → default Bridge URL; `""` or `null` → no CTA. */
  ctaUrl?: string | null
  ctaLabel?: string
  /** Optional pretty share slug → /p/:slug */
  publicSlug?: string | null
}): Promise<{ site: WidgetSite; siteKey: string } | null> {
  const agent = await getAgentForOwner(input.agentId, input.ownerUserId)
  if (!agent) return null

  const siteId = randomBytes(9).toString('base64url').slice(0, 12)
  const secret = randomBytes(32).toString('base64url')
  const siteKey = `canal_wk_${siteId}_${secret}`
  const now = new Date().toISOString()
  const name = input.name.trim().slice(0, 80) || 'Widget'
  const origins = input.allowedOrigins.map((o) => o.trim()).filter(Boolean).slice(0, 32)
  const ctaUrl = sanitizeCtaUrl(input.ctaUrl).slice(0, 500)
  const ctaLabel = (input.ctaLabel?.trim() || 'Abrir en Bridge').slice(0, 80)
  const publicSlug = normalizePublicSlug(input.publicSlug)

  const db = getTurso()
  await ensureAgentsSchema(db)
  await db.execute({
    sql: `
      INSERT INTO chat_widget_sites (
        id, agent_id, owner_user_id, name, secret_hash,
        allowed_origins, cta_url, cta_label, created_at,
        public_slug, public_site_key
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `,
    args: [
      siteId,
      input.agentId,
      input.ownerUserId,
      name,
      hashSiteSecret(secret),
      JSON.stringify(origins),
      ctaUrl,
      ctaLabel,
      now,
      publicSlug,
      siteKey,
    ],
  })

  const site = mapSiteRow({
    id: siteId,
    agent_id: input.agentId,
    owner_user_id: input.ownerUserId,
    name,
    secret_hash: hashSiteSecret(secret),
    allowed_origins: JSON.stringify(origins),
    cta_url: ctaUrl,
    cta_label: ctaLabel,
    created_at: now,
    revoked_at: null,
    public_slug: publicSlug,
    public_site_key: siteKey,
  })

  return { site, siteKey }
}

/** Matches createWidgetSite ids (base64url slice 12). */
const SITE_ID_RE = /^[A-Za-z0-9_-]{12}$/

export type PublicLanding = {
  /** Canonical path token = site id (multi-tenant safe). */
  pathToken: string
  siteName: string
  agentName: string
  agentDescription: string
  siteKey: string
  ctaLabel: string
}

function landingFromRow(row: Record<string, unknown>): PublicLanding | null {
  const siteKey = String(row.public_site_key ?? '')
  if (!SITE_KEY_PARSE.test(siteKey)) return null
  const id = String(row.id ?? '')
  if (!SITE_ID_RE.test(id)) return null
  return {
    pathToken: id,
    siteName: String(row.name ?? 'Chat'),
    agentName: String(row.agent_name ?? ''),
    agentDescription: String(row.agent_description ?? ''),
    siteKey,
    ctaLabel: String(row.cta_label ?? 'Consultar'),
  }
}

/**
 * Public share page /p/:token — token is siteId (canonical) or vanity slug
 * (optional, unique per owner). Requires public_site_key; slug not required.
 */
export async function getPublicLandingBySlug(
  tokenRaw: unknown,
): Promise<PublicLanding | null> {
  const token = String(tokenRaw ?? '').trim()
  if (!token) return null
  const db = getTurso()
  await ensureAgentsSchema(db)

  const select = `
      SELECT s.*, a.name AS agent_name, a.description AS agent_description
      FROM chat_widget_sites s
      JOIN chat_agents a ON a.id = s.agent_id
      WHERE s.revoked_at IS NULL
        AND s.public_site_key IS NOT NULL
        AND s.public_site_key != ''
        AND a.enabled = 1
  `

  if (SITE_ID_RE.test(token)) {
    const byId = await db.execute({
      sql: `${select} AND s.id = ? LIMIT 1`,
      args: [token],
    })
    const row = byId.rows[0] as Record<string, unknown> | undefined
    if (row) return landingFromRow(row)
  }

  const slug = normalizePublicSlug(token)
  if (!slug) return null
  // Vanity: if several owners reuse the same slug, prefer the oldest active
  // site — UI still advertises /p/{siteId} as the share link.
  const bySlug = await db.execute({
    sql: `${select} AND s.public_slug = ? ORDER BY s.created_at ASC LIMIT 1`,
    args: [slug],
  })
  const slugRow = bySlug.rows[0] as Record<string, unknown> | undefined
  if (!slugRow) return null
  return landingFromRow(slugRow)
}

export function renderPublicLandingHtml(landing: PublicLanding): string {
  const title = escapeHtml(
    landing.agentDescription.trim()
      ? `${landing.agentName} · ${landing.siteName}`
      : landing.agentName || landing.siteName,
  )
  const desc = escapeHtml(
    landing.agentDescription.trim() ||
      `Consultá por chat sobre ${landing.agentName || landing.siteName}.`,
  )
  const url = escapeHtml(`${DEFAULT_WIDGET_CTA_URL}/p/${landing.pathToken}`)
  const keyJson = JSON.stringify(landing.siteKey)
  const baseJson = JSON.stringify(DEFAULT_WIDGET_CTA_URL)
  // Full-page Bridge chat (same UX as widget.html) + OG for IG/WhatsApp.
  // Canonical share path is /p/{siteId}; #chat= scopes each visitor thread.
  return `<!DOCTYPE html>
<html lang="es">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover" />
  <title>${title}</title>
  <meta name="description" content="${desc}" />
  <meta property="og:type" content="website" />
  <meta property="og:title" content="${title}" />
  <meta property="og:description" content="${desc}" />
  <meta property="og:url" content="${url}" />
  <meta name="twitter:card" content="summary" />
  <meta name="twitter:title" content="${title}" />
  <meta name="twitter:description" content="${desc}" />
  <meta name="theme-color" content="#0e0f14" />
  <style>
    html, body { margin: 0; height: 100%; background: #0e0f14; }
    #bridge-widget-frame {
      height: 100%; width: 100%; max-width: 420px; margin: 0 auto;
      padding: 8px; box-sizing: border-box;
    }
  </style>
</head>
<body>
  <div id="bridge-widget-frame"></div>
  <script>
    ;(function () {
      var SITE_KEY = ${keyJson};
      var API_BASE = ${baseJson};
      function readHashParams() {
        var hash = (location.hash || '').replace(/^#/, '');
        if (!hash) return new URLSearchParams();
        return new URLSearchParams(hash.indexOf('=') >= 0 ? hash : 'chat=' + hash);
      }
      function uuid() {
        if (crypto.randomUUID) return crypto.randomUUID();
        return 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, function (c) {
          var r = (Math.random() * 16) | 0;
          var v = c === 'x' ? r : (r & 0x3) | 0x8;
          return v.toString(16);
        });
      }
      var hp = readHashParams();
      var chat = hp.get('chat') || '';
      if (!chat) {
        chat = uuid();
        var next = '#chat=' + chat;
        if (history.replaceState) {
          history.replaceState(null, '', location.pathname + location.search + next);
        } else {
          location.replace(location.pathname + location.search + next);
        }
      }
      var s = document.createElement('script');
      s.src = API_BASE + '/bridge-widget.js';
      s.async = true;
      s.setAttribute('data-site-key', SITE_KEY);
      s.setAttribute('data-api-base', API_BASE);
      s.setAttribute('data-target', 'bridge-widget-frame');
      s.setAttribute('data-chat-id', chat);
      s.setAttribute('data-sync-hash', '1');
      s.setAttribute('data-theme', 'dark');
      document.body.appendChild(s);
    })();
  </script>
</body>
</html>`
}

/** Enable / update pretty /p/:slug for an existing site (owner). */
export async function setWidgetPublicShare(input: {
  siteId: string
  agentId: string
  ownerUserId: string
  publicSlug: string
  /** Required if public_site_key was never stored (sites created before this feature). */
  publicSiteKey?: string
}): Promise<WidgetSite | null> {
  const agent = await getAgentForOwner(input.agentId, input.ownerUserId)
  if (!agent) return null
  const slug = normalizePublicSlug(input.publicSlug)
  if (!slug) return null
  const db = getTurso()
  await ensureAgentsSchema(db)
  const existing = await db.execute({
    sql: `
      SELECT * FROM chat_widget_sites
      WHERE id = ? AND agent_id = ? AND owner_user_id = ? AND revoked_at IS NULL
      LIMIT 1
    `,
    args: [input.siteId, input.agentId, input.ownerUserId],
  })
  const row = existing.rows[0] as Record<string, unknown> | undefined
  if (!row) return null
  const key =
    (input.publicSiteKey && SITE_KEY_PARSE.test(input.publicSiteKey)
      ? input.publicSiteKey
      : null) ||
    (row.public_site_key && SITE_KEY_PARSE.test(String(row.public_site_key))
      ? String(row.public_site_key)
      : null)
  if (!key) return null
  // Per-owner uniqueness (index); reject before UPDATE to return a clean null.
  const clash = await db.execute({
    sql: `
      SELECT id FROM chat_widget_sites
      WHERE owner_user_id = ? AND public_slug = ? AND id != ? AND revoked_at IS NULL
      LIMIT 1
    `,
    args: [input.ownerUserId, slug, input.siteId],
  })
  if (clash.rows[0]) return null
  await db.execute({
    sql: `
      UPDATE chat_widget_sites
      SET public_slug = ?, public_site_key = ?
      WHERE id = ? AND agent_id = ? AND owner_user_id = ?
    `,
    args: [slug, key, input.siteId, input.agentId, input.ownerUserId],
  })
  return mapSiteRow({ ...row, public_slug: slug, public_site_key: key })
}

export async function revokeWidgetSite(
  siteId: string,
  agentId: string,
  ownerUserId: string,
): Promise<boolean> {
  const agent = await getAgentForOwner(agentId, ownerUserId)
  if (!agent) return false
  const db = getTurso()
  await ensureAgentsSchema(db)
  const r = await db.execute({
    sql: `
      UPDATE chat_widget_sites SET revoked_at = ?
      WHERE id = ? AND agent_id = ? AND owner_user_id = ? AND revoked_at IS NULL
    `,
    args: [new Date().toISOString(), siteId, agentId, ownerUserId],
  })
  return r.rowsAffected > 0
}

/**
 * Loads the site only if it belongs to `agentId` AND `ownerUserId` — the
 * shared ownership check used by every owner-facing (authenticated,
 * cookie-session) widget route below.
 */
async function verifyOwnerSite(
  siteId: string,
  agentId: string,
  ownerUserId: string,
): Promise<WidgetSite | null> {
  const agent = await getAgentForOwner(agentId, ownerUserId)
  if (!agent) return null
  const db = getTurso()
  await ensureAgentsSchema(db)
  const r = await db.execute({
    sql: `
      SELECT * FROM chat_widget_sites
      WHERE id = ? AND agent_id = ? AND owner_user_id = ?
      LIMIT 1
    `,
    args: [siteId, agentId, ownerUserId],
  })
  const row = r.rows[0] as Record<string, unknown> | undefined
  if (!row) return null
  return mapSiteRow(row)
}

export type WidgetThreadSummary = {
  threadId: string
  lastBody: string
  lastAt: string
  messageCount: number
}

/**
 * One row per visitor thread for this site, newest activity first — the
 * "inbox" list an owner sees in Bridge for a given agent's widget.
 * Returns `null` when the site doesn't belong to this owner's agent.
 */
export async function listWidgetThreadsForSite(
  siteId: string,
  agentId: string,
  ownerUserId: string,
): Promise<WidgetThreadSummary[] | null> {
  const site = await verifyOwnerSite(siteId, agentId, ownerUserId)
  if (!site) return null

  const db = getTurso()
  await ensureAgentsSchema(db)
  const r = await db.execute({
    sql: `
      SELECT thread_id, body AS last_body, created_at AS last_at, cnt AS message_count
      FROM (
        SELECT
          thread_id,
          body,
          created_at,
          COUNT(*) OVER (PARTITION BY thread_id) AS cnt,
          ROW_NUMBER() OVER (PARTITION BY thread_id ORDER BY created_at DESC) AS rn
        FROM chat_widget_messages
        WHERE site_id = ?
      )
      WHERE rn = 1
      ORDER BY last_at DESC
      LIMIT 200
    `,
    args: [siteId],
  })
  return (r.rows as Array<Record<string, unknown>>).map((row) => ({
    threadId: String(row.thread_id),
    lastBody: String(row.last_body ?? ''),
    lastAt: String(row.last_at),
    messageCount: Number(row.message_count ?? 0),
  }))
}

/**
 * Owner (cookie session) reading one thread's messages — same shape/order
 * as the visitor-facing `listWidgetMessages`, gated by ownership.
 */
export async function listWidgetMessagesForOwner(
  siteId: string,
  agentId: string,
  ownerUserId: string,
  threadId: string,
  limit: number,
): Promise<{ messages: WidgetMessage[] } | null> {
  const site = await verifyOwnerSite(siteId, agentId, ownerUserId)
  if (!site) return null
  return listWidgetMessages(siteId, threadId, limit)
}

/** Owner replying, as the agent, into a visitor's thread. */
export async function insertOwnerWidgetReply(input: {
  siteId: string
  agentId: string
  ownerUserId: string
  threadId: string
  agent: ChatAgent
  body: string
}): Promise<WidgetMessage | null> {
  const site = await verifyOwnerSite(input.siteId, input.agentId, input.ownerUserId)
  if (!site) return null
  return insertWidgetMessage({
    siteId: input.siteId,
    threadId: input.threadId,
    authorType: 'agent',
    author: input.agent.name,
    body: input.body,
  })
}

export async function listWidgetMessages(
  siteId: string,
  threadId: string,
  limit: number,
): Promise<{ messages: WidgetMessage[] }> {
  const db = getTurso()
  await ensureAgentsSchema(db)
  const lim = Math.min(Math.max(1, limit), 50)
  // Newest N first in SQL, then reverse → chronological ASC for UI/context.
  const r = await db.execute({
    sql: `
      SELECT * FROM chat_widget_messages
      WHERE site_id = ? AND thread_id = ?
      ORDER BY created_at DESC
      LIMIT ?
    `,
    args: [siteId, threadId, lim],
  })
  const messages = (r.rows as Array<Record<string, unknown>>)
    .map(mapMessageRow)
    .reverse()
  return { messages }
}

/**
 * Upserts the `chat_widget_threads` tracking row for a visitor thread —
 * called on every message (visitor or agent) so `last_at` reflects activity
 * and `claimed_user_id` survives across the thread's lifetime. Safe to call
 * before a claim exists (inserts with `claimed_user_id = NULL`).
 */
export async function touchWidgetThread(
  siteId: string,
  threadId: string,
): Promise<void> {
  const db = getTurso()
  await ensureAgentsSchema(db)
  const now = new Date().toISOString()
  await db.execute({
    sql: `
      INSERT INTO chat_widget_threads (site_id, thread_id, claimed_user_id, created_at, last_at)
      VALUES (?, ?, NULL, ?, ?)
      ON CONFLICT (site_id, thread_id) DO UPDATE SET last_at = excluded.last_at
    `,
    args: [siteId, threadId, now, now],
  })
}

/**
 * Bridge account claims a visitor thread so it survives a lost hash/
 * localStorage. Idempotent for the same user; fails (returns `false`) if
 * another account already claimed this thread.
 */
export async function claimWidgetThread(
  siteId: string,
  threadId: string,
  userId: string,
): Promise<boolean> {
  const db = getTurso()
  await ensureAgentsSchema(db)
  const now = new Date().toISOString()
  await db.execute({
    sql: `
      INSERT INTO chat_widget_threads (site_id, thread_id, claimed_user_id, created_at, last_at)
      VALUES (?, ?, ?, ?, ?)
      ON CONFLICT (site_id, thread_id) DO UPDATE SET
        claimed_user_id = CASE
          WHEN claimed_user_id IS NULL OR claimed_user_id = excluded.claimed_user_id
          THEN excluded.claimed_user_id
          ELSE claimed_user_id
        END,
        last_at = excluded.last_at
    `,
    args: [siteId, threadId, userId, now, now],
  })
  const r = await db.execute({
    sql: `
      SELECT claimed_user_id FROM chat_widget_threads
      WHERE site_id = ? AND thread_id = ?
      LIMIT 1
    `,
    args: [siteId, threadId],
  })
  const row = r.rows[0] as Record<string, unknown> | undefined
  return Boolean(row) && String(row!.claimed_user_id) === userId
}

export type ClaimedWidgetThread = {
  siteId: string
  threadId: string
  siteName: string
  agentId: string
  agentName: string
  createdAt: string
  lastAt: string
}

/** Threads a Bridge user has claimed, newest activity first — for "Mis chats". */
export async function listClaimedWidgetThreads(
  userId: string,
): Promise<ClaimedWidgetThread[]> {
  const db = getTurso()
  await ensureAgentsSchema(db)
  const r = await db.execute({
    sql: `
      SELECT
        t.site_id AS site_id,
        t.thread_id AS thread_id,
        t.created_at AS created_at,
        t.last_at AS last_at,
        s.name AS site_name,
        a.id AS agent_id,
        a.name AS agent_name
      FROM chat_widget_threads t
      JOIN chat_widget_sites s ON s.id = t.site_id
      JOIN chat_agents a ON a.id = s.agent_id
      WHERE t.claimed_user_id = ?
      ORDER BY t.last_at DESC
      LIMIT 200
    `,
    args: [userId],
  })
  return (r.rows as Array<Record<string, unknown>>).map((row) => ({
    siteId: String(row.site_id),
    threadId: String(row.thread_id),
    siteName: String(row.site_name),
    agentId: String(row.agent_id),
    agentName: String(row.agent_name),
    createdAt: String(row.created_at),
    lastAt: String(row.last_at),
  }))
}

export async function insertWidgetMessage(msg: {
  siteId: string
  threadId: string
  authorType: 'visitor' | 'agent'
  author: string
  body: string
  replyToId?: string | null
  id?: string
}): Promise<WidgetMessage> {
  const db = getTurso()
  await ensureAgentsSchema(db)
  const id = msg.id ?? crypto.randomUUID()
  const now = new Date().toISOString()
  await db.execute({
    sql: `
      INSERT INTO chat_widget_messages (
        id, site_id, thread_id, author_type, author, body, reply_to_id, created_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)
    `,
    args: [
      id,
      msg.siteId,
      msg.threadId,
      msg.authorType,
      msg.author.slice(0, 64),
      msg.body.slice(0, MAX_BODY_LEN),
      msg.replyToId ?? null,
      now,
    ],
  })
  await touchWidgetThread(msg.siteId, msg.threadId)
  return {
    id,
    siteId: msg.siteId,
    threadId: msg.threadId,
    authorType: msg.authorType,
    author: msg.author.slice(0, 64),
    body: msg.body.slice(0, MAX_BODY_LEN),
    replyToId: msg.replyToId ?? null,
    createdAt: now,
  }
}
