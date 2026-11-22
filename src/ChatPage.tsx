import { useCallback, useEffect, useRef, useState, type FormEvent } from 'react'

type ChatAttachment = {
  url: string
  name: string
  contentType: string
  bytes: number
}

type ChatMessage = {
  id: string
  author: string
  body: string
  attachments?: ChatAttachment[]
  createdAt: string
}

type PendingFile = {
  id: string
  file: File
  previewUrl?: string
}

const MAX_AUTHOR_LEN = 80
const MAX_BODY_LEN = 20_000
const MAX_ATTACHMENTS = 5
const MAX_FILE_BYTES = 10 * 1024 * 1024
const PAGE_SIZE = 10
const ALLOWED_EXT = /\.(png|jpe?g|zip)$/i
const AUTHOR_KEY = 'email-templates:chat-author'

function formatWhen(iso: string): string {
  const d = new Date(iso)
  if (Number.isNaN(d.getTime())) return iso
  return d.toLocaleString('es-AR', {
    dateStyle: 'short',
    timeStyle: 'short',
  })
}

function formatBytes(n: number): string {
  if (n < 1024) return `${n} B`
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(1)} KB`
  return `${(n / (1024 * 1024)).toFixed(1)} MB`
}

function isImage(contentType: string, name: string): boolean {
  return (
    contentType.startsWith('image/') || /\.(png|jpe?g)$/i.test(name)
  )
}

async function fileToBase64(file: File): Promise<string> {
  const buf = await file.arrayBuffer()
  let binary = ''
  const bytes = new Uint8Array(buf)
  const chunk = 0x8000
  for (let i = 0; i < bytes.length; i += chunk) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunk))
  }
  return btoa(binary)
}

export function ChatPage() {
  const [messages, setMessages] = useState<ChatMessage[]>([])
  const [hasMore, setHasMore] = useState(false)
  const [author, setAuthor] = useState(() => {
    try {
      return localStorage.getItem(AUTHOR_KEY) ?? ''
    } catch {
      return ''
    }
  })
  const [body, setBody] = useState('')
  const [pending, setPending] = useState<PendingFile[]>([])
  const [loading, setLoading] = useState(true)
  const [loadingOlder, setLoadingOlder] = useState(false)
  const [sending, setSending] = useState(false)
  const [toast, setToast] = useState('')
  const [error, setError] = useState('')
  const fileRef = useRef<HTMLInputElement>(null)

  const loadLatest = useCallback(async (silent = false) => {
    if (!silent) setLoading(true)
    try {
      const res = await fetch(`/api/chat?limit=${PAGE_SIZE}`)
      const data = (await res.json()) as {
        ok?: boolean
        messages?: ChatMessage[]
        hasMore?: boolean
        error?: string
      }
      if (!res.ok || !data.ok) {
        throw new Error(data.error || 'No se pudieron cargar los mensajes')
      }
      setMessages(data.messages ?? [])
      setHasMore(Boolean(data.hasMore))
      setError('')
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err))
    } finally {
      if (!silent) setLoading(false)
    }
  }, [])

  const loadOlder = useCallback(async () => {
    const oldest = messages[messages.length - 1]
    if (!oldest || loadingOlder || !hasMore) return

    setLoadingOlder(true)
    try {
      const qs = new URLSearchParams({
        limit: String(PAGE_SIZE),
        before: oldest.createdAt,
      })
      const res = await fetch(`/api/chat?${qs}`)
      const data = (await res.json()) as {
        ok?: boolean
        messages?: ChatMessage[]
        hasMore?: boolean
        error?: string
      }
      if (!res.ok || !data.ok) {
        throw new Error(data.error || 'No se pudieron cargar mensajes anteriores')
      }
      const incoming = data.messages ?? []
      setMessages((prev) => {
        const seen = new Set(prev.map((m) => m.id))
        return [...prev, ...incoming.filter((m) => !seen.has(m.id))]
      })
      setHasMore(Boolean(data.hasMore))
      setError('')
    } catch (err) {
      setToast(err instanceof Error ? err.message : String(err))
    } finally {
      setLoadingOlder(false)
    }
  }, [hasMore, loadingOlder, messages])

  useEffect(() => {
    void loadLatest()
    const onVisible = () => {
      if (document.visibilityState === 'visible') void loadLatest(true)
    }
    document.addEventListener('visibilitychange', onVisible)
    return () => document.removeEventListener('visibilitychange', onVisible)
  }, [loadLatest])

  useEffect(() => {
    if (!toast) return
    const t = window.setTimeout(() => setToast(''), 2800)
    return () => window.clearTimeout(t)
  }, [toast])

  useEffect(() => {
    return () => {
      for (const p of pending) {
        if (p.previewUrl) URL.revokeObjectURL(p.previewUrl)
      }
    }
  }, [pending])

  const addFiles = (list: FileList | null) => {
    if (!list?.length) return
    const next: PendingFile[] = []
    for (const file of Array.from(list)) {
      if (!ALLOWED_EXT.test(file.name)) {
        setToast(`Tipo no permitido: ${file.name} (solo png, jpg, zip)`)
        continue
      }
      if (file.size > MAX_FILE_BYTES) {
        setToast(`${file.name} supera 10 MB`)
        continue
      }
      next.push({
        id: `${file.name}-${file.size}-${file.lastModified}-${Math.random()}`,
        file,
        previewUrl: /\.(png|jpe?g)$/i.test(file.name)
          ? URL.createObjectURL(file)
          : undefined,
      })
    }
    setPending((prev) => [...prev, ...next].slice(0, MAX_ATTACHMENTS))
    if (fileRef.current) fileRef.current.value = ''
  }

  const removePending = (id: string) => {
    setPending((prev) => {
      const item = prev.find((p) => p.id === id)
      if (item?.previewUrl) URL.revokeObjectURL(item.previewUrl)
      return prev.filter((p) => p.id !== id)
    })
  }

  const onSubmit = async (e: FormEvent) => {
    e.preventDefault()
    const nombre = author.trim()
    const mensaje = body.trim()
    if (!nombre || sending) return
    if (!mensaje && pending.length === 0) return

    setSending(true)
    try {
      const attachments: ChatAttachment[] = []
      for (const item of pending) {
        const dataBase64 = await fileToBase64(item.file)
        const res = await fetch('/api/upload', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            filename: item.file.name,
            contentType: item.file.type || undefined,
            dataBase64,
          }),
        })
        const data = (await res.json()) as {
          ok?: boolean
          url?: string
          name?: string
          contentType?: string
          bytes?: number
          error?: string
        }
        if (!res.ok || !data.ok || !data.url) {
          throw new Error(data.error || `No se pudo subir ${item.file.name}`)
        }
        attachments.push({
          url: data.url,
          name: data.name || item.file.name,
          contentType: data.contentType || item.file.type || 'application/octet-stream',
          bytes: data.bytes || item.file.size,
        })
      }

      const res = await fetch('/api/chat', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          author: nombre,
          body: mensaje,
          attachments,
        }),
      })
      const data = (await res.json()) as {
        ok?: boolean
        message?: ChatMessage
        error?: string
      }
      if (!res.ok || !data.ok || !data.message) {
        throw new Error(data.error || 'No se pudo enviar')
      }
      try {
        localStorage.setItem(AUTHOR_KEY, nombre)
      } catch {
        /* ignore */
      }
      setBody('')
      for (const p of pending) {
        if (p.previewUrl) URL.revokeObjectURL(p.previewUrl)
      }
      setPending([])
      setMessages((prev) => [
        data.message!,
        ...prev.filter((m) => m.id !== data.message!.id),
      ])
      setToast('Mensaje publicado')
      setError('')
    } catch (err) {
      setToast(err instanceof Error ? err.message : String(err))
    } finally {
      setSending(false)
    }
  }

  const canSend =
    author.trim().length > 0 &&
    (body.trim().length > 0 || pending.length > 0) &&
    !sending

  return (
    <div className="page">
      <header className="header">
        <h1>Chat</h1>
        <p>
          Réplica del chat de email-templates con adjuntos png, jpg y zip (máx{' '}
          {MAX_ATTACHMENTS} archivos · 10 MB c/u).
        </p>
      </header>

      <form className="card" onSubmit={onSubmit}>
        <label className="field">
          <span>Tu nombre</span>
          <input
            className="input"
            value={author}
            onChange={(e) => setAuthor(e.target.value.slice(0, MAX_AUTHOR_LEN))}
            maxLength={MAX_AUTHOR_LEN}
            required
            placeholder="Ej. Ana"
          />
        </label>
        <label className="field">
          <span>Mensaje</span>
          <textarea
            className="input"
            value={body}
            onChange={(e) => setBody(e.target.value.slice(0, MAX_BODY_LEN))}
            maxLength={MAX_BODY_LEN}
            rows={5}
            placeholder="Escribí un mensaje… (opcional si adjuntás archivos)"
          />
          <span className="hint">
            {body.length.toLocaleString('es-AR')} /{' '}
            {MAX_BODY_LEN.toLocaleString('es-AR')}
          </span>
        </label>

        <div className="field">
          <span>Archivos (png, jpg, zip)</span>
          <input
            ref={fileRef}
            type="file"
            accept=".png,.jpg,.jpeg,.zip,image/png,image/jpeg,application/zip"
            multiple
            onChange={(e) => addFiles(e.target.files)}
          />
          {pending.length > 0 ? (
            <div className="pending">
              {pending.map((p) => (
                <span key={p.id} className="pending-item">
                  {p.previewUrl ? (
                    <img src={p.previewUrl} alt="" width={28} height={28} />
                  ) : null}
                  <span>
                    {p.file.name} · {formatBytes(p.file.size)}
                  </span>
                  <button
                    type="button"
                    aria-label={`Quitar ${p.file.name}`}
                    onClick={() => removePending(p.id)}
                  >
                    ×
                  </button>
                </span>
              ))}
            </div>
          ) : null}
        </div>

        <div className="row" style={{ justifyContent: 'flex-end' }}>
          <button type="submit" className="btn btn-primary" disabled={!canSend}>
            {sending ? 'Publicando…' : 'Publicar'}
          </button>
        </div>
      </form>

      <section className="card">
        <div className="row">
          <h2 className="section-title">Mensajes</h2>
          <button
            type="button"
            className="btn btn-secondary"
            onClick={() => void loadLatest()}
            disabled={loading}
          >
            Actualizar
          </button>
        </div>

        {error ? <p className="error">{error}</p> : null}
        {loading && messages.length === 0 ? (
          <p className="muted">Cargando…</p>
        ) : null}
        {!loading && !error && messages.length === 0 ? (
          <p className="muted">Todavía no hay mensajes. Sé el primero.</p>
        ) : null}

        <ul className="msg-list">
          {messages.map((m) => (
            <li key={m.id} className="msg">
              <div className="msg-meta">
                <span className="msg-author">{m.author}</span>
                <time className="msg-time" dateTime={m.createdAt}>
                  {formatWhen(m.createdAt)}
                </time>
              </div>
              {m.body ? <p className="msg-body">{m.body}</p> : null}
              {m.attachments && m.attachments.length > 0 ? (
                <div className="attachments">
                  {m.attachments.map((a) => (
                    <a
                      key={`${m.id}-${a.url}`}
                      className="attach"
                      href={a.url}
                      target="_blank"
                      rel="noreferrer"
                    >
                      {isImage(a.contentType, a.name) ? (
                        <img src={a.url} alt="" />
                      ) : null}
                      <span className="attach-name">
                        {a.name}
                        {a.bytes ? ` · ${formatBytes(a.bytes)}` : ''}
                      </span>
                    </a>
                  ))}
                </div>
              ) : null}
            </li>
          ))}
        </ul>

        {hasMore ? (
          <div className="center">
            <button
              type="button"
              className="btn btn-secondary"
              onClick={() => void loadOlder()}
              disabled={loadingOlder || loading}
            >
              {loadingOlder ? 'Cargando…' : 'Cargar mensajes anteriores'}
            </button>
          </div>
        ) : null}
      </section>

      {toast ? <div className="toast">{toast}</div> : null}
    </div>
  )
}
