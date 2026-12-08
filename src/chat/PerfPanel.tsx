import { useEffect, useMemo, useState } from 'react'
import { clear, exportJson, getEntries, summarizeAll, type PerfEntry } from './perf'

type Props = {
  open: boolean
  onClose: () => void
}

const REFRESH_MS = 800

function fmtMs(ms: number): string {
  if (ms >= 1000) return `${(ms / 1000).toFixed(2)}s`
  return `${Math.round(ms)}ms`
}

function fmtMeta(meta?: PerfEntry['meta']): string {
  if (!meta) return ''
  return Object.entries(meta)
    .map(([k, v]) => `${k}=${v}`)
    .join(' · ')
}

export function PerfPanel({ open, onClose }: Props) {
  const [entries, setEntries] = useState<PerfEntry[]>([])
  const [copied, setCopied] = useState(false)

  useEffect(() => {
    if (!open) return
    const refresh = () => setEntries(getEntries())
    refresh()
    const id = window.setInterval(refresh, REFRESH_MS)
    return () => window.clearInterval(id)
  }, [open])

  const summaries = useMemo(() => summarizeAll(), [entries])
  const recent = useMemo(() => [...entries].slice(-20).reverse(), [entries])

  if (!open) return null

  const onCopy = async () => {
    try {
      await navigator.clipboard.writeText(exportJson())
      setCopied(true)
      window.setTimeout(() => setCopied(false), 1500)
    } catch {
      /* clipboard puede fallar sin permisos; no es crítico */
    }
  }

  const onClear = () => {
    clear()
    setEntries([])
  }

  return (
    <aside
      className="perf-panel"
      role="dialog"
      aria-label="Métricas de rendimiento del chat"
    >
      <header className="perf-panel-head">
        <h2>Perf</h2>
        <button type="button" className="btn-ghost" onClick={onClose}>
          Cerrar
        </button>
      </header>

      <div className="perf-actions">
        <button type="button" onClick={() => void onCopy()}>
          {copied ? 'Copiado ✓' : 'Copiar JSON'}
        </button>
        <button type="button" onClick={onClear}>
          Limpiar
        </button>
      </div>

      <section className="perf-section">
        <h3>Resumen</h3>
        {Object.keys(summaries).length === 0 ? (
          <p className="perf-muted">Sin mediciones todavía.</p>
        ) : (
          <div className="perf-table-wrap">
            <table className="perf-table">
              <thead>
                <tr>
                  <th>kind</th>
                  <th>n</th>
                  <th>p50</th>
                  <th>p95</th>
                  <th>media</th>
                  <th>último</th>
                </tr>
              </thead>
              <tbody>
                {Object.entries(summaries).map(([kind, s]) => (
                  <tr key={kind}>
                    <td>{kind}</td>
                    <td>{s.count}</td>
                    <td>{fmtMs(s.p50)}</td>
                    <td>{fmtMs(s.p95)}</td>
                    <td>{fmtMs(s.mean)}</td>
                    <td>{fmtMs(s.last)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>

      <section className="perf-section">
        <h3>Últimos 20</h3>
        {recent.length === 0 ? (
          <p className="perf-muted">Nada registrado.</p>
        ) : (
          <ul className="perf-log">
            {recent.map((e) => (
              <li key={e.id} className="perf-log-row">
                <span className="perf-log-kind">{e.kind}</span>
                <span className="perf-log-ms">{fmtMs(e.ms)}</span>
                <span className="perf-log-time">
                  {new Date(e.at).toLocaleTimeString('es-AR')}
                </span>
                {e.meta ? (
                  <span className="perf-log-meta">{fmtMeta(e.meta)}</span>
                ) : null}
              </li>
            ))}
          </ul>
        )}
      </section>
    </aside>
  )
}
