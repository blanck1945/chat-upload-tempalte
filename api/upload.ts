import { PutObjectCommand, S3Client } from '@aws-sdk/client-s3'
import type { VercelRequest, VercelResponse } from '@vercel/node'

export const config = {
  api: {
    bodyParser: {
      // Base64 ~33% más grande que el archivo; 14mb cubre ~10 MB binarios.
      sizeLimit: '14mb',
    },
  },
}

const MAX_BYTES = 10 * 1024 * 1024

const DEFAULT_BUCKET = 'boogiepop-email-builder-653876198281'
const DEFAULT_REGION = 'us-east-1'
const DEFAULT_PREFIX = 'chat-attachments'

const ALLOWED: Record<string, string> = {
  'image/png': '.png',
  'image/jpeg': '.jpg',
  'image/jpg': '.jpg',
  'application/zip': '.zip',
  'application/x-zip-compressed': '.zip',
}

type Body = {
  filename?: string
  contentType?: string
  dataBase64?: string
}

function sanitizeFileName(name: string, fallbackExt: string): string {
  const base = name.split(/[/\\]/).pop() || 'file'
  const extMatch = /\.[a-zA-Z0-9]+$/.exec(base)
  const ext = (extMatch?.[0] || fallbackExt).toLowerCase()
  const stem =
    base
      .replace(/\.[a-zA-Z0-9]+$/, '')
      .replace(/[^a-zA-Z0-9._-]+/g, '-')
      .replace(/^-+|-+$/g, '')
      .slice(0, 80) || 'file'
  return `${stem}${ext}`
}

function publicUrl(bucket: string, region: string, key: string): string {
  return `https://${bucket}.s3.${region}.amazonaws.com/${key}`
}

function resolveType(
  contentType: string,
  filename: string,
): { mime: string; ext: string } | null {
  const mime = contentType.trim().toLowerCase()
  if (ALLOWED[mime]) return { mime, ext: ALLOWED[mime] }
  const lower = filename.toLowerCase()
  if (lower.endsWith('.png')) return { mime: 'image/png', ext: '.png' }
  if (lower.endsWith('.jpg') || lower.endsWith('.jpeg')) {
    return { mime: 'image/jpeg', ext: '.jpg' }
  }
  if (lower.endsWith('.zip')) return { mime: 'application/zip', ext: '.zip' }
  return null
}

export default async function handler(
  req: VercelRequest,
  res: VercelResponse,
): Promise<void> {
  res.setHeader('Access-Control-Allow-Origin', '*')
  res.setHeader('Access-Control-Allow-Methods', 'POST, OPTIONS')
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type')

  if (req.method === 'OPTIONS') {
    res.status(204).end()
    return
  }
  if (req.method !== 'POST') {
    res.status(405).json({ ok: false, error: 'Método no permitido' })
    return
  }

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
      error: 'Solo se permiten png, jpg o zip.',
    })
    return
  }

  const rawB64 = (body.dataBase64 || '').replace(/^data:[^;]+;base64,/, '')
  if (!rawB64) {
    res.status(400).json({ ok: false, error: 'dataBase64 requerido' })
    return
  }

  let buf: Buffer
  try {
    buf = Buffer.from(rawB64, 'base64')
  } catch {
    res.status(400).json({ ok: false, error: 'Base64 inválido' })
    return
  }
  if (buf.length === 0 || buf.length > MAX_BYTES) {
    res.status(400).json({
      ok: false,
      error: 'Archivo vacío o demasiado grande (máx 10 MB).',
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
    await client.send(
      new PutObjectCommand({
        Bucket: bucket,
        Key: key,
        Body: buf,
        ContentType: resolved.mime,
        CacheControl: 'public, max-age=31536000',
      }),
    )
    res.status(200).json({
      ok: true,
      bucket,
      key,
      url: publicUrl(bucket, region, key),
      bytes: buf.length,
      contentType: resolved.mime,
      name: fileName,
    })
  } catch (err) {
    res.status(500).json({
      ok: false,
      error: err instanceof Error ? err.message : String(err),
    })
  }
}
