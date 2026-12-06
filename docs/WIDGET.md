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
| CTA “Abrir en Bridge” visible | |

---

## 4. Seguridad

- La **site key** (`canal_wk_…`) es pública en el embed: limitá daño con **allowlist de orígenes** + rate limit. Si se filtra, **revocá** el sitio en Agentes y creá otro.
- No pongas knowledge secretos (tokens, precios internos) si el agente puede citarlos al visitante.
- CTA solo `http://` o `https://` (validado en servidor y cliente).

---

## 5. API (si armás tu propia UI)

Base: `https://chat-upload-tempalte.vercel.app/api/v1?path=widget/…`  
Header: `Authorization: Bearer canal_wk_…`

| Método | path | Body / query |
|--------|------|----------------|
| GET | `widget/me` | — → nombre agente + CTA |
| GET | `widget/messages` | `thread=<uuid>&limit=40` |
| POST | `widget/messages` | `{ "threadId": "<uuid>", "body": "…" }` |

El `threadId` lo genera el cliente (UUID) y lo guarda en `localStorage` (`bridge_widget_thread_id`).

---

## 6. Local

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
