# Main chat: no auto agent replies

## Goal
Mensajes en el chat Bridge no deben disparar @boogiepop-capabilities (ni otros hosted) sin @mention.

## Criteria
- [x] dispatchHostedAgents: always ≡ mention en timeline
- [x] dispatchAgentWebhooks: igual
- [x] Widget sigue pudiendo usar always
- [x] Integraciones crea con replyPolicy mention por defecto
- [x] Deploy

## Entregado
lib/agent-hosted.ts, lib/agent-webhook.ts, IntegrationsPage.tsx
