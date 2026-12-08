import { parseServerTiming, startTimer } from './perf'

export type ChatAttachment = {
  url: string
  name: string
  contentType: string
  bytes: number
}

export type AuthorType = 'human' | 'agent' | 'legacy'

export type ChatMessage = {
  id: string
  author: string
  authorType?: AuthorType
  authorId?: string | null
  replyToId?: string | null
  roomId?: string
  body: string
  attachments?: ChatAttachment[]
  createdAt: string
}

export type PendingFile = {
  id: string
  file: File
  previewUrl?: string
}

/** Room del chat humano compartido; sin auto-respuestas de agentes. */
export const DEFAULT_ROOM_ID = 'general'

export type ChatRoomOption = {
  id: string
  label: string
}

export function agentRoomId(agentId: string): string {
  return `agent:${agentId}`
}

/** `agent:<uuid>` → `<uuid>`; `null` for the General room or anything else. */
export function agentIdFromRoom(roomId: string): string | null {
  return roomId.startsWith('agent:') ? roomId.slice('agent:'.length) : null
}

export const MAX_AUTHOR_LEN = 80
export const MAX_BODY_LEN = 20_000
export const MAX_ATTACHMENTS = 5
export const MAX_FILE_BYTES = 100 * 1024 * 1024
export const MAX_FILE_MB = MAX_FILE_BYTES / (1024 * 1024)
export const PAGE_SIZE = 30
export const ALLOWED_EXT = /\.(png|jpe?g|mp4|zip)$/i
export const AUTHOR_KEY = 'email-templates:chat-author'
const MINE_KEY = 'email-templates:chat-mine'

export function formatWhen(iso: string): string {
  const d = new Date(iso)
  if (Number.isNaN(d.getTime())) return iso
  return d.toLocaleString('es-AR', {
    dateStyle: 'short',
    timeStyle: 'short',
  })
}

export function formatTime(iso: string): string {
  const d = new Date(iso)
  if (Number.isNaN(d.getTime())) return ''
  return d.toLocaleTimeString('es-AR', { hour: '2-digit', minute: '2-digit' })
}

export function dayLabel(iso: string): string {
  const d = new Date(iso)
  if (Number.isNaN(d.getTime())) return iso
  const now = new Date()
  const startOfToday = new Date(now.getFullYear(), now.getMonth(), now.getDate())
  const startOfDay = new Date(d.getFullYear(), d.getMonth(), d.getDate())
  const diffDays = Math.round(
    (startOfToday.getTime() - startOfDay.getTime()) / 86_400_000,
  )
  if (diffDays === 0) return 'Hoy'
  if (diffDays === 1) return 'Ayer'
  return d
    .toLocaleDateString('es-AR', {
      weekday: 'short',
      day: 'numeric',
      month: 'short',
    })
    .replace(/\./g, '')
}

export function formatBytes(n: number): string {
  if (n < 1024) return `${n} B`
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(1)} KB`
  return `${(n / (1024 * 1024)).toFixed(1)} MB`
}

export function isImage(contentType: string, name: string): boolean {
  return contentType.startsWith('image/') || /\.(png|jpe?g)$/i.test(name)
}

export function isVideo(contentType: string, name: string): boolean {
  return (
    contentType === 'video/mp4' ||
    contentType.startsWith('video/') ||
    /\.mp4$/i.test(name)
  )
}

export function initials(name: string): string {
  const t = name.trim()
  if (!t) return '·'
  const parts = t.split(/\s+/).filter(Boolean)
  if (parts.length === 1) return parts[0]!.slice(0, 2).toUpperCase()
  return (parts[0]![0]! + parts[1]![0]!).toUpperCase()
}

const AV_HUES = [
  'var(--av-1)',
  'var(--av-2)',
  'var(--av-3)',
  'var(--av-4)',
  'var(--av-5)',
  'var(--av-6)',
] as const

export function hueFor(name: string): string {
  let h = 0
  const s = name.trim() || 'anon'
  for (let i = 0; i < s.length; i++) h = (h * 31 + s.charCodeAt(i)) >>> 0
  return AV_HUES[h % AV_HUES.length]!
}

export function displayAuthor(author: string): string {
  return author.trim() ? author.trim() : 'Anónimo'
}

export function loadMine(): Set<string> {
  try {
    return new Set(
      JSON.parse(localStorage.getItem(MINE_KEY) || '[]') as string[],
    )
  } catch {
    return new Set()
  }
}

export function saveMine(prev: Set<string>, id: string): Set<string> {
  const arr = [...prev, id].slice(-300)
  try {
    localStorage.setItem(MINE_KEY, JSON.stringify(arr))
  } catch {
    /* ignore */
  }
  return new Set(arr)
}

export async function downloadAttachment(a: ChatAttachment): Promise<void> {
  try {
    const res = await fetch(a.url)
    if (!res.ok) throw new Error(`HTTP ${res.status}`)
    const blob = await res.blob()
    const objectUrl = URL.createObjectURL(blob)
    const link = document.createElement('a')
    link.href = objectUrl
    link.download = a.name || 'adjunto'
    document.body.appendChild(link)
    link.click()
    link.remove()
    URL.revokeObjectURL(objectUrl)
  } catch {
    window.open(a.url, '_blank', 'noopener,noreferrer')
  }
}

function guessContentType(file: File): string {
  if (file.type) return file.type
  if (/\.png$/i.test(file.name)) return 'image/png'
  if (/\.jpe?g$/i.test(file.name)) return 'image/jpeg'
  if (/\.mp4$/i.test(file.name)) return 'video/mp4'
  return 'application/zip'
}

/** PUT a S3 con XHR — en móvil da mejor status que fetch (CORS/red). */
function putFileToS3(
  uploadUrl: string,
  file: File,
  contentType: string,
  onProgress?: (loaded: number, total: number) => void,
): Promise<void> {
  return new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest()
    xhr.open('PUT', uploadUrl)
    xhr.setRequestHeader('Content-Type', contentType)
    if (onProgress) {
      xhr.upload.onprogress = (ev) => {
        if (ev.lengthComputable) onProgress(ev.loaded, ev.total)
      }
    }
    xhr.onload = () => {
      if (xhr.status >= 200 && xhr.status < 300) {
        resolve()
        return
      }
      reject(
        new Error(
          `S3 rechazó ${file.name} (HTTP ${xhr.status}). Si sigue, avisá el código.`,
        ),
      )
    }
    xhr.onerror = () => {
      reject(
        new Error(
          `No se pudo llegar a S3 con ${file.name} (CORS/red). No es la sesión del chat.`,
        ),
      )
    }
    xhr.ontimeout = () => {
      reject(new Error(`Timeout subiendo ${file.name}. Probá Wi‑Fi.`))
    }
    // 25 min — alineado al presign de 30 min
    xhr.timeout = 25 * 60 * 1000
    xhr.send(file)
  })
}

export async function uploadViaPresign(file: File): Promise<ChatAttachment> {
  const endTotal = startTimer('upload.total', {
    name: file.name,
    bytes: file.size,
  })
  const contentType = guessContentType(file)
  const endPresign = startTimer('upload.presign', { name: file.name })
  let res: Response
  try {
    res = await fetch('/api/upload', {
      method: 'POST',
      credentials: 'include',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        filename: file.name,
        contentType,
        bytes: file.size,
      }),
    })
  } catch (err) {
    endPresign({ ok: false })
    endTotal({ ok: false, stage: 'presign' })
    throw err
  }
  const serverTiming = parseServerTiming(res.headers.get('Server-Timing'))
  const data = (await res.json()) as {
    ok?: boolean
    uploadUrl?: string
    url?: string
    name?: string
    contentType?: string
    bytes?: number
    error?: string
  }
  if (!res.ok || !data.ok || !data.uploadUrl || !data.url) {
    endPresign({ ok: false })
    endTotal({ ok: false, stage: 'presign' })
    throw new Error(data.error || `No se pudo preparar ${file.name}`)
  }
  endPresign({
    ok: true,
    ...(serverTiming.presign != null ? { serverPresign: serverTiming.presign } : {}),
  })

  // Obligatorio: el mismo Content-Type que firmó el servidor
  const putType = data.contentType || contentType
  let lastLoaded = 0
  let lastTotal = file.size
  const endPut = startTimer('upload.put', { name: file.name })
  try {
    await putFileToS3(data.uploadUrl, file, putType, (loaded, total) => {
      lastLoaded = loaded
      lastTotal = total
    })
  } catch (err) {
    endPut({ ok: false, loaded: lastLoaded, total: lastTotal })
    endTotal({ ok: false, stage: 'put' })
    throw err
  }
  endPut({ ok: true, loaded: lastLoaded, total: lastTotal })
  endTotal({ ok: true })

  return {
    url: data.url,
    name: data.name || file.name,
    contentType: putType,
    bytes: data.bytes || file.size,
  }
}