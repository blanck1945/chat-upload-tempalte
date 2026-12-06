import type { VercelRequest, VercelResponse } from '@vercel/node'
import {
  PIN_PATTERN,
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

    if (!isValidEmail(email)) {
      res.status(400).json({ ok: false, error: 'Email requerido' })
      return
    }

    const user = await findUserByEmail(email)

    // Probe: sólo email → indicar si el siguiente paso es PIN o password.
    if (!password && !pinRaw) {
      if (user && userHasPin(user)) {
        res.status(401).json({
          ok: false,
          authMode: 'pin',
          needsPin: true,
          error: 'Ingresá tu PIN de 6 caracteres',
        })
        return
      }
      // Email desconocido o sin PIN: mismo modo password (menos filtrado).
      res.status(401).json({
        ok: false,
        authMode: 'password',
        needsPinSetup: false,
        error: 'Ingresá tu contraseña',
      })
      return
    }

    // Con PIN ya seteado: login sólo con PIN (sin password).
    if (user && userHasPin(user)) {
      if (!pinRaw) {
        res.status(401).json({
          ok: false,
          authMode: 'pin',
          needsPin: true,
          error: 'Ingresá tu PIN de 6 caracteres',
        })
        return
      }
      if (!PIN_PATTERN.test(pinRaw)) {
        res.status(400).json({
          ok: false,
          authMode: 'pin',
          needsPin: true,
          error: 'PIN: exactamente 6 letras o números',
        })
        return
      }
      const pinOk = await verifySecret(pinRaw.toUpperCase(), user.pinHash)
      if (!pinOk) {
        res.status(401).json({
          ok: false,
          authMode: 'pin',
          needsPin: true,
          error: 'PIN incorrecto',
        })
        return
      }

      await touchLastLogin(user.id)
      const token = await signSession({ id: user.id, email: user.email })
      setSessionCookie(res, token)
      res.status(200).json({
        ok: true,
        authMode: 'pin',
        user: { id: user.id, email: user.email, createdAt: user.createdAt },
        needsPin: false,
        needsPinSetup: false,
      })
      return
    }

    // Sin PIN (o email inexistente): exige password.
    if (!password) {
      res.status(400).json({
        ok: false,
        authMode: 'password',
        error: 'Email y password requeridos',
      })
      return
    }

    if (!user || !(await verifySecret(password, user.passwordHash))) {
      res.status(401).json({
        ok: false,
        authMode: 'password',
        error: 'Credenciales inválidas',
      })
      return
    }

    // Password OK, sin PIN: setup o setear.
    if (!pinRaw) {
      res.status(401).json({
        ok: false,
        authMode: 'password',
        needsPinSetup: true,
        error: 'Definí un PIN de 6 letras o números para entrar de ahora en más.',
      })
      return
    }
    if (!PIN_PATTERN.test(pinRaw)) {
      res.status(400).json({
        ok: false,
        authMode: 'password',
        needsPinSetup: true,
        error: 'PIN: exactamente 6 letras o números',
      })
      return
    }

    const pinHash = await hashSecret(pinRaw.toUpperCase())
    await setUserPinHash(user.id, pinHash)
    await touchLastLogin(user.id)
    const token = await signSession({ id: user.id, email: user.email })
    setSessionCookie(res, token)
    res.status(200).json({
      ok: true,
      authMode: 'password',
      user: { id: user.id, email: user.email, createdAt: user.createdAt },
      needsPin: false,
      needsPinSetup: false,
    })
  } catch (err) {
    const { status, error } = publicAuthError(err)
    res.status(status).json({ ok: false, error })
  }
}
