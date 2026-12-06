import { useEffect, useState } from 'react'

export type UnfurlPreview = {
  url: string
  title?: string
  description?: string
  image?: string
  siteName?: string
  favicon?: string
  kind?: 'twitter' | 'og' | 'basic'
  author?: string
  media?: Array<{ type: 'image' | 'video'; url: string }>
}

type Props = {
  url: string
  mine?: boolean
}

const cache = new Map<string, UnfurlPreview | null>()

export function extractUrls(text: string): string[] {
  const re = /https?:\/\/[^\s<>"'`]+/gi
  const found: string[] = []
  const seen = new Set<string>()
  let m: RegExpExecArray | null
  while ((m = re.exec(text))) {
    let u = m[0].replace(/[),.!?;:]+$/g, '')
    if (seen.has(u)) continue
    seen.add(u)
    found.push(u)
    if (found.length >= 3) break
  }
  return found
}

export function LinkPreview({ url, mine }: Props) {
  const [preview, setPreview] = useState<UnfurlPreview | null | undefined>(
    () => (cache.has(url) ? cache.get(url) : undefined),
  )

  useEffect(() => {
    if (cache.has(url)) {
      setPreview(cache.get(url))
      return
    }
    let cancelled = false
    ;(async () => {
      try {
        const res = await fetch('/api/unfurl', {
          method: 'POST',
          credentials: 'include',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ url }),
        })
        const data = (await res.json()) as {
          ok?: boolean
          preview?: UnfurlPreview
        }
        const next = res.ok && data.ok && data.preview ? data.preview : null
        cache.set(url, next)
        if (!cancelled) setPreview(next)
      } catch {
        cache.set(url, null)
        if (!cancelled) setPreview(null)
      }
    })()
    return () => {
      cancelled = true
    }
  }, [url])

  if (preview === undefined) {
    return (
      <div className={`link-preview skeleton${mine ? ' mine' : ''}`}>
        Cargando vista previa…
      </div>
    )
  }
  if (!preview) return null

  const hero =
    preview.image ||
    preview.media?.find((m) => m.type === 'image')?.url ||
    undefined
  const video = preview.media?.find((m) => m.type === 'video')?.url

  const href = (() => {
    const candidate = preview.url || url
    try {
      const u = new URL(candidate)
      if (u.protocol === 'http:' || u.protocol === 'https:') return u.toString()
    } catch {
      /* fall through */
    }
    return url
  })()

  return (
    <div
      className={`link-preview${mine ? ' mine' : ''}${preview.kind === 'twitter' ? ' twitter' : ''}`}
    >
      {video ? (
        <video
          className="link-preview-media"
          src={video}
          poster={hero}
          controls
          playsInline
          preload="metadata"
        />
      ) : hero ? (
        <a href={href} target="_blank" rel="noreferrer">
          <img
            className="link-preview-media"
            src={hero}
            alt=""
            loading="lazy"
          />
        </a>
      ) : null}
      <a
        className="link-preview-body"
        href={href}
        target="_blank"
        rel="noreferrer"
      >
        <div className="link-preview-site">
          {preview.favicon ? (
            <img
              src={preview.favicon}
              alt=""
              className="link-preview-favicon"
            />
          ) : null}
          <span>{preview.siteName || new URL(url).hostname}</span>
        </div>
        {preview.title ? (
          <p className="link-preview-title">{preview.title}</p>
        ) : null}
        {preview.description ? (
          <p className="link-preview-desc">{preview.description}</p>
        ) : null}
      </a>
    </div>
  )
}

/** Render text with clickable http(s) links. */
export function RichText({ text }: { text: string }) {
  const parts: Array<{ type: 'text' | 'url'; value: string }> = []
  const re = /https?:\/\/[^\s<>"'`]+/gi
  let last = 0
  let m: RegExpExecArray | null
  while ((m = re.exec(text))) {
    if (m.index > last) {
      parts.push({ type: 'text', value: text.slice(last, m.index) })
    }
    const raw = m[0]
    const cleaned = raw.replace(/[),.!?;:]+$/g, '')
    parts.push({ type: 'url', value: cleaned })
    if (cleaned.length < raw.length) {
      parts.push({ type: 'text', value: raw.slice(cleaned.length) })
    }
    last = m.index + raw.length
  }
  if (last < text.length) parts.push({ type: 'text', value: text.slice(last) })

  return (
    <p className="bubble-body">
      {parts.map((p, i) =>
        p.type === 'url' ? (
          <a
            key={`${i}-${p.value}`}
            href={p.value}
            target="_blank"
            rel="noreferrer"
            className="bubble-link"
          >
            {p.value}
          </a>
        ) : (
          <span key={`${i}-t`}>{p.value}</span>
        ),
      )}
    </p>
  )
}
