# Fix alias↔agent uniqueness both ways

**Request:** Guardrails f_d57b974cdbde — createAgent/updateAgent must reject names taken as user username.

## Acceptance

1. `createAgent` / `updateAgent` (on name change) reject if `findUserByUsername(name)` hits.
2. No import cycle users↔agents (dynamic import OK).
3. `npm run verify` OK.
4. Mark f_d57b974cdbde fixed.

## Execution

- `lib/agents.ts`: `userAliasTaken` (dynamic import) in `createAgent` + `updateAgent` rename.
- `scripts/agent-key.mjs`: same check before INSERT.
- D-008 updated both-ways.
- Guardrails `f_d57b974cdbde` marked fixed.

## Verify

```text
npm run verify → OK
```
