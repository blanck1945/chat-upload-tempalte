# Landing `/p/:slug` = Bridge chat full-page

## Goal
El link presentable de IG debe abrir el chat Bridge (como `widget.html`), no un landing + launcher flotante.

## Criteria
- [x] `renderPublicLandingHtml` monta `#bridge-widget-frame` full-page sin `data-launcher`
- [x] Mantiene OG tags para preview IG/WhatsApp
- [x] Mint `#chat=` por visitante; Link copia `/p/slug#chat=` sin key
- [ ] Deploy + curl verifica frame + script bootstrap

## Execution
Orchestrator DIRECT.
