import { createHash, randomBytes, timingSafeEqual } from 'node:crypto'
import type { VercelRequest, VercelResponse } from '@vercel/node'
import {
  MIN_PASSWORD_LEN,
  emailFingerprint,
  hashSecret,
  isValidEmail,
  normalizeEmail,
  publicAuthError,
} from '../../lib/auth.js'
import {
  clearUserPin,
  findUserByEmail,
  setUserPasswordHash,
} from '../../lib/users.js'

type Body = { email?: string; newPassword?: string; clearPin?: boolean }

function tokenMatches(got: string, expected: string): boolean {
  const a = createHash('sha256').update(got).digest()
  const b = createHash('sha256').update(expected).digest()
  return timingSafeEqual(a, b)
}

export default async function handler(
  req: VercelRequest,
  res: VercelResponse,
): Promise<void> {
  if (req.method !== 'POST') {
    res.status(405).json({ ok: false, error: 'POST only' })
    return
  }

  const expected = process.env.CHAT_ADMIN_TOKEN?.trim()
  if (!expected || expected.length < 16) {
    res.status(503).json({
      ok: false,
      error: 'CHAT_ADMIN_TOKEN no configurado (endpoint deshabilitado).',
    })
    return
  }

  const got = String(req.headers['x-admin-token'] || '')
  if (!got || !tokenMatches(got, expected)) {
    res.status(401).json({ ok: false, error: 'Unauthorized' })
    return
  }

  try {
    const body = (req.body ?? {}) as Body
    const email = normalizeEmail(body.email || '')
    if (!isValidEmail(email)) {
      res.status(400).json({ ok: false, error: 'Email inválido' })
      return
    }

    const newPasswordRaw =
      body.newPassword != null ? String(body.newPassword) : undefined
    if (
      newPasswordRaw !== undefined &&
      newPasswordRaw.length < MIN_PASSWORD_LEN
    ) {
      res.status(400).json({
        ok: false,
        error: 'Password mínimo 8 caracteres',
      })
      return
    }

    const user = await findUserByEmail(email)
    if (!user) {
      res.status(404).json({ ok: false, error: 'Usuario no encontrado' })
      return
    }

    const plain =
      newPasswordRaw ?? randomBytes(12).toString('base64url')
    await setUserPasswordHash(user.id, await hashSecret(plain))

    const pinCleared = body.clearPin === true
    if (pinCleared) {
      await clearUserPin(user.id)
    }

    console.info('[admin] password reset', emailFingerprint(email), {
      pinCleared,
    })

    res.setHeader('Cache-Control', 'no-store')
    res.status(200).json({
      ok: true,
      email,
      pinCleared,
      ...(newPasswordRaw ? {} : { tempPassword: plain }),
    })
  } catch (err) {
    const { status, error } = publicAuthError(err)
    res.status(status).json({ ok: false, error })
  }
}