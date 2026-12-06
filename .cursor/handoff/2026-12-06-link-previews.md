# Plan: Link previews (Twitter + OG)

**Request:** Al pasar un link de twitter o algo, mostrar metatags y contenido.
**Mode:** DIRECT

## Done
- [x] POST /api/unfurl (auth, SSRF-safe) — Twitter via fxtwitter JSON; else OG scrape
- [x] Bubble/LinkPreview card con title, desc, image, site
- [x] CSS preview
- [x] verify + deploy

## Execution
direct · 2026-12-06
- api/unfurl.ts: Twitter via fxtwitter; else OG scrape; SSRF checks
- LinkPreview + RichText in Bubble
- CSS cards
- Also shipped prior PIN-login flow in same deploy
- verify + deploy prod OK

## Verify
- [x] /api/unfurl
- [x] Bubble previews
- [x] CSS
- [x] verify + deploy

Status: **completed**
