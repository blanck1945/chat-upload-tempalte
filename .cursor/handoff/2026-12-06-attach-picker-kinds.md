# Attach picker: Fotos/videos vs Documentos

**Request:** Al cargar archivo en móvil solo aparecen fotos; agregar selector fotos/videos o documentos.

## Acceptance

1. Clip abre menú: «Fotos y videos» | «Documentos (ZIP)».
2. Fotos/videos: `accept` solo image/jpeg,png + video/mp4.
3. Documentos: `accept` solo `.zip` / `application/zip`.
4. `npm run verify` OK.

## Execution

Clip → menú «Fotos y videos» / «Documentos (ZIP)» con dos `<input type=file>` y `accept` separados (evita galería-only en móvil).

## Verify

```text
npm run verify → OK
```
