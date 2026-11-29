import type { VercelRequest, VercelResponse } from '@vercel/node'
import {
  PIN_PATTERN,
  accountNeedsPin,
  hashSecret,
  isValidEmail,
  normalizeEmail,
  publicAuthError,
  setSessionCookie,
  signSession,
  verifySecret,
} from '../../lib/auth.js'
import { applyCors } from '../../lib/cors.js'
import {
  findUserByEmail,
  setUserPinHash,
  touchLastLogin,
  userHasPin,
} from '../../lib/users.js'

type Body = {
  email?: string
  password?: string
  pin?: string
}

export default async function handler(
  req: VercelRequest,
  res: VercelResponse,
): Promise<void> {
  applyCors(req, res, 'POST, OPTIONS')
  if (req.method === 'OPTIONS') {
    res.status(204).end()
    return
  }
  if (req.method !== 'POST') {
    res.status(405).json({ ok: false, error: 'Método no permitido' })
    return
  }

  try {
    const body = (req.body ?? {}) as Body
    const email = normalizeEmail(body.email || '')
    const password = String(body.password || '')
    const pinRaw = body.pin != null ? String(body.pin).trim() : ''

    if (!isValidEmail(email) || !password) {
      res.status(400).json({ ok: false, error: 'Email y password requeridos' })
      return
    }

    const user = await findUserByEmail(email)
    if (!user || !(await verifySecret(password, user.passwordHash))) {
      res.status(401).json({ ok: false, error: 'Credenciales inválidas' })
      return
    }

    // Sin PIN: pedir seteo (email+pass ya validados).
    if (!userHasPin(user)) {
      if (!pinRaw) {
        res.status(401).json({
          ok: false,
          needsPinSetup: true,
          error:
            'Definí un PIN de 6 letras o números (lo vas a usar después de 3 días).',
        })
        return
      }
      if (!PIN_PATTERN.test(pinRaw)) {
        res.status(400).json({
          ok: false,
          needsPinSetup: true,
          error: 'PIN: exactamente 6 letras o números',
        })
        return
      }
      const pinHash = await hashSecret(pinRaw.toUpperCase())
      await setUserPinHash(user.id, pinHash)
    } else if (accountNeedsPin(user.createdAt)) {
      // Cuenta ≥3 días y ya tiene PIN: exigir verificación.
      if (!pinRaw) {
        res.status(401).json({
          ok: false,
          needsPin: true,
          error:
            'Esta cuenta tiene más de 3 días: ingresá el PIN de 6 caracteres',
        })
        return
      }
      if (!PIN_PATTERN.test(pinRaw)) {
        res.status(400).json({
          ok: false,
          needsPin: true,
          error: 'PIN: exactamente 6 letras o números',
        })
        return
      }
      const pinOk = await verifySecret(pinRaw.toUpperCase(), user.pinHash)
      if (!pinOk) {
        res.status(401).json({
          ok: false,
          needsPin: true,
          error: 'PIN incorrecto',
        })
        return
      }
    }

    await touchLastLogin(user.id)
    const token = await signSession({ id: user.id, email: user.email })
    setSessionCookie(res, token)
    res.status(200).json({
      ok: true,
      user: { id: user.id, email: user.email, createdAt: user.createdAt },
      needsPin: false,
      needsPinSetup: false,
    })
  } catch (err) {
    const { status, error } = publicAuthError(err)
    res.status(status).json({ ok: false, error })
  }
}
