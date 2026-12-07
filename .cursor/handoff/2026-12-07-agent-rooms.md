# Un chat por agente (rooms)

## Goal
Cada agente tiene su propio chat Bridge, sin compartir mensajes con los otros ni con el chat general.

## Product
- Room `general`: chat humano (fotos/mensajes entre personas). **Ningún** agente auto-responde.
- Room `agent:<agentId>`: chat 1:1 con ese agente. Solo mensajes de ese room; el agente de ese room responde a mensajes humanos del room (como always **dentro** del room).
- UI: selector de chats (General + @nombre de cada agente owned).
- Abrir un agente desde Integraciones → navega a su room.

## Criteria
- [ ] Columna `room_id` en `chat_messages` (default `general`); índice `(room_id, created_at DESC)`
- [ ] `listChatMessages` / `insertChatMessage` / stream filtran por `room_id`
- [ ] `dispatchHostedAgents`: en `general` no dispara; en `agent:<id>` solo ese agente
- [ ] Webhooks external: misma regla
- [ ] ChatPage: lista rooms + estado `roomId`; GET/POST/SSE con `room`
- [ ] Header muestra room actual; mobile usable
- [ ] Mensajes viejos quedan en `general` (backfill default)
- [ ] `npm run build` OK; deploy prod

## Out of scope
- Multi-user ACL por room
- Migrar historial viejo de agentes a rooms (quedan en general)
- Widget (sigue en `chat_widget_messages`)

## Plan
1. turso: schema + APIs room_id
2. chat.ts + chat-stream.ts query/body `room`
3. agent-hosted / agent-webhook scoping
4. UI ChatHeader/ChatPage room switcher; fetch agents for list
5. Verify build + deploy

## Execution

**Executed:** 2026-12-07 19:52
**Status:** completed
**Deviations from the plan:**
- `api/v1.ts` (no listado explícitamente en el plan) también quedó scoped por room: un agente autenticado por API key sólo lee/escribe en `agent:<su-propio-id>`. Sin esto, un agente externo (webhook) respondería contra `general` al postear vía `/api/v1/messages`, rompiendo el aislamiento. Cambio mínimo y coherente con el objetivo.
- Punto 10 del Product ("Abrir un agente desde Integraciones → navega a su room") **no** se implementó: no estaba en la lista numerada "Implement" del pedido del usuario. `IntegrationsPage.tsx` no tiene hoy ningún link a chats de agente, así que no se rompe nada; queda como gap conocido.
- Viewer/widget (`chat_widget_messages`, `lib/widget.ts`, `lib/widget-hosted.ts`) **no tocado** — está explícitamente out of scope.

### Steps taken

- [x] `lib/turso.ts`: `room_id TEXT NOT NULL DEFAULT 'general'` vía `tryAlter` + índice `(room_id, created_at DESC)`; helpers `DEFAULT_ROOM`, `agentRoomId()`, `parseAgentRoomId()`, `normalizeRoomId()`; `room_id` en `MESSAGE_SELECT`/`mapRows`/`ChatMessage`; `listChatMessages`, `listChatMessagesSince`, `listRecentChatMessages`, `insertChatMessage` filtran/propagan `roomId` (default `general` si se omite, back-compat).
- [x] `api/chat.ts`: GET/POST aceptan `room` (query/body); `normalizeRoomId` valida formato (`general` o `agent:<uuid>`; 400 si inválido); `scheduleAgentDispatch` pasa `roomId` a ambos dispatchers.
- [x] `api/chat-stream.ts`: `room` query, 400 si inválido, filtra `listChatMessagesSince` por room.
- [x] `lib/agent-hosted.ts`: `dispatchHostedAgents(human, roomId)` — `general` o formato inválido → no dispara; `agent:<id>` → sólo ese agente (`getAgentById`), corre siempre si `enabled` y `replyPolicy !== 'off'` y `mode === 'hosted'` (se ignora matching de mention/keywords). `postAgentMessage` y los follow-ups (`askMeFollowup`, `autoFollowupGap`, `autoFollowup`) ahora escriben con `roomId = agentRoomId(agent.id)`.
- [x] `lib/agent-webhook.ts`: mismo criterio — `dispatchAgentWebhooks(humanMessage, roomId)` sólo entrega si `roomId` es del agente, `mode !== 'hosted'` y tiene webhook configurado; siempre entrega en su room (sin democión always→mention). `WebhookPayload` ahora incluye `room`.
- [x] `api/v1.ts`: mensajes vía API key quedan scoped a `agentRoomId(auth.agent.id)` en GET y POST (ver deviation arriba).
- [x] `scripts/ensure-chat-schema.mjs`: mismo `ALTER`/índice que `lib/turso.ts`, para `npm run schema` manual.
- [x] UI: `src/chat/lib.ts` (`roomId` en `ChatMessage`, `DEFAULT_ROOM_ID`, `ChatRoomOption`, `agentRoomId`); `src/chat/RoomSwitcher.tsx` (chips horizontales, scroll táctil, oculto si sólo hay `general`); `src/chat/ChatHeader.tsx` (`roomLabel` prop → `.chat-header-room`); `src/ChatPage.tsx` (estado `roomId` + `agentRooms` vía `/api/agents`; `switchRoom` limpia mensajes/known/animate/scroll y reconecta; GET/POST/SSE incluyen `room`; `AgentsPanel.onClose` refresca la lista de rooms).
- [x] `src/index.css`: `.shell` grid pasa a 4 filas (`auto auto minmax(0,1fr) auto`); `grid-row` explícito en `.chat-header`/`.timeline-wrap`/`.composer`/`.room-switcher` para que el layout no se rompa si el switcher no se renderiza (0/1 agentes); estilos `.chat-header-room`, `.room-switcher`, `.room-chip(.active)` mobile-friendly.
- [x] `npm run build` (`tsc --noEmit && vite build`) — OK.

### Files modified

- `lib/turso.ts` — schema `room_id` + helpers de room + filtrado/propagación en todas las funciones de lectura/escritura.
- `api/chat.ts` — GET/POST con `room`; dispatch con `roomId`.
- `api/chat-stream.ts` — SSE filtrado por `room`.
- `lib/agent-hosted.ts` — dispatch 1 agente por room; follow-ups al room del agente.
- `lib/agent-webhook.ts` — dispatch 1 agente por room; payload incluye `room`.
- `api/v1.ts` — API key de agente scoped a su propio room (lectura y escritura).
- `scripts/ensure-chat-schema.mjs` — mismo `ALTER`/índice para migración manual.
- `src/ChatPage.tsx` — estado de room, selector, reload/reconexión al cambiar.
- `src/chat/RoomSwitcher.tsx` — nuevo componente (chips).
- `src/chat/ChatHeader.tsx` — subtítulo con el room actual.
- `src/chat/lib.ts` — tipos/constantes de room para la UI.
- `src/index.css` — grid de 4 filas + estilos del switcher.

### Verification (done criteria, del handoff)

| Criterio | pass/fail | nota |
|---|---|---|
| Columna `room_id` (default `general`) + índice `(room_id, created_at DESC)` | pass | `tryAlter` + `CREATE INDEX IF NOT EXISTS` en `lib/turso.ts` y en `scripts/ensure-chat-schema.mjs` |
| `listChatMessages`/`insertChatMessage`/stream filtran por `room_id` | pass | `listChatMessages`, `listChatMessagesSince`, `listRecentChatMessages`, `insertChatMessage` todos toman/usan `roomId` |
| `dispatchHostedAgents`: en `general` no dispara; en `agent:<id>` sólo ese agente | pass | `parseAgentRoomId(roomId)` null → return; si matchea, sólo `getAgentById(agentId)` |
| Webhooks external: misma regla | pass | `dispatchAgentWebhooks` idéntico criterio + chequeo `mode !== 'hosted'` |
| ChatPage: lista rooms + estado `roomId`; GET/POST/SSE con `room` | pass | `/api/agents` → chips; todos los fetch/EventSource incluyen `room` |
| Header muestra room actual; mobile usable | pass | `.chat-header-room` visible en mobile; `.room-switcher`/`.room-chip` con scroll táctil y tamaños reducidos en `max-width: 759px` |
| Mensajes viejos quedan en `general` (backfill default) | pass | `ALTER ... DEFAULT 'general'` rellena filas existentes sin migración manual |
| `npm run build` OK; deploy prod | partial | build OK (verificado abajo); **deploy NO ejecutado** — queda para el padre/usuario por instrucción explícita ("no commitear/deployar") |

### Build

```
$ npm run build
tsc --noEmit && vite build
✓ 41 modules transformed.
dist/assets/index-*.css   27.90 kB
dist/assets/index-*.js   274.49 kB
✓ built in ~0.8s
```

También se corrió un chequeo de tipos ad-hoc (`tsc --noEmit --strict ...`) sobre `lib/*.ts` y `api/**/*.ts` (no cubiertos por `tsconfig.json`, que sólo incluye `src/`): sin errores.

### Notes

- No se corrió `npm run schema` contra la DB real (faltan `TURSO_DATABASE_URL`/`TURSO_AUTH_TOKEN` en este entorno); el `ALTER`/índice corren automáticamente en el primer request vía `ensureChatSchema()` (patrón ya existente en el proyecto), así que no requiere paso manual en prod.
- `enabled=false` o `replyPolicy='off'` en un agente sigue matando su auto-respuesta incluso dentro de su propio room (kill switch del owner); lo único que se ignora in-room es el matching de `keywords`/`mention` (equivalente a "siempre" dentro de su chat privado).
- No se commiteó ni deployó, por instrucción explícita. `chat-upload-prueba.zip` (archivo suelto sin trackear en el repo, ajeno a este cambio) queda igual que estaba.
