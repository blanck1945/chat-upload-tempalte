import { useCallback, useEffect, useState } from 'react'
import type { AuthUser } from './App'

type AgentMode = 'external' | 'hosted'
type ReplyPolicy = 'off' | 'always' | 'keywords' | 'mention'

type AgentRow = {
  id: string
  name: string
  description: string
  enabled: boolean
  replyPolicy: ReplyPolicy
  mode: AgentMode
  knowledge: string
  systemPrompt: string
  replyTone?: string
}

type ToneMeta = {
  id: string
  label: string
  blurb: string
}

type Props = {
  user: AuthUser
  onLogout: () => void
  onGoChat: (agentId?: string) => void
}

function purposeLabel(a: AgentRow): string {
  const d = a.description.trim()
  if (d) return d
  if (a.mode === 'hosted') return 'Agente hosted (sin propósito aún)'
  return 'Integración externa (webhook)'
}

function statusLabel(a: AgentRow): string {
  if (!a.enabled) return 'Pausado'
  if (a.mode === 'hosted' && a.replyPolicy === 'off') return 'Activo · solo manual'
  if (a.mode === 'hosted' && a.replyPolicy === 'mention')
    return 'Publicado · responde si lo mencionás (@)'
  if (a.mode === 'hosted') return 'Publicado · widget siempre / chat con @'
  return 'Activo · webhook'
}

export function IntegrationsPage({ user, onLogout, onGoChat }: Props) {
  const [agents, setAgents] = useState<AgentRow[]>([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  const [selectedId, setSelectedId] = useState<string | null>(null)

  const [newName, setNewName] = useState('')
  const [newPurpose, setNewPurpose] = useState('')
  const [newContext, setNewContext] = useState('')
  const [newTone, setNewTone] = useState('natural')
  const [creating, setCreating] = useState(false)

  const [tones, setTones] = useState<ToneMeta[]>([])
  const [ctxDraft, setCtxDraft] = useState('')
  const [purposeDraft, setPurposeDraft] = useState('')
  const [toneDraft, setToneDraft] = useState('natural')
  const [styleDraft, setStyleDraft] = useState('')
  const [saving, setSaving] = useState(false)

  const load = useCallback(async () => {
    setLoading(true)
    setError('')
    try {
      const res = await fetch('/api/agents', { credentials: 'include' })
      const data = (await res.json()) as {
        ok?: boolean
        agents?: AgentRow[]
        tones?: ToneMeta[]
        error?: string
      }
      if (!res.ok || !data.ok || !data.agents) {
        throw new Error(data.error || 'No se pudieron cargar integraciones')
      }
      setAgents(data.agents)
      if (data.tones?.length) setTones(data.tones)
      setSelectedId((prev) => {
        if (prev && data.agents!.some((a) => a.id === prev)) return prev
        return data.agents![0]?.id ?? null
      })
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e))
    } finally {
      setLoading(false)
    }
  }, [])

  useEffect(() => {
    void load()
  }, [load])

  const selected = agents.find((a) => a.id === selectedId) ?? null

  useEffect(() => {
    if (!selected) {
      setCtxDraft('')
      setPurposeDraft('')
      setToneDraft('natural')
      setStyleDraft('')
      return
    }
    setCtxDraft(selected.knowledge ?? '')
    setPurposeDraft(selected.description ?? '')
    setToneDraft(selected.replyTone || 'natural')
    setStyleDraft(selected.systemPrompt ?? '')
  }, [
    selected?.id,
    selected?.knowledge,
    selected?.description,
    selected?.replyTone,
    selected?.systemPrompt,
  ])

  async function patch(
    id: string,
    body: Record<string, unknown>,
  ): Promise<AgentRow | null> {
    const res = await fetch(`/api/agents?id=${encodeURIComponent(id)}`, {
      method: 'PATCH',
      credentials: 'include',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    })
    const data = (await res.json()) as {
      ok?: boolean
      agent?: AgentRow
      error?: string
    }
    if (!res.ok || !data.ok || !data.agent) {
      throw new Error(data.error || 'No se pudo guardar')
    }
    return data.agent
  }

  async function createListingAgent() {
    const name = newName.trim().toLowerCase()
    if (!name) {
      setError('Poné un nombre al agente.')
      return
    }
    setCreating(true)
    setError('')
    try {
      // Un solo POST (hosted + knowledge + always) — evita agente huérfano si falla un PATCH.
      const res = await fetch('/api/agents', {
        method: 'POST',
        credentials: 'include',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          name,
          description: newPurpose.trim() || `Vender / atender: ${name}`,
          mode: 'hosted',
          // Chat principal solo con @; el widget puede usar always vía panel Avanzado.
          replyPolicy: 'mention',
          enabled: true,
          knowledge: newContext.trim(),
          replyTone: newTone,
          systemPrompt:
            'Respondé solo con la base de conocimiento. No inventes datos. Ante ofertas de precio menores al publicado, pedí OK al dueño (gap) sin revelar mínimos internos.',
        }),
      })
      const data = (await res.json()) as {
        ok?: boolean
        agent?: AgentRow
        error?: string
      }
      if (!res.ok || !data.ok || !data.agent) {
        throw new Error(data.error || 'No se pudo crear')
      }
      setNewName('')
      setNewPurpose('')
      setNewContext('')
      setNewTone('natural')
      await load()
      setSelectedId(data.agent.id)
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e))
    } finally {
      setCreating(false)
    }
  }

  async function saveSelected() {
    if (!selected) return
    setSaving(true)
    setError('')
    try {
      await patch(selected.id, {
        description: purposeDraft.trim(),
        knowledge: ctxDraft,
        replyTone: toneDraft,
        systemPrompt: styleDraft,
      })
      await load()
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e))
    } finally {
      setSaving(false)
    }
  }

  async function toggleEnabled(a: AgentRow) {
    setError('')
    try {
      await patch(a.id, { enabled: !a.enabled })
      await load()
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e))
    }
  }

  return (
    <div className="integ-page">
      <header className="integ-top">
        <div>
          <p className="integ-eyebrow">Bridge</p>
          <h1 className="integ-title">Integraciones</h1>
          <p className="integ-sub">
            Agentes que tenés desplegados y para qué sirven. El chat interno
            puede seguir sin agente, o activar uno de estos.
          </p>
        </div>
        <div className="integ-top-actions">
          <span className="integ-user">
            {user.username ? `@${user.username}` : user.email}
          </span>
          <button type="button" className="btn-ghost" onClick={() => onGoChat()}>
            Ir al chat
          </button>
          <button type="button" className="btn-ghost" onClick={onLogout}>
            Salir
          </button>
        </div>
      </header>

      {error ? <p className="integ-error">{error}</p> : null}

      <div className="integ-layout">
        <section className="integ-create">
          <h2>Publicar agente</h2>
          <p className="integ-hint">
            Ej.: vender una heladera. Nombre + para qué + contexto de la
            publicación. Bridge lo hostea y empieza a contestar.
          </p>
          <label className="integ-field">
            Nombre del agente
            <input
              value={newName}
              onChange={(e) => setNewName(e.target.value)}
              placeholder="heladera-samsung"
              autoComplete="off"
              spellCheck={false}
            />
          </label>
          <label className="integ-field">
            ¿Para qué es?
            <input
              value={newPurpose}
              onChange={(e) => setNewPurpose(e.target.value)}
              placeholder="Vender heladera Samsung RF28 publicada en…"
            />
          </label>
          <label className="integ-field">
            Contexto (publicación / specs)
            <textarea
              value={newContext}
              onChange={(e) => setNewContext(e.target.value)}
              rows={6}
              placeholder="Pegá acá el texto de la publicación, medidas, precio, estado, entrega…"
            />
          </label>
          <div className="integ-field">
            <span>Tono de respuesta</span>
            <div className="integ-tone-row">
              {(tones.length
                ? tones
                : [{ id: 'natural', label: 'Natural', blurb: '' }]
              ).map((t) => (
                <button
                  key={t.id}
                  type="button"
                  className={
                    newTone === t.id ? 'integ-tone on' : 'integ-tone'
                  }
                  title={t.blurb}
                  onClick={() => setNewTone(t.id)}
                >
                  {t.label}
                </button>
              ))}
            </div>
          </div>
          <button
            type="button"
            className="integ-primary"
            disabled={creating}
            onClick={() => void createListingAgent()}
          >
            {creating ? 'Publicando…' : 'Publicar agente'}
          </button>
        </section>

        <section className="integ-list-wrap">
          <h2>Desplegados</h2>
          {loading ? <p className="integ-muted">Cargando…</p> : null}
          {!loading && agents.length === 0 ? (
            <p className="integ-muted">Todavía no hay integraciones.</p>
          ) : null}
          <ul className="integ-list">
            {agents.map((a) => (
              <li key={a.id}>
                <button
                  type="button"
                  className={
                    a.id === selectedId
                      ? 'integ-list-item on'
                      : 'integ-list-item'
                  }
                  onClick={() => setSelectedId(a.id)}
                >
                  <strong>@{a.name}</strong>
                  <span className="integ-list-purpose">{purposeLabel(a)}</span>
                  <span className="integ-list-status">{statusLabel(a)}</span>
                </button>
              </li>
            ))}
          </ul>
        </section>

        <section className="integ-detail">
          {selected ? (
            <>
              <div className="integ-detail-head">
                <h2>@{selected.name}</h2>
                <div className="integ-detail-actions">
                  <button
                    type="button"
                    className="integ-primary"
                    onClick={() => onGoChat(selected.id)}
                  >
                    Abrir chat
                  </button>
                  <button
                    type="button"
                    className="btn-ghost"
                    onClick={() => void toggleEnabled(selected)}
                  >
                    {selected.enabled ? 'Pausar' : 'Activar'}
                  </button>
                </div>
              </div>
              <p className="integ-muted">{statusLabel(selected)}</p>
              <label className="integ-field">
                Para qué es
                <input
                  value={purposeDraft}
                  onChange={(e) => setPurposeDraft(e.target.value)}
                />
              </label>
              <label className="integ-field">
                Contexto que usa para responder
                <textarea
                  value={ctxDraft}
                  onChange={(e) => setCtxDraft(e.target.value)}
                  rows={10}
                  placeholder="Actualizá el knowledge: ficha, FAQs, lo que no debe inventar…"
                />
              </label>
              <div className="integ-field">
                <span>Tono / actitud</span>
                <p className="integ-hint">
                  Cambia cómo habla el bot sin tocar los hechos del contexto.
                </p>
                <div className="integ-tone-row">
                  {(tones.length
                    ? tones
                    : [{ id: 'natural', label: 'Natural', blurb: '' }]
                  ).map((t) => (
                    <button
                      key={t.id}
                      type="button"
                      className={
                        toneDraft === t.id ? 'integ-tone on' : 'integ-tone'
                      }
                      title={t.blurb}
                      onClick={() => setToneDraft(t.id)}
                    >
                      {t.label}
                    </button>
                  ))}
                </div>
                {tones.find((t) => t.id === toneDraft)?.blurb ? (
                  <p className="integ-muted">
                    {tones.find((t) => t.id === toneDraft)?.blurb}
                  </p>
                ) : null}
              </div>
              <label className="integ-field">
                Instrucciones extra (opcional)
                <textarea
                  value={styleDraft}
                  onChange={(e) => setStyleDraft(e.target.value)}
                  rows={4}
                  placeholder="Ej.: no ofrezcas descuentos; pedí barrio antes de coordinar visita; firmate como Nico…"
                />
              </label>
              <button
                type="button"
                className="integ-primary"
                disabled={saving}
                onClick={() => void saveSelected()}
              >
                {saving ? 'Guardando…' : 'Guardar personalización'}
              </button>
            </>
          ) : (
            <p className="integ-muted">Elegí una integración de la lista.</p>
          )}
        </section>
      </div>
    </div>
  )
}
