import {
  useEffect,
  useRef,
  type ClipboardEvent,
  type Dispatch,
  type FormEvent,
  type KeyboardEvent,
  type RefObject,
  type SetStateAction,
} from 'react'
import { MAX_BODY_LEN, type PendingFile } from './lib'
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
  fileRef: RefObject<HTMLInputElement | null>
  addFiles: (list: FileList | File[]) => void
}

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
  fileRef,
  addFiles,
}: Props) {
  const taRef = useRef<HTMLTextAreaElement>(null)
  const formRef = useRef<HTMLFormElement>(null)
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
        <button
          type="button"
          className="btn-clip"
          aria-label="Adjuntar archivo"
          onClick={() => fileRef.current?.click()}
        >
          <PaperclipIcon />
        </button>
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
        ref={fileRef}
        type="file"
        className="sr-only"
        accept=".png,.jpg,.jpeg,.mp4,.zip,image/png,image/jpeg,video/mp4,application/zip"
        multiple
        onChange={(e) => {
          if (e.target.files) addFiles(e.target.files)
        }}
      />
    </form>
  )
}
