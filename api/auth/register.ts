import type { VercelRequest, VercelResponse } from '@vercel/node'
import {
  MIN_PASSWORD_LEN,
  hashSecret,
  isValidEmail,
  normalizeEmail,
  publicAuthError,
} from '../../lib/auth.js'
import { applyCors } from '../../lib/cors.js'
import { createUser, findUserByEmail } from '../../lib/users.js'

type Body = {
  email?: string
  password?: string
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

    if (!isValidEmail(email)) {
      res.status(400).json({ ok: false, error: 'Email inválido' })
      return
    }
    if (password.length < MIN_PASSWORD_LEN) {
      res.status(400).json({
        ok: false,
        error: `Password mínimo ${MIN_PASSWORD_LEN} caracteres`,
      })
      return
    }

    const existing = await findUserByEmail(email)
    if (existing) {
      res.status(409).json({ ok: false, error: 'Email ya registrado' })
      return
    }

    const passwordHash = await hashSecret(password)
    const user = await createUser({ email, passwordHash })
    // Sin sesión hasta setear PIN en el login (email+pass+pin).
    res.status(201).json({
      ok: true,
      user: { id: user.id, email: user.email, createdAt: user.createdAt },
      needsPinSetup: true,
    })
  } catch (err) {
    const { status, error } = publicAuthError(err)
    res.status(status).json({ ok: false, error })
  }
}
