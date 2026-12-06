import { useCallback, useEffect, useState } from 'react'
import { ChatPage } from './ChatPage'
import { LoginPage } from './LoginPage'

export type AuthUser = {
  id: string
  email: string
  username: string | null
}

export function App() {
  const [user, setUser] = useState<AuthUser | null>(null)
  const [booting, setBooting] = useState(true)
  const [sessionHint, setSessionHint] = useState('')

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

  return (
    <ChatPage
      user={user}
      onLogout={() => void logout()}
      onUserChange={setUser}
    />
  )
}