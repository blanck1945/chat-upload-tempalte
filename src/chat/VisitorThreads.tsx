import { useCallback, useEffect, useState } from 'react'
import { formatWhen } from './lib'

type WidgetSiteRow = {
  id: string
  name: string
  keyPrefix: string
  publicPath?: string
}

type ThreadRow = {
  siteId: string
  siteName: string
  threadId: string
  lastBody: string
  lastAt: string
  messageCount: number
}

type WidgetMessageRow = {
  id: string
  author: string
  authorType: 'visitor' | 'agent'
  body: string
  createdAt: string
}

type Props = {
  agentId: string
  /** Bump this to force a reload (e.g. when the tab becomes visible again). */
  refreshKey?: number
}

/**
 * Owner-side inbox for hosted-agent widget chats. Multi-tenant: merges
 * threads across *all* widget sites for this agent (each buyer = one
 * thread; each listing/site has its own public /p/{siteId} link).
 */
export function VisitorThreads({ agentId, refreshKey }: Props) {
  const [loadingSites, setLoadingSites] = useState(true)
  const [sites, setSites] = useState<WidgetSiteRow[]>([])
  const [error, setError] = useState('')

  const [threads, setThreads] = useState<ThreadRow[]>([])
  const [loadingThreads, setLoadingThreads] = useState(false)

  const [active, setActive] = useState<{
    siteId: string
    threadId: string
  } | null>(null)
  const [messages, setMessages] = useState<WidgetMessageRow[]>([])
  const [loadingMessages, setLoadingMessages] = useState(false)
  const [reply, setReply] = useState('')
  const [sending, setSending] = useState(false)

  const loadSites = useCallback(async () => {
    setLoadingSites(true)
    setError('')
    try {
      const res = await fetch(
        `/api/agents?id=${encodeURIComponent(agentId)}&action=widget-sites`,
        { credentials: 'include' },
      )
      const data = (await res.json()) as {
        ok?: boolean
        sites?: WidgetSiteRow[]
        error?: string
      }
      if (!res.ok || !data.ok) {
        throw new Error(data.error || 'No se pudieron cargar los sitios')
      }
      setSites(data.sites ?? [])
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e))
      setSites([])
    } finally {
      setLoadingSites(false)
    }
  }, [agentId])

  const loadThreads = useCallback(
    async (siteList: WidgetSiteRow[]) => {
      if (siteList.length === 0) {
        setThreads([])
        return
      }
      setLoadingThreads(true)
      setError('')
      try {
        const batches = await Promise.all(
          siteList.map(async (site) => {
            const res = await fetch(
              `/api/agents?id=${encodeURIComponent(agentId)}&action=widget-threads&siteId=${encodeURIComponent(site.id)}`,
              { credentials: 'include' },
            )
            const data = (await res.json()) as {
              ok?: boolean
              threads?: Array<{
                threadId: string
                lastBody: string
                lastAt: string
                messageCount: number
              }>
              error?: string
            }
            if (!res.ok || !data.ok) {
              throw new Error(data.error || 'No se pudieron cargar los chats')
            }
            return (data.threads ?? []).map((t) => ({
              ...t,
              siteId: site.id,
              siteName: site.name,
            }))
          }),
        )
        const merged = batches.flat().sort((a, b) => {
          return String(b.lastAt).localeCompare(String(a.lastAt))
        })
        setThreads(merged)
      } catch (e) {
        setError(e instanceof Error ? e.message : String(e))
      } finally {
        setLoadingThreads(false)
      }
    },
    [agentId],
  )

  const loadMessages = useCallback(
    async (siteId: string, threadId: string, silent = false) => {
      if (!silent) setLoadingMessages(true)
      try {
        const res = await fetch(
          `/api/agents?id=${encodeURIComponent(agentId)}&action=widget-thread-messages&siteId=${encodeURIComponent(siteId)}&thread=${encodeURIComponent(threadId)}`,
          { credentials: 'include' },
        )
        const data = (await res.json()) as {
          ok?: boolean
          messages?: WidgetMessageRow[]
          error?: string
        }
        if (!res.ok || !data.ok) {
          throw new Error(data.error || 'No se pudo cargar el chat')
        }
        setMessages(data.messages ?? [])
        if (!silent) setError('')
      } catch (e) {
        if (!silent) setError(e instanceof Error ? e.message : String(e))
      } finally {
        if (!silent) setLoadingMessages(false)
      }
    },
    [agentId],
  )

  useEffect(() => {
    setActive(null)
    setMessages([])
    void loadSites()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [agentId, refreshKey])

  useEffect(() => {
    void loadThreads(sites)
  }, [sites, loadThreads])

  useEffect(() => {
    if (!active) return
    void loadMessages(active.siteId, active.threadId)
    const t = window.setInterval(() => {
      void loadMessages(active.siteId, active.threadId, true)
    }, 5000)
    return () => window.clearInterval(t)
  }, [active, loadMessages])

  async function sendReply() {
    const body = reply.trim()
    if (!active || !body || sending) return
    setSending(true)
    try {
      const res = await fetch(
        `/api/agents?id=${encodeURIComponent(agentId)}&action=widget-thread-messages&siteId=${encodeURIComponent(active.siteId)}`,
        {
          method: 'POST',
          credentials: 'include',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ threadId: active.threadId, body }),
        },
      )
      const data = (await res.json()) as { ok?: boolean; error?: string }
      if (!res.ok || !data.ok) {
        throw new Error(data.error || 'No se pudo enviar')
      }
      setReply('')
      await loadMessages(active.siteId, active.threadId)
      await loadThreads(sites)
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e))
    } finally {
      setSending(false)
    }
  }

  if (loadingSites) {
    return <p className="vt-muted">Cargando…</p>
  }

  if (sites.length === 0) {
    return (
      <div className="vt-empty">
        <p className="vt-muted">
          Creá un sitio Widget en Avanzado / Integraciones para chats
          externos. Cada sitio tiene su link <code>/p/…</code> para compartir.
        </p>
        {error ? <p className="agents-error">{error}</p> : null}
      </div>
    )
  }

  if (active) {
    const thread = threads.find(
      (t) =>
        t.threadId === active.threadId && t.siteId === active.siteId,
    )
    return (
      <div className="vt-thread">
        <div className="vt-thread-head">
          <button
            type="button"
            className="btn-ghost"
            onClick={() => setActive(null)}
          >
            ← Visitantes
          </button>
          <span className="vt-thread-meta">
            {thread
              ? `${thread.siteName} · ${thread.messageCount} mensajes`
              : ''}
          </span>
        </div>
        {error ? <p className="agents-error">{error}</p> : null}
        {loadingMessages ? <p className="vt-muted">Cargando…</p> : null}
        <div className="vt-messages">
          {messages.map((m) => (
            <div
              key={m.id}
              className={`vt-msg vt-msg--${m.authorType === 'agent' ? 'agent' : 'visitor'}`}
            >
              <div className="vt-msg-head">
                <strong>
                  {m.authorType === 'agent' ? m.author : 'Visitante'}
                </strong>
                <span>{formatWhen(m.createdAt)}</span>
              </div>
              <div className="vt-msg-body">{m.body}</div>
            </div>
          ))}
        </div>
        <form
          className="vt-composer"
          onSubmit={(e) => {
            e.preventDefault()
            void sendReply()
          }}
        >
          <input
            type="text"
            placeholder="Responder al visitante…"
            value={reply}
            onChange={(e) => setReply(e.target.value)}
            disabled={sending}
          />
          <button type="submit" disabled={sending || !reply.trim()}>
            Enviar
          </button>
        </form>
      </div>
    )
  }

  return (
    <div className="vt-list">
      {error ? <p className="agents-error">{error}</p> : null}
      {loadingThreads ? <p className="vt-muted">Cargando…</p> : null}
      {!loadingThreads && threads.length === 0 ? (
        <p className="vt-muted">
          Todavía no hay chats de visitantes. Compartí el link público de
          cada sitio; cada persona abre su propia conversación.
        </p>
      ) : null}
      <ul className="vt-thread-list">
        {threads.map((t) => (
          <li key={`${t.siteId}:${t.threadId}`}>
            <button
              type="button"
              className="vt-thread-item"
              onClick={() =>
                setActive({ siteId: t.siteId, threadId: t.threadId })
              }
            >
              <span className="vt-thread-item-body">
                <span className="vt-muted">{t.siteName} · </span>
                {t.lastBody || '…'}
              </span>
              <span className="vt-thread-item-meta">
                {formatWhen(t.lastAt)} · {t.messageCount} msj.
              </span>
            </button>
          </li>
        ))}
      </ul>
    </div>
  )
}
