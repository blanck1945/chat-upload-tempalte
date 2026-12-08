import { useCallback, useEffect, useState } from 'react'

type ReplyPolicy = 'off' | 'always' | 'keywords' | 'mention'
type AgentMode = 'external' | 'hosted'
type FollowupPolicy = 'off' | 'ask_me' | 'auto'

type AgentRow = {
  id: string
  name: string
  description: string
  enabled: boolean
  replyPolicy: ReplyPolicy
  replyKeywords: string[]
  webhookUrl: string | null
  hasWebhookSecret: boolean
  mode: AgentMode
  knowledge: string
  systemPrompt: string
  followupPolicy: FollowupPolicy
}

type KeyRow = {
  id: string
  label: string
  scopes: string[]
  lastUsedAt: string | null
  revokedAt: string | null
}

type WidgetSiteRow = {
  id: string
  name: string
  keyPrefix: string
  allowedOrigins: string[]
  ctaUrl: string
  ctaLabel: string
  createdAt: string
  publicSlug?: string | null
  publicPath?: string
}

type Props = {
  open: boolean
  onClose: () => void
}

export function AgentsPanel({ open, onClose }: Props) {
  const [agents, setAgents] = useState<AgentRow[]>([])
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState('')
  const [newName, setNewName] = useState('')
  const [newDesc, setNewDesc] = useState('')
  const [revealedKey, setRevealedKey] = useState<string | null>(null)
  const [revealedWebhookSecret, setRevealedWebhookSecret] = useState<
    string | null
  >(null)
  const [expandedKeys, setExpandedKeys] = useState<string | null>(null)
  const [keys, setKeys] = useState<KeyRow[]>([])
  const [hostedReady, setHostedReady] = useState(true)
  const [expandedWidget, setExpandedWidget] = useState<string | null>(null)
  const [widgetSites, setWidgetSites] = useState<WidgetSiteRow[]>([])
  const [widgetOrigins, setWidgetOrigins] = useState('')
  const [revealedSiteKey, setRevealedSiteKey] = useState<string | null>(null)

  const loadAgents = useCallback(async () => {
    setLoading(true)
    setError('')
    try {
      const res = await fetch('/api/agents', { credentials: 'include' })
      const data = (await res.json()) as {
        ok?: boolean
        agents?: AgentRow[]
        hostedReady?: boolean
        error?: string
      }
      if (!res.ok || !data.ok || !data.agents) {
        throw new Error(data.error || 'No se pudieron cargar agentes')
      }
      setAgents(data.agents)
      setHostedReady(data.hostedReady !== false)
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e))
    } finally {
      setLoading(false)
    }
  }, [])

  useEffect(() => {
    if (open) void loadAgents()
  }, [open, loadAgents])

  async function createAgent() {
    const name = newName.trim().toLowerCase()
    if (!name) return
    setError('')
    const res = await fetch('/api/agents', {
      method: 'POST',
      credentials: 'include',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ name, description: newDesc }),
    })
    const data = (await res.json()) as { ok?: boolean; error?: string }
    if (!res.ok || !data.ok) {
      setError(data.error || 'Error al crear')
      return
    }
    setNewName('')
    setNewDesc('')
    await loadAgents()
  }

  async function patchAgent(
    id: string,
    patch: Record<string, unknown>,
  ): Promise<{ webhookSecret?: string }> {
    const res = await fetch(`/api/agents?id=${encodeURIComponent(id)}`, {
      method: 'PATCH',
      credentials: 'include',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(patch),
    })
    const data = (await res.json()) as {
      ok?: boolean
      error?: string
      webhookSecret?: string
    }
    if (!res.ok || !data.ok) {
      throw new Error(data.error || 'Error al guardar')
    }
    await loadAgents()
    return { webhookSecret: data.webhookSecret }
  }

  async function loadKeys(agentId: string) {
    const res = await fetch(
      `/api/agents?id=${encodeURIComponent(agentId)}&action=keys`,
      { credentials: 'include' },
    )
    const data = (await res.json()) as { ok?: boolean; keys?: KeyRow[] }
    if (data.ok && data.keys) setKeys(data.keys)
  }

  async function loadWidgetSites(agentId: string) {
    const res = await fetch(
      `/api/agents?id=${encodeURIComponent(agentId)}&action=widget-sites`,
      { credentials: 'include' },
    )
    const data = (await res.json()) as {
      ok?: boolean
      sites?: WidgetSiteRow[]
    }
    if (data.ok && data.sites) setWidgetSites(data.sites)
  }

  async function createWidgetSite(agentId: string) {
    const origins = widgetOrigins
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean)
    const res = await fetch(
      `/api/agents?id=${encodeURIComponent(agentId)}&action=widget-sites`,
      {
        method: 'POST',
        credentials: 'include',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          allowedOrigins: origins,
        }),
      },
    )
    const data = (await res.json()) as {
      ok?: boolean
      siteKey?: string
      error?: string
    }
    if (!res.ok || !data.ok || !data.siteKey) {
      setError(data.error || 'No se pudo crear el sitio widget')
      return
    }
    setRevealedSiteKey(data.siteKey)
    setWidgetOrigins('')
    await loadWidgetSites(agentId)
  }

  async function revokeWidgetSite(agentId: string, siteId: string) {
    await fetch(
      `/api/agents?id=${encodeURIComponent(agentId)}&action=widget-sites&siteId=${encodeURIComponent(siteId)}`,
      { method: 'DELETE', credentials: 'include' },
    )
    await loadWidgetSites(agentId)
  }

  async function issueKey(agentId: string) {
    const res = await fetch(
      `/api/agents?id=${encodeURIComponent(agentId)}&action=keys`,
      {
        method: 'POST',
        credentials: 'include',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ label: 'ui' }),
      },
    )
    const data = (await res.json()) as { ok?: boolean; key?: string; error?: string }
    if (!res.ok || !data.ok || !data.key) {
      setError(data.error || 'No se pudo crear la key')
      return
    }
    setRevealedKey(data.key)
    await loadKeys(agentId)
  }

  if (!open) return null

  const base = typeof window !== 'undefined' ? window.location.origin : ''

  return (
    <div className="agents-overlay" role="dialog" aria-modal="true">
      <button
        type="button"
        className="agents-backdrop"
        aria-label="Cerrar"
        onClick={onClose}
      />
      <aside className="agents-panel">
        <header className="agents-panel-head">
          <h2>Agentes</h2>
          <button type="button" className="btn-ghost" onClick={onClose}>
            Cerrar
          </button>
        </header>

        {error ? <p className="agents-error">{error}</p> : null}
        {loading ? <p className="agents-muted">Cargando…</p> : null}

        <section className="agents-section">
          <h3>Nuevo agente</h3>
          <p className="agents-hint">
            Nombre <code>a-z</code>, números y guiones (2–32). Máx. 3 por usuario.
          </p>
          <div className="agents-form-row">
            <input
              type="text"
              placeholder="nombre-ej: zai-bot"
              value={newName}
              onChange={(e) => setNewName(e.target.value)}
              autoComplete="off"
            />
            <input
              type="text"
              placeholder="Descripción (opcional)"
              value={newDesc}
              onChange={(e) => setNewDesc(e.target.value)}
            />
            <button type="button" onClick={() => void createAgent()}>
              Crear
            </button>
          </div>
        </section>

        {agents.map((a) => (
          <section key={a.id} className="agents-card">
            <div className="agents-card-head">
              <strong>@{a.name}</strong>
              <label className="agents-toggle">
                <input
                  type="checkbox"
                  checked={a.enabled}
                  onChange={(e) =>
                    void patchAgent(a.id, { enabled: e.target.checked }).catch(
                      (err) => setError(err.message),
                    )
                  }
                />
                activo
              </label>
            </div>
            {a.description ? (
              <p className="agents-muted">{a.description}</p>
            ) : null}

            <label className="agents-field">
              Política de respuesta
              <select
                value={a.replyPolicy}
                onChange={(e) =>
                  void patchAgent(a.id, {
                    replyPolicy: e.target.value,
                  }).catch((err) => setError(err.message))
                }
              >
                <option value="off">Manual (off)</option>
                <option value="always">Siempre</option>
                <option value="keywords">Keywords</option>
                <option value="mention">Mención @nombre</option>
              </select>
            </label>

            {a.replyPolicy === 'keywords' ? (
              <label className="agents-field">
                Keywords (coma)
                <input
                  type="text"
                  defaultValue={a.replyKeywords.join(', ')}
                  onBlur={(e) =>
                    void patchAgent(a.id, {
                      replyKeywords: e.target.value
                        .split(',')
                        .map((s) => s.trim())
                        .filter(Boolean),
                    }).catch((err) => setError(err.message))
                  }
                />
              </label>
            ) : null}

            <label className="agents-field">
              Modo
              <select
                value={a.mode ?? 'external'}
                onChange={(e) =>
                  void patchAgent(a.id, {
                    mode: e.target.value,
                  }).catch((err) => setError(err.message))
                }
              >
                <option value="external">Webhook externo</option>
                <option value="hosted">Hosted z.ai</option>
              </select>
            </label>

            {(a.mode ?? 'external') === 'hosted' ? (
              <>
                {!hostedReady ? (
                  <p className="agents-hosted-banner" role="status">
                    Falta <code>ZAI_API_KEY</code> en el server. El agente no
                    responderá en el chat hasta que esté configurada.
                  </p>
                ) : null}
                <p className="agents-muted">Modelo: glm-4.6 (z.ai trial)</p>
                <p className="agents-hosted-note">
                  El webhook se ignora en modo hosted.
                </p>
                <label className="agents-field">
                  Base de conocimiento
                  <textarea
                    className="agents-knowledge"
                    defaultValue={a.knowledge ?? ''}
                    placeholder="Pegá el manual / FAQs (ej. Samsung RF28: filtro de agua cada 6 meses…)."
                    onBlur={(e) => {
                      const v = e.target.value
                      if (v === (a.knowledge ?? '')) return
                      void patchAgent(a.id, { knowledge: v }).catch((err) =>
                        setError(err.message),
                      )
                    }}
                  />
                </label>
                <label className="agents-field">
                  Tono / instrucciones
                  <textarea
                    defaultValue={a.systemPrompt ?? ''}
                    placeholder="Tono formal y cortés. No inventes datos."
                    onBlur={(e) => {
                      const v = e.target.value
                      if (v === (a.systemPrompt ?? '')) return
                      void patchAgent(a.id, { systemPrompt: v }).catch((err) =>
                        setError(err.message),
                      )
                    }}
                  />
                </label>
                <label className="agents-field">
                  Si falta info, después
                  <select
                    value={a.followupPolicy ?? 'off'}
                    onChange={(e) =>
                      void patchAgent(a.id, {
                        followupPolicy: e.target.value,
                      }).catch((err) => setError(err.message))
                    }
                  >
                    <option value="off">No hacer seguimiento</option>
                    <option value="ask_me">Preguntarme</option>
                    <option value="auto">Responder solo</option>
                  </select>
                </label>
              </>
            ) : (
              <>
                <label className="agents-field">
                  Webhook URL (https)
                  <input
                    type="url"
                    placeholder="https://…"
                    defaultValue={a.webhookUrl ?? ''}
                    onBlur={async (e) => {
                      const v = e.target.value.trim()
                      const prev = (a.webhookUrl ?? '').trim()
                      if (v === prev) return
                      try {
                        const { webhookSecret } = await patchAgent(a.id, {
                          webhookUrl: v || null,
                        })
                        if (webhookSecret) setRevealedWebhookSecret(webhookSecret)
                        await loadAgents()
                      } catch (err) {
                        setError(
                          err instanceof Error ? err.message : String(err),
                        )
                      }
                    }}
                  />
                </label>
                {a.hasWebhookSecret ? (
                  <p className="agents-muted">
                    Webhook secret configurado (no se muestra de nuevo).
                  </p>
                ) : null}
              </>
            )}

            <div className="agents-actions">
              <button
                type="button"
                onClick={() => {
                  setExpandedKeys(expandedKeys === a.id ? null : a.id)
                  void loadKeys(a.id)
                }}
              >
                API keys
              </button>
              <button type="button" onClick={() => void issueKey(a.id)}>
                Nueva key
              </button>
            </div>

            {expandedKeys === a.id ? (
              <ul className="agents-keys">
                {keys.map((k) => (
                  <li key={k.id}>
                    <code>{k.id}</code>
                    {k.label ? ` · ${k.label}` : ''}
                    {k.revokedAt ? ' (revocada)' : ''}
                    {!k.revokedAt ? (
                      <button
                        type="button"
                        className="btn-ghost-sm"
                        onClick={async () => {
                          await fetch(
                            `/api/agents?id=${encodeURIComponent(a.id)}&action=keys&keyId=${encodeURIComponent(k.id)}`,
                            { method: 'DELETE', credentials: 'include' },
                          )
                          await loadKeys(a.id)
                        }}
                      >
                        Revocar
                      </button>
                    ) : null}
                  </li>
                ))}
              </ul>
            ) : null}

            <section className="agents-section agents-widget">
              <h3>Widget embebible</h3>
              <p className="agents-hint">
                Orígenes permitidos (CSV). Vacío = solo server-to-server; el
                navegador debe listar cada <code>https://…</code>.
              </p>
              <div className="agents-form-row">
                <input
                  type="text"
                  placeholder="https://tu-sitio.com, https://localhost:5210"
                  value={widgetOrigins}
                  onChange={(e) => setWidgetOrigins(e.target.value)}
                />
                <button
                  type="button"
                  onClick={() => void createWidgetSite(a.id)}
                >
                  Crear sitio
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setExpandedWidget(expandedWidget === a.id ? null : a.id)
                    void loadWidgetSites(a.id)
                  }}
                >
                  {expandedWidget === a.id ? 'Ocultar sitios' : 'Sitios'}
                </button>
              </div>
              {expandedWidget === a.id ? (
                <ul className="agents-keys">
                  {widgetSites.map((s) => {
                    const publicUrl = `${base}${s.publicPath || `/p/${s.id}`}`
                    return (
                      <li key={s.id}>
                        <strong>{s.name}</strong> · <code>{s.keyPrefix}</code>
                        {s.allowedOrigins.length
                          ? ` · ${s.allowedOrigins.join(', ')}`
                          : ' · (sin orígenes)'}
                        <div className="agents-muted" style={{ marginTop: 4 }}>
                          Link público (IG / WhatsApp):{' '}
                          <code>{publicUrl}</code>
                          <button
                            type="button"
                            className="btn-ghost-sm"
                            onClick={() =>
                              void navigator.clipboard.writeText(publicUrl)
                            }
                          >
                            Copiar link
                          </button>
                        </div>
                        <button
                          type="button"
                          className="btn-ghost-sm"
                          onClick={() => void revokeWidgetSite(a.id, s.id)}
                        >
                          Revocar
                        </button>
                      </li>
                    )
                  })}
                </ul>
              ) : null}
              <details className="agents-curl">
                <summary>Snippet embed</summary>
                <pre>{`<script
  src="${base}/bridge-widget.js"
  data-site-key="canal_wk_…"
  async
></script>`}</pre>
                <p className="agents-muted">
                  Cada sitio tiene su propio link <code>/p/&#123;siteId&#125;</code>.
                  Varios compradores → varios chats; el dueño los ve en Visitantes.
                </p>
                <p className="agents-muted">
                  Iframe (key en fragmento, no en query):{' '}
                  <code>{`${base}/widget.html#key=canal_wk_…`}</code>
                </p>
              </details>
            </section>

            <details className="agents-curl">
              <summary>curl ejemplo</summary>
              <pre>{`curl -s ${base}/api/v1/me \\
  -H "Authorization: Bearer canal_ak_…"`}</pre>
            </details>
          </section>
        ))}

        {revealedKey ? (
          <div className="agents-secret-box">
            <p>Copiá la API key ahora (no se vuelve a mostrar):</p>
            <code>{revealedKey}</code>
            <button type="button" onClick={() => setRevealedKey(null)}>
              Listo
            </button>
          </div>
        ) : null}

        {revealedWebhookSecret ? (
          <div className="agents-secret-box">
            <p>Webhook secret (HMAC). Guardalo en tu integración:</p>
            <code>{revealedWebhookSecret}</code>
            <button type="button" onClick={() => setRevealedWebhookSecret(null)}>
              Listo
            </button>
          </div>
        ) : null}

        {revealedSiteKey ? (
          <div className="agents-secret-box">
            <p>Site key del widget (solo se muestra una vez):</p>
            <code>{revealedSiteKey}</code>
            <button type="button" onClick={() => setRevealedSiteKey(null)}>
              Listo
            </button>
          </div>
        ) : null}
      </aside>
    </div>
  )
}