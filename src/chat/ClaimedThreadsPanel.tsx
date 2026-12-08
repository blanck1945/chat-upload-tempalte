import { useEffect, useState } from 'react'
import { formatWhen } from './lib'

type ClaimedThreadRow = {
  siteId: string
  threadId: string
  siteName: string
  agentId: string
  agentName: string
  createdAt: string
  lastAt: string
}

type Props = {
  open: boolean
  onClose: () => void
}

/**
 * Reads the shared-origin localStorage map that `bridge-widget.js` fills in
 * when a claim succeeds (`{ "<siteId>:<threadId>": "<openable url>" }`).
 * The server only ever stores the claim (site/thread/user), never the site
 * *secret*, so this is the only way to recover an "Abrir" link — and only
 * works in the same browser where the claim happened.
 */
function loadClaimedLinks(): Record<string, string> {
  try {
    const raw = localStorage.getItem('bridge_claimed_links')
    if (!raw) return {}
    const parsed = JSON.parse(raw) as unknown
    if (parsed && typeof parsed === 'object') {
      return parsed as Record<string, string>
    }
  } catch {
    /* ignore */
  }
  return {}
}

export function ClaimedThreadsPanel({ open, onClose }: Props) {
  const [threads, setThreads] = useState<ClaimedThreadRow[]>([])
  const [links, setLinks] = useState<Record<string, string>>({})
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState('')

  useEffect(() => {
    if (!open) return
    setLinks(loadClaimedLinks())
    let cancelled = false
    setLoading(true)
    setError('')
    void (async () => {
      try {
        const res = await fetch('/api/v1?path=widget/mine', {
          credentials: 'include',
        })
        const data = (await res.json()) as {
          ok?: boolean
          threads?: ClaimedThreadRow[]
          error?: string
        }
        if (!res.ok || !data.ok) {
          throw new Error(data.error || 'No se pudieron cargar los chats')
        }
        if (!cancelled) setThreads(data.threads ?? [])
      } catch (e) {
        if (!cancelled) {
          setError(e instanceof Error ? e.message : String(e))
        }
      } finally {
        if (!cancelled) setLoading(false)
      }
    })()
    return () => {
      cancelled = true
    }
  }, [open])

  if (!open) return null

  return (
    <aside
      className="perf-panel claimed-panel"
      role="dialog"
      aria-label="Mis chats de visitante guardados"
    >
      <header className="perf-panel-head">
        <h2>Mis chats guardados</h2>
        <button type="button" className="btn-ghost" onClick={onClose}>
          Cerrar
        </button>
      </header>

      <p className="perf-muted claimed-panel-hint">
        Chats de widgets externos que vinculaste con tu cuenta Bridge
        (visitaste el link estando logueado). El botón "Abrir" solo aparece
        en el navegador donde hiciste la vinculación.
      </p>

      {loading ? <p className="perf-muted">Cargando…</p> : null}
      {error ? <p className="agents-error">{error}</p> : null}
      {!loading && !error && threads.length === 0 ? (
        <p className="perf-muted">
          Todavía no vinculaste ningún chat de visitante.
        </p>
      ) : null}

      <ul className="claimed-panel-list">
        {threads.map((t) => {
          const link = links[`${t.siteId}:${t.threadId}`]
          return (
            <li key={`${t.siteId}:${t.threadId}`} className="claimed-panel-item">
              <div className="claimed-panel-item-main">
                <strong>{t.agentName}</strong>
                <span className="perf-muted"> · {t.siteName}</span>
              </div>
              <div className="claimed-panel-item-meta">
                {formatWhen(t.lastAt)}
              </div>
              {link ? (
                <a
                  className="btn-ghost claimed-panel-open"
                  href={link}
                  target="_blank"
                  rel="noopener noreferrer"
                >
                  Abrir
                </a>
              ) : (
                <span className="perf-muted claimed-panel-nolink">
                  Sin link guardado en este navegador
                </span>
              )}
            </li>
          )
        })}
      </ul>
    </aside>
  )
}
