import { useState, type FormEvent } from 'react'
import { LogoutIcon } from './icons'

type Props = {
  live: boolean
  userEmail: string
  username: string | null
  roomLabel: string
  onLogout: () => void
  onOpenAgents?: () => void
  onOpenIntegrations?: () => void
  onOpenBenchmarks?: () => void
  onOpenPerf?: () => void
  onOpenClaimed?: () => void
  onUsernameSaved: (username: string | null) => void
}

function displayInitial(email: string, username: string | null): string {
  if (username) return username[0]!.toUpperCase()
  const c = email.trim()[0]
  return c ? c.toUpperCase() : '?'
}

export function ChatHeader({
  live,
  userEmail,
  username,
  roomLabel,
  onLogout,
  onOpenAgents,
  onOpenIntegrations,
  onOpenBenchmarks,
  onOpenPerf,
  onOpenClaimed,
  onUsernameSaved,
}: Props) {
  const [aliasOpen, setAliasOpen] = useState(false)
  const [aliasDraft, setAliasDraft] = useState('')
  const [aliasBusy, setAliasBusy] = useState(false)
  const [aliasError, setAliasError] = useState('')

  const openAlias = () => {
    setAliasDraft(username ? `@${username}` : '')
    setAliasError('')
    setAliasOpen(true)
  }

  const saveAlias = async (e: FormEvent) => {
    e.preventDefault()
    setAliasBusy(true)
    setAliasError('')
    try {
      const trimmed = aliasDraft.trim()
      const body =
        trimmed === '' || trimmed === '@'
          ? { username: null as string | null }
          : { username: trimmed.startsWith('@') ? trimmed.slice(1) : trimmed }
      const res = await fetch('/api/auth/me', {
        method: 'PATCH',
        credentials: 'include',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      })
      const data = (await res.json()) as {
        ok?: boolean
        user?: { username: string | null }
        error?: string
      }
      if (!res.ok || !data.ok || !data.user) {
        setAliasError(data.error || 'No se pudo guardar el alias.')
        return
      }
      onUsernameSaved(data.user.username ?? null)
      setAliasOpen(false)
    } catch {
      setAliasError('Error de red.')
    } finally {
      setAliasBusy(false)
    }
  }

  return (
    <header className="chat-header">
      <div className="chat-header-brand">
        <div className="chat-header-brand-row">
          <h1 className="brand-title" title={`Canal v${__APP_VERSION__}`}>
            Canal
          </h1>
          <span className="brand-version">v{__APP_VERSION__}</span>
          <span className="chat-header-room">{roomLabel}</span>
          <p className="live-status" title={live ? 'en vivo' : 'reconectando…'}>
            <span className={live ? 'signal-dot on' : 'signal-dot'} />
            <span className="live-label">
              {live ? 'vivo' : '…'}
            </span>
          </p>
        </div>
      </div>
      <div className="chat-header-user">
        {onOpenIntegrations ? (
          <button
            type="button"
            className="btn-agents"
            onClick={onOpenIntegrations}
            title="Integraciones"
          >
            <span className="btn-label-full">Integraciones</span>
            <span className="btn-label-short">Integ.</span>
          </button>
        ) : null}
        {onOpenBenchmarks ? (
          <button
            type="button"
            className="btn-agents btn-agents-secondary"
            onClick={onOpenBenchmarks}
            title="Benchmarks de agentes"
          >
            <span className="btn-label-full">Bench</span>
            <span className="btn-label-short">Bench</span>
          </button>
        ) : null}
        {onOpenAgents ? (
          <button
            type="button"
            className="btn-agents btn-agents-secondary"
            onClick={onOpenAgents}
            title="Avanzado"
          >
            <span className="btn-label-full">Avanzado</span>
            <span className="btn-label-short">Más</span>
          </button>
        ) : null}
        {onOpenPerf ? (
          <button
            type="button"
            className="btn-agents btn-agents-secondary"
            onClick={onOpenPerf}
            title="Métricas de rendimiento"
          >
            <span className="btn-label-full">Perf</span>
            <span className="btn-label-short">Perf</span>
          </button>
        ) : null}
        {onOpenClaimed ? (
          <button
            type="button"
            className="btn-agents btn-agents-secondary"
            onClick={onOpenClaimed}
            title="Chats de visitante vinculados a tu cuenta"
          >
            <span className="btn-label-full">Mis chats</span>
            <span className="btn-label-short">Chats</span>
          </button>
        ) : null}
        <div className="user-alias-wrap">
          <button
            type="button"
            className="user-alias-btn"
            onClick={openAlias}
            title={username ? `@${username}` : userEmail}
          >
            {username ? `@${username}` : 'sin alias'}
          </button>
          {aliasOpen ? (
            <form className="user-alias-form" onSubmit={(ev) => void saveAlias(ev)}>
              <input
                type="text"
                className="user-alias-input"
                value={aliasDraft}
                onChange={(ev) => setAliasDraft(ev.target.value)}
                placeholder="@mi_alias"
                autoComplete="off"
                spellCheck={false}
                disabled={aliasBusy}
              />
              <button type="submit" className="user-alias-save" disabled={aliasBusy}>
                {aliasBusy ? '…' : 'Guardar'}
              </button>
              <button
                type="button"
                className="user-alias-cancel"
                onClick={() => setAliasOpen(false)}
                disabled={aliasBusy}
              >
                ×
              </button>
              {aliasError ? (
                <p className="user-alias-error" role="alert">
                  {aliasError}
                </p>
              ) : null}
            </form>
          ) : null}
        </div>
        <span className="user-email" title={userEmail}>
          {userEmail}
        </span>
        <span className="user-avatar-sm" aria-hidden="true">
          {displayInitial(userEmail, username)}
        </span>
        <button
          type="button"
          className="btn-logout"
          onClick={() => void onLogout()}
        >
          <LogoutIcon />
          <span className="logout-text">Salir</span>
        </button>
      </div>
    </header>
  )
}