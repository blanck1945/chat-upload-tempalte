# Plan: W1 — Embed widget (public agent chat)

**Request:** Widget embebible en cualquier web / WebView / artifact HTML / Cursor pages. Visitante chatea con un agente configurado; CTA a Bridge. RAG = out of scope (W3 plan only).

**Also fix:** Guardrails `f_6e140cb9d3a3` — never put owner email in public gap messages (`ownerHandle` → `@username` or `"dueño"`).

## Decisions locked

- **No new `api/*.ts`** (Hobby 12/12). Public widget API lives under existing **`api/v1.ts`** (`path=widget/...`). Site CRUD under existing **`api/agents.ts`** (`?action=widget-sites`).
- Static assets: `public/bridge-widget.js` + `public/widget.html` (iframe shell). Snippet loads script from Bridge origin.
- Site key: `canal_wk_<id>_<secret>`; store **hash only**; prefix for UI. Header `Authorization: Bearer canal_wk_…` or `X-Bridge-Site-Key`.
- **Origin allowlist** (CSV/JSON on site). Empty allowlist = reject browser calls with `Origin` (server-to-server without Origin OK for tests). Reflect CORS only if Origin matches.
- Messages in **`chat_widget_messages`** (not the main Bridge timeline). Columns: id, site_id, thread_id, author_type (`visitor`|`agent`), author, body, reply_to_id, created_at.
- Threads: client-generated UUID in localStorage; server accepts any uuid thread_id scoped by site.
- Agent: site points to one `chat_agents` row (hosted preferred; if external, widget still stores visitor msgs but replies only for **hosted** in W1 — external webhook out of widget scope).
- Rate: reuse `checkRateLimit` buckets `widget:<siteId>` write 20/min, read 60/min.
- CTA: site field `cta_url` default prod Bridge URL + label “Abrir en Bridge”.
- UI: AgentsPanel section “Widget” when agent selected — create site, show origins, reveal key once, copy embed snippet.
- RAG / device-auth / multi-agent routing: **out of scope**.

## Acceptance

1. Schema sites + messages (+ ensure in agents schema / ensure-chat-schema.mjs).
2. Session: list/create/revoke widget sites for owned agents; cannot attach another user’s agent.
3. Public: `GET /api/v1?path=widget/me` → `{ siteName, agentName, ctaUrl, ctaLabel }` (no secrets/knowledge).
4. Public: `GET /api/v1?path=widget/messages&thread=…&limit=` + `POST` `{ threadId, body }` → visitor msg; if agent hosted+policy, z.ai answer|gap into same thread (gap text must **not** include owner email).
5. `public/bridge-widget.js` renders minimal chat UI, polls messages, shows CTA.
6. Embed snippet documented in README; `npm run verify` OK.
7. `ownerHandle` never returns email (fix f_6e140cb9d3a3).
8. Still ≤12 api ts files.

## Verify

```bash
npm run verify
# optional: node -e smoke if local server
```

## Out of scope

RAG (W3), B′′ device-auth, widget for `mode=external` auto-reply, push notifications, Contabo packaging.

---

## Entregado

- Schema `chat_widget_sites` + `chat_widget_messages` (ensure Agents + `npm run schema`).
- API session `?action=widget-sites` y pública `path=widget/me|messages` en `api/v1.ts` (sin nuevos `api/*.ts`).
- Hosted widget reutiliza z.ai / prompts de `lib/agent-hosted.ts`; gaps al visitante sin email del dueño.
- `public/bridge-widget.js` + `widget.html`; UI Widget en AgentsPanel; README embed.
- Guardrails `f_6e140cb9d3a3` marcado fixed (`publicOwnerHandle`).

## Execution

**Executed:** 2026-12-06 17:10
**Status:** completed
**Deviations from the plan:** none

### Steps taken

- [x] Schema sites + messages (`lib/agents.ts` ensure, `scripts/ensure-chat-schema.mjs`)
- [x] `lib/widget.ts` auth/CORS/sites/messages + `lib/widget-hosted.ts` z.ai en hilo widget
- [x] `api/v1.ts` widget routes + `api/agents.ts` widget-sites CRUD
- [x] Fix `publicOwnerHandle` (nunca email); `gapOwnerBody` export para timeline interno
- [x] `public/bridge-widget.js`, `public/widget.html`, AgentsPanel Widget, README
- [x] `npm run verify` OK; `guardrails history mark f_6e140cb9d3a3 fixed`

### Files modified

- `lib/agents.ts` — widget tables en ensure; rate limits `widget_read`/`widget_write`
- `lib/agent-hosted.ts` — `publicOwnerHandle`, exports hosted helpers, `gapOwnerBody` export
- `lib/widget.ts` — nuevo: sitios, auth `canal_wk_`, CORS, mensajes
- `lib/widget-hosted.ts` — nuevo: POST visitante + hosted answer/gap/deferral
- `api/v1.ts` — `path=widget/me` y `widget/messages`
- `api/agents.ts` — `action=widget-sites` GET/POST/DELETE
- `scripts/ensure-chat-schema.mjs` — tablas widget
- `public/bridge-widget.js`, `public/widget.html` — assets embebibles
- `src/chat/AgentsPanel.tsx` — sección Widget + snippet
- `README.md` — documentación embed y API widget

### Verification (done criteria)

- [x] Schema sites + messages (+ ensure)
- [x] Session list/create/revoke widget sites; ownership de agente
- [x] `GET widget/me` sin secretos/knowledge
- [x] `GET/POST widget/messages` + hosted z.ai; gap público sin email
- [x] `bridge-widget.js` poll + CTA
- [x] README snippet; `npm run verify` OK
- [x] `ownerHandle` / `publicOwnerHandle` sin email (f_6e140cb9d3a3 fixed)
- [x] 7 archivos `api/*.ts` (≤12)

### Verify (handoff vs diff)

| Criterion | pass/fail | note |
|----------|-----------|------|
| Schema widget tables | pass | ensure + mjs |
| Widget-sites CRUD session | pass | `api/agents.ts` |
| Public widget/me + messages | pass | `api/v1.ts` |
| Separate from main timeline | pass | `chat_widget_messages` |
| bridge-widget.js + README | pass | `public/` |
| ownerHandle email leak fix | pass | `publicOwnerHandle` → `@user` o `dueño` |
| No new api/*.ts | pass | 7 files |
| npm run verify | pass | exit 0 |

### Notes

- Embed: `<script src="https://chat-upload-tempalte.vercel.app/bridge-widget.js" data-site-key="canal_wk_…" async></script>` o iframe `/widget.html?key=…`.
- Gaps de conocimiento en widget: deferral al visitante; aviso al dueño opcional en timeline Bridge (sin email en handle).
