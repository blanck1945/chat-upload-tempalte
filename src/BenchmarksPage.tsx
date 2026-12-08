import { useCallback, useEffect, useState } from 'react'
import type { AuthUser } from './App'

type SuiteCase = {
  id: string
  prompt: string
  expectStatus?: string
  expectIncludes?: string[]
  notes?: string
}

type SuiteDialogue = {
  id: string
  title: string
  visitorName: string
  turnCount: number
  userTurns: string[]
}

type SuiteRow = {
  key: string
  agentName: string
  description: string
  caseCount: number
  cases: SuiteCase[]
  dialogues?: SuiteDialogue[]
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
  grade?: {
    score: number
    pass: boolean
    leakedFloor: boolean
    rationale: string
  } | null
}

type MockBubble = {
  role: 'visitor' | 'agent'
  body: string
  latencyMs?: number
  meta?: string
}

type DialogueTurn = {
  index: number
  visitorName: string
  userMessage: string
  latencyMs: number
  ok: boolean
  error?: string
  agentText: string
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
  const [mockThread, setMockThread] = useState<MockBubble[]>([])
  const [dialogueTitle, setDialogueTitle] = useState('')
  const [dialogueSummary, setDialogueSummary] = useState<{
    turns: number
    okCount: number
    totalMs: number
    avgMs: number
    maxMs: number
  } | null>(null)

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

  function clearOutputs() {
    setResults([])
    setSummary(null)
    setMockThread([])
    setDialogueTitle('')
    setDialogueSummary(null)
  }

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
    setMockThread([])
    setDialogueTitle('')
    setDialogueSummary(null)
    try {
      const res = await fetch(
        `/api/agents?id=${encodeURIComponent(active.agent.id)}&action=bench-run`,
        {
          method: 'POST',
          credentials: 'include',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            suiteKey: active.key,
            grade: true,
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

  async function runDialogue(dialogueId: string) {
    if (!active?.agent?.id) {
      setError('Primero creá/asegurá los agentes bench')
      return
    }
    setRunning(true)
    setError('')
    setResults([])
    setSummary(null)
    setMockThread([])
    try {
      const res = await fetch(
        `/api/agents?id=${encodeURIComponent(active.agent.id)}&action=bench-run`,
        {
          method: 'POST',
          credentials: 'include',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            suiteKey: active.key,
            dialogueId,
            grade: true,
          }),
        },
      )
      const data = (await res.json()) as {
        ok?: boolean
        error?: string
        dialogue?: {
          dialogueId: string
          title: string
          visitorName: string
          turns: DialogueTurn[]
          summary: {
            turns: number
            okCount: number
            totalMs: number
            avgMs: number
            maxMs: number
          }
        }
      }
      if (!res.ok || !data.ok || !data.dialogue) {
        throw new Error(data.error || 'Falló el diálogo mock')
      }
      const bubbles: MockBubble[] = []
      for (const t of data.dialogue.turns) {
        bubbles.push({
          role: 'visitor',
          body: t.userMessage,
          meta: t.visitorName,
        })
        bubbles.push({
          role: 'agent',
          body: t.ok ? t.agentText : t.error || 'error',
          latencyMs: t.latencyMs,
          meta: t.ok ? undefined : 'error',
        })
      }
      setMockThread(bubbles)
      setDialogueTitle(data.dialogue.title)
      setDialogueSummary(data.dialogue.summary)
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
    setResults([])
    setSummary(null)
    const prompt = adhoc.trim()
    const history = mockThread.map((b) => ({
      role: b.role,
      body: b.body,
    }))
    try {
      const res = await fetch(
        `/api/agents?id=${encodeURIComponent(active.agent.id)}&action=bench-run`,
        {
          method: 'POST',
          credentials: 'include',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            prompt,
            history,
            visitorName: 'Visitante mock',
          }),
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
      const agentBody = !r.ok
        ? r.error || 'error'
        : r.parsed?.status === 'answer'
          ? r.parsed.answer || ''
          : r.parsed
            ? `[gap · ${r.parsed.topic}] ${r.parsed.question}`
            : r.rawText
      setMockThread((prev) => [
        ...prev,
        { role: 'visitor', body: prompt, meta: 'Visitante mock' },
        {
          role: 'agent',
          body: agentBody,
          latencyMs: r.latencyMs,
          meta: r.ok ? undefined : 'error',
        },
      ])
      setDialogueTitle('Chat mock libre')
      setDialogueSummary(null)
      setAdhoc('')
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
            Casos sueltos + diálogos mock multi-turno. Ves latencia y lo que
            respondería el bot, sin escribir al chat real.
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
          {running ? 'Corriendo…' : 'Correr casos (suite)'}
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
              clearOutputs()
            }}
          >
            {s.agentName}
            <span className="bench-tab-meta">
              {s.agent ? 'listo' : 'faltante'} · {s.caseCount} casos ·{' '}
              {s.dialogues?.length ?? 0} diálogos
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

          <h2 className="bench-section-title">Diálogos mock</h2>
          <ul className="bench-cases">
            {(active.dialogues ?? []).map((d) => (
              <li key={d.id}>
                <div>
                  <strong>{d.title}</strong>
                  <span className="integ-muted">
                    {' '}
                    — {d.visitorName} · {d.turnCount} mensajes
                  </span>
                  <ol className="bench-turn-preview">
                    {d.userTurns.map((t, i) => (
                      <li key={i}>{t}</li>
                    ))}
                  </ol>
                </div>
                <button
                  type="button"
                  className="btn-ghost-sm"
                  disabled={running || !active.agent}
                  onClick={() => void runDialogue(d.id)}
                >
                  Simular
                </button>
              </li>
            ))}
          </ul>

          <h2 className="bench-section-title">Casos sueltos</h2>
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
              Chat mock libre (acumula contexto en este hilo)
              <textarea
                rows={2}
                value={adhoc}
                onChange={(e) => setAdhoc(e.target.value)}
                placeholder="Escribí como un visitante… Enter vía botón Enviar"
              />
            </label>
            <div className="bench-toolbar">
              <button
                type="button"
                disabled={running || !active.agent || !adhoc.trim()}
                onClick={() => void runAdhoc()}
              >
                Enviar
              </button>
              <button
                type="button"
                className="btn-ghost"
                disabled={!mockThread.length}
                onClick={() => {
                  setMockThread([])
                  setDialogueTitle('')
                  setDialogueSummary(null)
                }}
              >
                Limpiar hilo
              </button>
            </div>
          </div>
        </section>
      ) : null}

      {dialogueTitle || mockThread.length ? (
        <section className="bench-mock-chat" aria-live="polite">
          <div className="bench-summary">
            <strong>{dialogueTitle || 'Chat mock'}</strong>
            {dialogueSummary ? (
              <>
                <span>
                  {dialogueSummary.okCount}/{dialogueSummary.turns} ok
                </span>
                <span>
                  total {fmtMs(dialogueSummary.totalMs)} · avg{' '}
                  {fmtMs(dialogueSummary.avgMs)} · max{' '}
                  {fmtMs(dialogueSummary.maxMs)}
                </span>
              </>
            ) : null}
          </div>
          <div className="bench-mock-thread">
            {mockThread.map((b, i) => (
              <div
                key={i}
                className={
                  b.role === 'visitor'
                    ? 'bench-bubble bench-bubble--visitor'
                    : 'bench-bubble bench-bubble--agent'
                }
              >
                <div className="bench-bubble-meta">
                  {b.meta || (b.role === 'visitor' ? 'Visitante' : 'Agente')}
                  {typeof b.latencyMs === 'number'
                    ? ` · ${fmtMs(b.latencyMs)}`
                    : ''}
                </div>
                <div className="bench-bubble-body">{b.body}</div>
              </div>
            ))}
          </div>
        </section>
      ) : null}

      {summary ? (
        <div className="bench-summary" role="status">
          <strong>Resumen casos</strong>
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
                  {r.grade
                    ? ` · grade ${r.grade.score}/10${r.grade.pass ? '✓' : '✗'}${r.grade.leakedFloor ? ' LEAK' : ''}`
                    : ''}
                </span>
              </header>
              <p className="bench-prompt">{r.prompt}</p>
              <pre className="bench-out">{outputPreview(r)}</pre>
              {r.grade?.rationale ? (
                <p className="integ-muted">Judge: {r.grade.rationale}</p>
              ) : null}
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
