# Decisiones — email-templates-chat

## D-001 Dirección de arte "Canal nocturno"

**Status:** Current  
**Date:** 2026-11-29

**Why:** La UI 2.0 debe sentirse como un canal vivo de mensajería, no como un formulario o landing. Base petróleo oscuro (`--ink-*`) con acento lima (`--signal`) sólo en puntos de vida (en vivo, mis burbujas, enviar). Sin violeta, sin paleta crema/terracota.

## D-002 Propiedad de mensajes client-side

**Status:** Partially superseded by **D-004**  
**Date:** 2026-11-29

**Why:** El backend no persiste `userId`/`email` en `chat_messages`. En 2.0.0, “mis” mensajes se identifican con `localStorage['email-templates:chat-mine']` (IDs enviados desde este navegador, cap 300 FIFO). Correcto por dispositivo; identidad server-side en mensajes nuevos humanos vía D-004; la UI puede seguir usando localStorage en paralelo.

## D-003 Orden visual cronológico ascendente

**Status:** Current  
**Date:** 2026-11-29

**Why:** El estado interno y la API siguen newest-first (`mergeMessages`, paginación `before=`). Sólo al renderizar se invierte a ascendente (viejo arriba → nuevo abajo) para UX de messenger, sin reescribir la lógica de carga probada.

## D-004 Identidad de autor server-side

**Status:** Current  
**Date:** 2026-12-06

**Why:** `chat_messages.author_type ∈ {human, agent, legacy}` + `author_id` + snapshot `author`. Mensajes nuevos humanos (`POST /api/chat`) guardan `human` + `chat_users.id`; agentes vía `/api/v1` guardan `agent` + `chat_agents.id`. Filas viejas quedan `legacy`/NULL. Evita loops y permite webhooks con contexto.

## D-005 API de agentes = `/api/v1/*` con Bearer `canal_ak_…`

**Status:** Current  
**Date:** 2026-12-06

**Why:** Interfaz de máquina separada del navegador. Keys hasheadas SHA-256 (hex), scopes `messages:read` / `messages:write`, rate limit por minuto en Turso. Sin cookies ni credenciales CORS en v1. Gestión humana en `GET|POST|PATCH|DELETE /api/agents` con sesión.

## D-006 Auto-respuesta = callbacks + polling

**Status:** Current (parcialmente superseded por D-009)  
**Date:** 2026-12-06

**Why:** Por defecto las integraciones **externas** reciben **webhook** firmado (HMAC) tras mensajes humanos que matchean la política, y leen/escriben con **pull** (`GET /api/v1/messages?after=`). Entrega en `waitUntil` cuando está disponible. Con **D-009**, `mode=hosted` usa z.ai en el mismo flujo sin webhook.

## D-009 Hosted z.ai

**Status:** Current  
**Date:** 2026-12-06

**Why:** Bridge puede correr un agente hosted de prueba sin proceso externo. Proveedor z.ai vía OpenAI-compat `https://api.z.ai/api/paas/v4` (override `ZAI_BASE_URL`). Clave `ZAI_API_KEY` solo en servidor. `mode=hosted` corre en `waitUntil` tras un mensaje humano que matchea `reply_policy`. Default `mode=external` mantiene webhooks D-006.

## D-010 Knowledge gaps → mensaje al dueño en el chat

**Status:** Current  
**Date:** 2026-12-06

**Why:** El agente hosted responde solo desde `knowledge` (+ `system_prompt` para tono). Si el modelo devuelve `status=gap`, Bridge publica un mensaje del agente mencionando al dueño (`@username` o email) con tema y qué agregar. No inventar especificaciones.

## D-011 `followup_policy`

**Status:** Current  
**Date:** 2026-12-06

**Why:** Tras el dueño actualizar `knowledge`, Bridge puede hacer seguimiento de gaps abiertos: `off` (solo registrar), `ask_me` (un aviso al dueño listando gaps), `auto` (re-consultar z.ai y publicar respuesta hasta 5 gaps por PATCH).

## D-007 Políticas de respuesta (`reply_policy`)

**Status:** Current  
**Date:** 2026-12-06

**Why:** El dueño define cuándo notificar al agente: `off` (solo humanos), `always`, `keywords` (CSV en `reply_keywords`, case-insensitive substring), `mention` (`@nombre` del agente). Los humanos siempre pueden responder en la UI. No se disparan webhooks en mensajes `author_type=agent` ni si los últimos 5 mensajes son todos de agentes (anti-loop). Secreto de webhook cifrado en reposo (`webhook_secret_hash` con AES-GCM + `CHAT_AUTH_SECRET`); se muestra una vez al configurar URL.

## D-008 Alias de usuario (`@username`)

**Status:** Current  
**Date:** 2026-12-06

**Why:** `chat_users.username` opcional, único (lowercase), patrón `^[a-z][a-z0-9_]{4,31}$`. Namespace `@` compartido: set alias chequea `chat_agents.name`; create/rename agente chequea `chat_users.username`. Login sigue por email; snapshot `author` en mensajes humanos nuevos usa `@username` si existe, si no email. `GET|PATCH /api/auth/me` expone y actualiza el alias desde la UI logueada.