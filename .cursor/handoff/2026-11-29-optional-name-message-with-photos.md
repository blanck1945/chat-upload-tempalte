# Plan: Nombre y mensaje opcionales si hay fotos

**Created:** 2026-11-29
**Original request:** "Hagamos que el nombre y el mensaje sean opcionales si hay fotos"
**Request id:** `optional-name-message-photos`
**Handoff:** `.cursor/handoff/2026-11-29-optional-name-message-with-photos.md`
**Mode:** DIRECT (orchestrator)

## Objective

Si el post tiene al menos una imagen (png/jpg), permitir `author` y `body` vacíos. Sin imágenes, mantener reglas actuales (nombre obligatorio; mensaje o adjunto requerido).

## Decisions

- "Fotos" = adjuntos image/png|jpeg o extensión png/jpg (no zip solo).
- Author vacío en DB = `''`; UI muestra "Anónimo" al renderizar.
- Mensaje ya era opcional con cualquier adjunto; se alinea: con fotos, nombre también opcional.

## Files

| File | Change |
|------|--------|
| `api/chat.ts` | Si hay ≥1 imagen en attachments → no exigir author; si no hay imágenes → author requerido como hoy |
| `src/ChatPage.tsx` | `canSend` / `onSubmit` / `required` del input nombre; display Anónimo |

## Done criteria

- [x] Con ≥1 foto pending/adjunto: se puede enviar sin nombre ni mensaje
- [x] Sin fotos: nombre sigue requerido; sin nombre+sin mensaje+sin adjuntos no envía
- [x] Solo zip (sin imagen): nombre sigue requerido (mensaje ya opcional)
- [x] `npm run build` OK

## Execution

**Agent:** direct · **Date:** 2026-11-29

1. `api/chat.ts`: `hasPhotoAttachment`; author solo obligatorio si no hay fotos.
2. `src/ChatPage.tsx`: canSend/onSubmit/required/placeholders; render "Anónimo" si author vacío.
3. `npm run build` OK; `vercel deploy --prod` OK → chat-upload-tempalte.vercel.app

## Verify

| Criterio | Estado |
|----------|--------|
| Con ≥1 foto: enviar sin nombre ni mensaje | ✅ UI+API |
| Sin fotos: nombre requerido | ✅ |
| Solo zip: nombre requerido | ✅ |
| Build + deploy prod | ✅ |

- [x] Con ≥1 foto pending/adjunto: se puede enviar sin nombre ni mensaje
- [x] Sin fotos: nombre sigue requerido; sin nombre+sin mensaje+sin adjuntos no envía
- [x] Solo zip (sin imagen): nombre sigue requerido (mensaje ya opcional)
- [x] `npm run build` OK

Status: **completed**
