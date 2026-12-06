# Plan: Login con PIN (no password) si ya hay PIN

**Request:** Cuando defino un PIN, pedirme el PIN para ingresar, no la pass.
**Mode:** DIRECT

## Behavior
1. Probe/login: si el user tiene PIN → authMode=pin (email+PIN)
2. Sin PIN → email+password; luego setup PIN
3. Quitar umbral de 3 días: con PIN siempre se usa PIN

## Done
- [ ] api/auth/login.ts: PIN path sin password; probe authMode
- [ ] LoginPage: UI email → PIN o password+setup
- [ ] README auth blurb
- [ ] verify + deploy prod
