# Visitante sin Bridge ↔ chat único

## Product (polémico, acordado)
- Quien **no** tiene cuenta Bridge habla vía **widget / link público** (`widget.html` + `canal_wk_…`).
- Cada visitante = **thread único** (no ve ni mezcla otros threads ni el chat General/rooms del dueño).
- El dueño en Bridge ve esas conversaciones **por agente**, aisladas.
- El agente hosted responde en ese thread (como hoy).

## Ya existe
- `chat_widget_sites` + `chat_widget_messages` con `thread_id`
- `bridge-widget.js` + hosted reply
- Bug: `localStorage` thread era **global** (mismo id para todos los sitios) → hay que scopear por site key

## Slice a implementar
1. Thread id en widget: `bridge_widget_thread:${siteKeyPrefix}` (único por sitio/agente en ese browser)
2. `listWidgetThreads(siteId)` + GET autenticado `action=widget-threads` / `widget-thread-messages`
3. UI dueño: en room de un agente, panel/chips **Visitantes** (threads); al abrir, timeline de ese thread (read + enviar como dueño→agent en el thread)
4. Dueño puede **responder** al visitante (POST autenticado que inserta mensaje `author_type=agent` en ese thread)
5. Docs WIDGET.md: modelo “chat único” + link compartir
6. Build + deploy

## Criteria
- [ ] Thread storage scoped per site
- [ ] Owner lista threads de su agente/sitio
- [ ] Owner lee + responde en un thread sin mezclar otros
- [ ] Visitante sigue sin login Bridge
- [ ] npm run build OK; deploy

## Out of scope
- Auth del visitante (email magic link)
- E2E encryption
- Migrar threads viejos globales

## Execution

**Executed:** 2026-12-08 02:05
**Status:** completed
**Deviations from the plan:** none — extended `api/agents.ts` + `lib/widget.ts` only; no new `api/*.ts` file (still 7/12).

### Steps taken

- [x] `public/bridge-widget.js` — thread storage scoped per site: `bridge_widget_thread:<siteId>` (siteId = first capture group of `canal_wk_(ID)_(SECRET)`, same shape as `lib/widget.ts` `SITE_KEY_PARSE`; falls back to a suffix of the raw key if parsing fails). One-time migration: if the new key is empty and the legacy global `bridge_widget_thread_id` exists, copy it once then remove the legacy key.
- [x] `lib/widget.ts` — added `verifyOwnerSite` (ownership check: site belongs to `agentId` + `ownerUserId`), `listWidgetThreadsForSite` (GROUP BY via window functions: one row per `thread_id`, last body/timestamp/count, newest first), `listWidgetMessagesForOwner` (owner-authenticated wrapper around the existing `listWidgetMessages`), `insertOwnerWidgetReply` (inserts `author_type='agent'`, `author=agent.name` into the visitor's thread, gated by ownership).
- [x] `api/agents.ts` — three new authenticated (cookie session via `requireUser`) actions on the existing handler, no new file:
  - `GET ?id=AGENT&action=widget-threads&siteId=` → list threads
  - `GET ?id=AGENT&action=widget-thread-messages&siteId=&thread=` → messages ASC (same order/shape as the visitor-facing `widget/messages`)
  - `POST ?id=AGENT&action=widget-thread-messages&siteId=` body `{ threadId, body }` → owner reply as the agent into that thread
  All three validate agent ownership (`getAgentForOwner`) and that the site belongs to that agent (`verifyOwnerSite`); 404 on mismatch, 400 on bad `threadId`/empty body, 413 over `MAX_BODY_LEN`.
- [x] Owner UI — `src/chat/VisitorThreads.tsx` (new component, not an API file): loads the agent's first widget site, lists its threads, opens one into a read + reply view (polls every 5s while open). `src/ChatPage.tsx`: when the active room is `agent:<uuid>`, shows a secondary tab row ("Este agente" / "Visitantes") above the timeline; "Visitantes" swaps Timeline+Composer for `VisitorThreads` scoped to that agent id (parsed via new `agentIdFromRoom` in `src/chat/lib.ts`). Tab resets to "Este agente" on every room switch. General room is untouched (tabs only render for agent rooms). No widget site → muted hint: "Creá un sitio Widget en Avanzado / Integraciones para chats externos." `src/index.css`: added a grid row for the tab switcher (`.shell` now 5 rows) and `.vt-*` styles for the tabs/list/thread/composer, reusing existing tokens (`--ink-*`, `--signal`, `--r-ctl`, `.room-chip`).
- [x] `docs/WIDGET.md` — new section 5 "Chat único por visitante y bandeja del dueño": per-site thread storage key, how the owner opens/replies via the "Visitantes" tab, the no-site hint. Updated the old `localStorage` key reference and API table note to point at the new owner routes; renumbered the trailing sections (API → 6, Local → 7) to keep the doc consistent.

### Files modified

- `public/bridge-widget.js` — per-site thread id + legacy migration
- `lib/widget.ts` — `verifyOwnerSite`, `listWidgetThreadsForSite`, `listWidgetMessagesForOwner`, `insertOwnerWidgetReply`
- `api/agents.ts` — `widget-threads` / `widget-thread-messages` GET+POST actions
- `src/chat/VisitorThreads.tsx` — new owner-facing component
- `src/ChatPage.tsx` — agent-room tab switcher wiring
- `src/chat/lib.ts` — `agentIdFromRoom` helper
- `src/index.css` — grid row + `.vt-*` styles
- `docs/WIDGET.md` — visitor/owner chat model section

### Verification (done criteria)

- [x] Thread storage scoped per site — `bridge_widget_thread:<siteId>` in `public/bridge-widget.js`, parsed the same way as the server (`SITE_KEY_PARSE`).
- [x] Owner lista threads de su agente/sitio — `GET action=widget-threads`, ownership-checked.
- [x] Owner lee + responde en un thread sin mezclar otros — `GET`/`POST action=widget-thread-messages`, scoped by `(siteId, threadId)`; UI isolates it from the agent's room Timeline/Composer behind the "Visitantes" tab.
- [x] Visitante sigue sin login Bridge — visitor path (`api/v1.ts` `widget/*`, site-key auth) untouched.
- [x] `npm run build` OK — `tsc --noEmit && vite build` passes clean; also ran `npm run verify-ui` (existing script) — OK.
- [ ] Deploy — intentionally **not** done per instructions ("Do NOT commit/deploy").

### Asset verification

No new external URLs introduced (no `src/data/` additions); N/A.

### Notes

- `listWidgetThreadsForSite` groups with `ROW_NUMBER()/COUNT() OVER (PARTITION BY thread_id)` (libsql/SQLite window functions) to get last-body + count per thread in one query. Not exercised against a live Turso DB in this session (no `.env.local` Turso creds available here) — logic mirrors the existing `listWidgetMessages` query style; worth a manual smoke test against a real site with a couple of visitor messages before relying on it in prod.
- Legacy global thread migration in `bridge-widget.js` is best-effort and only runs once per (browser, site) — if a visitor has multiple old widget sites open in the same browser, only the first one to load after this change "claims" the legacy thread id; the rest start fresh. Matches the handoff's "optional" migration note.
- Anti-fork self-check (`rg -i "glasshouse|stillpoint|sunroom|loam" src/`) — no hits.
- `api/*.ts` count unchanged at 7 (well under the 12 limit); no new API file created.
