# Plan: Reset de contraseña de usuarios (admin)

**Created:** 2026-11-29 13:38
**Original request:** "Podemos agregar para resetear la pass de un usuario??" — un usuario no puede loguearse y no tenemos su password (scrypt en Turso `chat_users`).
**Request id:** `password-reset`
**Handoff:** `.cursor/handoff/2026-11-29-password-reset.md`

## Objective

Poder recuperar **ya** la cuenta de un usuario bloqueado: setear una nueva contraseña (y opcionalmente limpiar su PIN) sin conocer la actual, vía endpoint admin fail-closed (curl).

**No tocar:** flujo de login/register existente, `lib/auth.ts` (hash/JWT), chat/upload, CORS de S3. No agregar proveedor de email.

## Decisions made

- No hay `DECISIONS.md` en el repo.
- Memoria #581: "clear-pin admin con SETUP token" fue decidido pero **no existe en el árbol** (único commit `530ad32`; `rg clear-pin` = 0 hits). Este plan lo implementa dentro del mismo endpoint (`clearPin: true`).
- Nueva decisión: reset **admin-only** por token (opción A). Self-service por PIN (B) queda como fase 2 opcional; magic link (C) descartado.

## Minimal context

- Vercel serverless (`api/**.ts`, `@vercel/node`), Vite+React front (`src/`), Turso vía `@libsql/client/web` (`lib/turso.ts`).
- Hash: `hashSecret()` → `scrypt$<salt>$<hash>` en `lib/auth.ts`. PIN se guarda hasheado en **mayúsculas** (`hashSecret(pin.toUpperCase())`).
- Patrón fail-closed existente: `api/setup-s3-cors.ts` (env vacío → 503; header `X-Setup-Token` distinto → 401).
- Respuestas: `{ ok: boolean, error?: string }`, errores vía `publicAuthError()`.
- Logs sin PII: `emailFingerprint(email)`.
- Imports con sufijo `.js` (ESM): `'../../lib/auth.js'`.
- Vercel Hobby: límite 12 functions; hoy hay 8 (`api/chat.ts`, `chat-stream.ts`, `upload.ts`, `setup-s3-cors.ts`, `auth/{login,register,me,logout}.ts`). +1 = 9, OK.

## Current state

- `lib/users.ts`: `findUserByEmail`, `createUser`, `setUserPinHash`, `touchLastLogin`. **No hay** update de `password_hash`.
- `api/auth/login.ts`: si `pin_hash` vacío → `needsPinSetup` (el usuario setea PIN nuevo en el login). Esto significa que **limpiar el PIN = el usuario elige uno nuevo en su próximo login** — el flujo ya existe, sin cambios.
- `src/LoginPage.tsx`: no tiene "olvidé mi contraseña".
- JWT stateless 7 días; `requireUser` no consulta DB → sesiones viejas no se revocan al cambiar password.
- Sin infra de email.

## Decisions made

| Decision | Chosen option | Why | Discarded alternative |
|----------|----------------|---------|------------------------|
| Mecanismo de reset | **A) Endpoint admin con token** | Resuelve el caso actual hoy; cero infra nueva; mismo patrón que `setup-s3-cors` | C) magic link: requiere proveedor email + tabla de tokens; overkill |
| Self-service con PIN | **No en esta fase** (open question) | PIN 6 alfanum case-insensitive ≈ 2.2e9 combinaciones, sin rate limit en la app → brute-force online; además cuentas <3 días o sin PIN no podrían usarlo; filtra enumeración | B) `/api/auth/reset-with-pin` |
| Token admin | **Nuevo env `CHAT_ADMIN_TOKEN`** (header `X-Admin-Token`) | Separar privilegio "infra S3" de "takeover de cuentas"; rotables por separado | Reusar `SETUP_CORS_TOKEN` (open question si el user prefiere 1 solo secreto) |
| Password nueva | Admin la pasa o, si se omite, el server genera una temporal y la devuelve **una vez** | Evita inventar passwords débiles; admin se la pasa al usuario por canal propio | Forzar siempre input manual |
| PIN en reset | Flag `clearPin` (default `false`) | Si el usuario olvidó también el PIN (cuenta ≥3 días) no puede entrar sin esto; reusa flujo `needsPinSetup` | Limpiar siempre |
| Comparación de token | `timingSafeEqual` sobre SHA-256 de ambos | Evita timing leak (setup-s3-cors usa `!==`, no lo cambiamos acá) | `!==` |
| CORS | **No** llamar `applyCors` | Solo curl/server-side; ningún origin de browser debería poder llamarlo | applyCors |

## Files to touch

| File | Action | What to change (concrete) |
|---------|--------|------------------------|
| `lib/users.ts` | edit | Agregar `setUserPasswordHash(userId, passwordHash)` y `clearUserPin(userId)` (UPDATE simples, mismo estilo que `setUserPinHash`) |
| `api/admin/reset-password.ts` | create | Endpoint admin (ver shape abajo) |
| `README.md` | edit | Agregar `CHAT_ADMIN_TOKEN` a ambas tablas de env + sección "Reset de contraseña (admin)" con el curl |
| `.env.example` | edit si existe | Agregar `CHAT_ADMIN_TOKEN=` (vacío) |

No se toca `src/` en esta fase.

## API shape

`POST /api/admin/reset-password`

Headers: `Content-Type: application/json`, `X-Admin-Token: <CHAT_ADMIN_TOKEN>`

Body:
```json
{ "email": "user@x.com", "newPassword": "opcional-min-8", "clearPin": false }
```

Respuestas:
| Caso | Status | Body |
|---|---|---|
| método ≠ POST | 405 | `{ ok:false, error:'POST only' }` |
| `CHAT_ADMIN_TOKEN` vacío / <16 chars | 503 | `{ ok:false, error:'CHAT_ADMIN_TOKEN no configurado (endpoint deshabilitado).' }` |
| token inválido / ausente | 401 | `{ ok:false, error:'Unauthorized' }` |
| email inválido | 400 | `{ ok:false, error:'Email inválido' }` |
| `newPassword` presente y < 8 | 400 | `{ ok:false, error:'Password mínimo 8 caracteres' }` |
| usuario no existe | 404 | `{ ok:false, error:'Usuario no encontrado' }` (OK: endpoint autenticado, no es enumeración pública) |
| éxito | 200 | `{ ok:true, email, pinCleared: boolean, tempPassword?: string }` — `tempPassword` **solo** si se generó en server |
| error DB/otros | vía `publicAuthError` | — |

Env vars nuevas: `CHAT_ADMIN_TOKEN` (≥16 chars, Production en Vercel). Generar: `openssl rand -base64 32`.

## Implementation steps (strict order)

1. `lib/users.ts` — agregar al final:
   ```ts
   export async function setUserPasswordHash(
     userId: string,
     passwordHash: string,
   ): Promise<void> {
     const db = getTurso()
     await ensureUsersSchema(db)
     await db.execute({
       sql: `UPDATE chat_users SET password_hash = ? WHERE id = ?`,
       args: [passwordHash, userId],
     })
   }

   export async function clearUserPin(userId: string): Promise<void> {
     const db = getTurso()
     await ensureUsersSchema(db)
     await db.execute({
       sql: `UPDATE chat_users SET pin_hash = '' WHERE id = ?`,
       args: [userId],
     })
   }
   ```
2. Crear `api/admin/reset-password.ts`:
   ```ts
   import { createHash, randomBytes, timingSafeEqual } from 'node:crypto'
   import type { VercelRequest, VercelResponse } from '@vercel/node'
   import {
     MIN_PASSWORD_LEN,
     emailFingerprint,
     hashSecret,
     isValidEmail,
     normalizeEmail,
     publicAuthError,
   } from '../../lib/auth.js'
   import {
     clearUserPin,
     findUserByEmail,
     setUserPasswordHash,
   } from '../../lib/users.js'

   type Body = { email?: string; newPassword?: string; clearPin?: boolean }

   function tokenMatches(got: string, expected: string): boolean {
     const a = createHash('sha256').update(got).digest()
     const b = createHash('sha256').update(expected).digest()
     return timingSafeEqual(a, b)
   }

   export default async function handler(req: VercelRequest, res: VercelResponse) {
     if (req.method !== 'POST') { 405 }
     const expected = process.env.CHAT_ADMIN_TOKEN?.trim()
     if (!expected || expected.length < 16) { 503 }
     const got = String(req.headers['x-admin-token'] || '')
     if (!got || !tokenMatches(got, expected)) { 401 }
     try {
       // validar email, newPassword opcional (>= MIN_PASSWORD_LEN)
       // user = findUserByEmail; 404 si no
       // plain = newPassword || randomBytes(12).toString('base64url')
       // setUserPasswordHash(user.id, await hashSecret(plain))
       // if (body.clearPin === true) clearUserPin(user.id)
       // console.info('[admin] password reset', emailFingerprint(email), { pinCleared })
       // 200 { ok, email, pinCleared, tempPassword: newPassword ? undefined : plain }
     } catch (err) { publicAuthError }
   }
   ```
   - Nunca loguear `plain`, el token ni el email crudo.
   - Header `Cache-Control: no-store` en la respuesta 200.
3. README: agregar `CHAT_ADMIN_TOKEN` a las dos tablas de env y sección:
   ```bash
   curl -sS -X POST https://chat-upload-tempalte.vercel.app/api/admin/reset-password \
     -H 'Content-Type: application/json' \
     -H "X-Admin-Token: $CHAT_ADMIN_TOKEN" \
     -d '{"email":"user@x.com","clearPin":true}'
   ```
   Explicar: sin `newPassword` devuelve `tempPassword`; con `clearPin:true` el usuario define PIN nuevo en el próximo login.
4. `.env.example`: si existe, agregar `CHAT_ADMIN_TOKEN=`.
5. `npm run build` (tsc + vite) debe pasar.
6. (Manual, **fuera del executor**, requiere OK del usuario) setear `CHAT_ADMIN_TOKEN` en Vercel Production, redeploy, correr curl para el usuario bloqueado.

## Parts

| # | Part | Agent | Depends on | Done by |
|---|------|-------|------------|---------|
| 1 | Helpers `setUserPasswordHash`/`clearUserPin` en `lib/users.ts` + endpoint `api/admin/reset-password.ts` (pasos 1–2) | executor | — | |
| 2 | Docs: `README.md` (+ `.env.example` si existe) (pasos 3–4) | executor-mecanic | 1 | |
| 3 | `npm run build` (paso 5) | direct | 1, 2 | |

## Done criteria (checklist)

- [x] `lib/users.ts` exporta `setUserPasswordHash` y `clearUserPin`.
- [x] `api/admin/reset-password.ts` existe; con `CHAT_ADMIN_TOKEN` vacío responde 503; con token incorrecto 401 (comparación `timingSafeEqual`).
- [x] No llama `applyCors` (no expuesto a browsers).
- [x] Sin `newPassword` → genera temporal y la devuelve en `tempPassword`; con `newPassword` no la devuelve.
- [x] `clearPin: true` deja `pin_hash = ''` → el próximo login devuelve `needsPinSetup: true`.
- [x] Ningún `console.*` incluye password, token o email crudo (solo `emailFingerprint`).
- [x] README documenta `CHAT_ADMIN_TOKEN` y el curl.
- [x] No hay cambios en `src/`, `lib/auth.ts`, `api/auth/*`.
- [x] Verification command: `npm run build`
- [x] Verification mode: spec (+ prod manual tras setear env en Vercel)

## Risks and edge cases

- **Token = takeover total de cuentas.** Si `CHAT_ADMIN_TOKEN` se filtra, cualquiera resetea cualquier cuenta. Mitigar: ≥32 chars random, solo en Production, rotar tras usar; opcional borrar la env cuando no se use (endpoint queda en 503).
- **Sesiones viejas siguen válidas** hasta 7 días (JWT stateless, `requireUser` no mira DB). Si el motivo del reset fuera compromiso de cuenta, no alcanza. Ver open question.
- Password temporal viaja en la respuesta HTTP: solo HTTPS, `no-store`; el admin debe transmitirla por canal privado.
- No hay "forzar cambio de password" en el próximo login (no existe UI de cambio de password); el usuario queda con la temporal. Ver open question.
- PIN se hashea en mayúsculas; `clearUserPin` no interactúa con eso (deja vacío).
- Sin rate limit en el endpoint; aceptable porque el token es de alta entropía.

## Out of scope

- Magic link por email (C) / proveedor de email.
- "Olvidé mi contraseña" en `LoginPage` y self-service por PIN (B).
- Revocación de sesiones (`password_changed_at` / session version).
- Pantalla de "cambiar contraseña" para usuarios logueados.
- Migrar `setup-s3-cors.ts` a comparación timing-safe.

## Open questions

- [ ] ¿Token separado `CHAT_ADMIN_TOKEN` o reusar `SETUP_CORS_TOKEN`? → assumed default: **separado**.
- [ ] ¿Querés además un "Olvidé mi contraseña" self-service en la UI? Sin email, la única opción es probar PIN (B), que es débil sin rate limit; si sí, sería fase 2 con rate limit en Turso y respuesta genérica (sin enumeración). → assumed default: **no**, solo admin; en `LoginPage` a lo sumo un texto "¿Olvidaste tu contraseña? Contactá al admin".
- [ ] ¿Revocar sesiones existentes al resetear (columna `password_changed_at` + check de `iat` en `requireUser`/`me`)? → assumed default: **no** (el caso es olvido, no compromiso).
- [ ] ¿Agregar "cambiar contraseña" logueado para que el usuario reemplace la temporal? → assumed default: **no** en esta fase.
- [ ] ¿El usuario bloqueado también olvidó el PIN (cuenta ≥3 días)? → afecta solo el curl (`clearPin:true`), no el código.
- [ ] Setear `CHAT_ADMIN_TOKEN` en Vercel + redeploy + correr el reset en prod requiere OK explícito del usuario.

---

## Execution

**Executor:** executor-cursor · **Date:** 2026-11-29

1. **`lib/users.ts`:** agregadas `setUserPasswordHash` y `clearUserPin` (UPDATE `password_hash` / `pin_hash = ''`, mismo patrón que `setUserPinHash`).
2. **`api/admin/reset-password.ts`:** creado endpoint POST fail-closed:
   - `CHAT_ADMIN_TOKEN` vacío o &lt;16 → 503
   - `X-Admin-Token` con `timingSafeEqual` sobre SHA-256
   - validación email / `newPassword` opcional (≥ `MIN_PASSWORD_LEN`)
   - `randomBytes(12).base64url` si falta password; `tempPassword` solo en ese caso
   - `clearPin: true` → `clearUserPin`
   - log `[admin] password reset` con `emailFingerprint` + `{ pinCleared }`; sin `applyCors`; `Cache-Control: no-store` en 200
3. **`README.md`:** `CHAT_ADMIN_TOKEN` en ambas tablas de env + sección «Reset de contraseña (admin)» con curl.
4. **`.env.example`:** `CHAT_ADMIN_TOKEN=` con comentario.
5. **`npm run build`:** OK (tsc + vite).

**Archivos tocados:** `lib/users.ts`, `api/admin/reset-password.ts` (nuevo), `README.md`, `.env.example`. Sin cambios en `src/`, `lib/auth.ts`, `api/auth/*`.

## Verify

| Criterio | Estado | Notas |
|----------|--------|-------|
| `lib/users.ts` exporta `setUserPasswordHash` y `clearUserPin` | ✅ | |
| Endpoint existe; 503 sin token configurado; 401 con token incorrecto (`timingSafeEqual`) | ✅ | Spec por código; no probado HTTP local sin `CHAT_ADMIN_TOKEN` |
| No llama `applyCors` | ✅ | |
| Sin `newPassword` → `tempPassword`; con `newPassword` no la devuelve | ✅ | |
| `clearPin: true` → `pin_hash = ''` | ✅ | DB path en `clearUserPin` |
| Logs sin password/token/email crudo | ✅ | solo `emailFingerprint` |
| README documenta `CHAT_ADMIN_TOKEN` y curl | ✅ | |
| Sin cambios en `src/`, `lib/auth.ts`, `api/auth/*` | ✅ | |
| `npm run build` | ✅ | exit 0 |

**CHAT_ADMIN_TOKEN en `.env` / `.env.local` local:** NO (solo Secret en Vercel Production)

### Prod follow-up (orchestrator · 2026-11-29)

1. `vercel env add CHAT_ADMIN_TOKEN` → Production (Secret).
2. `vercel deploy --prod` → READY, alias `https://chat-upload-tempalte.vercel.app`.
3. `POST /api/admin/reset-password` con `{ email: aspastrana990@gmail.com, clearPin: true }` → `{ ok: true, pinCleared: true, tempPassword: <once> }`.

Status: **completed** (feature + prod reset).
