# Página Integraciones

**Request:** Página donde el usuario ve agentes desplegados y para qué; puede pasar contexto (ej. heladera). Abrir en el navegador.

## Acceptance

1. Ruta `/integraciones` (SPA; vercel rewrite ya cubre).
2. Lista: nombre, propósito (description), activo, modo.
3. Crear: nombre + para qué + contexto → agente `hosted`, `reply_policy=always`, knowledge=contexto.
4. Editar contexto / propósito en la misma página.
5. Nav desde chat ↔ integraciones.
6. `npm run verify` OK; abrir `http://localhost:5210/integraciones` en browser.

## Execution

- `src/IntegrationsPage.tsx` — lista + publicar (hosted/always) + contexto
- `App.tsx` ruta `/integraciones`
- Chat header → Integraciones (+ Avanzado = panel viejo)
- CSS `integ-*`
- Dev: `http://localhost:5210/integraciones`

## Verify

```text
npm run verify → OK
```
