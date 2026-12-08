/**
 * Métricas de performance del chat: ring buffer en memoria + persistencia
 * liviana en localStorage. Pensado para instrumentar fetch/XHR/SSE sin
 * agregar una función serverless nueva (ver límite de 12 en Vercel Hobby).
 */

export type PerfKind =
  | 'chat.load'
  | 'chat.loadOlder'
  | 'chat.send'
  | 'chat.roomSwitch'
  | 'upload.presign'
  | 'upload.put'
  | 'upload.total'
  | 'sse.connect'

export type PerfMeta = Record<string, string | number | boolean>

export type PerfEntry = {
  id: string
  kind: PerfKind
  ms: number
  at: string
  meta?: PerfMeta
}

export type PerfSummary = {
  count: number
  p50: number
  p95: number
  mean: number
  last: number
}

const STORAGE_KEY = 'bridge:perf.v1'
const MAX_MEMORY = 200
const MAX_PERSIST = 100

function now(): number {
  return typeof performance !== 'undefined' && typeof performance.now === 'function'
    ? performance.now()
    : Date.now()
}

function genId(): string {
  try {
    return crypto.randomUUID()
  } catch {
    return `${Date.now()}-${Math.random().toString(36).slice(2)}`
  }
}

function isPerfEntry(v: unknown): v is PerfEntry {
  return (
    !!v &&
    typeof v === 'object' &&
    typeof (v as PerfEntry).id === 'string' &&
    typeof (v as PerfEntry).kind === 'string' &&
    typeof (v as PerfEntry).ms === 'number' &&
    typeof (v as PerfEntry).at === 'string'
  )
}

function loadPersisted(): PerfEntry[] {
  if (typeof localStorage === 'undefined') return []
  try {
    const raw = localStorage.getItem(STORAGE_KEY)
    if (!raw) return []
    const parsed = JSON.parse(raw) as unknown
    if (!Array.isArray(parsed)) return []
    return parsed.filter(isPerfEntry)
  } catch {
    return []
  }
}

let buffer: PerfEntry[] = loadPersisted()
let persistTimer: ReturnType<typeof setTimeout> | null = null

function schedulePersist(): void {
  if (typeof window === 'undefined') return
  if (persistTimer) return
  persistTimer = setTimeout(() => {
    persistTimer = null
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(buffer.slice(-MAX_PERSIST)))
    } catch {
      /* cuota llena / modo privado: no es crítico */
    }
  }, 200)
}

/** Agrega una medición al ring buffer (máx 200 en memoria, últimas 100 persistidas). */
export function record(kind: PerfKind, ms: number, meta?: PerfMeta): PerfEntry {
  const entry: PerfEntry = {
    id: genId(),
    kind,
    ms: Math.max(0, ms),
    at: new Date().toISOString(),
    ...(meta ? { meta } : {}),
  }
  buffer.push(entry)
  if (buffer.length > MAX_MEMORY) buffer = buffer.slice(-MAX_MEMORY)
  schedulePersist()
  return entry
}

/**
 * `const end = startTimer('chat.load', { room }); … ; end({ ok: true })`
 * Devuelve una función `end` que cierra el timer, registra la medición y
 * retorna los ms transcurridos.
 */
export function startTimer(
  kind: PerfKind,
  meta?: PerfMeta,
): (extraMeta?: PerfMeta) => number {
  const start = now()
  return (extraMeta?: PerfMeta) => {
    const ms = now() - start
    const merged =
      meta || extraMeta ? { ...(meta ?? {}), ...(extraMeta ?? {}) } : undefined
    record(kind, ms, merged)
    return ms
  }
}

function percentile(sortedAsc: number[], p: number): number {
  if (!sortedAsc.length) return 0
  const rank = (p / 100) * (sortedAsc.length - 1)
  const lo = Math.floor(rank)
  const hi = Math.ceil(rank)
  if (lo === hi) return sortedAsc[lo]!
  const frac = rank - lo
  return sortedAsc[lo]! + (sortedAsc[hi]! - sortedAsc[lo]!) * frac
}

/** Resumen de una `kind`: cantidad, p50/p95, media y último valor. */
export function summarize(kind: PerfKind): PerfSummary {
  const list = buffer.filter((e) => e.kind === kind)
  if (!list.length) return { count: 0, p50: 0, p95: 0, mean: 0, last: 0 }
  const sorted = list.map((e) => e.ms).sort((a, b) => a - b)
  const sum = sorted.reduce((a, b) => a + b, 0)
  return {
    count: list.length,
    p50: percentile(sorted, 50),
    p95: percentile(sorted, 95),
    mean: sum / sorted.length,
    last: list[list.length - 1]!.ms,
  }
}

/** Resumen por cada `kind` presente en el buffer — usado por el PerfPanel. */
export function summarizeAll(): Record<string, PerfSummary> {
  const kinds = Array.from(new Set(buffer.map((e) => e.kind)))
  const out: Record<string, PerfSummary> = {}
  for (const k of kinds) out[k] = summarize(k)
  return out
}

/** Copia de todas las entradas en memoria (orden de inserción, más viejo primero). */
export function getEntries(): PerfEntry[] {
  return [...buffer]
}

/** Limpia memoria + localStorage. */
export function clear(): void {
  buffer = []
  if (persistTimer) {
    clearTimeout(persistTimer)
    persistTimer = null
  }
  try {
    localStorage.removeItem(STORAGE_KEY)
  } catch {
    /* ignore */
  }
}

/** JSON legible para pegar en un issue/chat de soporte. */
export function exportJson(): string {
  return JSON.stringify(
    {
      exportedAt: new Date().toISOString(),
      summary: summarizeAll(),
      entries: buffer,
    },
    null,
    2,
  )
}

/**
 * Parsea un header `Server-Timing: db;dur=12.3, presign;dur=5.1` en
 * `{ db: 12.3, presign: 5.1 }`. Soporta comillas opcionales en el valor.
 */
export function parseServerTiming(
  header: string | null | undefined,
): Record<string, number> {
  if (!header) return {}
  const out: Record<string, number> = {}
  for (const part of header.split(',')) {
    const segs = part.split(';').map((s) => s.trim())
    const name = segs[0]
    if (!name) continue
    for (const seg of segs.slice(1)) {
      const m = /^dur=["']?([\d.]+)["']?$/i.exec(seg)
      if (m) {
        out[name] = Number(m[1])
        break
      }
    }
  }
  return out
}
