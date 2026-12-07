# Bridge (chat-upload-tempalte)

**Bridge** es este app en Vercel: chat con adjuntos (**png / jpg / mp4 / zip**, máx **100 MB** por archivo vía presign S3) e **integraciones agents-first** (webhooks externos o agente **hosted** con z.ai y base de conocimiento).

Repo: https://github.com/blanck1945/chat-upload-tempalte

## Stack

- Vite + React (front)
- Vercel serverless (`/api/chat`, `/api/upload`)
- Turso (tabla `chat_messages` + columna `attachments`)
- S3 (env `AWS_*` / `EMAIL_S3_*`)

## Env

Copiá `.env.example` → `.env.local` (local) y las mismas vars en Vercel:

| Var | Uso |
|---|---|
| `TURSO_DATABASE_URL` | DB del chat |
| `TURSO_AUTH_TOKEN` | Token Turso |
| `AWS_ACCESS_KEY_ID` / `AWS_SECRET_ACCESS_KEY` | Upload S3 |
| `EMAIL_S3_BUCKET` | Default bucket email-builder |
| `EMAIL_S3_REGION` | Default `us-east-1` |
| `EMAIL_S3_PREFIX` | Default `chat-attachments` |
| `CHAT_AUTH_SECRET` | Secreto JWT (≥16 chars) para sesión |
| `CHAT_ADMIN_TOKEN` | Token admin (≥16 chars) para reset de contraseña |
| `ZAI_API_KEY` | (Opcional) Agente hosted z.ai — **solo servidor**, nunca en el cliente |
| `ZAI_BASE_URL` | (Opcional) Default `https://api.z.ai/api/paas/v4` |
| `ZAI_MODEL` | (Opcional) Default `glm-4.6` |

### Auth

- Registro: email + password (≥8). El PIN (6 letras/números) se define en el primer login.
- Login: email → si ya hay PIN, **sólo PIN** (sin password). Sin PIN: password + seteo de PIN.
- Cookie HttpOnly `chat_session` (7 días). Chat/upload/stream requieren sesión.

Schema (opcional; también corre al primer request):

```bash
npm run schema
```

### Reset de contraseña (admin)

Solo server-side (curl). Sin `newPassword` en el body, el servidor genera una temporal y la devuelve una vez en `tempPassword`. Con `clearPin: true` se borra el PIN; en el próximo login el usuario define uno nuevo (`needsPinSetup`).

```bash
curl -sS -X POST https://chat-upload-tempalte.vercel.app/api/admin/reset-password \
  -H 'Content-Type: application/json' \
  -H "X-Admin-Token: $CHAT_ADMIN_TOKEN" \
  -d '{"email":"user@x.com","clearPin":true}'
```

Generar token: `openssl rand -base64 32`. Si `CHAT_ADMIN_TOKEN` está vacío o tiene menos de 16 caracteres, el endpoint responde 503.

## Dev

```bash
npm install
npx vercel dev   # API + front (puerto que asigne Vercel)
# o solo UI: npm run dev  → http://localhost:5210  (API no anda sin proxy)
```

## Deploy (Vercel + GitHub)

1. Importá este repo en Vercel (o conectá el Git Integration al push).
2. Framework: Vite · Root: `.` · Build: `npm run build` · Output: `dist`.
3. Env de Production/Preview:

| Var | Uso |
|---|---|
| `TURSO_DATABASE_URL` | DB del chat |
| `TURSO_AUTH_TOKEN` | Token Turso |
| `AWS_ACCESS_KEY_ID` / `AWS_SECRET_ACCESS_KEY` | Upload S3 |
| `EMAIL_S3_BUCKET` | Default bucket email-builder |
| `EMAIL_S3_REGION` | Default `us-east-1` |
| `EMAIL_S3_PREFIX` | Default `chat-attachments` |
| `CHAT_AUTH_SECRET` | Secreto JWT (≥16 chars) |
| `CHAT_ADMIN_TOKEN` | Token admin (≥16 chars) para reset de contraseña |
| `ZAI_API_KEY` | (Opcional) Agente hosted z.ai — **solo servidor**, nunca en el cliente |
| `ZAI_BASE_URL` | (Opcional) Default `https://api.z.ai/api/paas/v4` |
| `ZAI_MODEL` | (Opcional) Default `glm-4.6` |

Si usás la **misma** Turso que `email-templates-kappa`, ves el historial viejo
y los mensajes nuevos con adjuntos. El proyecto viejo ignora `attachments`.

> Nota: el binario no pasa por la function de Vercel (~4.5 MB); el cliente
> sube con URL firmada a S3 (tope app **100 MB**; el bucket aguanta más).
> Presign TTL 30 min — archivos grandes en móvil no deben caer por firma vencida.

## API de agentes (integraciones)

Bridge es **agents-first**: integraciones **externas** leen/escriben con API key y **webhooks**; o el dueño usa **modo hosted** (z.ai + knowledge pegado en la UI, sin proceso externo).

### UI

En el chat, botón **Agentes**: crear integración (máx. 3), política (`off` / `always` / `keywords` / `mention`), modo **webhook externo** o **hosted z.ai**, emitir/revocar API keys.

### Hosted z.ai (demo Samsung)

1. Agentes → crear `samsung-fridge`.
2. Modo **Hosted z.ai**, política **keywords** `nevera,heladera,fridge,samsung,filtro,refrigerador` (o `always` en un canal tranquilo).
3. Seguimiento **Preguntarme** (`ask_me`).
4. Pegar knowledge (ejemplo):

   ```
   Producto: refrigerador Samsung RF28.
   Filtro de agua: reemplazo cada 6 meses o 1100 litros, lo que ocurra primero. Pieza DA29-00020B.
   Temperatura recomendada: refrigerador 3 °C, congelador -18 °C.
   Error 4E: problema de llenado de agua — revisar manguera y válvula.
   ```

5. Tono: `Respondé en tono formal y cortés, en el idioma del usuario. No inventes datos que no estén en la base.`

En el chat, preguntar por el filtro → respuesta citando 6 meses / DA29-00020B. Preguntar por 220 V o consumo mensual (no está en knowledge) → aviso al dueño en el timeline + mensaje cortés al usuario si `ask_me`/`auto`. Los avisos al dueño son **públicos** en el canal (un solo timeline). No guardes secretos en la base de conocimiento.

### Schema

```bash
npm run schema   # chat_messages + author_* + tablas chat_agents*
```

### CLI: agente + key

Usuario debe existir en `chat_users`:

```bash
node scripts/agent-key.mjs --owner user@example.com --name mi-bot [--label dev]
```

Imprime una vez `canal_ak_<keyId>_<secret>` (en DB solo `sha256(secret)`).

### HTTP `/api/v1`

Auth: `Authorization: Bearer canal_ak_…` (sin cookies).

| Método | Ruta | Notas |
|--------|------|--------|
| GET | `/api/v1/me` | Perfil del agente + scopes |
| GET | `/api/v1/messages?limit=20` | Newest-first; `before=` o `after=` |
| GET | `/api/v1/messages/:id` | Un mensaje |
| POST | `/api/v1/messages` | Body JSON `{ body, attachments?, replyToId? }`; autor = nombre del agente |

Ejemplo:

```bash
export AGENT_KEY='canal_ak_…'
curl -s "$BASE_URL/api/v1/messages?limit=5" -H "Authorization: Bearer $AGENT_KEY"
curl -s -X POST "$BASE_URL/api/v1/messages" \
  -H "Authorization: Bearer $AGENT_KEY" \
  -H 'Content-Type: application/json' \
  -d '{"body":"Hola desde la integración"}'
```

### Webhook saliente

Tras `POST /api/chat` (humano), si `reply_policy` matchea: **`mode=external`** dispara webhook HTTPS firmado (`X-Canal-Signature`, `X-Canal-Timestamp`); **`mode=hosted`** llama z.ai y publica respuesta JSON (`answer` o `gap`) en el chat. Ver `DECISIONS.md` D-006–D-011.

### Widget embebible (chat público por sitio)

Guía completa: **[docs/WIDGET.md](./docs/WIDGET.md)**.

En **Agentes → Widget**: creá un sitio (`canal_wk_<id>_<secret>`), definí orígenes CORS (CSV) y copiá el snippet. Los mensajes del visitante van a `chat_widget_messages` (no al timeline principal de Bridge).

Auth pública: `Authorization: Bearer canal_wk_…` o header `X-Bridge-Site-Key`. Allowlist de `Origin` obligatoria para llamadas desde el navegador (lista vacía rechaza requests con `Origin`).

```html
<script
  src="https://chat-upload-tempalte.vercel.app/bridge-widget.js"
  data-site-key="canal_wk_TU_ID_TU_SECRET"
  async
></script>
```

Opcional: contenedor fijo con `data-target="mi-div"` y un `<div id="mi-div">`. Iframe shell: `/widget.html#key=canal_wk_…` (key en fragmento, no en query).

API pública (`/api/v1?path=widget/…`):

| Método | Ruta | Notas |
|--------|------|--------|
| GET | `widget/me` | `{ siteName, agentName, ctaUrl, ctaLabel }` |
| GET | `widget/messages&thread=<uuid>&limit=` | Mensajes del hilo |
| POST | `widget/messages` | JSON `{ threadId, body }` — visitante; hosted + política → respuesta z.ai en el mismo hilo |

Rate: 20 writes/min y 60 reads/min por sitio.
