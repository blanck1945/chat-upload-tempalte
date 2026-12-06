# Fix Guardrails agents-first (run 2026-12-06T18-39-12.424Z-stop)

**Request:** Fix 7 FIX findings (or mark FP). No false positives claimed.

## Acceptance

1. `api/v1.ts` no longer sets `Access-Control-Allow-Origin: *`; uses allowlist CORS like other APIs (+ Authorization / Idempotency-Key headers).
2. `POST /api/agents` fourth agent / invalid name → HTTP 400 (not 500).
3. `GET /api/v1/messages?after=` `hasMore` uses fetch `limit+1` against capped limit (same pattern as `listChatMessages`).
4. `decryptWebhookSecret` returns `null` on AES-GCM failures (no throw).
5. `isPrivateIp` rejects hex IPv4-mapped (`::ffff:7f00:1`).
6. `scripts/agent-key.mjs` scopes lookup by `--owner`; refuses minting keys for another user's agent name.
7. AgentsPanel webhook blur PATCHes only when URL text changed; `updateAgent` does not rotate secret if URL unchanged.

## Execution

- `api/v1.ts`: `applyCors` allowlist (no `*`); `hasMore` via `listChatMessagesSince` result.
- `api/agents.ts`: createAgent validation → 400.
- `lib/turso.ts` + `api/chat-stream.ts`: `listChatMessagesSince` returns `{messages,hasMore}` (fetch capped+1).
- `lib/agents.ts`: decrypt try/catch; rotate webhook secret only if URL changed.
- `lib/ssrf.ts` + `api/unfurl.ts`: hex `::ffff:hh:ll` unwrap.
- `scripts/agent-key.mjs`: refuse foreign owner name.
- `AgentsPanel.tsx`: blur PATCH only when URL text differs.

## Verify

```text
npm run verify
→ verify-ui OK
→ tsc --noEmit && vite build OK (2026-12-06)
```

Guardrails marks: f_7e2df14b06a3 f_78a18ede80dc f_21685ed2285b f_1d24cf3a18b4 f_711ea4035b9f f_83931b4e6ffe f_7934759e5699 → fixed
