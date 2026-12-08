import { PutObjectCommand, S3Client } from '@aws-sdk/client-s3'
import { getSignedUrl } from '@aws-sdk/s3-request-presigner'
import type { VercelRequest, VercelResponse } from '@vercel/node'
import { requireUser } from '../lib/auth.js'
import { applyCors } from '../lib/cors.js'

/**
 * Emite URL firmada PUT a S3. El binario no pasa por la function de Vercel
 * (límite ~4.5 MB); el cliente sube directo hasta MAX_BYTES.
 */
const MAX_BYTES = 100 * 1024 * 1024
const MAX_MB = MAX_BYTES / (1024 * 1024)
/** Archivos grandes en móvil 3G/4G: 60s expiraba a mitad del PUT → "Failed to fetch". */
const PRESIGN_TTL_SEC = 30 * 60

const DEFAULT_BUCKET = 'boogiepop-email-builder-653876198281'
const DEFAULT_REGION = 'us-east-1'
const DEFAULT_PREFIX = 'chat-attachments'

const ALLOWED: Record<string, string> = {
  'image/png': '.png',
  'image/jpeg': '.jpg',
  'image/jpg': '.jpg',
  'video/mp4': '.mp4',
  'application/zip': '.zip',
  'application/x-zip-compressed': '.zip',
}

type Body = {
  filename?: string
  contentType?: string
  bytes?: number
}

function sanitizeFileName(name: string, forcedExt: string): string {
  const base = name.split(/[/\\]/).pop() || 'file'
  const stem =
    base
      .replace(/\.[a-zA-Z0-9]+$/, '')
      .replace(/[^a-zA-Z0-9._-]+/g, '-')
      .replace(/^-+|-+$/g, '')
      .slice(0, 80) || 'file'
  const ext = forcedExt.toLowerCase().startsWith('.')
    ? forcedExt.toLowerCase()
    : `.${forcedExt.toLowerCase()}`
  return `${stem}${ext}`
}

function publicUrl(bucket: string, region: string, key: string): string {
  return `https://${bucket}.s3.${region}.amazonaws.com/${key}`
}

function resolveType(
  contentType: string,
  filename: string,
): { mime: string; ext: string } | null {
  let mime = contentType.trim().toLowerCase()
  if (mime === 'image/jpg') mime = 'image/jpeg'
  if (ALLOWED[mime]) return { mime, ext: ALLOWED[mime] }
  const lower = filename.toLowerCase()
  if (lower.endsWith('.png')) return { mime: 'image/png', ext: '.png' }
  if (lower.endsWith('.jpg') || lower.endsWith('.jpeg')) {
    return { mime: 'image/jpeg', ext: '.jpg' }
  }
  if (lower.endsWith('.mp4')) return { mime: 'video/mp4', ext: '.mp4' }
  if (lower.endsWith('.zip')) return { mime: 'application/zip', ext: '.zip' }
  return null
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

  const user = await requireUser(req, res)
  if (!user) return

  const accessKey = process.env.AWS_ACCESS_KEY_ID?.trim()
  const secretKey = process.env.AWS_SECRET_ACCESS_KEY?.trim()
  if (!accessKey || !secretKey) {
    res.status(503).json({
      ok: false,
      error: 'S3 no configurado (faltan credenciales AWS en Vercel).',
    })
    return
  }

  const body = (req.body ?? {}) as Body
  const filename = body.filename?.trim() || ''
  const resolved = resolveType(body.contentType || '', filename)
  if (!resolved) {
    res.status(400).json({
      ok: false,
      error: 'Solo se permiten png, jpg, mp4 o zip.',
    })
    return
  }

  const bytes = Number(body.bytes)
  if (!Number.isFinite(bytes) || bytes <= 0 || bytes > MAX_BYTES) {
    res.status(400).json({
      ok: false,
      error: `Archivo vacío o demasiado grande (máx ${MAX_MB} MB).`,
    })
    return
  }

  const bucket = process.env.EMAIL_S3_BUCKET?.trim() || DEFAULT_BUCKET
  const region = process.env.EMAIL_S3_REGION?.trim() || DEFAULT_REGION
  const prefix = (
    process.env.EMAIL_S3_PREFIX?.trim() || DEFAULT_PREFIX
  ).replace(/^\/+|\/+$/g, '')
  const fileName = sanitizeFileName(
    filename || `${Date.now()}-chat${resolved.ext}`,
    resolved.ext,
  )
  const key = `${prefix}/${Date.now()}-${fileName}`

  try {
    const client = new S3Client({
      region,
      credentials: {
        accessKeyId: accessKey,
        secretAccessKey: secretKey,
      },
    })
    // Solo Content-Type en la firma (el cliente DEBE reusar contentType de esta respuesta).
    // Sin ContentLength ni CacheControl en el comando — menos mismatch en móvil.
    const command = new PutObjectCommand({
      Bucket: bucket,
      Key: key,
      ContentType: resolved.mime,
    })
    const presignStart = Date.now()
    const uploadUrl = await getSignedUrl(client, command, {
      expiresIn: PRESIGN_TTL_SEC,
      signableHeaders: new Set(['content-type']),
    })
    res.setHeader('Server-Timing', `presign;dur=${Date.now() - presignStart}`)
    res.status(200).json({
      ok: true,
      uploadUrl,
      bucket,
      key,
      url: publicUrl(bucket, region, key),
      bytes,
      contentType: resolved.mime,
      name: fileName,
      expiresInSec: PRESIGN_TTL_SEC,
    })
  } catch (err) {
    res.status(500).json({
      ok: false,
      error: err instanceof Error ? err.message : String(err),
    })
  }
}
