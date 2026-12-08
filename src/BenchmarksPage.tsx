import { useCallback, useEffect, useState } from 'react'
import type { AuthUser } from './App'

type SuiteCase = {
  id: string
  prompt: string
  expectStatus?: string
  expectIncludes?: string[]
  notes?: string
}

type SuiteRow = {
  key: string
  agentName: string
  description: string
  caseCount: number
  cases: SuiteCase[]
  knowledgeChars: number
  agent: { id: string; name: string; enabled: boolean } | null
}

type CaseResult = {
  caseId: string
  prompt: string
  latencyMs: number
  model: string
  ok: boolean
  error?: string
  softPass: boolean
  softNotes: string[]
  parsed: {
    status: string
    answer?: string
    topic?: string
    question?: string
  } | null
  rawText: string
}

type Props = {
  user: AuthUser
  onLogout: () => void
  onGoChat: () => void
  onGoIntegraciones: () => void
}

function fmtMs(ms: number): string {
  if (ms >= 1000) return `${(ms / 1000).toFixed(2)}s`
  return `${Math.round(ms)}ms`
}

function outputPreview(r: CaseResult): string {
  if (!r.ok) return r.error || 'error'
  if (!r.parsed) return r.rawText.slice(0, 280) || '—'
  if (r.parsed.status === 'answer') return r.parsed.answer || '—'
  return `gap · ${r.parsed.topic || '?'}: ${r.parsed.question || ''}`
}

export function BenchmarksPage({
  user,
  onLogout,
  onGoChat,
  onGoIntegraciones,
}: Props) {
  const [suites, setSuites] = useState<SuiteRow[]>([])
  const [hostedReady, setHostedReady] = useState(true)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  const [ensuring, setEnsuring] = useState(false)
  const [activeKey, setActiveKey] = useState<string>('heladera')
  const [running, setRunning] = useState(false)
  const [results, setResults] = useState<CaseResult[]>([])
  const [summary, setSummary] = useState<{
    cases: number
    okCount: number
    softPassCount: number
    totalMs: number
    avgMs: number
    maxMs: number
  } | null>(null)
  const [adhoc, setAdhoc] = useState('')
  const [adhocOut, setAdhocOut] = useState('')

  const load = useCallback(async () => {
    setLoading(true)
    setError('')
    try {
      const res = await fetch('/api/agents?action=bench-suites', {
        credentials: 'include',
      })
      const data = (await res.json()) as {
        ok?: boolean
        hostedReady?: boolean
        suites?: SuiteRow[]
        error?: string
      }
      if (!res.ok || !data.ok || !data.suites) {
        throw new Error(data.error || 'No se pudieron cargar suites')
      }
      setHostedReady(data.hostedReady !== false)
      setSuites(data.suites)
      setActiveKey((prev) =>
        data.suites!.some((s) => s.key === prev)
          ? prev
          : (data.suites![0]?.key ?? 'heladera'),
      )
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e))
    } finally {
      setLoading(false)
    }
  }, [])

  useEffect(() => {
    void load()
  }, [load])

  const active = suites.find((s) => s.key === activeKey) ?? null

  async function ensure() {
    setEnsuring(true)
    setError('')
    try {
      const res = await fetch('/api/agents?action=bench-ensure', {
        method: 'POST',
        credentials: 'include',
        headers: { 'Content-Type': 'application/json' },
        body: '{}',
      })
      const data = (await res.json()) as { ok?: boolean; error?: string }
      if (!res.ok || !data.ok) {
        throw new Error(data.error || 'No se pudieron crear los agentes')
      }
      await load()
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e))
    } finally {
      setEnsuring(false)
    }
  }

  async function runSuite(caseId?: string) {
    if (!active?.agent?.id) {
      setError('Primero creá/asegurá los agentes bench')
      return
    }
    setRunning(true)
    setError('')
    setAdhocOut('')
    try {
      const res = await fetch(
        `/api/agents?id=${encodeURIComponent(active.agent.id)}&action=bench-run`,
        {
          method: 'POST',
          credentials: 'include',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            suiteKey: active.key,
            ...(caseId ? { caseId } : {}),
          }),
        },
      )
      const data = (await res.json()) as {
        ok?: boolean
        error?: string
        results?: CaseResult[]
        summary?: typeof summary
      }
      if (!res.ok || !data.ok || !data.results) {
        throw new Error(data.error || 'Falló la corrida')
      }
      setResults(data.results)
      setSummary(data.summary ?? null)
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e))
    } finally {
      setRunning(false)
    }
  }

  async function runAdhoc() {
    if (!active?.agent?.id || !adhoc.trim()) return
    setRunning(true)
    setError('')
    try {
      const res = await fetch(
        `/api/agents?id=${encodeURIComponent(active.agent.id)}&action=bench-run`,
        {
          method: 'POST',
          credentials: 'include',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ prompt: adhoc.trim() }),
        },
      )
      const data = (await res.json()) as {
        ok?: boolean
        error?: string
        result?: {
          latencyMs: number
          ok: boolean
          error?: string
          parsed: CaseResult['parsed']
          rawText: string
        }
      }
      if (!res.ok || !data.ok || !data.result) {
        throw new Error(data.error || 'Falló el prompt')
      }
      const r = data.result
      const text = !r.ok
        ? r.error || 'error'
        : r.parsed?.status === 'answer'
          ? r.parsed.answer || ''
          : r.parsed
            ? `gap · ${r.parsed.topic}: ${r.parsed.question}`
            : r.rawText
      setAdhocOut(`${fmtMs(r.latencyMs)} · ${text}`)
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e))
    } finally {
      setRunning(false)
    }
  }

  return (
    <div className="integ-page bench-page">
      <header className="integ-top">
        <div>
          <p className="integ-eyebrow">Bridge</p>
          <h1 className="integ-title">Benchmarks</h1>
          <p className="integ-sub">
            Tres bots de prueba: heladera, turismo y contrato. Medís tiempo y
            ves el output del modelo antes de publicar.
          </p>
        </div>
        <div className="integ-top-actions">
          <span className="integ-user">{user.email}</span>
          <button type="button" className="btn-ghost" onClick={onGoChat}>
            Chat
          </button>
          <button
            type="button"
            className="btn-ghost"
            onClick={onGoIntegraciones}
          >
            Integraciones
          </button>
          <button type="button" className="btn-ghost" onClick={onLogout}>
            Salir
          </button>
        </div>
      </header>

      {!hostedReady ? (
        <p className="agents-error" role="status">
          Z.ai no está configurado en el servidor — las corridas van a fallar.
        </p>
      ) : null}
      {error ? <p className="agents-error">{error}</p> : null}

      <div className="bench-toolbar">
        <button
          type="button"
          onClick={() => void ensure()}
          disabled={ensuring || loading}
        >
          {ensuring ? 'Asegurando…' : 'Crear / actualizar los 3 agentes'}
        </button>
        <button
          type="button"
          onClick={() => void runSuite()}
          disabled={running || !active?.agent}
        >
          {running ? 'Corriendo…' : 'Correr suite activa'}
        </button>
      </div>

      {loading ? <p className="integ-muted">Cargando suites…</p> : null}

      <div className="bench-tabs" role="tablist">
        {suites.map((s) => (
          <button
            key={s.key}
            type="button"
            role="tab"
            aria-selected={s.key === activeKey}
            className={
              s.key === activeKey ? 'bench-tab bench-tab--on' : 'bench-tab'
            }
            onClick={() => {
              setActiveKey(s.key)
              setResults([])
              setSummary(null)
              setAdhocOut('')
            }}
          >
            {s.agentName}
            <span className="bench-tab-meta">
              {s.agent ? 'listo' : 'faltante'} · {s.caseCount} casos
            </span>
          </button>
        ))}
      </div>

      {active ? (
        <section className="bench-suite">
          <p className="integ-muted">{active.description}</p>
          <p className="integ-muted">
            Knowledge: {active.knowledgeChars} chars
            {active.agent ? (
              <>
                {' '}
                · agente <code>{active.agent.id.slice(0, 8)}…</code>
              </>
            ) : (
              ' · todavía no creado'
            )}
          </p>

          <ul className="bench-cases">
            {active.cases.map((c) => (
              <li key={c.id}>
                <div>
                  <strong>{c.id}</strong>
                  <span className="integ-muted"> — {c.prompt}</span>
                  {c.expectStatus ? (
                    <span className="bench-expect"> → {c.expectStatus}</span>
                  ) : null}
                </div>
                <button
                  type="button"
                  className="btn-ghost-sm"
                  disabled={running || !active.agent}
                  onClick={() => void runSuite(c.id)}
                >
                  Correr
                </button>
              </li>
            ))}
          </ul>

          <div className="bench-adhoc">
            <label>
              Prompt libre (mismo agente)
              <textarea
                rows={2}
                value={adhoc}
                onChange={(e) => setAdhoc(e.target.value)}
                placeholder="Escribí una pregunta como haría un visitante…"
              />
            </label>
            <button
              type="button"
              disabled={running || !active.agent || !adhoc.trim()}
              onClick={() => void runAdhoc()}
            >
              Probar
            </button>
            {adhocOut ? <pre className="bench-out">{adhocOut}</pre> : null}
          </div>
        </section>
      ) : null}

      {summary ? (
        <div className="bench-summary" role="status">
          <strong>Resumen</strong>
          <span>
            {summary.softPassCount}/{summary.cases} soft-pass · ok API{' '}
            {summary.okCount}/{summary.cases}
          </span>
          <span>
            total {fmtMs(summary.totalMs)} · avg {fmtMs(summary.avgMs)} · max{' '}
            {fmtMs(summary.maxMs)}
          </span>
        </div>
      ) : null}

      {results.length > 0 ? (
        <div className="bench-results">
          {results.map((r) => (
            <article
              key={r.caseId}
              className={
                r.softPass
                  ? 'bench-card bench-card--pass'
                  : 'bench-card bench-card--fail'
              }
            >
              <header>
                <strong>{r.caseId}</strong>
                <span>
                  {fmtMs(r.latencyMs)}
                  {r.softPass ? ' · soft-pass' : ' · revisar'}
                </span>
              </header>
              <p className="bench-prompt">{r.prompt}</p>
              <pre className="bench-out">{outputPreview(r)}</pre>
              {r.softNotes.length ? (
                <p className="integ-muted">{r.softNotes.join(' · ')}</p>
              ) : null}
            </article>
          ))}
        </div>
      ) : null}
    </div>
  )
}
