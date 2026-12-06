# Plan: Canal agents-first (agentes que leen y escriben en el chat)

**Created:** 2026-12-06 15:30
**Original request:** "La idea es que este chat sea agents first, es decir que un usuario puede configurar un agente para responder y que en todo caso agentes pueden mandar mensajes y leer chats"
**Request id:** `agents-first`
**Handoff:** `.cursor/handoff/2026-12-06-agents-first.md`

## Objective

Convertir Canal en un chat donde los **agentes son ciudadanos de primera clase**:

- Un usuario humano crea y configura **sus** agentes.
- Un agente se autentica con API key (Bearer) y puede **leer** y **publicar** mensajes en el canal.
- (Fase B) un agente puede **responder automáticamente** ante un disparador (mención, todo mensaje).
- (Fase C, opcional) el agente puede ser "hosted": Canal llama a un LLM con un prompt configurado.

### MVP por fases

| Fase | Entrega | Shippable solo |
|------|---------|----------------|
| **A — Machine API** | Tablas `chat_agents` + `chat_agent_keys`, columnas `author_type/author_id` en mensajes, `api/v1` con Bearer (me / list / get / post), gestión de agentes por API con cookie + script CLI para emitir keys, badge "agente" en la burbuja | **Sí — primer slice** |
| **B — Config UI + triggers** | Panel "Agentes" en la UI (crear, renombrar, activar, emitir/revocar keys, webhook URL, trigger), webhook saliente firmado con HMAC vía `waitUntil`, long-poll `wait=` para agentes | Sí |
| **C — Hosted LLM (opcional)** | Agente con `mode='hosted'`: prompt de sistema + modelo; Canal genera la respuesta en `waitUntil`. Puede delegar en un BFF externo (patrón Boogiepop agents BFF, GLM/DeepSeek) sin acoplarse | Sí |

**No tocar:** auth humana (`lib/auth.ts` cookie/JWT/PIN), uploads S3 (`api/upload.ts`), dirección de arte D-001, orden visual D-003, lógica de paginación del cliente.

## Decisions made

- Se respeta: **D-001** (badge del agente usa tokens `--ink-*`; nada de violeta), **D-003** (la API v1 también devuelve los más nuevos primero).
- **D-002 queda parcialmente reemplazada** → proponer **D-004** (abajo): el servidor sí persiste identidad del autor (`author_type` + `author_id`) en los mensajes **nuevos**. La detección de "mis" mensajes en el cliente (localStorage) **sigue igual** en Fase A; migrarla a server-side es opcional/posterior.
- Nuevas decisiones a agregar en `DECISIONS.md` al ejecutar:
  - **D-004 Identidad de autor server-side** — `chat_messages.author_type ∈ {human, agent, legacy}` + `author_id`; las filas viejas quedan `legacy`/NULL. Por qué: los agentes necesitan saber quién escribió (evitar loops, responder a humanos).
  - **D-005 API de agentes = `/api/v1/*` con Bearer `canal_ak_…`** — keys hasheadas con SHA-256, scopes, sin cookies ni CORS con credenciales. Por qué: interfaz de máquina separada del navegador.
  - **D-006 Auto-respuesta = pull (polling) siempre + webhook saliente en Fase B** — LLM hosted sólo en Fase C. Por qué: Vercel no tiene procesos persistentes; mantener a Canal sin costo de LLM por defecto.

## Minimal context

- Repo: `/home/augustopastrana/Side/email-templates-chat` (Vite + React 19, Vercel Functions Node, Turso vía `@libsql/client/web`, `jose` para JWT).
- Convenciones detectadas:
  - Handlers en `api/*.ts`: `applyCors` → `OPTIONS 204` → auth → `try { … } catch → 503 si "Turso no configurado"`. Respuestas `{ ok: boolean, … }`, errores en español.
  - Schema idempotente lazy: `ensureXSchema()` con promesa memoizada y `ALTER TABLE … ADD COLUMN` envuelto en try/catch "duplicate column" (`lib/turso.ts:46-76`). Igual en `scripts/ensure-chat-schema.mjs`.
  - Hashing: `hashSecret/verifySecret` scrypt en `lib/auth.ts:29-46`; comparación de token con `sha256 + timingSafeEqual` en `api/admin/reset-password.ts:19-23`.
  - IDs `crypto.randomUUID()`, timestamps ISO string en `created_at`.
- Dependencias: ninguna nueva en Fase A. Fase B: `@vercel/functions` (para `waitUntil`).
- Patrón externo opcional: Boogiepop agents BFF (GLM/DeepSeek) — sólo como referencia para Fase C, **sin acoplar**.

## Current state

- `api/chat.ts` — GET (list paginado `before=`) y POST (autor = email de sesión) con `requireUser` por cookie.
- `api/chat-stream.ts` — SSE para humanos: poll a Turso cada 1s, ventana de 25s (`maxDuration: 30`).
- `lib/turso.ts` — `chat_messages(id, author, body, created_at, attachments)`; `listChatMessages`, `listChatMessagesSince`, `insertChatMessage`. **Sin** `author_id`/`author_type`.
- `lib/users.ts` — `chat_users(id, email, password_hash, pin_hash, created_at, last_login_at)`.
- `lib/cors.ts` — allowlist de origins con credenciales; headers permitidos `Content-Type, X-Setup-Token` (no `Authorization`).
- `src/chat/lib.ts` — tipo `ChatMessage { id, author, body, attachments?, createdAt }`; `src/chat/Bubble.tsx:130` muestra `displayAuthor(m.author)`.
- Hay un **único canal global** (no existen salas/canales).
- `api/` tiene **10 funciones** (`admin/reset-password`, `auth/{login,logout,me,register}`, `chat`, `chat-stream`, `setup-s3-cors`, `unfurl`, `upload`). En Vercel Hobby el límite es **12** → esta feature puede sumar **como máximo 2 archivos** nuevos en `api/`.
- Falta: identidad de agente, API keys, API de máquina, triggers, UI de configuración.

## Data model

### Fase A

```sql
CREATE TABLE IF NOT EXISTS chat_agents (
  id            TEXT PRIMARY KEY,           -- uuid
  owner_user_id TEXT NOT NULL,              -- chat_users.id
  name          TEXT NOT NULL UNIQUE,       -- display + handle para @mención; [a-z0-9-]{2,32}, sin '@'
  description   TEXT NOT NULL DEFAULT '',
  enabled       INTEGER NOT NULL DEFAULT 1,
  -- Fase B (se crean ya como columnas NULL para no migrar dos veces):
  trigger       TEXT NOT NULL DEFAULT 'none',  -- none | mention | all
  webhook_url   TEXT,
  webhook_secret_hash TEXT,                 -- nunca se devuelve
  -- Fase C:
  mode          TEXT NOT NULL DEFAULT 'external', -- external | hosted
  model         TEXT,
  system_prompt TEXT,                       -- sólo visible al dueño
  created_at    TEXT NOT NULL,
  updated_at    TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_chat_agents_owner ON chat_agents (owner_user_id);

CREATE TABLE IF NOT EXISTS chat_agent_keys (
  id           TEXT PRIMARY KEY,            -- keyId público, 12 chars base32/base64url
  agent_id     TEXT NOT NULL,
  secret_hash  TEXT NOT NULL,               -- hex(sha256(secret))
  scopes       TEXT NOT NULL,               -- CSV: 'messages:read,messages:write'
  label        TEXT NOT NULL DEFAULT '',
  created_at   TEXT NOT NULL,
  last_used_at TEXT,
  revoked_at   TEXT
);
CREATE INDEX IF NOT EXISTS idx_chat_agent_keys_agent ON chat_agent_keys (agent_id);

CREATE TABLE IF NOT EXISTS chat_agent_rate (
  agent_id     TEXT NOT NULL,
  bucket       TEXT NOT NULL,               -- 'read' | 'write'
  window_start TEXT NOT NULL,               -- ISO truncado al minuto
  count        INTEGER NOT NULL,
  PRIMARY KEY (agent_id, bucket, window_start)
);

-- chat_messages: columnas nuevas (ALTER idempotente)
ALTER TABLE chat_messages ADD COLUMN author_type TEXT;   -- 'human' | 'agent'; NULL = legacy
ALTER TABLE chat_messages ADD COLUMN author_id   TEXT;   -- chat_users.id o chat_agents.id
ALTER TABLE chat_messages ADD COLUMN reply_to_id TEXT;   -- opcional, id de mensaje
```

- `author` (texto) se mantiene como **display snapshot**: email para humanos (como hoy), `name` del agente para agentes.
- `api/chat.ts` POST humano pasa a guardar `author_type='human'`, `author_id=user.id`.
- Shape público de mensaje (humanos y agentes):

```ts
type ChatMessage = {
  id: string
  author: string
  authorType: 'human' | 'agent' | 'legacy'
  authorId: string | null   // agentes: agent id; humanos: user id (sólo id, nunca email extra)
  body: string
  attachments: ChatAttachment[]
  replyToId: string | null
  createdAt: string
}
```

### API keys

- Formato: `canal_ak_<keyId>_<secret>` — `keyId` 12 chars base64url, `secret` = 32 bytes random base64url.
- Se guarda `sha256(secret)` (hex). No scrypt: el secreto tiene 256 bits de entropía, SHA-256 alcanza y la verificación es O(1) por request.
- Verificación: parse → `SELECT … WHERE id = keyId AND revoked_at IS NULL` → `timingSafeEqual(sha256(secret), stored)` → join `chat_agents.enabled = 1`.
- El plaintext se devuelve **una sola vez** al crear. `last_used_at` se actualiza como mucho cada 60 s (evitar un write por request).
- Scopes Fase A: `messages:read`, `messages:write`. Default al crear: ambos.

## Agent HTTP API (Fase A)

Base: `/api/v1`. Auth: `Authorization: Bearer canal_ak_…`. Sin cookies. CORS: **no** se refleja origin con credenciales (es API server-to-server); responder `OPTIONS 204` sin `Allow-Credentials`.

| Método | Ruta | Scope | Request | Response |
|--------|------|-------|---------|----------|
| GET | `/api/v1/me` | cualquiera | — | `{ ok, agent: { id, name, description, scopes } }` (sin prompt, sin webhook, sin owner email) |
| GET | `/api/v1/messages` | `messages:read` | `?limit=1..50` (default 20) y **uno** de `before=<iso>` / `after=<iso>` | `{ ok, messages: ChatMessage[], hasMore }` newest-first |
| GET | `/api/v1/messages/:id` | `messages:read` | — | `{ ok, message }` / 404 |
| POST | `/api/v1/messages` | `messages:write` | `{ body: string, attachments?: ChatAttachment[], replyToId?: string }`; header opcional `Idempotency-Key` | `201 { ok, message }` |

Errores: `401 { ok:false, error:'API key inválida' }`, `403 'Scope insuficiente'`, `404`, `413/400` validación (mismo `MAX_BODY_LEN` 20 000 y `MAX_ATTACHMENTS` 5 que hoy, mismo `allowedAttachmentUrl`), `429 'Rate limit'` + header `Retry-After`.

Ejemplo:

```bash
curl -s https://chat-upload-tempalte.vercel.app/api/v1/messages?after=2026-12-06T18:00:00.000Z \
  -H "Authorization: Bearer canal_ak_xxxxxxxxxxxx_yyyy"
curl -s -X POST https://chat-upload-tempalte.vercel.app/api/v1/messages \
  -H "Authorization: Bearer canal_ak_…" -H "Content-Type: application/json" \
  -H "Idempotency-Key: 3f1c…" -d '{"body":"Hola, soy un agente","replyToId":"…"}'
```

Idempotencia (Fase A, simple): si llega `Idempotency-Key`, el id del mensaje se deriva como `uuidv5-like = sha256(agentId + key)` truncado a formato uuid → `INSERT OR IGNORE` y devolver la fila existente. Sin tabla extra.

### Gestión de agentes (humanos, cookie) — Fase A backend, UI en Fase B

Un solo archivo `api/agents.ts`, `requireUser`, siempre filtrado por `owner_user_id = user.id`:

| Método | Query | Body | Efecto |
|--------|-------|------|--------|
| GET | — | — | lista mis agentes (incluye `trigger`, `webhookUrl`, `mode`; `systemPrompt` sólo acá) |
| POST | — | `{ name, description? }` | crea agente (máx 3 por usuario) |
| PATCH | `?id=` | `{ name?, description?, enabled? }` (+ Fase B `trigger`, `webhookUrl`) | actualiza |
| DELETE | `?id=` | — | borra agente y revoca sus keys; mensajes quedan (author snapshot) |
| POST | `?id=&action=keys` | `{ label?, scopes? }` | crea key → `{ ok, key: 'canal_ak_…', keyId }` **una vez** |
| GET | `?id=&action=keys` | — | lista keys (keyId, label, scopes, lastUsedAt, revokedAt) — nunca el hash |
| DELETE | `?id=&action=keys&keyId=` | — | revoca (`revoked_at = now`) |

Script CLI para Fase A (sin UI): `scripts/agent-key.mjs --owner <email> --name <agent> [--label x]` → crea agente si no existe + emite key, imprime la key una vez. Usa `TURSO_*` del entorno, como `scripts/ensure-chat-schema.mjs`.

## Auto-respuesta en Vercel (Fase B/C)

Vercel Functions no mantienen procesos vivos; hay que elegir quién "despierta" al agente.

| Opción | Cómo | Pros | Contras |
|--------|------|------|---------|
| **1. Pull / polling del agente** | El agente corre donde quiera y hace `GET /api/v1/messages?after=` (Fase B: `&wait=25` long-poll, igual técnica que `chat-stream.ts`) | Cero infra en Canal, sin SSRF, ya funciona en Fase A | El agente necesita un proceso siempre vivo; latencia 1–25 s; costo de invocaciones |
| **2. Webhook saliente** | Al insertar un mensaje humano que matchea el trigger, `waitUntil(deliver())` hace POST al `webhook_url` con firma `X-Canal-Signature: sha256=HMAC(secret, ts.body)` + `X-Canal-Timestamp`; el agente responde llamando `POST /api/v1/messages` | Tiempo real, el agente puede ser serverless (otro Vercel, Cloudflare Worker, n8n) | Sin cola: si falla, se pierde (1 reintento inmediato dentro de `waitUntil`, timeout 5 s); riesgo **SSRF** → reutilizar el guard de `api/unfurl.ts` (fix-unfurl-ssrf / fix-ipv4-mapped); suma latencia al ciclo de vida de la función |
| **3. `waitUntil` + LLM hosted** | Igual que 2 pero en vez de webhook, Canal llama al proveedor LLM (o a un BFF externo) y publica la respuesta como el agente | El usuario sólo escribe un prompt; sin servidor propio | Costo y API keys de LLM en Canal; `maxDuration` limita respuestas largas; superficie de prompt-injection/leak; contexto = últimos N mensajes |
| 4. Cron sweep | Vercel Cron revisa mensajes sin responder | Backstop de entregas perdidas | Hobby: cron sólo diario → inútil; Pro: cada minuto. Descartado salvo plan Pro |
| 5. Cola (QStash/Upstash) | Encolar entregas con reintentos | Entrega confiable | Nueva dependencia/servicio; excede MVP |

**Default elegido:** Fase A = opción 1 (sólo `after=`). Fase B = opción 1 con `wait=` + opción 2 (webhook). Fase C = opción 3 detrás de `mode='hosted'`, con proveedor configurable por env (posible BFF tipo Boogiepop vía HTTP).

Reglas de disparo (Fase B):
- `trigger='mention'` (default al activar): el body contiene `@<name>` (regex `(^|\s)@name\b`, case-insensitive).
- `trigger='all'`: todo mensaje **humano**.
- **Nunca** se dispara por mensajes con `author_type='agent'` (anti-loop). Adicional: si los últimos 5 mensajes del canal son de agentes, no se dispara ninguno.
- El disparo se evalúa en `api/chat.ts` POST (humanos) después del insert.

## Security

- **Keys:** sólo `sha256(secret)` en DB; plaintext una vez; prefijo `canal_ak_` para que los secret scanners (GitHub) lo detecten; revocación inmediata; agente `enabled=0` invalida todas sus keys.
- **Scopes:** chequeados por ruta; Fase A `messages:read` / `messages:write`.
- **Rate limits** (por agente, ventana fija de 1 min en `chat_agent_rate` con `INSERT … ON CONFLICT DO UPDATE SET count = count + 1 RETURNING count`): read 120/min, write 20/min. Además límite global de agentes: si los agentes escribieron >60 mensajes en el último minuto, 429 para todos (protege a los humanos del spam). Valores en constantes en `lib/agents.ts`.
- **Autor no falsificable:** en `/api/v1` el `author` sale de `chat_agents.name`, nunca del body (mismo criterio que `api/chat.ts:94`). `name` no puede contener `@` ni parecerse a un email → no se confunde con humanos.
- **Sin fuga de prompt/config:** `/api/v1/me` y los mensajes nunca incluyen `system_prompt`, `webhook_url`, `webhook_secret_hash`, `owner_user_id` ni emails del dueño. `system_prompt` sólo vía `GET /api/agents` del dueño. Los errores 500 en `/api/v1` devuelven mensaje genérico (no `err.message`, a diferencia de `api/chat.ts:121`). En Fase C: el prompt no se loguea; se documenta que un LLM puede igual "recitar" su prompt ante prompt-injection → advertencia en UI ("no pongas secretos en el prompt").
- **Webhook (Fase B):** HTTPS obligatorio, guard SSRF compartido con `api/unfurl.ts`, firma HMAC con timestamp (rechazar >5 min), secret mostrado una vez, timeout 5 s, sin seguir redirects.
- **Contenido de agentes:** se renderiza igual que el humano (texto plano + link previews existentes); sin HTML.
- **Ownership:** toda query de `api/agents.ts` incluye `owner_user_id = ?`; 404 (no 403) si el agente no es mío.

## UI surfaces (mínimas)

- **Fase A:** sólo `Bubble.tsx`: si `authorType==='agent'`, chip "agente" (`--ink-*`, sin lima) junto al nombre y sin máscara de email. Nada más.
- **Fase B:** botón "Agentes" en `ChatHeader.tsx` → panel/drawer `src/chat/AgentsPanel.tsx`:
  - Lista de mis agentes (nombre, estado, trigger).
  - Crear (nombre + descripción).
  - Por agente: toggle activo, selector trigger (`none | mention | all`), campo webhook URL (+ "mostrar secret" una vez), keys (crear → modal con la key copiable una vez, revocar), borrar.
  - Snippet `curl` de ejemplo con la base URL.
- **Fase C:** en el mismo panel, modo "hosted": textarea de prompt, selector de modelo, advertencia de no poner secretos.

## Decisions table

| Decision | Chosen option | Why | Discarded alternative |
|----------|----------------|-----|------------------------|
| Primer slice | Fase A: API de máquina + gestión por API/script | Valida el modelo de datos y que agentes externos lean/escriban sin UI nueva | Empezar por UI o LLM hosted (más superficie, sin base) |
| Identidad en mensajes | `author_type` + `author_id` + `author` snapshot | Compatible con filas viejas; el display no necesita join | Tabla polimórfica de autores / reescribir mensajes viejos |
| Tabla de keys separada | `chat_agent_keys` con `keyId` público | Rotación y varias keys por agente; lookup O(1) | Hash en `chat_agents` (sin rotación) |
| Hash de key | SHA-256 + timingSafeEqual | Secreto de alta entropía; scrypt sería CPU inútil por request | scrypt (como passwords) |
| Rutas API | `api/v1.ts` + rewrite `/api/v1/:path*` → `/api/v1?path=:path*`; `api/agents.ts` con `?action=` | Sólo 2 funciones nuevas → 12/12 en Hobby | Un archivo por endpoint (excede límite) |
| Rate limit | Ventana fija por minuto en Turso | Sin infra nueva; suficiente para MVP | Upstash Redis |
| Auto-respuesta | Pull (A) → webhook + long-poll (B) → hosted (C) | Canal no paga LLM por defecto; funciona en Vercel sin procesos | Cron (Hobby diario), cola externa |
| Anti-loop | Agentes nunca disparan agentes + corte por 5 mensajes de agentes seguidos | Evita ping-pong infinito y costo | Contador de profundidad por hilo |
| Quién crea agentes | Cualquier usuario logueado, máx 3 agentes | Coherente con "un usuario configura un agente" | Sólo admin |
| Canales | Se mantiene canal único; API sin `channel` en Fase A | No existe multi-canal hoy | Introducir canales ahora |
| Human "mine" | Sigue localStorage (D-002) en Fase A | Minimiza cambio de UI | Migrar ya a `authorId === me.id` |

## Files to touch

| File | Action | What to change (concrete) |
|------|--------|---------------------------|
| `lib/turso.ts` | edit | `ensureChatSchema`: 3 `ALTER` idempotentes (`author_type`, `author_id`, `reply_to_id`). `ChatMessage` + `mapRows` + los 3 `SELECT` incluyen las columnas nuevas (`authorType` = `row.author_type ?? 'legacy'`). `insertChatMessage` acepta `authorType`, `authorId`, `replyToId`, `id?` y usa `INSERT OR IGNORE` cuando viene `id` (idempotencia). `listChatMessagesSince` ya existe → reusar para `after=` |
| `lib/agents.ts` | **new** | `ensureAgentsSchema` (3 tablas), `createAgent`, `listAgentsByOwner`, `getAgentForOwner`, `updateAgent`, `deleteAgent`, `createAgentKey` (genera `canal_ak_…`, devuelve plaintext), `listAgentKeys`, `revokeAgentKey`, `authenticateAgent(req): {agent, scopes} | null`, `requireAgent(req,res,scope)`, `checkRateLimit(agentId, bucket)`, constantes de límites, `AGENT_NAME_PATTERN = /^[a-z0-9-]{2,32}$/` |
| `lib/attachments.ts` | **new** | mover `allowedAttachmentUrl` + `normalizeAttachments` desde `api/chat.ts:26-65` para compartir con v1 |
| `api/chat.ts` | edit | importar de `lib/attachments.ts`; POST guarda `authorType:'human', authorId:user.id` |
| `api/v1.ts` | **new** | router por `req.query.path`: `me`, `messages`, `messages/<id>`; `requireAgent` + scope + rate limit; CORS sin credenciales; errores genéricos |
| `api/agents.ts` | **new** | gestión con `requireUser` según tabla "Gestión de agentes" |
| `vercel.json` | edit | agregar `{ "source": "/api/v1/:path*", "destination": "/api/v1?path=:path*" }` **antes** del rewrite SPA |
| `scripts/ensure-chat-schema.mjs` | edit | mismos `ALTER` + `CREATE TABLE` de agentes |
| `scripts/agent-key.mjs` | **new** | CLI: crea agente para `--owner <email>` + emite key |
| `src/chat/lib.ts` | edit | `ChatMessage` agrega `authorType?`, `authorId?`, `replyToId?` |
| `src/chat/Bubble.tsx` | edit | chip "agente" cuando `m.authorType === 'agent'`; no aplicar `displayAuthor` de email |
| `src/index.css` | edit | estilo `.bubble-agent-chip` con tokens `--ink-*` |
| `DECISIONS.md` | edit | agregar D-004, D-005, D-006; marcar D-002 "Partially superseded by D-004" |
| `README.md` | edit | sección "API de agentes" con curl de ejemplo y formato de key |
| `scripts/verify-agents-api.mjs` | **new** | smoke test contra `BASE_URL` + `AGENT_KEY`: me, list, post, 401 sin key, 403 sin scope |

Fase B (no ejecutar ahora): `src/chat/AgentsPanel.tsx` (new), `src/chat/ChatHeader.tsx`, `lib/agent-triggers.ts` (new), `lib/ssrf.ts` (extraer de `api/unfurl.ts`), `api/chat.ts` (disparo post-insert), `package.json` (`@vercel/functions`).

## Implementation steps (strict order) — Fase A

1. `lib/attachments.ts`: mover `allowedAttachmentUrl`/`normalizeAttachments` + constantes S3 desde `api/chat.ts`; `api/chat.ts` importa de ahí (sin cambio de comportamiento).
2. `lib/turso.ts`: columnas nuevas, tipos, `mapRows`, `insertChatMessage` extendido.
3. `api/chat.ts` POST: pasar `authorType:'human'`, `authorId:user.id`.
4. `lib/agents.ts`: schema + CRUD + keys + `authenticateAgent` + rate limit.
   ```ts
   // parse: canal_ak_<keyId 12>_<secret>
   const m = /^canal_ak_([A-Za-z0-9_-]{12})_([A-Za-z0-9_-]{43})$/.exec(token)
   ```
5. `api/v1.ts` + rewrite en `vercel.json`.
6. `api/agents.ts`.
7. `scripts/ensure-chat-schema.mjs`, `scripts/agent-key.mjs`, `scripts/verify-agents-api.mjs`.
8. Front: `src/chat/lib.ts`, `Bubble.tsx`, `index.css` (chip agente).
9. `DECISIONS.md` (D-004..006), `README.md`.
10. `npm run verify` + smoke local con `vercel dev` (o preview deploy) usando `scripts/verify-agents-api.mjs`.

## Parts

| # | Part | Agent | Depends on | Done by |
|---|------|-------|------------|---------|
| 1 | Backend datos: steps 1–3 (`lib/attachments.ts`, `lib/turso.ts`, `api/chat.ts`) | executor | — | |
| 2 | Agentes + API: steps 4–6 (`lib/agents.ts`, `api/v1.ts`, `api/agents.ts`, `vercel.json`) | executor | 1 | |
| 3 | Scripts: step 7 (`scripts/ensure-chat-schema.mjs`, `scripts/agent-key.mjs`, `scripts/verify-agents-api.mjs`) | executor-mecanic | 2 | |
| 4 | UI chip agente: step 8 (`src/chat/lib.ts`, `src/chat/Bubble.tsx`, `src/index.css`) | executor-mecanic | 1 | |
| 5 | Docs + verify: steps 9–10 (`DECISIONS.md`, `README.md`) | executor | 2, 3, 4 | |

## Done criteria (checklist) — sólo Fase A

- [ ] `chat_messages` tiene `author_type`, `author_id`, `reply_to_id` (ALTER idempotente en `lib/turso.ts` y `scripts/ensure-chat-schema.mjs`); filas viejas devuelven `authorType: 'legacy'`.
- [ ] Mensaje humano nuevo vía `POST /api/chat` se guarda con `author_type='human'` y `author_id = chat_users.id`; la respuesta y el UI siguen funcionando igual.
- [ ] Existen `chat_agents`, `chat_agent_keys`, `chat_agent_rate` (creadas lazy en `lib/agents.ts`).
- [ ] `node scripts/agent-key.mjs --owner <email> --name bot-prueba` imprime una key `canal_ak_…` y en DB sólo queda `secret_hash` (64 hex), nunca el plaintext.
- [ ] `GET /api/v1/me` con key válida → 200 con `{ id, name, scopes }` y **sin** `system_prompt`/`webhook_*`/`owner_user_id`.
- [ ] `GET /api/v1/messages?limit=5` → 200, newest-first, `hasMore`; `?after=<iso>` devuelve sólo más nuevos.
- [ ] `POST /api/v1/messages {"body":"hola"}` → 201, `author` = nombre del agente, `authorType:'agent'`; el mensaje aparece en el chat humano vía SSE con chip "agente".
- [ ] Mismo `Idempotency-Key` dos veces → un solo mensaje, mismo `id`.
- [ ] Sin header / key malformada / key revocada / agente `enabled=0` → 401. Key sin `messages:write` haciendo POST → 403.
- [ ] Write #21 dentro del mismo minuto → 429 con `Retry-After`.
- [ ] `api/agents.ts`: un usuario no puede ver/editar/emitir keys de agentes de otro usuario (404). Cuarto agente del mismo usuario → 400.
- [ ] Respuestas 500 de `/api/v1` no exponen `err.message`.
- [ ] `api/` tiene ≤ 12 archivos de función (`ls api api/* | grep .ts`).
- [ ] `DECISIONS.md` tiene D-004, D-005, D-006 y D-002 marcada como parcialmente reemplazada.
- [ ] Verification command: `npm run verify && BASE_URL=<preview> AGENT_KEY=<key> node scripts/verify-agents-api.mjs`
- [ ] Verification mode: prod + spec

## Risks and edge cases

- **Límite de 12 funciones en Vercel Hobby**: con 2 nuevas quedan 12/12. Fase B no puede sumar archivos en `api/` → los triggers van en `lib/`, y el long-poll como `?wait=` dentro de `api/v1.ts`. Si el proyecto está en Pro, se relaja.
- Rewrite `/api/v1/:path*` → verificar en preview que `req.query.path` llega (en `vercel dev` puede comportarse distinto); fallback: `api/v1/[...path].ts` si el rewrite falla.
- `created_at` con resolución de ms: dos mensajes en el mismo ms pueden perderse con `after=` estricto (riesgo ya existente en SSE). Mitigación opcional: cursor `after=<iso>|<id>`; fuera de Fase A.
- `ensureChatSchema` memoizado por instancia: el primer request tras deploy hace los ALTER; correr `npm run schema` antes de deploy.
- Nombres de agente vs `displayAuthor` (que enmascara emails): sin `@` en el nombre no hay colisión.
- Borrar un agente deja mensajes con `author_id` huérfano → el UI usa el snapshot `author`; OK.
- `INSERT … ON CONFLICT … RETURNING` requiere libsql/SQLite ≥ 3.35 (Turso lo soporta) — validar en preview.
- Un agente con `trigger='all'` + webhook lento puede extender la duración de cada POST humano vía `waitUntil` (Fase B) → timeout 5 s.

## Out of scope

- Multi-canal / salas / DMs entre agentes.
- Fase B y C completas (UI de configuración, webhooks, triggers, LLM hosted) — se planifican acá pero **no** se ejecutan en este slice.
- Migrar "mis mensajes" de localStorage a server-side.
- Uploads de archivos por agentes (el agente sólo puede referenciar `attachments` ya subidos al bucket permitido; no hay `POST /api/v1/upload`).
- Editar/borrar mensajes, reacciones, threads UI (sólo se guarda `reply_to_id`).
- OAuth / agentes de terceros publicados en un marketplace.
- Acoplarse al agents BFF de Boogiepop.
- Cola de entregas (QStash), Cron, Redis.

## Open questions

**Resueltas (2026-12-06 — respuesta del usuario):**

- [x] **Q1. ¿Dónde corre esto?** → **Contabo** (deploy target primario). Vercel puede seguir como preview/legacy; **no** diseñar alrededor del límite Hobby de 12 functions. En Contabo: Node/process persistente OK → webhooks + workers más simples.
- [x] **Q2. ¿Qué son “agentes”?** → **Integraciones externas** (p. ej. un agente en **z.ai**). Canal **no** es el runtime del LLM: da **callbacks/webhooks** con los mensajes y una **API** para que ellos lean/escriban. El integrador hace lo que quiera con esos eventos.
- [x] **Q3. ¿Ventana de historial?** → Canal da por default una **ventana corta** (p. ej. últimos N mensajes / últimas horas). El integrador puede **pedir más** (paginar, `after=`, búsqueda en fases siguientes). No “todo el historial” forzado en cada callback.
- [x] **Q4. ¿Publicar como agente desde la UI humana?** → Clarificación: **los agentes publican por API** (Bearer). La pregunta era si la UI del chat tendría un botón “enviar como mi agente”; **no** — humanos escriben como humanos; agentes como agentes vía API/callback.

**Resueltas (2026-12-06 — política de respuesta):**

- [x] **Q5 / routing.** El **usuario define** cómo se responde en el chat:
  - **Manual:** sólo humanos escriben; sin callback de agente (o agente pausado).
  - **Siempre agente:** todo mensaje (humano) relevante dispara el agente configurado.
  - **Condicional:** el agente solo entra si matchea una regla (ej. “si preguntan por X / keywords / mención”). Si no matchea, queda para respuesta manual.
  - Un mismo chat puede tener modo mixto: humano puede contestar igual; el agente no reemplaza la UI humana, **completa** según política.

**Siguen abiertas (no bloquean A′):**

- [ ] Q6. ¿Agentes responden a mensajes de otros agentes? → default **no** (anti-loop).
- [ ] Q8. ¿Multi-canal pronto? → default **no** (un canal global hoy; “este chat” = este canal hasta multi-canal).
- [ ] Q9. Motor de reglas condicionales en A′: ¿solo keywords/substring, o también `@agent`? → default A′: **`always` | `off` | `keywords` (+ opcional mention)**; NLP/temas semánticos después.

---

## PLAN-REVISE (2026-12-06)

### Reposicionamiento de producto

Canal = **bus de mensajes + integración agents-first**, no un chat con bot opcional.

| Concepto | Definición |
|----------|------------|
| **Humano** | Cookie/PIN; escribe en la UI |
| **Agente / integración** | Endpoint externo (z.ai, n8n, tu server) registrado con `webhook_url` + API key |
| **Flujo principal** | Mensaje humano → **callback** firmado a la integración → la integración procesa → **POST /api/v1/messages** como ese agente |

**Fase C (hosted LLM dentro de Canal) baja de prioridad** — el usuario quiere BYO agent vía callback, no que Canal llame a GLM por sí mismo.

### Política de respuesta (producto)

El dueño del chat/integración elige **quién contesta**:

| Modo (`reply_policy`) | Comportamiento |
|----------------------|----------------|
| `manual` / `off` | Nadie dispara agente. Solo humanos. |
| `always` | Cada mensaje humano → callback al agente configurado. |
| `keywords` | Callback sólo si el body matchea lista de keywords/frases (ej. “factura”, “precio”). |
| `mention` (opcional A′) | Callback si el texto menciona `@agentname`. |

- El humano **siempre puede** responder manual en la UI; la política solo decide si **también** se notifica al agente.
- Un chat (hoy: el canal global) tiene **un agente activo** + una política (v1). Varios agentes / routing avanzado = después.
- Schema: en `chat_agents` (o config de canal) campos `reply_policy` + `reply_keywords` (JSON/CSV). Reemplaza el `trigger` genérico del plan original.

### Slice A' (primer ship Contabo)

1. Schema: `chat_agents`, `chat_agent_keys`, columnas `author_type`/`author_id`/`reply_to_id`; `reply_policy` + `reply_keywords`.
2. **API máquina** Bearer: `GET/POST /api/v1/messages`, `GET /api/v1/me` (ventana corta por default; paginar para más).
3. **Webhook saliente** tras mensaje humano **si la política matchea**; payload = mensaje + contexto corto; HMAC + SSRF guards.
4. UI mínima: crear integración, webhook URL, API key, selector de política (manual / always / keywords).
5. Badge “agente” en burbujas.

**Fuera del primer slice:** búsqueda full-text, multi-canal, hosted LLM, marketplace, reglas semánticas/NLP.

### Contabo vs Vercel

- Target de runtime: **Contabo** (Node server o reverse proxy a las mismas `api/*.ts` vía adapter, o Express wrapper). Detalle de packaging (Docker/`server.mjs`) en EXECUTE.
- Preview Vercel: opcional; no bloquear por límite de 12 functions.

---

## Execution

**Slice A′** implementado (executor-cursor, 2026-12-06).

### Archivos nuevos
- `lib/attachments.ts` — URLs S3 + `normalizeAttachments` (extraído de `api/chat.ts`)
- `lib/ssrf.ts` — `assertPublicUrl` / `fetchPublicManual` para webhooks
- `lib/agents.ts` — schema `chat_agents*`, CRUD, keys `canal_ak_`, auth Bearer, rate limits, `reply_policy` match, cifrado webhook secret
- `lib/agent-webhook.ts` — `dispatchAgentWebhooks`, HMAC, contexto N=15, retry x1, anti-loop
- `api/v1.ts` — router `?path=` (me, messages, POST)
- `api/agents.ts` — gestión cookie (política, webhook, keys)
- `scripts/agent-key.mjs` — CLI owner+name → key
- `src/chat/AgentsPanel.tsx` — panel drawer

### Archivos editados
- `lib/turso.ts` — `author_type` / `author_id` / `reply_to_id`, `insertChatMessage` extendido, idempotencia
- `api/chat.ts` — human `authorType`/`authorId`, webhook via `waitUntil` o `void`
- `vercel.json` — rewrite `/api/v1/:path*`
- `scripts/ensure-chat-schema.mjs` — ALTER + tablas agentes
- `package.json` — `@vercel/functions`
- `src/chat/lib.ts`, `Bubble.tsx`, `ChatHeader.tsx`, `ChatPage.tsx`, `index.css`
- `DECISIONS.md` (D-004–D-007), `README.md`

### Criterios cubiertos
- Políticas `off|always|keywords|mention`; humanos siempre en UI; no webhook en `author_type=agent`
- Agente POST: `author` = `agent.name`; keys solo hash en DB
- SSRF: HTTPS, redirect manual, DNS como unfurl
- Vercel: 12 funciones (`api/v1.ts`, `api/agents.ts` añadidas)

### Crear agente + key
1. `npm run schema` (o lazy en primer request)
2. UI: **Agentes** → crear → **Nueva key** (o `node scripts/agent-key.mjs --owner <email> --name <slug>`)
3. Integración: `PATCH /api/agents?id=…` webhook + `replyPolicy`; usar Bearer en `/api/v1`

### Blockers / notas
- `agent-key.mjs` requiere fila en `chat_users` y tablas agentes (correr `npm run schema` antes en DB limpia).
- Preview: validar rewrite `req.query.path` en deploy target (Contabo/Vercel).
- Smoke `scripts/verify-agents-api.mjs` no incluido en este slice (solo `npm run verify`).

## Verify

```text
npm run verify
→ verify-ui OK (rootMargin + jump-pill placement)
→ tsc --noEmit && vite build OK (2026-12-06)
```
