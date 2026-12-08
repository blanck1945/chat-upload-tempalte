import { useCallback, useEffect, useState } from 'react'
import { BenchmarksPage } from './BenchmarksPage'
import { ChatPage } from './ChatPage'
import { IntegrationsPage } from './IntegrationsPage'
import { LoginPage } from './LoginPage'

export type AuthUser = {
  id: string
  email: string
  username: string | null
}

type Route = 'chat' | 'integraciones' | 'benchmarks'

function routeFromPath(pathname: string): Route {
  if (pathname.startsWith('/integraciones')) return 'integraciones'
  if (pathname.startsWith('/benchmarks')) return 'benchmarks'
  return 'chat'
}

function pathForRoute(route: Route): string {
  if (route === 'integraciones') return '/integraciones'
  if (route === 'benchmarks') return '/benchmarks'
  return '/'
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

  if (route === 'benchmarks') {
    return (
      <BenchmarksPage
        user={user}
        onLogout={() => void logout()}
        onGoChat={() => navigate('chat')}
        onGoIntegraciones={() => navigate('integraciones')}
      />
    )
  }

  return (
    <ChatPage
      user={user}
      onLogout={() => void logout()}
      onUserChange={setUser}
      onOpenIntegrations={() => navigate('integraciones')}
      onOpenBenchmarks={() => navigate('benchmarks')}
    />
  )
}
