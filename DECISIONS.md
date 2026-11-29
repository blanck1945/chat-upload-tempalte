# Decisiones — email-templates-chat

## D-001 Dirección de arte "Canal nocturno"

**Status:** Current  
**Date:** 2026-11-29

**Why:** La UI 2.0 debe sentirse como un canal vivo de mensajería, no como un formulario o landing. Base petróleo oscuro (`--ink-*`) con acento lima (`--signal`) sólo en puntos de vida (en vivo, mis burbujas, enviar). Sin violeta, sin paleta crema/terracota.

## D-002 Propiedad de mensajes client-side

**Status:** Current  
**Date:** 2026-11-29

**Why:** El backend no persiste `userId`/`email` en `chat_messages`. En 2.0.0, “mis” mensajes se identifican con `localStorage['email-templates:chat-mine']` (IDs enviados desde este navegador, cap 300 FIFO). Correcto por dispositivo; identidad server-side queda para v2.1.

## D-003 Orden visual cronológico ascendente

**Status:** Current  
**Date:** 2026-11-29

**Why:** El estado interno y la API siguen newest-first (`mergeMessages`, paginación `before=`). Sólo al renderizar se invierte a ascendente (viejo arriba → nuevo abajo) para UX de messenger, sin reescribir la lógica de carga probada.