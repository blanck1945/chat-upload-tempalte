import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type DragEvent,
  type FormEvent,
} from 'react'
import type { AuthUser } from './App'
import { AgentsPanel } from './chat/AgentsPanel'
import { ChatHeader } from './chat/ChatHeader'
import { ClaimedThreadsPanel } from './chat/ClaimedThreadsPanel'
import { Composer } from './chat/Composer'
import { PerfPanel } from './chat/PerfPanel'
import { parseServerTiming, startTimer, type PerfMeta } from './chat/perf'
import { RoomSwitcher } from './chat/RoomSwitcher'
import { Timeline } from './chat/Timeline'
import { VisitorThreads } from './chat/VisitorThreads'
import {
  agentIdFromRoom,
  agentRoomId,
  ALLOWED_EXT,
  DEFAULT_ROOM_ID,
  loadMine,
  MAX_ATTACHMENTS,
  MAX_FILE_BYTES,
  MAX_FILE_MB,
  PAGE_SIZE,
  saveMine,
  uploadViaPresign,
  type ChatAttachment,
  type ChatMessage,
  type ChatRoomOption,
  type PendingFile,
} from './chat/lib'

type Props = {
  user: AuthUser
  onLogout: () => void
  onUserChange: (user: AuthUser) => void
  onOpenIntegrations?: () => void
  onOpenBenchmarks?: () => void
}

export function ChatPage({
  user,
  onLogout,
  onUserChange,
  onOpenIntegrations,
  onOpenBenchmarks,
}: Props) {
  const userEmail = user.email
  const [messages, setMessages] = useState<ChatMessage[]>([])
  const [hasMore, setHasMore] = useState(false)
  const [mineIds, setMineIds] = useState(() => loadMine())
  const [animateIds, setAnimateIds] = useState<Set<string>>(() => new Set())
  const [body, setBody] = useState('')
  const [pending, setPending] = useState<PendingFile[]>([])
  const [loading, setLoading] = useState(true)
  const [loadingOlder, setLoadingOlder] = useState(false)
  const [sending, setSending] = useState(false)
  const [toast, setToast] = useState('')
  const [error, setError] = useState('')
  const [live, setLive] = useState(false)
  const [dragging, setDragging] = useState(false)
  const [tabHidden, setTabHidden] = useState(
    () => document.visibilityState === 'hidden',
  )
  const [agentsOpen, setAgentsOpen] = useState(false)
  const [perfOpen, setPerfOpen] = useState(false)
  const [claimedOpen, setClaimedOpen] = useState(false)
  const [roomId, setRoomId] = useState<string>(DEFAULT_ROOM_ID)
  const [agentRooms, setAgentRooms] = useState<ChatRoomOption[]>([])
  const [roomView, setRoomView] = useState<'room' | 'visitors'>('room')

  const newestAtRef = useRef<string>('')
  const knownRef = useRef<Set<string>>(new Set())
  const firstLoadMarked = useRef(false)
  const stickToBottomRef = useRef(true)
  const dragDepthRef = useRef(0)
  const shellRef = useRef<HTMLDivElement>(null)
  const roomSwitchEndRef = useRef<((extra?: PerfMeta) => number) | null>(null)
  const markKnown = useCallback((ids: string[]) => {
    for (const id of ids) knownRef.current.add(id)
  }, [])

  const trackNewMessages = useCallback((incoming: ChatMessage[]) => {
    const fresh: string[] = []
    for (const m of incoming) {
      if (!knownRef.current.has(m.id)) {
        knownRef.current.add(m.id)
        fresh.push(m.id)
      }
    }
    if (fresh.length) {
      setAnimateIds((prev) => {
        const next = new Set(prev)
        for (const id of fresh) next.add(id)
        return next
      })
    }
  }, [])

  const mergeMessages = useCallback(
    (incoming: ChatMessage[], fromNetwork = true) => {
      if (!incoming.length) return
      if (fromNetwork) trackNewMessages(incoming)
      setMessages((prev) => {
        const seen = new Set(prev.map((m) => m.id))
        const fresh = incoming.filter((m) => !seen.has(m.id))
        if (!fresh.length) return prev
        const next = [...fresh, ...prev]
        next.sort(
          (a, b) =>
            new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime(),
        )
        const top = next[0]?.createdAt
        if (top && top > (newestAtRef.current || '')) {
          newestAtRef.current = top
        }
        return next
      })
    },
    [trackNewMessages],
  )

  const loadAgentRooms = useCallback(async () => {
    try {
      const res = await fetch('/api/agents', { credentials: 'include' })
      const data = (await res.json()) as {
        ok?: boolean
        agents?: Array<{ id: string; name: string }>
      }
      if (res.ok && data.ok && data.agents) {
        setAgentRooms(
          data.agents.map((a) => ({
            id: agentRoomId(a.id),
            label: `@${a.name}`,
          })),
        )
      }
    } catch {
      /* El selector de chats se queda con "General" solamente. */
    }
  }, [])

  useEffect(() => {
    void loadAgentRooms()
  }, [loadAgentRooms])

  // Desde Integraciones → "Abrir chat"
  useEffect(() => {
    if (!agentRooms.length) return
    let pending: string | null = null
    try {
      pending = sessionStorage.getItem('bridge:pendingRoomAgentId')
      if (pending) sessionStorage.removeItem('bridge:pendingRoomAgentId')
    } catch {
      pending = null
    }
    if (!pending) return
    const target = agentRoomId(pending)
    if (agentRooms.some((r) => r.id === target)) {
      knownRef.current = new Set()
      firstLoadMarked.current = false
      newestAtRef.current = ''
      stickToBottomRef.current = true
      setAnimateIds(new Set())
      setMessages([])
      setHasMore(false)
      setRoomId(target)
    }
  }, [agentRooms])

  const roomOptions: ChatRoomOption[] = [
    { id: DEFAULT_ROOM_ID, label: 'General' },
    ...agentRooms,
  ]
  const roomLabel =
    roomOptions.find((r) => r.id === roomId)?.label ?? roomId

  const switchRoom = useCallback(
    (nextRoom: string) => {
      if (nextRoom === roomId) return
      roomSwitchEndRef.current = startTimer('chat.roomSwitch', {
        from: roomId,
        to: nextRoom,
      })
      knownRef.current = new Set()
      firstLoadMarked.current = false
      newestAtRef.current = ''
      stickToBottomRef.current = true
      setAnimateIds(new Set())
      setMessages([])
      setHasMore(false)
      setError('')
      setToast('')
      setRoomId(nextRoom)
      setRoomView('room')
    },
    [roomId],
  )

  const activeAgentId = agentIdFromRoom(roomId)

  const loadLatest = useCallback(async (silent = false) => {
    if (!silent) setLoading(true)
    const endLoad = startTimer('chat.load', { room: roomId, silent })
    try {
      const res = await fetch(
        `/api/chat?limit=${PAGE_SIZE}&room=${encodeURIComponent(roomId)}`,
        { credentials: 'include' },
      )
      const serverTiming = parseServerTiming(res.headers.get('Server-Timing'))
      const data = (await res.json()) as {
        ok?: boolean
        messages?: ChatMessage[]
        hasMore?: boolean
        error?: string
      }
      if (!res.ok || !data.ok) {
        throw new Error(data.error || 'No se pudieron cargar los mensajes')
      }
      const list = data.messages ?? []
      if (!firstLoadMarked.current) {
        markKnown(list.map((m) => m.id))
        firstLoadMarked.current = true
      } else if (!silent) {
        markKnown(list.map((m) => m.id))
      }
      setMessages(list)
      setHasMore(Boolean(data.hasMore))
      if (list[0]?.createdAt) newestAtRef.current = list[0].createdAt
      setError('')
      endLoad({
        ok: true,
        count: list.length,
        ...(serverTiming.db != null ? { serverDb: serverTiming.db } : {}),
      })
      if (roomSwitchEndRef.current) {
        roomSwitchEndRef.current({ ok: true, count: list.length })
        roomSwitchEndRef.current = null
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err))
      endLoad({ ok: false })
      if (roomSwitchEndRef.current) {
        roomSwitchEndRef.current({ ok: false })
        roomSwitchEndRef.current = null
      }
    } finally {
      if (!silent) setLoading(false)
    }
  }, [markKnown, roomId])

  const loadOlder = useCallback(async () => {
    const oldest = messages[messages.length - 1]
    if (!oldest || loadingOlder || !hasMore) return

    setLoadingOlder(true)
    const endLoad = startTimer('chat.loadOlder', { room: roomId })
    try {
      const qs = new URLSearchParams({
        limit: String(PAGE_SIZE),
        before: oldest.createdAt,
        room: roomId,
      })
      const res = await fetch(`/api/chat?${qs}`, { credentials: 'include' })
      const serverTiming = parseServerTiming(res.headers.get('Server-Timing'))
      const data = (await res.json()) as {
        ok?: boolean
        messages?: ChatMessage[]
        hasMore?: boolean
        error?: string
      }
      if (!res.ok || !data.ok) {
        throw new Error(data.error || 'No se pudieron cargar mensajes anteriores')
      }
      const incoming = data.messages ?? []
      markKnown(incoming.map((m) => m.id))
      setMessages((prev) => {
        const seen = new Set(prev.map((m) => m.id))
        return [...prev, ...incoming.filter((m) => !seen.has(m.id))]
      })
      setHasMore(Boolean(data.hasMore))
      setError('')
      endLoad({
        ok: true,
        count: incoming.length,
        ...(serverTiming.db != null ? { serverDb: serverTiming.db } : {}),
      })
    } catch (err) {
      setToast(err instanceof Error ? err.message : String(err))
      endLoad({ ok: false })
    } finally {
      setLoadingOlder(false)
    }
  }, [hasMore, loadingOlder, messages, markKnown, roomId])

  useEffect(() => {
    void loadLatest()
    const onVisible = () => {
      setTabHidden(document.visibilityState === 'hidden')
      if (document.visibilityState === 'visible') void loadLatest(true)
    }
    document.addEventListener('visibilitychange', onVisible)
    return () => document.removeEventListener('visibilitychange', onVisible)
  }, [loadLatest])

  useEffect(() => {
    let closed = false
    let es: EventSource | null = null
    let retryTimer: ReturnType<typeof setTimeout> | undefined

    const connect = () => {
      if (closed) return
      const after =
        newestAtRef.current || new Date(Date.now() - 60_000).toISOString()
      const endConnect = startTimer('sse.connect', { room: roomId })
      let connectSettled = false
      const settleConnect = (ok: boolean) => {
        if (connectSettled) return
        connectSettled = true
        endConnect({ ok })
      }
      es = new EventSource(
        `/api/chat-stream?after=${encodeURIComponent(after)}&room=${encodeURIComponent(roomId)}`,
      )
      es.addEventListener('ready', () => {
        setLive(true)
        settleConnect(true)
      })
      es.addEventListener('messages', (ev) => {
        try {
          const data = JSON.parse((ev as MessageEvent).data) as {
            messages?: ChatMessage[]
          }
          mergeMessages(data.messages ?? [], true)
        } catch {
          /* ignore */
        }
      })
      es.addEventListener('bye', () => {
        setLive(false)
        settleConnect(false)
        es?.close()
        retryTimer = setTimeout(connect, 400)
      })
      es.onerror = () => {
        setLive(false)
        settleConnect(false)
        es?.close()
        retryTimer = setTimeout(connect, 1500)
      }
    }

    connect()
    return () => {
      closed = true
      setLive(false)
      if (retryTimer) clearTimeout(retryTimer)
      es?.close()
    }
  }, [mergeMessages, roomId])

  useEffect(() => {
    if (!toast) return
    const t = window.setTimeout(() => setToast(''), 2800)
    return () => window.clearTimeout(t)
  }, [toast])

  useEffect(() => {
    return () => {
      for (const p of pending) {
        if (p.previewUrl) URL.revokeObjectURL(p.previewUrl)
      }
    }
  }, [pending])

  const addFiles = useCallback((list: FileList | File[]) => {
    const files = Array.from(list)
    if (!files.length) return
    const next: PendingFile[] = []
    for (const file of files) {
      if (!ALLOWED_EXT.test(file.name)) {
        setToast(`Tipo no permitido: ${file.name} (solo png, jpg, mp4, zip)`)
        continue
      }
      if (file.size > MAX_FILE_BYTES) {
        setToast(`${file.name} supera ${MAX_FILE_MB} MB`)
        continue
      }
      next.push({
        id: `${file.name}-${file.size}-${file.lastModified}-${Math.random()}`,
        file,
        previewUrl: /\.(png|jpe?g|mp4)$/i.test(file.name)
          ? URL.createObjectURL(file)
          : undefined,
      })
    }
    setPending((prev) => [...prev, ...next].slice(0, MAX_ATTACHMENTS))
  }, [])

  const removePending = (id: string) => {
    setPending((prev) => {
      const item = prev.find((p) => p.id === id)
      if (item?.previewUrl) URL.revokeObjectURL(item.previewUrl)
      return prev.filter((p) => p.id !== id)
    })
  }

  const hasPendingPhotos = pending.some((p) =>
    /\.(png|jpe?g)$/i.test(p.file.name),
  )

  const onSubmit = async (e: FormEvent) => {
    e.preventDefault()
    const mensaje = body.trim()
    if (sending) return
    if (!mensaje && pending.length === 0) return

    const filesToUpload = [...pending]
    const tempId = `local:${crypto.randomUUID()}`
    const tempMessage: ChatMessage = {
      id: tempId,
      author: userEmail,
      authorType: 'human',
      body: mensaje,
      attachments: filesToUpload.map((p) => ({
        url: p.previewUrl || '',
        name: p.file.name,
        contentType: p.file.type || 'application/octet-stream',
        bytes: p.file.size,
      })),
      createdAt: new Date().toISOString(),
      roomId,
    }

    // Optimistic: el mensaje aparece de inmediato; se reemplaza (o se
    // descarta con toast) cuando responde el server.
    setBody('')
    setPending([])
    setSending(true)
    setMineIds((s) => new Set(s).add(tempId))
    stickToBottomRef.current = true
    mergeMessages([tempMessage], true)

    const endSend = startTimer('chat.send', {
      room: roomId,
      attachments: filesToUpload.length,
      bodyLen: mensaje.length,
    })

    const dropTemp = () => {
      setMessages((prev) => prev.filter((m) => m.id !== tempId))
      setMineIds((s) => {
        if (!s.has(tempId)) return s
        const next = new Set(s)
        next.delete(tempId)
        return next
      })
    }

    try {
      const attachments: ChatAttachment[] = await Promise.all(
        filesToUpload.map((item) => uploadViaPresign(item.file)),
      )

      const res = await fetch('/api/chat', {
        method: 'POST',
        credentials: 'include',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          // Prod antiguo aún lee author; la API nueva lo pisa con session email.
          author: userEmail,
          body: mensaje,
          attachments,
          room: roomId,
        }),
      })
      const serverTiming = parseServerTiming(res.headers.get('Server-Timing'))
      const data = (await res.json()) as {
        ok?: boolean
        message?: ChatMessage
        error?: string
      }
      if (!res.ok || !data.ok || !data.message) {
        throw new Error(data.error || 'No se pudo enviar')
      }
      for (const p of filesToUpload) {
        if (p.previewUrl) URL.revokeObjectURL(p.previewUrl)
      }
      dropTemp()
      setMineIds((s) => saveMine(s, data.message!.id))
      mergeMessages([data.message!], true)
      setError('')
      stickToBottomRef.current = true
      endSend({
        ok: true,
        ...(serverTiming.db != null ? { serverDb: serverTiming.db } : {}),
      })
      window.setTimeout(() => {
        const ta = shellRef.current?.querySelector<HTMLTextAreaElement>(
          '.composer-input',
        )
        ta?.focus()
      }, 0)
    } catch (err) {
      dropTemp()
      // Devolvemos el texto/adjuntos para que no se pierdan con el error.
      setBody(mensaje)
      setPending(filesToUpload)
      setToast(err instanceof Error ? err.message : String(err))
      endSend({ ok: false })
    } finally {
      setSending(false)
    }
  }

  const canSend =
    (body.trim().length > 0 || pending.length > 0) && !sending

  const onDragEnter = (e: DragEvent) => {
    if (!e.dataTransfer.types.includes('Files')) return
    e.preventDefault()
    dragDepthRef.current += 1
    setDragging(true)
  }

  const onDragOver = (e: DragEvent) => {
    if (!e.dataTransfer.types.includes('Files')) return
    e.preventDefault()
  }

  const onDragLeave = (e: DragEvent) => {
    if (!e.dataTransfer.types.includes('Files')) return
    dragDepthRef.current -= 1
    if (dragDepthRef.current <= 0) {
      dragDepthRef.current = 0
      setDragging(false)
    }
  }

  const onDrop = (e: DragEvent) => {
    e.preventDefault()
    dragDepthRef.current = 0
    setDragging(false)
    if (e.dataTransfer.files.length) addFiles(e.dataTransfer.files)
  }

  const onImageLoaded = useCallback(() => {
    if (!stickToBottomRef.current) return
    const el = shellRef.current?.querySelector<HTMLElement>('.timeline')
    if (el) el.scrollTop = el.scrollHeight
  }, [])

  const clearAnimate = useCallback((id: string) => {
    setAnimateIds((prev) => {
      if (!prev.has(id)) return prev
      const next = new Set(prev)
      next.delete(id)
      return next
    })
  }, [])

  return (
    <div
      ref={shellRef}
      className="shell"
      data-hidden={tabHidden ? '1' : '0'}
      onDragEnter={onDragEnter}
      onDragOver={onDragOver}
      onDragLeave={onDragLeave}
      onDrop={onDrop}
    >
      <ChatHeader
        live={live}
        userEmail={userEmail}
        username={user.username}
        roomLabel={roomLabel}
        onLogout={onLogout}
        onOpenAgents={() => setAgentsOpen(true)}
        onOpenIntegrations={onOpenIntegrations}
        onOpenBenchmarks={onOpenBenchmarks}
        onOpenPerf={() => setPerfOpen(true)}
        onOpenClaimed={() => setClaimedOpen(true)}
        onUsernameSaved={(username) => onUserChange({ ...user, username })}
      />
      <RoomSwitcher
        rooms={roomOptions}
        activeRoomId={roomId}
        onSelect={switchRoom}
      />
      {activeAgentId ? (
        <nav className="vt-tabs" aria-label="Vista del agente">
          <button
            type="button"
            className={`room-chip${roomView === 'room' ? ' active' : ''}`}
            aria-current={roomView === 'room' ? 'true' : undefined}
            onClick={() => setRoomView('room')}
          >
            Este agente
          </button>
          <button
            type="button"
            className={`room-chip${roomView === 'visitors' ? ' active' : ''}`}
            aria-current={roomView === 'visitors' ? 'true' : undefined}
            onClick={() => setRoomView('visitors')}
          >
            Visitantes
          </button>
        </nav>
      ) : null}
      <AgentsPanel
        open={agentsOpen}
        onClose={() => {
          setAgentsOpen(false)
          void loadAgentRooms()
        }}
      />
      <PerfPanel open={perfOpen} onClose={() => setPerfOpen(false)} />
      <ClaimedThreadsPanel
        open={claimedOpen}
        onClose={() => setClaimedOpen(false)}
      />
      {activeAgentId && roomView === 'visitors' ? (
        <div className="vt-panel">
          <VisitorThreads agentId={activeAgentId} />
        </div>
      ) : (
        <>
          <Timeline
            messages={messages}
            mineIds={mineIds}
            animateIds={animateIds}
            hasMore={hasMore}
            loadingOlder={loadingOlder}
            onLoadOlder={() => void loadOlder()}
            loading={loading}
            error={error}
            onRetry={() => void loadLatest()}
            onClearAnimate={clearAnimate}
            stickToBottomRef={stickToBottomRef}
            onImageLoaded={onImageLoaded}
          />
          <Composer
            userEmail={userEmail}
            body={body}
            setBody={setBody}
            pending={pending}
            removePending={removePending}
            hasPendingPhotos={hasPendingPhotos}
            canSend={canSend}
            sending={sending}
            onSubmit={onSubmit}
            addFiles={addFiles}
          />
        </>
      )}

      {dragging ? (
        <div className="drop-overlay" aria-hidden="true">
          <p className="drop-title">Soltá para adjuntar</p>
          <p className="drop-meta">png · jpg · mp4 · zip</p>
        </div>
      ) : null}

      {toast ? <div className="toast" role="status">{toast}</div> : null}
    </div>
  )
}