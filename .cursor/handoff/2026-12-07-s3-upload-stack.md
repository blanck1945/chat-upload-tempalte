# S3 upload stack + CORS fix

## Stack
- API `POST /api/upload` → AWS SDK presign PUT
- Bucket `boogiepop-email-builder-653876198281` (us-east-1), prefix `chat-attachments`
- Browser XHR PUT directo a S3 (no pasa por Vercel)

## Fix
- CORS AllowedOrigins `*`
- Cliente usa `contentType` del servidor + XHR
- Mensajes de error sin “url vencida” engañoso
