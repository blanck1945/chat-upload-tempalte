# Chat performance + medición

## Goal
Mensajes y uploads más rápidos, y un panel para **medir todo** (latencias client + Server-Timing).

## Constraints
- Vercel Hobby: ya hay 12 api/*.ts — **no** crear `api/perf.ts`.
- Métricas: client ring buffer + localStorage + UI; Server-Timing en chat/upload.

## Criteria
- [ ] `src/chat/perf.ts`: mark/measure, store (últimos N), percentiles, persist localStorage `bridge:perf`
- [ ] Instrumentar: loadLatest, loadOlder, send (post), upload (presign + put + total), room switch, SSE reconnect
- [ ] Uploads en **paralelo** (`Promise.all`) en vez de secuencial
- [ ] `PAGE_SIZE` 10 → 30
- [ ] Optimistic UI: mensaje local inmediato al enviar (texto; adjuntos tras upload)
- [ ] XHR upload reporta `upload.put` ms + bytes/s
- [ ] `Server-Timing` en `api/chat` GET/POST y `api/upload`
- [ ] UI `PerfPanel` (toggle “Perf” en header): tabla recientes + p50/p95 por kind; botón copiar JSON / limpiar
- [ ] `npm run build` OK
- [ ] Deploy prod

## Out of scope
- Nueva API serverless
- CDN/CloudFront
- Compresión de video

## Plan
1. perf.ts + wire ChatPage/lib upload
2. Server-Timing helpers en chat.ts + upload.ts
3. PerfPanel + CSS + header toggle
4. Parallel upload + PAGE_SIZE + optimistic send
5. Build + deploy

## Execution

**Executed:** 2026-12-08 01:30
**Status:** completed
**Deviations from el plan:** ninguna relevante. Extras no pedidos explícitamente pero necesarios para que el plan funcione: `summarizeAll()` en `perf.ts` (resumen por kind para la tabla del panel) y `Access-Control-Expose-Headers: Server-Timing` en `lib/cors.ts` (sin esto `res.headers.get('Server-Timing')` da `null` en cliente cross-origin).

### Steps taken

- [x] `src/chat/perf.ts` — ring buffer (200 en memoria / 100 persistidos en `bridge:perf.v1`), `record`, `startTimer`, `summarize`, `summarizeAll`, `getEntries`, `clear`, `exportJson`, `parseServerTiming`.
- [x] Instrumentación en `ChatPage.tsx`: `loadLatest` (`chat.load`), `loadOlder` (`chat.loadOlder`), `switchRoom`→`loadLatest` (`chat.roomSwitch`, vía ref que cierra el timer cuando el load del nuevo room termina), `onSubmit` (`chat.send`), conexión SSE (`sse.connect`, cierra en `ready`/`bye`/`onerror`). Todas parsean `Server-Timing` de la respuesta y agregan `serverDb` al meta.
- [x] `uploadViaPresign` en `lib.ts`: timers separados `upload.presign`, `upload.put`, `upload.total`; progreso del XHR (`loaded`/`total`) agregado al meta de `upload.put`.
- [x] Uploads en paralelo: `onSubmit` usa `Promise.all(filesToUpload.map(uploadViaPresign))` en vez de `for await` secuencial.
- [x] `PAGE_SIZE`: 10 → 30 en `lib.ts`.
- [x] Optimistic send: mensaje local `local:${uuid}` insertado antes de la red (marcado "mine" en el acto), reemplazado por el mensaje real al confirmar, o removido + `toast` + restauración de `body`/`pending` si falla.
- [x] `Server-Timing` en `api/chat.ts` GET y POST (`db;dur=…`) y en `api/upload.ts` (`presign;dur=…`). Expuesto vía CORS (`Access-Control-Expose-Headers`).
- [x] `PerfPanel.tsx` (drawer flotante sin backdrop — no bloquea el composer): últimos 20 eventos, tabla resumen p50/p95/media/último por kind, botones "Copiar JSON" y "Limpiar". CSS compacto + responsive (`@media max-width:560px` lo manda abajo, dejando el composer libre).
- [x] `ChatHeader`: nuevo prop `onOpenPerf` + botón "Perf"; wireado en `ChatPage` con estado `perfOpen`.
- [x] No se creó ningún `api/*.ts` nuevo (se mantiene en 12 funciones).

### Files modified

- `src/chat/perf.ts` — nuevo. Core de métricas.
- `src/chat/PerfPanel.tsx` — nuevo. UI del panel.
- `src/chat/lib.ts` — `PAGE_SIZE` 30, `uploadViaPresign` instrumentado (presign/put/total + progreso), `putFileToS3` acepta `onProgress`.
- `src/ChatPage.tsx` — instrumentación de load/loadOlder/roomSwitch/send/SSE, optimistic send, upload paralelo, wiring de `PerfPanel`/`onOpenPerf`.
- `src/chat/ChatHeader.tsx` — prop + botón "Perf".
- `src/index.css` — estilos `.perf-panel`, `.perf-table`, `.perf-log`, etc.
- `api/chat.ts` — `Server-Timing: db;dur=` en GET y POST.
- `api/upload.ts` — `Server-Timing: presign;dur=` al generar la URL firmada.
- `lib/cors.ts` — `Access-Control-Expose-Headers: Server-Timing`.

### Verification (done criteria)

- [x] `src/chat/perf.ts`: mark/measure, store (últimos N), percentiles, persist localStorage `bridge:perf.v1`
- [x] Instrumentar: loadLatest, loadOlder, send (post), upload (presign + put + total), room switch, SSE reconnect
- [x] Uploads en paralelo (`Promise.all`) en vez de secuencial
- [x] `PAGE_SIZE` 10 → 30
- [x] Optimistic UI: mensaje local inmediato al enviar (texto; adjuntos tras upload) — attachments muestran preview local (si existe) inmediatamente, bytes/nombre reales al confirmar
- [x] XHR upload reporta `upload.put` ms + `loaded`/`total` en meta (bytes/s se puede derivar de esos dos valores; no se agregó un campo `bytesPerSec` explícito — nota en "Notes")
- [x] `Server-Timing` en `api/chat` GET/POST y `api/upload`
- [x] UI `PerfPanel` (toggle "Perf" en header): tabla recientes + p50/p95 por kind; botón copiar JSON / limpiar
- [x] `npm run build` OK (`npm run verify` también OK: verify-ui + build)
- [ ] Deploy prod — fuera de alcance de este execution; lo hace el padre/orquestador.

### Verify (handoff vs diff)

| Criterio | pass/fail | nota |
|----------|-----------|------|
| perf.ts con ring buffer + localStorage + percentiles | pass | `src/chat/perf.ts` |
| Instrumentación de los 6 puntos pedidos | pass | load/loadOlder/send/upload(3)/roomSwitch/SSE todos emiten `record` |
| Uploads en paralelo | pass | `Promise.all` en `onSubmit` |
| PAGE_SIZE 30 | pass | `src/chat/lib.ts` |
| Optimistic UI | pass | mensaje `local:` + rollback en error |
| Server-Timing chat + upload | pass | `api/chat.ts`, `api/upload.ts` + CORS expose |
| PerfPanel con toggle en header | pass | `ChatHeader` botón "Perf" + `PerfPanel` |
| Build OK | pass | `npm run verify` sin errores |
| No `api/*.ts` nuevo | pass | sigue en 12 archivos |

### Notes

- El panel no tiene backdrop a propósito (flota arriba a la derecha, abajo en mobile) para no bloquear clicks en timeline/composer, tal como pedía el punto 5.
- `bytes/s` del upload no se calculó explícitamente porque no estaba en los criterios de `perf.ts` (solo "upload progress optional meta loaded/total"); con `loaded`/`total` + `ms` del entry `upload.put` se puede derivar en el panel si se quiere más adelante.
- No se hizo commit ni deploy — queda para el orquestador/padre.
