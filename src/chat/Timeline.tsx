import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
} from 'react'
import { Bubble, type BubbleGroupFlags } from './Bubble'
import { dayLabel, displayAuthor, type ChatMessage } from './lib'
import { ArrowDownIcon } from './icons'

type Props = {
  messages: ChatMessage[]
  mineIds: Set<string>
  animateIds: Set<string>
  hasMore: boolean
  loadingOlder: boolean
  onLoadOlder: () => void
  loading: boolean
  error: string
  onRetry: () => void
  onClearAnimate: (id: string) => void
  stickToBottomRef: React.MutableRefObject<boolean>
  onImageLoaded?: () => void
}

const GROUP_GAP_MS = 5 * 60_000

type Row =
  | { kind: 'day'; label: string; key: string }
  | {
      kind: 'msg'
      message: ChatMessage
      mine: boolean
      group: BubbleGroupFlags
      key: string
    }

function buildRows(
  messages: ChatMessage[],
  mineIds: Set<string>,
): Row[] {
  const asc = [...messages].reverse()
  const rows: Row[] = []
  let prev: ChatMessage | null = null
  let prevMine = false
  let prevDay = ''

  for (let i = 0; i < asc.length; i++) {
    const m = asc[i]!
    const mine = mineIds.has(m.id)
    const day = dayLabel(m.createdAt)
    const authorKey = displayAuthor(m.author).toLowerCase()

    if (day !== prevDay) {
      rows.push({ kind: 'day', label: day, key: `day-${day}-${m.id}` })
      prev = null
      prevDay = day
    }

    const continues =
      prev !== null &&
      mine === prevMine &&
      displayAuthor(prev.author).toLowerCase() === authorKey &&
      day === dayLabel(prev.createdAt) &&
      new Date(m.createdAt).getTime() -
        new Date(prev.createdAt).getTime() <
        GROUP_GAP_MS

    const next = asc[i + 1]
    const nextContinues =
      next !== undefined &&
      mine === mineIds.has(next.id) &&
      displayAuthor(next.author).toLowerCase() === authorKey &&
      day === dayLabel(next.createdAt) &&
      new Date(next.createdAt).getTime() -
        new Date(m.createdAt).getTime() <
        GROUP_GAP_MS

    const first = !continues
    const last = !nextContinues

    rows.push({
      kind: 'msg',
      message: m,
      mine,
      group: {
        first,
        last,
        showName: first && !mine,
        showAvatar: first && !mine,
      },
      key: m.id,
    })

    prev = m
    prevMine = mine
  }

  return rows
}

export function Timeline({
  messages,
  mineIds,
  animateIds,
  hasMore,
  loadingOlder,
  onLoadOlder,
  loading,
  error,
  onRetry,
  onClearAnimate,
  stickToBottomRef,
  onImageLoaded,
}: Props) {
  const scrollRef = useRef<HTMLElement>(null)
  const sentinelRef = useRef<HTMLDivElement>(null)
  const prevHeightRef = useRef(0)
  const prevOldestIdRef = useRef<string | null>(null)
  const prevNewestIdRef = useRef<string | null>(null)
  const initialScrollDone = useRef(false)
  const [unread, setUnread] = useState(0)

  const asc = [...messages].reverse()
  const oldestId = asc[0]?.id ?? null
  const newestId = asc[asc.length - 1]?.id ?? null

  const distFromBottom = useCallback(() => {
    const el = scrollRef.current
    if (!el) return 0
    return el.scrollHeight - el.scrollTop - el.clientHeight
  }, [])

  const scrollToBottom = useCallback((smooth: boolean) => {
    const el = scrollRef.current
    if (!el) return
    const reduce = window.matchMedia('(prefers-reduced-motion: reduce)').matches
    el.scrollTo({
      top: el.scrollHeight,
      behavior: smooth && !reduce ? 'smooth' : 'auto',
    })
    setUnread(0)
    stickToBottomRef.current = true
  }, [stickToBottomRef])

  useLayoutEffect(() => {
    const el = scrollRef.current
    if (!el || loading) return

    if (!initialScrollDone.current && messages.length > 0) {
      el.scrollTop = el.scrollHeight
      initialScrollDone.current = true
      prevNewestIdRef.current = newestId
      prevOldestIdRef.current = oldestId
      return
    }

    const oldestChanged =
      oldestId !== null && oldestId !== prevOldestIdRef.current
    const newestChanged =
      newestId !== null && newestId !== prevNewestIdRef.current

    if (oldestChanged && !newestChanged && prevHeightRef.current > 0) {
      const delta = el.scrollHeight - prevHeightRef.current
      el.scrollTop += delta
      prevHeightRef.current = 0
    } else if (newestChanged) {
      const near = distFromBottom() < 120
      const newMsg = messages[0]
      const isMine = newMsg ? mineIds.has(newMsg.id) : false
      if (near || isMine) {
        const reduce = window.matchMedia(
          '(prefers-reduced-motion: reduce)',
        ).matches
        scrollToBottom(!reduce && !isMine)
      } else if (prevNewestIdRef.current) {
        // messages[] is newest-first; count how many arrived ahead of previous tip
        const prevTip = prevNewestIdRef.current
        const idx = messages.findIndex((m) => m.id === prevTip)
        const added = idx > 0 ? idx : 1
        setUnread((u) => u + added)
      }
    }

    prevNewestIdRef.current = newestId
    prevOldestIdRef.current = oldestId
  }, [
    messages,
    loading,
    newestId,
    oldestId,
    mineIds,
    distFromBottom,
    scrollToBottom,
  ])

  useEffect(() => {
    const el = scrollRef.current
    const sent = sentinelRef.current
    if (!el || !sent) return

    const obs = new IntersectionObserver(
      (entries) => {
        if (entries[0]?.isIntersecting && hasMore && !loadingOlder) {
          prevHeightRef.current = el.scrollHeight
          onLoadOlder()
        }
      },
      // All four values MUST have units (px/%) or the constructor throws.
      { root: el, rootMargin: '200px 0px 0px 0px' },
    )
    obs.observe(sent)
    return () => obs.disconnect()
  }, [hasMore, loadingOlder, onLoadOlder])

  useEffect(() => {
    const el = scrollRef.current
    if (!el) return
    const onScroll = () => {
      if (distFromBottom() < 40) {
        setUnread(0)
        stickToBottomRef.current = true
      } else {
        stickToBottomRef.current = false
      }
    }
    el.addEventListener('scroll', onScroll, { passive: true })
    return () => el.removeEventListener('scroll', onScroll)
  }, [distFromBottom, stickToBottomRef])

  const rows = buildRows(messages, mineIds)

  return (
    <div className="timeline-wrap">
      <main className="timeline" ref={scrollRef}>
        <div ref={sentinelRef} className="sentinel" aria-hidden="true" />
        {hasMore ? (
          <div className="load-older-wrap">
            {loadingOlder ? (
              <p className="load-older-hint">Buscando mensajes anteriores…</p>
            ) : (
              <button
                type="button"
                className="btn-load-older"
                onClick={() => {
                  const el = scrollRef.current
                  if (el) prevHeightRef.current = el.scrollHeight
                  onLoadOlder()
                }}
              >
                Ver anteriores
              </button>
            )}
          </div>
        ) : messages.length > 0 ? (
          <p className="timeline-top">Este es el principio del canal.</p>
        ) : null}

        {error ? (
          <div className="timeline-error">
            <p>No pudimos traer los mensajes.</p>
            <button type="button" className="btn-retry" onClick={onRetry}>
              Reintentar
            </button>
          </div>
        ) : null}

        {loading && messages.length === 0 ? (
          <p className="timeline-loading">Cargando…</p>
        ) : null}

        {!loading && !error && messages.length === 0 ? (
          <div className="empty-state">
            <h2 className="empty-title">Canal en silencio.</h2>
            <p>
              Todavía nadie dijo nada. Mandá una plantilla, una captura, un mp4
              o un zip y arrancamos.
            </p>
          </div>
        ) : null}

        <div className="bubble-stream">
          {rows.map((row) =>
            row.kind === 'day' ? (
              <div key={row.key} className="day-sep">
                <span className="day-sep-line" />
                <span className="day-sep-label">
                  <span className="day-dot" aria-hidden="true" />
                  {row.label.toUpperCase()}
                </span>
                <span className="day-sep-line" />
              </div>
            ) : (
              <Bubble
                key={row.key}
                message={row.message}
                mine={row.mine}
                enter={animateIds.has(row.message.id)}
                group={row.group}
                onEnterEnd={onClearAnimate}
                onMediaLoad={onImageLoaded}
              />
            ),
          )}
        </div>
      </main>

      {unread > 0 ? (
        <button
          type="button"
          className="jump-pill"
          onClick={() => scrollToBottom(true)}
        >
          <ArrowDownIcon />
          ↓ {unread === 1 ? '1 nuevo' : `${unread} nuevos`}
        </button>
      ) : null}
    </div>
  )
}