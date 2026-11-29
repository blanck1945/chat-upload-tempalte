import {
  GetBucketPolicyCommand,
  GetPublicAccessBlockCommand,
  PutBucketCorsCommand,
  PutBucketPolicyCommand,
  PutPublicAccessBlockCommand,
  S3Client,
} from '@aws-sdk/client-s3'
import type { VercelRequest, VercelResponse } from '@vercel/node'

const DEFAULT_BUCKET = 'boogiepop-email-builder-653876198281'
const DEFAULT_REGION = 'us-east-1'
const DEFAULT_PREFIX = 'chat-attachments'

const PUBLIC_READ_SID = 'ChatAttachmentsPublicRead'

/**
 * One-shot: CORS (PUT browser) + lectura pública en prefix chat-attachments/*.
 * Fail-closed: exige SETUP_CORS_TOKEN + header X-Setup-Token.
 */
export default async function handler(
  req: VercelRequest,
  res: VercelResponse,
): Promise<void> {
  if (req.method !== 'POST') {
    res.status(405).json({ ok: false, error: 'POST only' })
    return
  }

  const expected = process.env.SETUP_CORS_TOKEN?.trim()
  if (!expected) {
    res.status(503).json({
      ok: false,
      error: 'SETUP_CORS_TOKEN no configurado (endpoint deshabilitado).',
    })
    return
  }
  const got = String(req.headers['x-setup-token'] || '')
  if (got !== expected) {
    res.status(401).json({ ok: false, error: 'Unauthorized' })
    return
  }

  const accessKey = process.env.AWS_ACCESS_KEY_ID?.trim()
  const secretKey = process.env.AWS_SECRET_ACCESS_KEY?.trim()
  if (!accessKey || !secretKey) {
    res.status(503).json({ ok: false, error: 'AWS missing' })
    return
  }

  const bucket = process.env.EMAIL_S3_BUCKET?.trim() || DEFAULT_BUCKET
  const region = process.env.EMAIL_S3_REGION?.trim() || DEFAULT_REGION
  const prefix = (
    process.env.EMAIL_S3_PREFIX?.trim() || DEFAULT_PREFIX
  ).replace(/^\/+|\/+$/g, '')
  const origins = [
    'https://chat-upload-tempalte.vercel.app',
    'http://localhost:5210',
    'http://127.0.0.1:5210',
  ]

  const client = new S3Client({
    region,
    credentials: {
      accessKeyId: accessKey,
      secretAccessKey: secretKey,
    },
  })

  const steps: Record<string, unknown> = {}

  try {
    await client.send(
      new PutBucketCorsCommand({
        Bucket: bucket,
        CORSConfiguration: {
          CORSRules: [
            {
              AllowedHeaders: ['*'],
              AllowedMethods: ['GET', 'PUT', 'HEAD'],
              AllowedOrigins: origins,
              ExposeHeaders: ['ETag', 'x-amz-request-id'],
              MaxAgeSeconds: 3600,
            },
          ],
        },
      }),
    )
    steps.cors = 'ok'

    // Permitir políticas de bucket públicas (sin abrir listado del bucket).
    try {
      const current = await client.send(
        new GetPublicAccessBlockCommand({ Bucket: bucket }),
      )
      const cfg = current.PublicAccessBlockConfiguration || {}
      await client.send(
        new PutPublicAccessBlockCommand({
          Bucket: bucket,
          PublicAccessBlockConfiguration: {
            BlockPublicAcls: cfg.BlockPublicAcls ?? true,
            IgnorePublicAcls: cfg.IgnorePublicAcls ?? true,
            BlockPublicPolicy: false,
            RestrictPublicBuckets: false,
          },
        }),
      )
      steps.publicAccessBlock = 'relaxed-for-policy'
    } catch (err) {
      steps.publicAccessBlock = {
        warn: err instanceof Error ? err.message : String(err),
      }
    }

    let policy: { Version?: string; Statement?: unknown[] } = {
      Version: '2012-10-17',
      Statement: [],
    }
    try {
      const existing = await client.send(
        new GetBucketPolicyCommand({ Bucket: bucket }),
      )
      if (existing.Policy) {
        policy = JSON.parse(existing.Policy) as typeof policy
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err)
      if (!/NoSuchBucketPolicy|404/i.test(msg)) {
        steps.getPolicy = { warn: msg }
      }
    }

    const statements = Array.isArray(policy.Statement)
      ? [...policy.Statement]
      : policy.Statement
        ? [policy.Statement]
        : []
    const filtered = statements.filter((s) => {
      if (!s || typeof s !== 'object') return true
      return (s as { Sid?: string }).Sid !== PUBLIC_READ_SID
    })
    filtered.push({
      Sid: PUBLIC_READ_SID,
      Effect: 'Allow',
      Principal: '*',
      Action: 's3:GetObject',
      Resource: `arn:aws:s3:::${bucket}/${prefix}/*`,
    })
    policy = {
      Version: policy.Version || '2012-10-17',
      Statement: filtered,
    }

    await client.send(
      new PutBucketPolicyCommand({
        Bucket: bucket,
        Policy: JSON.stringify(policy),
      }),
    )
    steps.policy = { ok: true, prefix: `${prefix}/*` }

    res.status(200).json({ ok: true, bucket, region, origins, steps })
  } catch (err) {
    res.status(500).json({
      ok: false,
      error: err instanceof Error ? err.message : String(err),
      steps,
    })
  }
}
