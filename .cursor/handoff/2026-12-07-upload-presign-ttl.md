# Fix Failed to fetch on large S3 uploads

## Goal
Arreglar uploads grandes que fallan con "Failed to fetch"; aclarar que el bucket puede >50MB.

## Criteria
- [x] Presign TTL 30 min (no 60s)
- [x] No firmar Content-Length
- [x] Tope app 100 MB (S3 aguanta más)
- [x] Error client más claro
- [x] Deploy prod

## Entregado
api/upload.ts, src/chat/lib.ts, README
