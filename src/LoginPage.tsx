import { useState, type FormEvent } from 'react'

type Mode = 'login' | 'register'

type Props = {
  onAuthed: (user: { id: string; email: string }) => void
  notice?: string
}

const PIN_RE = /^[a-zA-Z0-9]{6}$/

export function LoginPage({ onAuthed, notice }: Props) {
  const [mode, setMode] = useState<Mode>('login')
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [pin, setPin] = useState('')
  const [needsPin, setNeedsPin] = useState(false)
  const [needsPinSetup, setNeedsPinSetup] = useState(false)
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)

  const showPin = needsPin || needsPinSetup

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
        setNeedsPinSetup(true)
        setPin('')
        setError(
          'Cuenta creada. Definí tu PIN de 6 caracteres e ingresá de nuevo.',
        )
        return
      }

      const payload: { email: string; password: string; pin?: string } = {
        email,
        password,
      }
      if (showPin || pin.trim()) payload.pin = pin.trim()

      const res = await fetch('/api/auth/login', {
        method: 'POST',
        credentials: 'include',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      })
      const data = (await res.json()) as {
        ok?: boolean
        error?: string
        needsPin?: boolean
        needsPinSetup?: boolean
        user?: { id: string; email: string }
      }

      if (data.needsPinSetup && !payload.pin) {
        setNeedsPinSetup(true)
        setNeedsPin(false)
        setError(data.error || 'Definí un PIN de 6 caracteres')
        return
      }
      if (data.needsPin && !payload.pin) {
        setNeedsPin(true)
        setNeedsPinSetup(false)
        setError(data.error || 'Ingresá el PIN de 6 caracteres')
        return
      }
      if (!res.ok || !data.ok || !data.user) {
        if (data.needsPinSetup) setNeedsPinSetup(true)
        if (data.needsPin) setNeedsPin(true)
        throw new Error(data.error || 'Login falló')
      }
      onAuthed(data.user)
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err))
    } finally {
      setBusy(false)
    }
  }

  const loginBlurb =
    mode === 'login'
      ? needsPinSetup
        ? 'Email y contraseña OK. Elegí tu PIN de 6 letras o números.'
        : needsPin
          ? 'Ingresá el PIN (cuenta con más de 3 días).'
          : 'Entrá con tu email y contraseña. Si es tu primera vez, te pedimos un PIN.'
      : 'Creá tu cuenta. El PIN lo elegís en el primer ingreso.'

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
              onChange={(e) => setEmail(e.target.value)}
              required
            />
          </label>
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
          {showPin && (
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
          )}

          {error ? <p className="auth-error">{error}</p> : null}

          <button className="auth-submit" type="submit" disabled={busy}>
            {busy
              ? '…'
              : mode === 'register'
                ? 'Registrarme'
                : needsPinSetup
                  ? 'Guardar PIN y entrar'
                  : 'Entrar'}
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
                    setNeedsPin(false)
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