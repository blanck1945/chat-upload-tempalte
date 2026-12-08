# Pretty public landing `/p/:slug` (IG / WhatsApp)

## Goal
Link presentable para Instagram/WhatsApp: `https://…/p/heladera` con HTML server-side + OG, sin pegar `#key=canal_wk_…`.

## Criteria
- [x] Columnas `public_slug` + `public_site_key` en `chat_widget_sites`
- [x] GET `widget/landing` → HTML con og:title/description/url + widget script
- [x] Rewrite Vercel `/p/:slug` → landing
- [x] Site heladera `vLdESdVKGEMj` con slug `heladera` y key almacenada
- [ ] Deploy prod + curl `/p/heladera` 200

## Plan
1. Schema + helpers + render HTML
2. Route + rewrite
3. setWidgetPublicShare heladera
4. Build, commit, vercel --prod
5. Verify

## Execution
- Orchestrator DIRECT: implemented landing path; Turso slug set; build OK.
- Pending: commit/push/deploy/verify.
