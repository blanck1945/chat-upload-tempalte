import type { VercelRequest, VercelResponse } from '@vercel/node'
import { requireUser } from '../lib/auth.js'
import { applyCors } from '../lib/cors.js'
import { lookup } from 'node:dns/promises'
import { isIP } from 'node:net'

export type UnfurlResult = {
  url: string
  title?: string
  description?: string
  image?: string
  siteName?: string
  favicon?: string
  kind?: 'twitter' | 'og' | 'basic'
  author?: string
  media?: Array<{ type: 'image' | 'video'; url: string }>
}

const FETCH_MS = 8_000
const MAX_HTML_BYTES = 512_000
const MAX_REDIRECTS = 5
const URL_RE = /^https?:\/\//i

type Body = { url?: string }

function unwrapIpv4Mapped(ip: string): string {
  const dotted = ip.match(/^::ffff:(\d+\.\d+\.\d+\.\d+)$/i)
  if (dotted?.[1]) return dotted[1]
  const hex = ip.match(/^::ffff:([0-9a-f]{1,4}):([0-9a-f]{1,4})$/i)
  if (hex) {
    const hi = Number.parseInt(hex[1]!, 16)
    const lo = Number.parseInt(hex[2]!, 16)
    if (Number.isFinite(hi) && Number.isFinite(lo)) {
      return `${(hi >> 8) & 0xff}.${hi & 0xff}.${(lo >> 8) & 0xff}.${lo & 0xff}`
    }
  }
  return ip
}

function isPrivateIp(ip: string): boolean {
  // Node/DNS: "::ffff:a.b.c.d" or hex "::ffff:7f00:1"
  const normalized = unwrapIpv4Mapped(ip)
  if (normalized === '::1' || normalized === '0.0.0.0') return true
  if (
    normalized.startsWith('127.') ||
    normalized.startsWith('10.') ||
    normalized.startsWith('192.168.')
  )
    return true
  if (/^172\.(1[6-9]|2\d|3[0-1])\./.test(normalized)) return true
  if (
    normalized.startsWith('169.254.') ||
    normalized.startsWith('fc') ||
    normalized.startsWith('fd')
  )
    return true
  if (normalized.startsWith('fe80:')) return true
  return false
}

/** Read at most `maxBytes` from the response; cancel the stream beyond that. */
async function readBodyCapped(
  res: Response,
  maxBytes: number,
): Promise<Uint8Array> {
  const cl = res.headers.get('content-length')
  if (cl) {
    const n = Number(cl)
    if (Number.isFinite(n) && n > maxBytes) {
      throw new Error('Respuesta demasiado grande')
    }
  }
  if (!res.body) {
    const buf = await res.arrayBuffer()
    return new Uint8Array(buf.byteLength > maxBytes ? buf.slice(0, maxBytes) : buf)
  }
  const reader = res.body.getReader()
  const chunks: Uint8Array[] = []
  let total = 0
  try {
    while (true) {
      const { done, value } = await reader.read()
      if (done) break
      if (!value?.byteLength) continue
      const room = maxBytes - total
      if (room <= 0) {
        await reader.cancel()
        break
      }
      if (value.byteLength > room) {
        chunks.push(value.slice(0, room))
        total += room
        await reader.cancel()
        break
      }
      chunks.push(value)
      total += value.byteLength
    }
  } catch (err) {
    try {
      await reader.cancel()
    } catch {
      /* ignore */
    }
    throw err
  }
  const out = new Uint8Array(total)
  let offset = 0
  for (const c of chunks) {
    out.set(c, offset)
    offset += c.byteLength
  }
  return out
}

/**
 * Fetch with redirect:'manual'. Re-run assertPublicUrl on every Location
 * so a public host cannot 302 into RFC1918 / metadata IPs.
 */
async function fetchPublic(
  start: URL,
  signal: AbortSignal,
  headers: Record<string, string>,
): Promise<{ finalUrl: URL; res: Response }> {
  let current = start
  for (let hop = 0; hop <= MAX_REDIRECTS; hop++) {
    await assertPublicUrl(current.toString())
    const res = await fetch(current.toString(), {
      signal,
      redirect: 'manual',
      headers,
    })
    if (res.status >= 300 && res.status < 400) {
      const loc = res.headers.get('location')
      if (!loc) throw new Error('Redirect sin Location')
      try {
        current = new URL(loc, current)
      } catch {
        throw new Error('URL inválida')
      }
      continue
    }
    return { finalUrl: current, res }
  }
  throw new Error('Demasiados redirects')
}

async function assertPublicUrl(raw: string): Promise<URL> {
  let u: URL
  try {
    u = new URL(raw)
  } catch {
    throw new Error('URL inválida')
  }
  if (u.protocol !== 'http:' && u.protocol !== 'https:') {
    throw new Error('Sólo http/https')
  }
  if (u.username || u.password) throw new Error('URL con credenciales')
  const host = u.hostname
  if (host === 'localhost' || host.endsWith('.localhost')) {
    throw new Error('Host no permitido')
  }
  if (isIP(host)) {
    if (isPrivateIp(host)) throw new Error('Host no permitido')
    return u
  }
  const records = await lookup(host, { all: true, verbatim: true })
  for (const r of records) {
    if (isPrivateIp(r.address)) throw new Error('Host no permitido')
  }
  return u
}

function metaContent(html: string, keys: string[]): string | undefined {
  for (const key of keys) {
    const reProp = new RegExp(
      `<meta[^>]+(?:property|name)=["']${key}["'][^>]+content=["']([^"']+)["']`,
      'i',
    )
    const reProp2 = new RegExp(
      `<meta[^>]+content=["']([^"']+)["'][^>]+(?:property|name)=["']${key}["']`,
      'i',
    )
    const m = html.match(reProp) || html.match(reProp2)
    if (m?.[1]) return decodeHtml(m[1].trim())
  }
  return undefined
}

function decodeHtml(s: string): string {
  return s
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
}

function titleFromHtml(html: string): string | undefined {
  const m = html.match(/<title[^>]*>([^<]*)<\/title>/i)
  return m?.[1] ? decodeHtml(m[1].trim()) : undefined
}

function parseTwitterStatus(url: string): { user?: string; id: string } | null {
  try {
    const u = new URL(url)
    const host = u.hostname.replace(/^www\./, '')
    if (
      host !== 'twitter.com' &&
      host !== 'x.com' &&
      host !== 'mobile.twitter.com' &&
      host !== 'mobile.x.com'
    ) {
      return null
    }
    const m = u.pathname.match(/\/(?:i\/web\/)?status(?:es)?\/(\d+)/i)
    if (m?.[1]) return { id: m[1] }
    const m2 = u.pathname.match(/\/([A-Za-z0-9_]+)\/status(?:es)?\/(\d+)/i)
    if (m2?.[2]) return { user: m2[1], id: m2[2] }
    return null
  } catch {
    return null
  }
}

async function unfurlTwitter(statusId: string): Promise<UnfurlResult | null> {
  const endpoint = `https://api.fxtwitter.com/status/${statusId}`
  const ctrl = new AbortController()
  const t = setTimeout(() => ctrl.abort(), FETCH_MS)
  try {
    const res = await fetch(endpoint, {
      signal: ctrl.signal,
      headers: { Accept: 'application/json', 'User-Agent': 'CanalChatUnfurl/1.0' },
    })
    if (!res.ok) return null
    const data = (await res.json()) as {
      code?: number
      tweet?: {
        url?: string
        text?: string
        author?: { name?: string; screen_name?: string; avatar_url?: string }
        media?: {
          photos?: Array<{ url?: string }>
          videos?: Array<{ url?: string; thumbnail_url?: string }>
        }
        replying_to?: string | null
      }
    }
    const tweet = data.tweet
    if (!tweet) return null
    const media: UnfurlResult['media'] = []
    for (const p of tweet.media?.photos || []) {
      if (p.url) media.push({ type: 'image', url: p.url })
    }
    for (const v of tweet.media?.videos || []) {
      if (v.url) media.push({ type: 'video', url: v.url })
      else if (v.thumbnail_url)
        media.push({ type: 'image', url: v.thumbnail_url })
    }
    const handle = tweet.author?.screen_name
      ? `@${tweet.author.screen_name}`
      : undefined
    return {
      url: tweet.url || `https://x.com/i/status/${statusId}`,
      title: tweet.author?.name
        ? `${tweet.author.name}${handle ? ` (${handle})` : ''}`
        : handle || 'Post en X',
      description: tweet.text || undefined,
      image: media.find((m) => m.type === 'image')?.url,
      siteName: 'X',
      favicon: 'https://abs.twimg.com/favicons/twitter.3.ico',
      kind: 'twitter',
      author: handle,
      media: media.length ? media : undefined,
    }
  } catch {
    return null
  } finally {
    clearTimeout(t)
  }
}

async function unfurlOg(pageUrl: URL): Promise<UnfurlResult> {
  const ctrl = new AbortController()
  const t = setTimeout(() => ctrl.abort(), FETCH_MS)
  try {
    const { finalUrl, res } = await fetchPublic(pageUrl, ctrl.signal, {
      Accept: 'text/html,application/xhtml+xml',
      'User-Agent':
        'Mozilla/5.0 (compatible; CanalChatUnfurl/1.0; +https://chat-upload-tempalte.vercel.app)',
    })
    const ctype = res.headers.get('content-type') || ''
    if (!res.ok) {
      return {
        url: finalUrl.toString(),
        title: finalUrl.hostname,
        siteName: finalUrl.hostname,
        kind: 'basic',
      }
    }
    if (!/text\/html|application\/xhtml/i.test(ctype)) {
      return {
        url: finalUrl.toString(),
        title: finalUrl.hostname,
        siteName: finalUrl.hostname,
        kind: 'basic',
      }
    }
    const bytes = await readBodyCapped(res, MAX_HTML_BYTES)
    const html = new TextDecoder('utf-8', { fatal: false }).decode(bytes)

    const title =
      metaContent(html, ['og:title', 'twitter:title']) || titleFromHtml(html)
    const description = metaContent(html, [
      'og:description',
      'twitter:description',
      'description',
    ])
    let image = metaContent(html, [
      'og:image',
      'og:image:url',
      'twitter:image',
      'twitter:image:src',
    ])
    if (image) {
      try {
        image = new URL(image, finalUrl).toString()
      } catch {
        image = undefined
      }
    }
    const siteName =
      metaContent(html, ['og:site_name']) ||
      finalUrl.hostname.replace(/^www\./, '')
    let favicon = metaContent(html, ['msapplication-TileImage'])
    const iconMatch = html.match(
      /<link[^>]+rel=["'](?:shortcut )?icon["'][^>]+href=["']([^"']+)["']/i,
    )
    if (!favicon && iconMatch?.[1]) favicon = iconMatch[1]
    if (favicon) {
      try {
        favicon = new URL(favicon, finalUrl).toString()
      } catch {
        favicon = undefined
      }
    }

    return {
      url: finalUrl.toString(),
      title: title || finalUrl.hostname,
      description,
      image,
      siteName,
      favicon,
      kind: title || description || image ? 'og' : 'basic',
    }
  } finally {
    clearTimeout(t)
  }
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

  try {
    const body = (req.body ?? {}) as Body
    const raw = String(body.url || '').trim()
    if (!raw || !URL_RE.test(raw) || raw.length > 2000) {
      res.status(400).json({ ok: false, error: 'URL inválida' })
      return
    }

    const tw = parseTwitterStatus(raw)
    if (tw) {
      const preview = await unfurlTwitter(tw.id)
      if (preview) {
        res.status(200).json({ ok: true, preview })
        return
      }
    }

    const pageUrl = await assertPublicUrl(raw)
    const preview = await unfurlOg(pageUrl)
    res.status(200).json({ ok: true, preview })
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err)
    const status =
      /no permitido|inválida|credenciales|demasiado grande|demasiados redirects|redirect sin/i.test(
        message,
      )
        ? 400
        : 502
    res.status(status).json({
      ok: false,
      error: status === 400 ? message : 'No se pudo obtener la vista previa',
    })
  }
}
