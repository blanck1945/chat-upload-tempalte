import { useCallback, useEffect, useState } from 'react'
import { formatWhen } from './lib'

type WidgetSiteRow = {
  id: string
  name: string
  keyPrefix: string
}

type ThreadRow = {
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
 * Owner-side "inbox" for a hosted agent's widget: one unique thread per
 * visitor, isolated from the agent's General/room timeline. Lists threads
 * for the agent's first widget site, then lets the owner open one to read
 * and reply as the agent.
 */
export function VisitorThreads({ agentId, refreshKey }: Props) {
  const [loadingSites, setLoadingSites] = useState(true)
  const [site, setSite] = useState<WidgetSiteRow | null>(null)
  const [error, setError] = useState('')

  const [threads, setThreads] = useState<ThreadRow[]>([])
  const [loadingThreads, setLoadingThreads] = useState(false)

  const [activeThread, setActiveThread] = useState<string | null>(null)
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
      setSite(data.sites?.[0] ?? null)
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e))
      setSite(null)
    } finally {
      setLoadingSites(false)
    }
  }, [agentId])

  const loadThreads = useCallback(
    async (siteId: string) => {
      setLoadingThreads(true)
      setError('')
      try {
        const res = await fetch(
          `/api/agents?id=${encodeURIComponent(agentId)}&action=widget-threads&siteId=${encodeURIComponent(siteId)}`,
          { credentials: 'include' },
        )
        const data = (await res.json()) as {
          ok?: boolean
          threads?: ThreadRow[]
          error?: string
        }
        if (!res.ok || !data.ok) {
          throw new Error(data.error || 'No se pudieron cargar los chats')
        }
        setThreads(data.threads ?? [])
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
    setActiveThread(null)
    setMessages([])
    void loadSites()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [agentId, refreshKey])

  useEffect(() => {
    if (site) void loadThreads(site.id)
  }, [site, loadThreads])

  useEffect(() => {
    if (!site || !activeThread) return
    void loadMessages(site.id, activeThread)
    const t = window.setInterval(() => {
      void loadMessages(site.id, activeThread, true)
    }, 5000)
    return () => window.clearInterval(t)
  }, [site, activeThread, loadMessages])

  async function sendReply() {
    const body = reply.trim()
    if (!site || !activeThread || !body || sending) return
    setSending(true)
    try {
      const res = await fetch(
        `/api/agents?id=${encodeURIComponent(agentId)}&action=widget-thread-messages&siteId=${encodeURIComponent(site.id)}`,
        {
          method: 'POST',
          credentials: 'include',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ threadId: activeThread, body }),
        },
      )
      const data = (await res.json()) as { ok?: boolean; error?: string }
      if (!res.ok || !data.ok) {
        throw new Error(data.error || 'No se pudo enviar')
      }
      setReply('')
      await loadMessages(site.id, activeThread)
      await loadThreads(site.id)
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e))
    } finally {
      setSending(false)
    }
  }

  if (loadingSites) {
    return <p className="vt-muted">Cargando…</p>
  }

  if (!site) {
    return (
      <div className="vt-empty">
        <p className="vt-muted">
          Creá un sitio Widget en Avanzado / Integraciones para chats
          externos.
        </p>
        {error ? <p className="agents-error">{error}</p> : null}
      </div>
    )
  }

  if (activeThread) {
    const thread = threads.find((t) => t.threadId === activeThread)
    return (
      <div className="vt-thread">
        <div className="vt-thread-head">
          <button
            type="button"
            className="btn-ghost"
            onClick={() => setActiveThread(null)}
          >
            ← Visitantes
          </button>
          <span className="vt-thread-meta">
            {thread ? `${thread.messageCount} mensajes` : ''}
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
                <strong>{m.authorType === 'agent' ? m.author : 'Visitante'}</strong>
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
          Todavía no hay chats de visitantes en <code>{site.name}</code>.
        </p>
      ) : null}
      <ul className="vt-thread-list">
        {threads.map((t) => (
          <li key={t.threadId}>
            <button
              type="button"
              className="vt-thread-item"
              onClick={() => setActiveThread(t.threadId)}
            >
              <span className="vt-thread-item-body">{t.lastBody || '…'}</span>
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
