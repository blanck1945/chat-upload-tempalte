# chat-upload-tempalte

Réplica mínima del chat de **email-templates** (source original perdido), con
adjuntos **png / jpg / mp4 / zip** (máx **10 MB** por archivo).

Repo: https://github.com/blanck1945/chat-upload-tempalte

## Stack

- Vite + React (front)
- Vercel serverless (`/api/chat`, `/api/upload`)
- Turso (tabla `chat_messages` + columna `attachments`)
- S3 (env `AWS_*` / `EMAIL_S3_*`)

## Env

Copiá `.env.example` → `.env.local` (local) y las mismas vars en Vercel:

| Var | Uso |
|---|---|
| `TURSO_DATABASE_URL` | DB del chat |
| `TURSO_AUTH_TOKEN` | Token Turso |
| `AWS_ACCESS_KEY_ID` / `AWS_SECRET_ACCESS_KEY` | Upload S3 |
| `EMAIL_S3_BUCKET` | Default bucket email-builder |
| `EMAIL_S3_REGION` | Default `us-east-1` |
| `EMAIL_S3_PREFIX` | Default `chat-attachments` |
| `CHAT_AUTH_SECRET` | Secreto JWT (≥16 chars) para sesión |
| `CHAT_ADMIN_TOKEN` | Token admin (≥16 chars) para reset de contraseña |

### Auth

- Registro: email + password (≥8) + PIN (6 letras/números).
- Login: email + password. Si la cuenta tiene **≥ 3 días**, también el PIN.
- Cookie HttpOnly `chat_session` (7 días). Chat/upload/stream requieren sesión.

Schema (opcional; también corre al primer request):

```bash
npm run schema
```

### Reset de contraseña (admin)

Solo server-side (curl). Sin `newPassword` en el body, el servidor genera una temporal y la devuelve una vez en `tempPassword`. Con `clearPin: true` se borra el PIN; en el próximo login el usuario define uno nuevo (`needsPinSetup`).

```bash
curl -sS -X POST https://chat-upload-tempalte.vercel.app/api/admin/reset-password \
  -H 'Content-Type: application/json' \
  -H "X-Admin-Token: $CHAT_ADMIN_TOKEN" \
  -d '{"email":"user@x.com","clearPin":true}'
```

Generar token: `openssl rand -base64 32`. Si `CHAT_ADMIN_TOKEN` está vacío o tiene menos de 16 caracteres, el endpoint responde 503.

## Dev

```bash
npm install
npx vercel dev   # API + front (puerto que asigne Vercel)
# o solo UI: npm run dev  → http://localhost:5210  (API no anda sin proxy)
```

## Deploy (Vercel + GitHub)

1. Importá este repo en Vercel (o conectá el Git Integration al push).
2. Framework: Vite · Root: `.` · Build: `npm run build` · Output: `dist`.
3. Env de Production/Preview:

| Var | Uso |
|---|---|
| `TURSO_DATABASE_URL` | DB del chat |
| `TURSO_AUTH_TOKEN` | Token Turso |
| `AWS_ACCESS_KEY_ID` / `AWS_SECRET_ACCESS_KEY` | Upload S3 |
| `EMAIL_S3_BUCKET` | Default bucket email-builder |
| `EMAIL_S3_REGION` | Default `us-east-1` |
| `EMAIL_S3_PREFIX` | Default `chat-attachments` |
| `CHAT_AUTH_SECRET` | Secreto JWT (≥16 chars) |
| `CHAT_ADMIN_TOKEN` | Token admin (≥16 chars) para reset de contraseña |

Si usás la **misma** Turso que `email-templates-kappa`, ves el historial viejo
y los mensajes nuevos con adjuntos. El proyecto viejo ignora `attachments`.

> Nota: body de serverless en Hobby suele topear ~4.5 MB; 10 MB puede requerir
> plan mayor o upload firmado directo a S3.
