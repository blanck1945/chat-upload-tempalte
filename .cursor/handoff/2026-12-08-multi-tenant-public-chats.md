# Multi-tenant public chats (no “un solo /p/heladera”)

## Goal
Varios compradores y varios vendedores: link canónico por `siteId` (`/p/{siteId}`), inbox Visitantes multi-site. El slug vanity no es el modelo de producto.

## Criteria
- [ ] `getPublicLandingByToken`: siteId **o** slug (compat)
- [ ] Landing sin exigir `public_slug`; basta `public_site_key`
- [ ] `publicWidgetSiteShape.publicPath` + botón copiar en AgentsPanel
- [ ] Visitantes: lista threads de **todos** los sitios del agente
- [ ] `isPrettyPublicPath` acepta siteId base64url (`_`, mayúsculas)
- [ ] Deploy: `/p/vLdESdVKGEMj` 200

## Execution
Orchestrator DIRECT.
