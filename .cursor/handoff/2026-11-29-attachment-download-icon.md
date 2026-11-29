# Plan: Icono de descarga en adjuntos

**Created:** 2026-11-29
**Original request:** "Al mandar un adjunto agregar un icono para descargarlo"
**Request id:** `attachment-download-icon`
**Mode:** DIRECT

## Objective
En cada adjunto del chat, mostrar un icono de descarga que permita bajar el archivo.

## Done criteria
- [x] Cada adjunto tiene control/icono de descarga visible
- [x] Click descarga o fuerza download del archivo (png/jpg/zip)
- [x] `npm run build` OK

## Execution
**Agent:** direct · 2026-11-29
- ChatPage: botón con icono SVG + `downloadAttachment` (fetch blob; fallback open tab)
- index.css: estilos `.attach-dl`
- build + deploy prod OK

## Verify
- [x] Cada adjunto tiene control/icono de descarga visible
- [x] Click descarga o fuerza download del archivo (png/jpg/zip)
- [x] `npm run build` OK

Status: **completed**
