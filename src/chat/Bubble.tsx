import { useState } from 'react'
import {
  displayAuthor,
  downloadAttachment,
  formatBytes,
  formatTime,
  formatWhen,
  hueFor,
  initials,
  isImage,
  isVideo,
  type ChatAttachment,
  type ChatMessage,
} from './lib'
import { CopyIcon, DownloadIcon, FileZipIcon } from './icons'
import { extractUrls, LinkPreview, RichText } from './LinkPreview'

function messageCopyText(m: ChatMessage): string {
  const parts: string[] = []
  const body = m.body.trim()
  if (body) parts.push(body)
  for (const a of m.attachments ?? []) {
    if (a.url) parts.push(a.url)
  }
  return parts.join('\n')
}

export type BubbleGroupFlags = {
  first: boolean
  last: boolean
  showName: boolean
  showAvatar: boolean
}

type Props = {
  message: ChatMessage
  mine: boolean
  enter: boolean
  group: BubbleGroupFlags
  onEnterEnd?: (id: string) => void
  onMediaLoad?: () => void
}

function AttachmentBlock({
  a,
  bubbleMine,
  onMediaLoad,
}: {
  a: ChatAttachment
  bubbleMine: boolean
  onMediaLoad?: () => void
}) {
  const img = isImage(a.contentType, a.name)
  const vid = isVideo(a.contentType, a.name)
  if (img) {
    return (
      <div className="media-cell">
        <a
          className="media-open"
          href={a.url}
          target="_blank"
          rel="noreferrer"
        >
          <img
            src={a.url}
            alt={a.name}
            loading="lazy"
            decoding="async"
            onLoad={onMediaLoad}
          />
        </a>
        <button
          type="button"
          className="attach-dl media-dl"
          title={`Descargar ${a.name}`}
          aria-label={`Descargar ${a.name}`}
          onClick={() => void downloadAttachment(a)}
        >
          <DownloadIcon />
        </button>
      </div>
    )
  }
  if (vid) {
    return (
      <div className="media-cell video-cell">
        <video
          className="media-video"
          src={a.url}
          controls
          playsInline
          preload="metadata"
          onLoadedMetadata={onMediaLoad}
        >
          <a href={a.url} target="_blank" rel="noreferrer">
            {a.name}
          </a>
        </video>
        <button
          type="button"
          className="attach-dl media-dl"
          title={`Descargar ${a.name}`}
          aria-label={`Descargar ${a.name}`}
          onClick={() => void downloadAttachment(a)}
        >
          <DownloadIcon />
        </button>
      </div>
    )
  }
  return (
    <div className={`file-card${bubbleMine ? ' mine' : ''}`}>
      <FileZipIcon />
      <div className="file-card-meta">
        <span className="file-card-name">{a.name}</span>
        {a.bytes ? (
          <span className="file-card-size">{formatBytes(a.bytes)}</span>
        ) : null}
      </div>
      <button
        type="button"
        className="attach-dl"
        title={`Descargar ${a.name}`}
        aria-label={`Descargar ${a.name}`}
        onClick={() => void downloadAttachment(a)}
      >
        <DownloadIcon />
      </button>
    </div>
  )
}

export function Bubble({
  message: m,
  mine,
  enter,
  group,
  onEnterEnd,
  onMediaLoad,
}: Props) {
  const [copied, setCopied] = useState(false)
  const isAgent = m.authorType === 'agent'
  const name = isAgent ? m.author.trim() || 'Agente' : displayAuthor(m.author)
  const hue = hueFor(name)
  const atts = m.attachments ?? []
  const images = atts.filter((a) => isImage(a.contentType, a.name))
  const videos = atts.filter((a) => isVideo(a.contentType, a.name))
  const files = atts.filter(
    (a) => !isImage(a.contentType, a.name) && !isVideo(a.contentType, a.name),
  )
  const copyPayload = messageCopyText(m)

  const onCopy = async () => {
    if (!copyPayload) return
    try {
      await navigator.clipboard.writeText(copyPayload)
      setCopied(true)
      window.setTimeout(() => setCopied(false), 1600)
    } catch {
      /* sin permiso de clipboard */
    }
  }

  const classes = [
    'bubble',
    mine ? 'mine' : 'theirs',
    group.first ? 'first' : '',
    group.last ? 'last' : '',
    enter ? 'bubble--enter' : '',
  ]
    .filter(Boolean)
    .join(' ')

  return (
    <div
      className={classes}
      data-mine={mine ? '1' : '0'}
      onAnimationEnd={() => {
        if (enter) onEnterEnd?.(m.id)
      }}
    >
      {!mine && group.showAvatar ? (
        <div
          className="bubble-avatar"
          style={{ background: hue }}
          aria-hidden="true"
        >
          {initials(name)}
        </div>
      ) : !mine ? (
        <div className="bubble-avatar spacer" aria-hidden="true" />
      ) : null}

      <div className="bubble-inner">
        {!mine && group.showName ? (
          <span className="bubble-name" style={{ color: hue }}>
            {name}
            {isAgent ? (
              <span className="bubble-agent-chip">agente</span>
            ) : null}
          </span>
        ) : null}

        {m.body ? <RichText text={m.body} /> : null}
        {m.body
          ? extractUrls(m.body).map((u) => (
              <LinkPreview key={u} url={u} mine={mine} />
            ))
          : null}

        {images.length > 0 ? (
          <div
            className={`media-grid${images.length === 1 ? ' single' : ''}`}
          >
            {images.map((a) => (
              <AttachmentBlock
                key={`${m.id}-${a.url}`}
                a={a}
                bubbleMine={mine}
                onMediaLoad={onMediaLoad}
              />
            ))}
          </div>
        ) : null}

        {videos.length > 0 ? (
          <div className="media-grid single">
            {videos.map((a) => (
              <AttachmentBlock
                key={`${m.id}-${a.url}`}
                a={a}
                bubbleMine={mine}
                onMediaLoad={onMediaLoad}
              />
            ))}
          </div>
        ) : null}

        {files.map((a) => (
          <AttachmentBlock
            key={`${m.id}-${a.url}`}
            a={a}
            bubbleMine={mine}
            onMediaLoad={onMediaLoad}
          />
        ))}

        <div className="bubble-meta">
          {copyPayload ? (
            <button
              type="button"
              className={`bubble-copy${copied ? ' on' : ''}`}
              title={copied ? 'Copiado' : 'Copiar mensaje / links'}
              aria-label={copied ? 'Copiado' : 'Copiar mensaje'}
              onClick={() => void onCopy()}
            >
              {copied ? 'Listo' : <CopyIcon />}
            </button>
          ) : null}
          <time
            className="bubble-time"
            dateTime={m.createdAt}
            title={formatWhen(m.createdAt)}
          >
            {formatTime(m.createdAt)}
          </time>
        </div>
      </div>
    </div>
  )
}