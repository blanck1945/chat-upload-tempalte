import { useCallback, useEffect, useState } from 'react'
import { ChatPage } from './ChatPage'
import { IntegrationsPage } from './IntegrationsPage'
import { LoginPage } from './LoginPage'

export type AuthUser = {
  id: string
  email: string
  username: string | null
}

type Route = 'chat' | 'integraciones'

function routeFromPath(pathname: string): Route {
  if (pathname.startsWith('/integraciones')) return 'integraciones'
  return 'chat'
}

function pathForRoute(route: Route): string {
  return route === 'integraciones' ? '/integraciones' : '/'
}

export function App() {
  const [user, setUser] = useState<AuthUser | null>(null)
  const [booting, setBooting] = useState(true)
  const [sessionHint, setSessionHint] = useState('')
  const [route, setRoute] = useState<Route>(() =>
    typeof window !== 'undefined'
      ? routeFromPath(window.location.pathname)
      : 'chat',
  )

  const navigate = useCallback((next: Route) => {
    const path = pathForRoute(next)
    if (window.location.pathname !== path) {
      window.history.pushState({ route: next }, '', path)
    }
    setRoute(next)
  }, [])

  useEffect(() => {
    const onPop = () => setRoute(routeFromPath(window.location.pathname))
    window.addEventListener('popstate', onPop)
    return () => window.removeEventListener('popstate', onPop)
  }, [])

  const refreshMe = useCallback(async () => {
    const res = await fetch('/api/auth/me', { credentials: 'include' })
    const data = (await res.json()) as {
      ok?: boolean
      user?: AuthUser | null
      error?: string
    }
    if (!res.ok || !data.ok) {
      setUser(null)
      setSessionHint(
        data.error || 'No se pudo verificar la sesión; podés iniciar sesión.',
      )
      return
    }
    setSessionHint('')
    setUser(data.user ?? null)
  }, [])

  useEffect(() => {
    void (async () => {
      try {
        await refreshMe()
      } catch {
        setUser(null)
        setSessionHint('No se pudo verificar la sesión; podés iniciar sesión.')
      } finally {
        setBooting(false)
      }
    })()
  }, [refreshMe])

  const logout = async () => {
    await fetch('/api/auth/logout', {
      method: 'POST',
      credentials: 'include',
    })
    setUser(null)
  }

  if (booting) {
    return (
      <div className="boot">
        <span className="signal-dot on" />
        Conectando…
      </div>
    )
  }

  if (!user) {
    return (
      <LoginPage
        notice={sessionHint || undefined}
        onAuthed={() => {
          setSessionHint('')
          void refreshMe()
        }}
      />
    )
  }

  if (route === 'integraciones') {
    return (
      <IntegrationsPage
        user={user}
        onLogout={() => void logout()}
        onGoChat={(agentId) => {
          if (agentId) {
            try {
              sessionStorage.setItem('bridge:pendingRoomAgentId', agentId)
            } catch {
              /* ignore */
            }
          }
          navigate('chat')
        }}
      />
    )
  }

  return (
    <ChatPage
      user={user}
      onLogout={() => void logout()}
      onUserChange={setUser}
      onOpenIntegrations={() => navigate('integraciones')}
    />
  )
}
