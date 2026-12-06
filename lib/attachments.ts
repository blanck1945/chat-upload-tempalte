import { MAX_ATTACHMENTS, type ChatAttachment } from './turso.js'

const DEFAULT_BUCKET = 'boogiepop-email-builder-653876198281'
const DEFAULT_REGION = 'us-east-1'
const DEFAULT_PREFIX = 'chat-attachments'

export function allowedAttachmentUrl(url: string): boolean {
  try {
    const u = new URL(url)
    if (u.protocol !== 'https:') return false
    const bucket = process.env.EMAIL_S3_BUCKET?.trim() || DEFAULT_BUCKET
    const region = process.env.EMAIL_S3_REGION?.trim() || DEFAULT_REGION
    const prefix = (
      process.env.EMAIL_S3_PREFIX?.trim() || DEFAULT_PREFIX
    ).replace(/^\/+|\/+$/g, '')
    const expectedHost = `${bucket}.s3.${region}.amazonaws.com`
    if (u.hostname !== expectedHost) return false
    const path = decodeURIComponent(u.pathname.replace(/^\//, ''))
    return path.startsWith(`${prefix}/`)
  } catch {
    return false
  }
}

export function normalizeAttachments(raw: unknown): ChatAttachment[] {
  if (!Array.isArray(raw)) return []
  return raw
    .filter(
      (a) =>
        a &&
        typeof a === 'object' &&
        typeof (a as ChatAttachment).url === 'string' &&
        typeof (a as ChatAttachment).name === 'string',
    )
    .slice(0, MAX_ATTACHMENTS)
    .map((a) => {
      const item = a as ChatAttachment
      return {
        url: String(item.url).trim(),
        name: String(item.name).trim().slice(0, 200),
        contentType: String(item.contentType || 'application/octet-stream'),
        bytes: Number(item.bytes) || 0,
      }
    })
    .filter((a) => allowedAttachmentUrl(a.url) && a.name)
}