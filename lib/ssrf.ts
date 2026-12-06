import { lookup } from 'node:dns/promises'
import { isIP } from 'node:net'

const MAX_REDIRECTS = 5

/** Unwrap ::ffff:a.b.c.d and ::ffff:7f00:1 (hex) to dotted IPv4. */
export function unwrapIpv4Mapped(ip: string): string {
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

export function isPrivateIp(ip: string): boolean {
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

export async function assertPublicUrl(
  raw: string,
  opts?: { httpsOnly?: boolean },
): Promise<URL> {
  let u: URL
  try {
    u = new URL(raw)
  } catch {
    throw new Error('URL inválida')
  }
  if (opts?.httpsOnly) {
    if (u.protocol !== 'https:') throw new Error('Sólo https')
  } else if (u.protocol !== 'http:' && u.protocol !== 'https:') {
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

export async function fetchPublicManual(
  start: URL,
  signal: AbortSignal,
  init: { method: string; headers: Record<string, string>; body?: string },
  opts?: { httpsOnly?: boolean },
): Promise<Response> {
  let current = start
  for (let hop = 0; hop <= MAX_REDIRECTS; hop++) {
    await assertPublicUrl(current.toString(), opts)
    const res = await fetch(current.toString(), {
      signal,
      redirect: 'manual',
      method: init.method,
      headers: init.headers,
      body: init.body,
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
    return res
  }
  throw new Error('Demasiados redirects')
}