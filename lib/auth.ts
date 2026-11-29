import { createHash, randomBytes, scrypt, timingSafeEqual } from 'node:crypto'
import { promisify } from 'node:util'
import { SignJWT, jwtVerify } from 'jose'
import type { VercelRequest, VercelResponse } from '@vercel/node'

const scryptAsync = promisify(scrypt)

export const COOKIE_NAME = 'chat_session'
export const SESSION_DAYS = 7
export const PIN_REQUIRED_AFTER_MS = 3 * 24 * 60 * 60 * 1000
export const PIN_PATTERN = /^[a-zA-Z0-9]{6}$/
export const MIN_PASSWORD_LEN = 8

export type SessionUser = {
  id: string
  email: string
}

function getSecretKey(): Uint8Array {
  const secret = process.env.CHAT_AUTH_SECRET?.trim()
  if (!secret || secret.length < 16) {
    throw new Error(
      'CHAT_AUTH_SECRET no configurado (mín. 16 caracteres) en Vercel/env.',
    )
  }
  return new TextEncoder().encode(secret)
}

export async function hashSecret(plain: string): Promise<string> {
  const salt = randomBytes(16)
  const derived = (await scryptAsync(plain, salt, 64)) as Buffer
  return `scrypt$${salt.toString('base64url')}$${derived.toString('base64url')}`
}

export async function verifySecret(
  plain: string,
  stored: string,
): Promise<boolean> {
  const parts = stored.split('$')
  if (parts.length !== 3 || parts[0] !== 'scrypt') return false
  const salt = Buffer.from(parts[1], 'base64url')
  const expected = Buffer.from(parts[2], 'base64url')
  const derived = (await scryptAsync(plain, salt, expected.length)) as Buffer
  if (derived.length !== expected.length) return false
  return timingSafeEqual(derived, expected)
}

export function normalizeEmail(email: string): string {
  return email.trim().toLowerCase()
}

export function isValidEmail(email: string): boolean {
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) && email.length <= 200
}

export function accountNeedsPin(createdAtIso: string, now = Date.now()): boolean {
  const created = new Date(createdAtIso).getTime()
  if (Number.isNaN(created)) return true
  return now - created >= PIN_REQUIRED_AFTER_MS
}

export async function signSession(user: SessionUser): Promise<string> {
  return new SignJWT({ email: user.email })
    .setProtectedHeader({ alg: 'HS256' })
    .setSubject(user.id)
    .setIssuedAt()
    .setExpirationTime(`${SESSION_DAYS}d`)
    .sign(getSecretKey())
}

export async function verifySessionToken(
  token: string,
): Promise<SessionUser | null> {
  try {
    const { payload } = await jwtVerify(token, getSecretKey())
    const id = typeof payload.sub === 'string' ? payload.sub : ''
    const email = typeof payload.email === 'string' ? payload.email : ''
    if (!id || !email) return null
    return { id, email }
  } catch {
    return null
  }
}

function parseCookies(header: string | undefined): Record<string, string> {
  if (!header) return {}
  const out: Record<string, string> = {}
  for (const part of header.split(';')) {
    const i = part.indexOf('=')
    if (i <= 0) continue
    const k = part.slice(0, i).trim()
    const v = part.slice(i + 1).trim()
    out[k] = decodeURIComponent(v)
  }
  return out
}

export function readSessionCookie(req: VercelRequest): string | null {
  const cookies = parseCookies(req.headers.cookie)
  return cookies[COOKIE_NAME] || null
}

export function setSessionCookie(res: VercelResponse, token: string): void {
  const maxAge = SESSION_DAYS * 24 * 60 * 60
  const secure = process.env.NODE_ENV === 'production' || process.env.VERCEL === '1'
  const parts = [
    `${COOKIE_NAME}=${encodeURIComponent(token)}`,
    'Path=/',
    'HttpOnly',
    'SameSite=Lax',
    `Max-Age=${maxAge}`,
  ]
  if (secure) parts.push('Secure')
  res.setHeader('Set-Cookie', parts.join('; '))
}

export function clearSessionCookie(res: VercelResponse): void {
  const secure = process.env.NODE_ENV === 'production' || process.env.VERCEL === '1'
  const parts = [
    `${COOKIE_NAME}=`,
    'Path=/',
    'HttpOnly',
    'SameSite=Lax',
    'Max-Age=0',
  ]
  if (secure) parts.push('Secure')
  res.setHeader('Set-Cookie', parts.join('; '))
}

export async function requireUser(
  req: VercelRequest,
  res: VercelResponse,
): Promise<SessionUser | null> {
  const token = readSessionCookie(req)
  if (!token) {
    res.status(401).json({ ok: false, error: 'No autenticado' })
    return null
  }
  const user = await verifySessionToken(token)
  if (!user) {
    clearSessionCookie(res)
    res.status(401).json({ ok: false, error: 'Sesión inválida' })
    return null
  }
  return user
}

/** Fingerprint estable para logs (no PII cruda). */
export function emailFingerprint(email: string): string {
  return createHash('sha256').update(normalizeEmail(email)).digest('hex').slice(0, 12)
}

/** Mensaje seguro para el cliente (sin stack / internals). */
export function publicAuthError(err: unknown): {
  status: number
  error: string
} {
  const message = err instanceof Error ? err.message : String(err)
  if (/CHAT_AUTH_SECRET/i.test(message)) {
    return { status: 503, error: 'Auth no configurado en el servidor.' }
  }
  if (/Turso/i.test(message)) {
    return { status: 503, error: 'Base de datos no disponible.' }
  }
  console.error('[auth]', message)
  return { status: 500, error: 'Error interno. Reintentá.' }
}
