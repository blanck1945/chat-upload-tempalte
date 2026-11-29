# Plan: Autor = email de sesión; quitar mask/shadow molesto

**Created:** 2026-11-29
**Request:** Nombre opcional → usar email del logueado; hay shadow/efecto en el chat que molesta
**Mode:** DIRECT

## Done criteria
 - [x] Composer no exige nombre; POST usa email de sesión (fallback Anónimo solo si no hay user)
 - [x] API acepta author vacío cuando hay sesión? or front always sends email — front sends session email
 - [x] Quitar mask fade / sombra molesta del timeline
 - [x] npm run verify OK

## Execution
direct · 2026-11-29
- API author = session email
- Composer: sin input nombre; muestra "Como {email}"
- Removido grain body::after + mask fade timeline
- verify + deploy prod OK

## Verify
- [x] Composer no exige nombre; usa email sesión
- [x] API fuerza author de sesión
- [x] Sin mask/grano molesto
- [x] npm run verify OK

Status: **completed**
