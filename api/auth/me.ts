import type { VercelRequest, VercelResponse } from '@vercel/node'
import {
  clearSessionCookie,
  publicAuthError,
  readSessionCookie,
  requireUser,
  verifySessionToken,
} from '../../lib/auth.js'
import { applyCors } from '../../lib/cors.js'
import {
  findUserByEmail,
  setUserUsername,
  UsernameTakenError,
  UsernameValidationError,
  userHasPin,
} from '../../lib/users.js'

type PatchBody = { username?: string | null }

function publicUserShape(row: Awaited<ReturnType<typeof findUserByEmail>>) {
  if (!row) return null
  return {
    id: row.id,
    email: row.email,
    username: row.username,
    createdAt: row.createdAt,
    pinRequiredOnLogin: userHasPin(row),
  }
}

export default async function handler(
  req: VercelRequest,
  res: VercelResponse,
): Promise<void> {
  applyCors(req, res, 'GET, PATCH, OPTIONS')

  if (req.method === 'OPTIONS') {
    res.status(204).end()
    return
  }

  if (req.method === 'PATCH') {
    const session = await requireUser(req, res)
    if (!session) return
    try {
      const body = (req.body ?? {}) as PatchBody
      if (!('username' in body)) {
        res.status(400).json({
          ok: false,
          error: 'Falta el campo username (string o null).',
        })
        return
      }
      const raw = body.username
      if (raw !== null && typeof raw !== 'string') {
        res.status(400).json({
          ok: false,
          error: 'username debe ser string o null.',
        })
        return
      }
      await setUserUsername(session.id, raw)
      const row = await findUserByEmail(session.email)
      res.status(200).json({
        ok: true,
        user: publicUserShape(row),
      })
    } catch (err) {
      if (err instanceof UsernameValidationError) {
        res.status(400).json({ ok: false, error: err.message })
        return
      }
      if (err instanceof UsernameTakenError) {
        res.status(409).json({ ok: false, error: err.message })
        return
      }
      const { status, error } = publicAuthError(err)
      res.status(status).json({ ok: false, error })
    }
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
      user: publicUserShape(row),
    })
  } catch (err) {
    const { status, error } = publicAuthError(err)
    res.status(status).json({ ok: false, error })
  }
}