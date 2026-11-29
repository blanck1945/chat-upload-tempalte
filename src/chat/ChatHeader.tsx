import { MAX_ATTACHMENTS } from './lib'
import { LogoutIcon } from './icons'

type Props = {
  live: boolean
  userEmail: string
  onLogout: () => void
}

function emailInitial(email: string): string {
  const c = email.trim()[0]
  return c ? c.toUpperCase() : '?'
}

export function ChatHeader({ live, userEmail, onLogout }: Props) {
  return (
    <header className="chat-header">
      <div className="chat-header-brand">
        <h1 className="brand-title">Canal</h1>
        <span className="brand-version">v{__APP_VERSION__}</span>
        <p className="chat-header-sub">
          png · jpg · mp4 · zip — hasta {MAX_ATTACHMENTS} archivos de 10 MB
        </p>
        <p className="live-status">
          <span className={live ? 'signal-dot on' : 'signal-dot'} />
          <span className="live-label">
            {live ? 'en vivo' : 'reconectando…'}
          </span>
        </p>
      </div>
      <div className="chat-header-user">
        <span className="user-email" title={userEmail}>
          {userEmail}
        </span>
        <span className="user-avatar-sm" aria-hidden="true">
          {emailInitial(userEmail)}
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