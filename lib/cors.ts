import type { VercelRequest, VercelResponse } from '@vercel/node'

const DEFAULT_ORIGINS = [
  'https://chat-upload-tempalte.vercel.app',
  'http://localhost:5210',
  'http://127.0.0.1:5210',
]

function allowedOrigins(): string[] {
  const extra = (process.env.CHAT_CORS_ORIGINS || '')
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean)
  return [...new Set([...DEFAULT_ORIGINS, ...extra])]
}

/** Reflect only allowlisted Origin (never `*`) for credentialed APIs. */
export function applyCors(
  req: VercelRequest,
  res: VercelResponse,
  methods: string,
): void {
  const origin = String(req.headers.origin || '')
  if (origin && allowedOrigins().includes(origin)) {
    res.setHeader('Access-Control-Allow-Origin', origin)
    res.setHeader('Vary', 'Origin')
    res.setHeader('Access-Control-Allow-Credentials', 'true')
  }
  res.setHeader('Access-Control-Allow-Methods', methods)
  res.setHeader(
    'Access-Control-Allow-Headers',
    'Content-Type, X-Setup-Token',
  )
  // Server-Timing no se expone por defecto en respuestas CORS; sin esto
  // `res.headers.get('Server-Timing')` da null en el cliente cross-origin.
  res.setHeader('Access-Control-Expose-Headers', 'Server-Timing')
}
