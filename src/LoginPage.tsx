import { useState, type FormEvent } from 'react'

type Mode = 'login' | 'register'
type AuthMode = 'probe' | 'password' | 'pin'

type Props = {
  onAuthed: () => void
  notice?: string
}

const PIN_RE = /^[a-zA-Z0-9]{6}$/

export function LoginPage({ onAuthed, notice }: Props) {
  const [mode, setMode] = useState<Mode>('login')
  const [authMode, setAuthMode] = useState<AuthMode>('probe')
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [pin, setPin] = useState('')
  const [needsPinSetup, setNeedsPinSetup] = useState(false)
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)

  const showPassword =
    mode === 'register' || authMode === 'password' || needsPinSetup
  const showPin =
    mode === 'login' && (authMode === 'pin' || needsPinSetup)

  const onSubmit = async (e: FormEvent) => {
    e.preventDefault()
    setError('')
    setBusy(true)
    try {
      if (mode === 'register') {
        const res = await fetch('/api/auth/register', {
          method: 'POST',
          credentials: 'include',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ email, password }),
        })
        const data = (await res.json()) as {
          ok?: boolean
          error?: string
          user?: { id: string; email: string }
          needsPinSetup?: boolean
        }
        if (!res.ok || !data.ok || !data.user) {
          throw new Error(data.error || 'No se pudo registrar')
        }
        setMode('login')
        setAuthMode('password')
        setNeedsPinSetup(true)
        setPin('')
        setError(
          'Cuenta creada. Ingresá con tu contraseña y definí el PIN de 6 caracteres.',
        )
        return
      }

      // Paso 1: sólo email → el server dice si sigue PIN o password.
      if (authMode === 'probe') {
        const res = await fetch('/api/auth/login', {
          method: 'POST',
          credentials: 'include',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ email }),
        })
        const data = (await res.json()) as {
          ok?: boolean
          error?: string
          authMode?: 'pin' | 'password'
          needsPin?: boolean
          needsPinSetup?: boolean
        }
        if (data.authMode === 'pin' || data.needsPin) {
          setAuthMode('pin')
          setNeedsPinSetup(false)
          setPassword('')
          setPin('')
          setError(data.error || 'Ingresá tu PIN')
          return
        }
        setAuthMode('password')
        setNeedsPinSetup(Boolean(data.needsPinSetup))
        setPin('')
        setError(data.error || 'Ingresá tu contraseña')
        return
      }

      const payload: { email: string; password?: string; pin?: string } = {
        email,
      }
      if (authMode === 'password' || needsPinSetup) {
        payload.password = password
      }
      if (showPin && pin.trim()) payload.pin = pin.trim()

      const res = await fetch('/api/auth/login', {
        method: 'POST',
        credentials: 'include',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      })
      const data = (await res.json()) as {
        ok?: boolean
        error?: string
        authMode?: 'pin' | 'password'
        needsPin?: boolean
        needsPinSetup?: boolean
        user?: { id: string; email: string }
      }

      if (data.authMode === 'pin' || data.needsPin) {
        setAuthMode('pin')
        setNeedsPinSetup(false)
        if (!payload.pin) {
          setError(data.error || 'Ingresá tu PIN de 6 caracteres')
          return
        }
      }

      if (data.needsPinSetup && !payload.pin) {
        setAuthMode('password')
        setNeedsPinSetup(true)
        setError(data.error || 'Definí un PIN de 6 caracteres')
        return
      }

      if (!res.ok || !data.ok || !data.user) {
        if (data.needsPinSetup) setNeedsPinSetup(true)
        if (data.needsPin) setAuthMode('pin')
        throw new Error(data.error || 'Login falló')
      }
      onAuthed()
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err))
    } finally {
      setBusy(false)
    }
  }

  const loginBlurb =
    mode === 'login'
      ? authMode === 'probe'
        ? 'Ingresá tu email para continuar.'
        : authMode === 'pin'
          ? 'Ya tenés PIN: usalo para entrar (sin contraseña).'
          : needsPinSetup
            ? 'Contraseña OK. Elegí tu PIN de 6 letras o números; de ahora en más entrás con el PIN.'
            : 'Ingresá tu contraseña. En el primer acceso te pedimos un PIN.'
      : 'Creá tu cuenta. El PIN lo elegís en el primer ingreso.'

  const submitLabel =
    mode === 'register'
      ? 'Registrarme'
      : authMode === 'probe'
        ? 'Continuar'
        : needsPinSetup
          ? 'Guardar PIN y entrar'
          : authMode === 'pin'
            ? 'Entrar con PIN'
            : 'Entrar'

  return (
    <div className="auth-screen">
      <div className="auth-panel">
        <header className="auth-panel-head">
          <h1 className="brand-title">Canal</h1>
          <span className="brand-version">v{__APP_VERSION__}</span>
          <p className="auth-lead">{loginBlurb}</p>
        </header>

        {notice ? <p className="notice">{notice}</p> : null}

        <form className="auth-form" onSubmit={onSubmit}>
          <label className="auth-field">
            <span>Email</span>
            <input
              className="auth-input"
              type="email"
              autoComplete="username"
              value={email}
              onChange={(e) => {
                setEmail(e.target.value)
                if (mode === 'login' && authMode !== 'probe') {
                  setAuthMode('probe')
                  setNeedsPinSetup(false)
                  setPin('')
                  setPassword('')
                  setError('')
                }
              }}
              required
            />
          </label>

          {showPassword ? (
            <label className="auth-field">
              <span>Contraseña</span>
              <input
                className="auth-input"
                type="password"
                autoComplete={
                  mode === 'login' ? 'current-password' : 'new-password'
                }
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                minLength={8}
                required
              />
            </label>
          ) : null}

          {showPin ? (
            <label className="auth-field">
              <span>
                {needsPinSetup
                  ? 'Nuevo PIN (6 letras o números)'
                  : 'PIN (6 letras o números)'}
              </span>
              <input
                className="auth-input"
                type="text"
                inputMode="text"
                autoComplete="one-time-code"
                value={pin}
                onChange={(e) =>
                  setPin(e.target.value.replace(/[^a-zA-Z0-9]/g, '').slice(0, 6))
                }
                maxLength={6}
                minLength={6}
                pattern={PIN_RE.source}
                required
                placeholder="Abc123"
              />
            </label>
          ) : null}

          {error ? <p className="auth-error">{error}</p> : null}

          <button className="auth-submit" type="submit" disabled={busy}>
            {busy ? '…' : submitLabel}
          </button>

          <p className="auth-switch">
            {mode === 'login' ? (
              <>
                ¿Sin cuenta?{' '}
                <button
                  type="button"
                  className="linkish"
                  onClick={() => {
                    setMode('register')
                    setAuthMode('password')
                    setNeedsPinSetup(false)
                    setPin('')
                    setError('')
                  }}
                >
                  Registrate
                </button>
              </>
            ) : (
              <>
                ¿Ya tenés cuenta?{' '}
                <button
                  type="button"
                  className="linkish"
                  onClick={() => {
                    setMode('login')
                    setAuthMode('probe')
                    setNeedsPinSetup(false)
                    setError('')
                  }}
                >
                  Iniciá sesión
                </button>
              </>
            )}
          </p>
        </form>
      </div>
    </div>
  )
}
