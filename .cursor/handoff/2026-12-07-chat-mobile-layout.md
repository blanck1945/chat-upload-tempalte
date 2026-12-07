# Chat mobile layout

## Goal
Arreglar el layout del chat en mobile: el header se desborda y come altura (Integraciones + Avanzado + alias + email + logout + subtítulo largo).

## Criteria
- [x] En ≤759px el header cabe en ~2 filas compactas sin wrap caótico
- [x] Subtítulo de tipos de archivo oculto en mobile
- [x] Botones Integraciones/Avanzado no empujan el brand fuera de vista
- [x] Composer y shell siguen con safe-area + 100dvh
- [x] Desktop (≥760px) sin cambios visuales relevantes

## Entregado
- `src/index.css`: media query mobile para header/composer/timeline
- `src/chat/ChatHeader.tsx`: labels cortos Integ./Más

## Execution
- Compacté header ≤759px: hide sub/version/avatar, labels cortos, fila acciones con scroll-x.
- Verify mock 390×844: header ~98px, subHidden, shortVisible; desktop full labels.

## Verify
Criteria checklist above — all x. Browser mock at 390×844 OK.

## Guardrails FIX
- Moved mobile composer/timeline/btn-send block after base rules (cascade).
