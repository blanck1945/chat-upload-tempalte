import {
  useEffect,
  useRef,
  useState,
  type ClipboardEvent,
  type Dispatch,
  type FormEvent,
  type KeyboardEvent,
  type SetStateAction,
} from 'react'
import { MAX_ATTACHMENTS, MAX_BODY_LEN, MAX_FILE_MB, type PendingFile } from './lib'
import { PaperclipIcon, SendIcon } from './icons'

type Props = {
  userEmail: string
  body: string
  setBody: Dispatch<SetStateAction<string>>
  pending: PendingFile[]
  removePending: (id: string) => void
  hasPendingPhotos: boolean
  canSend: boolean
  sending: boolean
  onSubmit: (e: FormEvent) => void
  addFiles: (list: FileList | File[]) => void
}

const ACCEPT_MEDIA = 'image/png,image/jpeg,.png,.jpg,.jpeg,video/mp4,.mp4'
const ACCEPT_DOCS = '.zip,application/zip,application/x-zip-compressed'

const MAX_TA_PX = 9.5 * 16

export function Composer({
  userEmail,
  body,
  setBody,
  pending,
  removePending,
  hasPendingPhotos,
  canSend,
  sending,
  onSubmit,
  addFiles,
}: Props) {
  const taRef = useRef<HTMLTextAreaElement>(null)
  const formRef = useRef<HTMLFormElement>(null)
  const mediaRef = useRef<HTMLInputElement>(null)
  const docsRef = useRef<HTMLInputElement>(null)
  const menuRef = useRef<HTMLDivElement>(null)
  const [attachOpen, setAttachOpen] = useState(false)
  const coarse =
    typeof window !== 'undefined' &&
    window.matchMedia('(pointer: coarse)').matches

  const grow = () => {
    const ta = taRef.current
    if (!ta) return
    ta.style.height = 'auto'
    ta.style.height = `${Math.min(ta.scrollHeight, MAX_TA_PX)}px`
  }

  useEffect(() => {
    grow()
  }, [body])

  useEffect(() => {
    if (!attachOpen) return
    const onDoc = (e: MouseEvent) => {
      if (!menuRef.current?.contains(e.target as Node)) setAttachOpen(false)
    }
    document.addEventListener('mousedown', onDoc)
    return () => document.removeEventListener('mousedown', onDoc)
  }, [attachOpen])

  const onPaste = (e: ClipboardEvent<HTMLTextAreaElement>) => {
    const files = e.clipboardData.files
    if (files.length) {
      addFiles(files)
      e.preventDefault()
    }
  }

  const onKeyDown = (e: KeyboardEvent<HTMLTextAreaElement>) => {
    if (
      e.key === 'Enter' &&
      !e.shiftKey &&
      !e.nativeEvent.isComposing &&
      !coarse
    ) {
      e.preventDefault()
      if (canSend && formRef.current) formRef.current.requestSubmit()
    }
  }

  const pickMedia = () => {
    setAttachOpen(false)
    mediaRef.current?.click()
  }

  const pickDocs = () => {
    setAttachOpen(false)
    docsRef.current?.click()
  }

  const onFileChange = (input: HTMLInputElement) => {
    if (input.files) addFiles(input.files)
    input.value = ''
  }

  return (
    <form ref={formRef} className="composer" onSubmit={onSubmit}>
      <p className="composer-as">
        Como <span className="composer-as-email">{userEmail}</span>
      </p>

      {pending.length > 0 ? (
        <div className="composer-tray">
          {pending.map((p) => (
            <div key={p.id} className="tray-item">
              {p.previewUrl && /\.mp4$/i.test(p.file.name) ? (
                <video
                  className="tray-thumb"
                  src={p.previewUrl}
                  muted
                  playsInline
                  preload="metadata"
                />
              ) : p.previewUrl ? (
                <img
                  className="tray-thumb"
                  src={p.previewUrl}
                  alt=""
                  width={48}
                  height={48}
                />
              ) : (
                <span className="tray-zip">{p.file.name.split('.').pop()}</span>
              )}
              <span className="tray-name">{p.file.name}</span>
              <button
                type="button"
                className="tray-remove"
                aria-label={`Quitar ${p.file.name}`}
                onClick={() => removePending(p.id)}
              >
                ×
              </button>
            </div>
          ))}
        </div>
      ) : null}

      <div className="composer-row">
        <div className="attach-wrap" ref={menuRef}>
          <button
            type="button"
            className="btn-clip"
            aria-label="Adjuntar"
            title={`png · jpg · mp4 · zip — hasta ${MAX_ATTACHMENTS} × ${MAX_FILE_MB} MB`}
            aria-expanded={attachOpen}
            aria-haspopup="menu"
            onClick={() => setAttachOpen((o) => !o)}
          >
            <PaperclipIcon />
          </button>
          {attachOpen ? (
            <div className="attach-menu" role="menu">
              <button
                type="button"
                role="menuitem"
                onClick={pickMedia}
              >
                Fotos y videos
              </button>
              <button
                type="button"
                role="menuitem"
                onClick={pickDocs}
              >
                Documentos (ZIP)
              </button>
            </div>
          ) : null}
        </div>
        <textarea
          ref={taRef}
          className="composer-input"
          rows={1}
          value={body}
          onChange={(e) => setBody(e.target.value.slice(0, MAX_BODY_LEN))}
          onInput={grow}
          onKeyDown={onKeyDown}
          onPaste={onPaste}
          maxLength={MAX_BODY_LEN}
          placeholder={
            hasPendingPhotos
              ? 'Agregá un comentario (opcional)'
              : 'Escribí un mensaje…'
          }
        />
        <button
          type="submit"
          className={`btn-send${canSend ? ' ready' : ''}${sending ? ' sending' : ''}`}
          disabled={!canSend}
          aria-label="Enviar"
          aria-busy={sending}
        >
          {sending ? <span className="send-spinner" /> : <SendIcon />}
        </button>
      </div>

      {body.length > 18_000 ? (
        <p className="composer-counter">
          {body.length.toLocaleString('es-AR')} /{' '}
          {MAX_BODY_LEN.toLocaleString('es-AR')}
        </p>
      ) : null}

      <input
        ref={mediaRef}
        type="file"
        className="sr-only"
        accept={ACCEPT_MEDIA}
        multiple
        onChange={(e) => onFileChange(e.currentTarget)}
      />
      <input
        ref={docsRef}
        type="file"
        className="sr-only"
        accept={ACCEPT_DOCS}
        multiple
        onChange={(e) => onFileChange(e.currentTarget)}
      />
    </form>
  )
}
