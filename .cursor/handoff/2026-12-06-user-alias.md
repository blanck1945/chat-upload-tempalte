# User alias (@username) tipo Telegram

**Request:** Agregar alias para usuarios, estilo Telegram.

## Decisions (locked)

- Campo `username` en `chat_users`: opcional, único, case-insensitive (guardar lowercase).
- Patrón: `^[a-z][a-z0-9_]{4,31}$` (5–32 chars, empieza con letra). Aceptar input con `@` y strippear.
- Login sigue siendo **email** (+ PIN/password). El alias es display / mención futura, no credencial.
- No puede coincidir con un `chat_agents.name` existente (mismo namespace público `@…`).
- Mensajes humanos nuevos: `author` = `@username` si tiene alias; si no, email (como hoy).
- Mensajes viejos no se reescriben.
- UI: poder ver/setear/cambiar alias estando logueado (header o panel mínimo). `GET /api/auth/me` incluye `username`. `PATCH /api/auth/me` con `{ username }` (string o `null` para limpiar).

## Acceptance

1. Schema: `ALTER`/`ensureUsersSchema` agrega `username TEXT`; índice único parcial o unique (NULL permitido múltiples en SQLite/Turso — unique permite varios NULL).
2. `normalizeUsername` + `setUserUsername` + `findUserByUsername` en `lib/users.ts`; `ChatUser.username: string | null`.
3. `GET /api/auth/me` → `user.username`.
4. `PATCH /api/auth/me` (cors methods) → set/clear; 400 patrón/reservado/agente; 409 si tomado.
5. `POST /api/chat` usa `@username` o email en `author`.
6. UI logueada: mostrar `@alias` o “sin alias”; input para guardar.
7. `DECISIONS.md` D-008 breve.
8. `npm run verify` OK. Sin nuevas funciones Vercel (solo extender `api/auth/me.ts`).

## Out of scope

- Invitar por @alias, directory de usuarios, cambio de alias en mensajes históricos, hosted agents.

## Verify

```bash
npm run verify
```

---

## Execution

**Executed:** 2026-12-06 16:05
**Status:** completed
**Deviations from the plan:** Tras login/registro se llama `refreshMe()` para cargar `username` (login no lo devolvía en el payload). No se tocó `scripts/ensure-chat-schema.mjs` (solo `ensureUsersSchema` en runtime).

### Steps taken

- [x] Schema `username` + índice único en `ensureUsersSchema`
- [x] `normalizeUsername`, `validateUsername`, `setUserUsername`, `findUserByUsername`, errores 400/409
- [x] `agentNameTaken` en `lib/agents.ts` para namespace compartido con agentes
- [x] `GET`/`PATCH` en `api/auth/me.ts` con CORS `PATCH`
- [x] `POST /api/chat` author `@username` o email
- [x] UI alias en `ChatHeader` + estado en `App`/`ChatPage`
- [x] D-008 en `DECISIONS.md`
- [x] `npm run verify` OK

### Files modified

- `lib/users.ts` — campo schema, helpers y `setUserUsername`
- `lib/agents.ts` — `agentNameTaken`
- `api/auth/me.ts` — `username` en GET; PATCH set/clear
- `api/chat.ts` — author snapshot con alias
- `src/App.tsx`, `src/LoginPage.tsx`, `src/ChatPage.tsx`, `src/chat/ChatHeader.tsx`, `src/index.css` — UI alias
- `DECISIONS.md` — D-008

## Entregado

- Alias opcional `@username` en DB y API `me`
- PATCH valida patrón, reservados, colisión con agentes y usuarios (409)
- Mensajes humanos nuevos muestran `@alias` en `author` si existe
- Header: ver/editar alias logueado
- `npm run verify` exit 0

### Verification (done criteria)

- [x] Schema + índice único en `ensureUsersSchema`
- [x] Funciones en `lib/users.ts` + `ChatUser.username`
- [x] GET `/api/auth/me` incluye `user.username`
- [x] PATCH con 400/409 según reglas
- [x] POST `/api/chat` usa `@username` o email
- [x] UI logueada muestra y guarda alias
- [x] D-008
- [x] `npm run verify` OK; sin nueva función Vercel

### Notes

- Lista reservada: `admin`, `canal`, `support`, `system`, `everyone`, `here`

### Verify (handoff vs diff)

| Criterion | pass/fail | note |
|----------|-----------|------|
| Schema username + unique index | pass | `lib/users.ts` |
| users.ts helpers + type | pass | |
| GET me username | pass | |
| PATCH set/clear + errors | pass | |
| POST chat author | pass | |
| UI alias | pass | ChatHeader |
| D-008 | pass | |
| verify + single me.ts endpoint | pass | |
