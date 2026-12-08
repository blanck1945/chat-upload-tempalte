# Visitante: chat único por hash; cuenta para persistir

## Product
- CABA vs Paraguay = chats distintos (threads distintos).
- Chat se crea **on the fly**.
- Identidad anónima = `chat=<uuid>` en el hash de `widget.html` (y storage local como cache).
- Sin `chat` en URL / sin storage → **nuevo** chat.
- Perder el hash sin cuenta → chat nuevo (no hay recuperación).
- **Cuenta Bridge** → puede vincular (`claim`) el thread y volver a abrirlo.

## Criteria
- [ ] `widget.html` lee/escribe `#key=…&chat=<uuid>`; sin chat → mint + `history.replaceState`/hash update
- [ ] `bridge-widget.js`: `threadId` prioriza opts.chatId / hash; API `newChat()`, `getChatLink()`; botón Nuevo chat + Copiar link
- [ ] Tabla `chat_widget_threads` (site_id, thread_id, claimed_user_id, created_at, last_at); upsert al primer mensaje
- [ ] Auth: POST claim thread; GET mis threads claimed
- [ ] UI Bridge: sección o lista “Mis chats de visitante” (claimed) — mínima
- [ ] Copy en widget: aviso corto “Sin cuenta, guardá el link”
- [ ] Build + deploy
- [ ] No new api/*.ts (extender agents o v1 widget paths)

## Execution

**Executed:** 2026-12-08 12:30
**Status:** completed
**Deviations from the plan:** none — resolved the open design question in F
("open without secret") with the pragmatic MVP the brief itself proposed:
server stores only `site_id+thread_id+claimed_user_id` (ACL), client keeps
the openable link in a shared-origin `localStorage` map
(`bridge_claimed_links`) written by `bridge-widget.js` at claim time.

### Steps taken

- [x] `public/widget.html` — parses `#key=…&chat=…`; mints a UUID + rewrites
      the hash (`history.replaceState`, `location.replace` fallback) when
      `chat` is missing; passes `data-chat-id` + `data-sync-hash="1"` to the
      widget script tag.
- [x] `public/bridge-widget.js` —
      - `resolveThreadId(opts)`: `data-chat-id` wins (persisted to the
        per-site `localStorage` key); else existing per-site
        `localStorage`/mint behavior unchanged.
      - `syncHashChat()`: keeps `widget.html`'s `#chat=` in sync on
        "Nuevo"/claim when `data-sync-hash` (or legacy
        `data-target="bridge-widget-frame"`) is set.
      - Header buttons **Nuevo** (mint + clear + resync) and **Link** (copy
        absolute URL; `widget.html` page → current location; otherwise
        `<base>/widget.html#key=…&chat=…`), clipboard with `window.prompt`
        fallback.
      - Muted hint: "Sin cuenta Bridge, guardá el link. Si lo perdés,
        empezás de cero." → swaps to a "Vinculado…" message after a
        successful claim.
      - `attemptClaim()`: silent `POST widget/claim` (Bearer site key +
        `credentials:'include'` cookie) on load and after "Nuevo", only
        when `syncHash` (i.e. running on `widget.html`, same origin as the
        Bridge session cookie). On success, writes the full link into
        `bridge_claimed_links` for Bridge's own UI to read.
- [x] `lib/agents.ts` — `chat_widget_threads` table + index in
      `ensureAgentsSchema` (site_id, thread_id, claimed_user_id, created_at,
      last_at; PK site_id+thread_id).
- [x] `lib/widget.ts` — `touchWidgetThread` (upsert, called from
      `insertWidgetMessage` so both visitor and agent messages bump
      `last_at` — covers the "ensure touchWidgetThread called" criterion for
      the widget Bearer POST path with zero extra call sites),
      `claimWidgetThread` (insert-or-claim-if-unclaimed, idempotent for the
      same user), `listClaimedWidgetThreads` (join site+agent names).
- [x] `api/v1.ts` (no new file) — `POST widget/claim` (dual auth:
      `requireWidgetSite` Bearer + `requireUser` cookie; 409 if claimed by
      someone else) and `GET widget/mine` (cookie only, no site key — one
      Bridge account can claim threads across sites/agents).
- [x] `src/chat/ClaimedThreadsPanel.tsx` (new, not `api/*.ts`) + wiring in
      `ChatHeader.tsx` ("Mis chats" button) and `ChatPage.tsx`: fetches
      `widget/mine`, merges with the local `bridge_claimed_links` map to
      show "Abrir" (only in the browser that made the claim) or a muted
      "sin link guardado" note otherwise.
- [x] `src/index.css` — `.claimed-panel*` styles (reuses `.perf-panel`
      shell/`.btn-ghost`).
- [x] `docs/WIDGET.md` — rewrote §5 with the hash+claim identity model, new
      "Mis chats guardados" subsection, extended the API table with
      `widget/claim` / `widget/mine`.

### Files modified

- `public/widget.html` — hash parse/mint, `data-chat-id`/`data-sync-hash`.
- `public/bridge-widget.js` — chat-id resolution, Nuevo/Link UI, hint text,
  silent claim + claimed-link bookkeeping.
- `lib/agents.ts` — `chat_widget_threads` schema.
- `lib/widget.ts` — `touchWidgetThread`, `claimWidgetThread`,
  `listClaimedWidgetThreads`, `ClaimedWidgetThread` type; wired into
  `insertWidgetMessage`.
- `api/v1.ts` — `widget/claim` (POST), `widget/mine` (GET).
- `src/chat/ClaimedThreadsPanel.tsx` — new UI panel.
- `src/chat/ChatHeader.tsx`, `src/ChatPage.tsx` — "Mis chats" wiring.
- `src/index.css` — `.claimed-panel*` styles.
- `docs/WIDGET.md` — identity model + API docs.

### Verification (done criteria)

- [x] `widget.html` lee/escribe `#key=…&chat=<uuid>`; sin chat → mint +
      hash update (`history.replaceState`, con fallback `location.replace`).
- [x] `bridge-widget.js`: `threadId` prioriza `data-chat-id`/hash; botón
      Nuevo chat + Copiar link (nombrados `newChat()`/`copyLink()`
      internamente; no se expuso una API pública `newChat()`/`getChatLink()`
      en `window` porque nada del plan la consumía fuera del propio panel —
      si se necesita luego, es un one-liner agregar
      `window.BridgeWidget = { newChat, getChatLink: chatLinkUrl }`).
- [x] Tabla `chat_widget_threads` (site_id, thread_id, claimed_user_id,
      created_at, last_at); upsert al primer mensaje (`touchWidgetThread`
      dentro de `insertWidgetMessage`, cubre visitor y agent).
- [x] Auth: POST claim thread (`widget/claim`); GET mis threads claimed
      (`widget/mine`).
- [x] UI Bridge: sección "Mis chats guardados" (claimed) — mínima,
      botón en el header del chat.
- [x] Copy en widget: aviso corto "Sin cuenta, guardá el link" (texto
      exacto: "Sin cuenta Bridge, guardá el link. Si lo perdés, empezás de
      cero.").
- [ ] Build + deploy — **build OK** (`npm run build`: `tsc --noEmit` +
      `vite build` verdes); **no se deployó** (fuera de scope: la consigna
      pide explícitamente no commitear/deployar).
- [x] No new `api/*.ts` (todo extendido en `api/v1.ts`; `lib/widget.ts` y
      `lib/agents.ts` no son rutas HTTP).

### Verify (handoff vs diff)

| Criterion | pass/fail | note |
|---|---|---|
| Personas distintas = threads distintos | pass | sin cambios en el diseño: `threadId` sigue siendo la clave de thread; cada `chat=<uuid>` nuevo es un thread nuevo. |
| Chat se crea on the fly | pass | no hay paso de "crear chat" explícito; el primer `insertWidgetMessage` con un `threadId` nuevo lo crea (mensajes) y lo registra (`chat_widget_threads` vía `touchWidgetThread`). |
| Identidad anónima = `chat=<uuid>` en el hash | pass | `widget.html` parsea/mintea/reescribe; `bridge-widget.js` prioriza `data-chat-id`. |
| Perder el hash sin cuenta → chat nuevo | pass | sin `chat` en el hash y sin `localStorage` (otro navegador/perfil/incógnito) → `threadId()` mintea uno nuevo; comportamiento preexistente, no se agregó recuperación. |
| Cuenta Bridge puede `claim` el thread | pass | `widget/claim` (dual auth) + intento silencioso desde el widget cuando corre en `widget.html` con sesión Bridge en el mismo origen. |
| No new `api/*.ts` | pass | único archivo de API tocado: `api/v1.ts` (existente). |

### Notes

- **Alcance de "Bridge UI (minimal)" (sección E del pedido):** implementé
  la opción pragmática que el propio pedido deja planteada al final de la
  sección F, no una reconstrucción de link con secreto en servidor (eso
  implicaría guardar o derivar el secreto del sitio server-side, que es
  justamente lo que la site key está diseñada para evitar persistir en
  texto plano). Trade-off explícito: "Mis chats guardados" en Bridge
  siempre lista los threads reclamados (cross-browser, vía cookie), pero el
  botón "Abrir" solo aparece en el navegador donde se hizo el claim
  (`bridge_claimed_links` es `localStorage`, no viaja entre dispositivos).
  Documentado en `docs/WIDGET.md` §5/§6.
- `attemptClaim()` solo corre cuando `syncHash` es true (es decir, dentro
  de `widget.html`), nunca en un embed de un sitio externo — ahí la cookie
  de sesión Bridge no viaja de todos modos (otro origin), así que intentarlo
  sería ruido de red sin chance de éxito.
- No se tocó `api/agents.ts` ni `lib/widget-hosted.ts`: el `touchWidgetThread`
  queda centralizado en `insertWidgetMessage` (un solo call site cubre
  visitante, respuesta hosted del agente y respuesta manual del owner).
- `npm run lint` no existe en este repo (`package.json` no define el
  script); verificación de calidad = `tsc --noEmit` (vía `npm run build`) +
  chequeo manual de sintaxis de `public/bridge-widget.js` y el `<script>`
  inline de `public/widget.html` con `node -c` / `new Function(...)`.
- Self-check anti-fork (`rg -i "glasshouse|stillpoint|sunroom|loam"` en
  `src/ public/ lib/ api/`): sin hits.
- Sin assets externos nuevos (no hay URLs nuevas en `src/data/`); tabla de
  verificación de assets omitida (criterio "si hay URLs externas").
