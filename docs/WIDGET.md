# Bridge — integrar el widget de chat

Chat embebible para cualquier página HTML, WebView, artifact o HTML generado por un LLM. El visitante habla con tu agente; el CTA puede mandarlo a Bridge.

## 0. Requisitos en Bridge

1. Cuenta logueada en Bridge (prod: `https://chat-upload-tempalte.vercel.app`).
2. Un **agente hosted** con knowledge + tono + `reply_policy` (p. ej. `always`).
3. Variable de servidor **`ZAI_API_KEY`** en Vercel (o `.env.local` en local).  
   - Solo en el servidor. **Nunca** en el HTML del widget ni en el chat con un asistente.
4. En **Agentes → Widget**: crear un sitio, listar orígenes permitidos (CSV), copiar la key `canal_wk_…` (se muestra una vez).

Orígenes de ejemplo:

```text
https://tu-sitio.com, http://localhost:5173, https://claude.ai
```

Sin orígenes, el navegador no podrá llamar (solo server-to-server sin header `Origin`).

---

## 1. Snippet recomendado (script)

Pegá esto antes de `</body>` (o en el HTML del artifact):

```html
<script
  src="https://chat-upload-tempalte.vercel.app/bridge-widget.js"
  data-site-key="canal_wk_TU_ID_TU_SECRET"
  async
></script>
```

Por defecto monta un panel fijo abajo a la derecha.

### Contenedor propio

```html
<div id="mi-chat-bridge" style="height:420px;max-width:380px"></div>
<script
  src="https://chat-upload-tempalte.vercel.app/bridge-widget.js"
  data-site-key="canal_wk_TU_ID_TU_SECRET"
  data-target="mi-chat-bridge"
  async
></script>
```

### API base custom (preview / otro host)

```html
<script
  src="https://TU_HOST/bridge-widget.js"
  data-site-key="canal_wk_…"
  data-api-base="https://TU_HOST"
  async
></script>
```

### Botón flotante (launcher)

Por defecto, sin `data-target`, el script monta un **FAB** abajo a la derecha: el panel arranca oculto y se abre al click (cerrar con ×, segundo click o Escape). Con `data-target` a un contenedor con tamaño propio, el panel queda **siempre abierto** (embed). Opt-in explícito en un target propio:

```html
<div id="mi-chat-bridge"></div>
<script
  src="https://chat-upload-tempalte.vercel.app/bridge-widget.js"
  data-site-key="canal_wk_…"
  data-target="mi-chat-bridge"
  data-launcher="1"
  async
></script>
```

### Tema claro + CTA opcional

El widget usa CSS custom properties (`--bw-bg`, `--bw-panel`, `--bw-ink`, `--bw-line`, `--bw-accent`, `--bw-visitor`, `--bw-agent`, `--bw-input-bg`). Por defecto es oscuro.

```html
<script
  src="https://chat-upload-tempalte.vercel.app/bridge-widget.js"
  data-site-key="canal_wk_…"
  data-theme="light"
  data-hide-cta="1"
  data-launcher="1"
  async
></script>
```

| Atributo / API | Efecto |
|----------------|--------|
| `data-theme="light"` | Tokens claros en el root del widget |
| `data-hide-cta="1"` | Nunca muestra el link CTA |
| `data-launcher="1"` | FAB; panel oculto hasta click (también default sin `data-target`) |
| `ctaUrl` vacío en el sitio / `widget/me` | No se muestra CTA (tampoco hay fallback al origin de la API) |

Al crear un sitio: omití `ctaUrl` → URL Bridge por defecto; `ctaUrl: ""` o `null` → sin CTA.

---

## 2. Iframe (opcional)

La site key va en el **fragmento** (`#`), no en `?query=` (evita logs y Referer):

```html
<iframe
  src="https://chat-upload-tempalte.vercel.app/widget.html#key=canal_wk_TU_ID_TU_SECRET"
  title="Bridge chat"
  style="width:100%;max-width:420px;height:480px;border:0;border-radius:12px"
  allow="clipboard-write"
></iframe>
```

---

## 3. Checklist rápido

| Paso | OK |
|------|----|
| `ZAI_API_KEY` en Vercel + redeploy | |
| Agente `mode=hosted` + knowledge | |
| Site widget con orígenes de tu página | |
| Snippet con `data-site-key` real | |
| Probar mensaje → respuesta del agente | |
| CTA visible **o** oculto (`data-hide-cta` / `ctaUrl` vacío) según el sitio | |

---

## 4. Seguridad

- La **site key** (`canal_wk_…`) es pública en el embed: limitá daño con **allowlist de orígenes** + rate limit. Si se filtra, **revocá** el sitio en Agentes y creá otro.
- No pongas knowledge secretos (tokens, precios internos) si el agente puede citarlos al visitante.
- CTA solo `http://` o `https://` (validado en servidor y cliente).

---

## 5. Chat único por visitante y bandeja del dueño

Cada visitante (sin cuenta Bridge) habla a través del widget o del link
`https://…/widget.html#key=canal_wk_…`. El script genera un `threadId` (UUID)
la primera vez y lo guarda en `localStorage`, **scopeado por sitio**
(`bridge_widget_thread:<siteId>`) — así dos sitios/agentes distintos en el
mismo navegador nunca comparten thread, y rotar el secreto del sitio no
"huérfana" el thread del visitante (el `siteId` no cambia).

El dueño ve y responde esas conversaciones **desde Bridge**, sin mezclarlas
con el chat General ni con otros visitantes:

1. Entrá a Bridge → abrí el room del agente (chip `@nombre-agente`).
2. En el sub-selector **"Este agente" / "Visitantes"**, elegí **Visitantes**.
3. Se lista un thread por visitante (último mensaje + hora); al abrir uno,
   ves la conversación completa y podés responder — la respuesta se inserta
   como mensaje del agente en ese thread puntual.

Si el agente no tiene un sitio Widget creado, el panel muestra un aviso:
"Creá un sitio Widget en Avanzado / Integraciones para chats externos."

---

## 6. API (si armás tu propia UI)

Base: `https://chat-upload-tempalte.vercel.app/api/v1?path=widget/…`  
Header: `Authorization: Bearer canal_wk_…`

| Método | path | Body / query |
|--------|------|----------------|
| GET | `widget/me` | — → nombre agente + CTA |
| GET | `widget/messages` | `thread=<uuid>&limit=40` |
| POST | `widget/messages` | `{ "threadId": "<uuid>", "body": "…" }` |

El `threadId` lo genera el cliente (UUID) y lo guarda en `localStorage`
(`bridge_widget_thread:<siteId>`, ver sección 5).

Para la bandeja del dueño (misma API, con cookie de sesión en vez de site
key): `GET/POST /api/agents?id=<agentId>&action=widget-threads|widget-thread-messages&siteId=…`.

---

## 7. Local

```bash
# .env.local
ZAI_API_KEY=tu_clave
# + resto de vars Bridge (Turso, CHAT_AUTH_SECRET, …)

npm run dev
# Widget: http://localhost:5210/bridge-widget.js
# Orígenes: incluir http://localhost:5210 y el origen de tu página de prueba
```

---

## Fuera de este doc

- RAG sobre PDFs/URLs (plan W3).
- Login device-code desde un agente (B′′).
- Push / notificaciones mobile.
