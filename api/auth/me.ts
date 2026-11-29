import type { VercelRequest, VercelResponse } from '@vercel/node'
import {
  accountNeedsPin,
  clearSessionCookie,
  publicAuthError,
  readSessionCookie,
  verifySessionToken,
} from '../../lib/auth.js'
import { applyCors } from '../../lib/cors.js'
import { findUserByEmail } from '../../lib/users.js'

export default async function handler(
  req: VercelRequest,
  res: VercelResponse,
): Promise<void> {
  applyCors(req, res, 'GET, OPTIONS')

  if (req.method === 'OPTIONS') {
    res.status(204).end()
    return
  }
  if (req.method !== 'GET') {
    res.status(405).json({ ok: false, error: 'Método no permitido' })
    return
  }

  try {
    const token = readSessionCookie(req)
    if (!token) {
      res.status(200).json({ ok: true, user: null })
      return
    }
    const session = await verifySessionToken(token)
    if (!session) {
      clearSessionCookie(res)
      res.status(200).json({ ok: true, user: null })
      return
    }
    const row = await findUserByEmail(session.email)
    if (!row) {
      clearSessionCookie(res)
      res.status(200).json({ ok: true, user: null })
      return
    }
    res.status(200).json({
      ok: true,
      user: {
        id: row.id,
        email: row.email,
        createdAt: row.createdAt,
        pinRequiredOnLogin: accountNeedsPin(row.createdAt),
      },
    })
  } catch (err) {
    const { status, error } = publicAuthError(err)
    res.status(status).json({ ok: false, error })
  }
}
