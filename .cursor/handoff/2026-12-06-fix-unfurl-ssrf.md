# Plan: Fix unfurl SSRF + download cap

**Request:** Fix Guardrails f_41ca399662af + f_d3ee9259a757
**Mode:** DIRECT

## Done
- [x] redirect manual + assertPublicUrl on each Location
- [x] stream/cancel after MAX_HTML_BYTES (Content-Length check)
- [x] verify + deploy
- [x] mark findings fixed

## Execution
- fetchPublic: redirect manual + assertPublicUrl per hop
- readBodyCapped: stream cancel + Content-Length check
- LinkPreview: http(s) href allowlist
- deploy prod + history mark fixed

## Verify
- [x] redirect manual
- [x] stream cap
- [x] verify + deploy
- [x] findings marked fixed

Status: **completed**
