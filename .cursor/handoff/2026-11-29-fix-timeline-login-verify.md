# Plan: Fix Timeline crash + login local + verify gate

**Created:** 2026-11-29
**Original request:** Errors en local (IntersectionObserver rootMargin, login 401, 404) + "agreguemos una parte para verificar esto, no pueden pasar estos errores"
**Mode:** DIRECT → fix + verification

## Objective
1. Fix IntersectionObserver rootMargin (must be px/%) so Timeline does not crash.
2. Fix local login 401 against proxied prod API (cookies / SameSite / proxy target).
3. Add automated verification that catches these regressions (unit/smoke test or script in npm).

## Done criteria
- [x] Timeline mounts without IntersectionObserver SyntaxError (rootMargin valid)
- [x] Local login against proxy works OR clear documented path via `vercel dev`
- [x] Guardrails FIX unread pill undercount + mask fade (if quick, include)
- [x] `npm run verify` (or test) fails if rootMargin invalid / Timeline smoke fails
- [x] `npm run build` OK

## Execution
**Agent:** direct · 2026-11-29

1. Timeline rootMargin → `200px 0px 0px 0px` (crash fix)
2. Unread pill: cuenta batch SSE (idx del tip anterior)
3. jump-pill fuera de `<main.timeline>` + `.timeline-wrap` (mask)
4. Vite proxy: strip `Secure`/`Domain` de Set-Cookie para localhost
5. `scripts/verify-ui.mjs` + `npm run verify` (= verify-ui && build)

## Verify
- [x] Timeline mounts without IntersectionObserver SyntaxError
- [x] Local cookie proxy rewrite for Secure
- [x] Guardrails FIX unread + mask
- [x] `npm run verify` fails on bad rootMargin / pill inside mask
- [x] `npm run build` OK

Status: **completed**
