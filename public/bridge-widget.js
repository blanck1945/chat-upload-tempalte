;(function () {
  'use strict'

  const STORAGE_THREAD_LEGACY = 'bridge_widget_thread_id'
  // Same shape as lib/widget.ts SITE_KEY_PARSE: canal_wk_<siteId>_<secret>.
  const SITE_KEY_PARSE = /^canal_wk_([A-Za-z0-9_-]{12})_([A-Za-z0-9_-]{43})$/

  function scriptEl() {
    return (
      document.currentScript ||
      document.querySelector('script[data-site-key][src*="bridge-widget"]')
    )
  }

  function apiBase(el) {
    const custom = el && el.getAttribute('data-api-base')
    if (custom) return custom.replace(/\/$/, '')
    try {
      const src = el && el.src
      if (src) return new URL(src).origin
    } catch {
      /* ignore */
    }
    return ''
  }

  function siteKey(el) {
    return (el && el.getAttribute('data-site-key')) || ''
  }

  function uuid() {
    if (crypto.randomUUID) return crypto.randomUUID()
    return 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, (c) => {
      const r = (Math.random() * 16) | 0
      const v = c === 'x' ? r : (r & 0x3) | 0x8
      return v.toString(16)
    })
  }

  // Per-site storage key: prefer the siteId segment of canal_wk_<id>_<secret>
  // so a rotated secret doesn't orphan the visitor's thread. Fall back to a
  // hash-ish suffix of the full key if it doesn't match the expected shape.
  function storageKeyFor(key) {
    const m = SITE_KEY_PARSE.exec(key || '')
    const scope = m ? m[1] : String(key || '').slice(-24)
    return 'bridge_widget_thread:' + scope
  }

  function threadId(key) {
    const storageKey = storageKeyFor(key)
    let id = ''
    try {
      id = localStorage.getItem(storageKey) || ''
      if (!id) {
        // One-time migration from the old global (unscoped) thread id, if present.
        const legacy = localStorage.getItem(STORAGE_THREAD_LEGACY) || ''
        if (legacy) {
          id = legacy
          localStorage.setItem(storageKey, id)
          localStorage.removeItem(STORAGE_THREAD_LEGACY)
        }
      }
    } catch {
      /* ignore */
    }
    if (!id) {
      id = uuid()
      try {
        localStorage.setItem(storageKey, id)
      } catch {
        /* ignore */
      }
    }
    return id
  }

  // `data-chat-id` (set by widget.html from the URL hash) wins over
  // localStorage, and is written back so future loads without the hash
  // (e.g. a bare embed) still resolve the same anonymous thread.
  function resolveThreadId(opts) {
    if (opts.chatId) {
      try {
        localStorage.setItem(storageKeyFor(opts.key), opts.chatId)
      } catch {
        /* ignore */
      }
      return opts.chatId
    }
    return threadId(opts.key)
  }

  // Pretty /p/:slug pages keep the site key out of the URL; only #chat= matters.
  function isPrettyPublicPath() {
    return /^\/p\/[A-Za-z0-9][A-Za-z0-9-]{1,62}$/.test(location.pathname || '')
  }

  // Keeps widget.html's `#key=…&chat=…` (or `/p/…#chat=…`) in sync when minting/switching
  // so a reload or a link copied right after still resolves the same thread.
  function syncHashChat(key, chat) {
    if (!history.replaceState) return
    const next = isPrettyPublicPath()
      ? '#chat=' + chat
      : '#key=' + encodeURIComponent(key) + '&chat=' + chat
    if (location.hash !== next) {
      history.replaceState(null, '', location.pathname + location.search + next)
    }
  }

  function authHeaders(key) {
    return {
      Authorization: 'Bearer ' + key,
      'Content-Type': 'application/json',
    }
  }

  function injectStyles() {
    if (document.getElementById('bridge-widget-styles')) return
    const s = document.createElement('style')
    s.id = 'bridge-widget-styles'
    s.textContent = `
#bridge-widget-root{
  --bw-bg:#12131a;
  --bw-panel:#1a1b23;
  --bw-ink:#e8e8ec;
  --bw-line:#333;
  --bw-accent:#4a6cf7;
  --bw-visitor:#2d4a7a;
  --bw-agent:#2a2b36;
  --bw-input-bg:#0e0f14;
  --bw-err-bg:#3a1515;
  --bw-err:#f88;
  --bw-cta:#8ab4ff;
  --bw-btn-ink:#fff;
  font-family:system-ui,-apple-system,sans-serif;
  font-size:14px;
  line-height:1.4;
  color:var(--bw-ink);
  box-sizing:border-box
}
#bridge-widget-root[data-theme="light"]{
  --bw-bg:#c5cfd4;
  --bw-panel:#d9e0e4;
  --bw-ink:#14181c;
  --bw-line:#c3ccd2;
  --bw-accent:#d6ff3f;
  --bw-visitor:#14181c;
  --bw-agent:#eef2f4;
  --bw-input-bg:#f3f6f8;
  --bw-err-bg:#f5e0e0;
  --bw-err:#8a2b2b;
  --bw-cta:#2a3138;
  --bw-btn-ink:#14181c
}
#bridge-widget-root *{box-sizing:border-box}
.bw-panel{display:flex;flex-direction:column;height:100%;min-height:320px;background:var(--bw-panel);border:1px solid var(--bw-line);border-radius:12px;overflow:hidden;color:var(--bw-ink)}
.bw-head{padding:10px 12px;background:var(--bw-bg);border-bottom:1px solid var(--bw-line);display:flex;align-items:center;justify-content:space-between;gap:8px}
.bw-head strong{font-size:13px}
.bw-head-actions{display:flex;align-items:center;gap:8px;margin-left:auto}
.bw-close{display:inline-flex;align-items:center;justify-content:center;width:28px;height:28px;padding:0;border:none;border-radius:8px;background:transparent;color:inherit;cursor:pointer;font-size:18px;line-height:1;opacity:.75}
.bw-close:hover{opacity:1;background:var(--bw-agent)}
.bw-cta{font-size:12px;color:var(--bw-cta);text-decoration:none;white-space:nowrap}
.bw-cta:hover{text-decoration:underline}
.bw-action{font-size:12px;padding:4px 8px;border:1px solid var(--bw-line);border-radius:6px;background:transparent;color:inherit;cursor:pointer;white-space:nowrap}
.bw-action:hover{background:var(--bw-agent)}
.bw-hint{margin:0;padding:6px 12px;font-size:11px;opacity:.65;border-bottom:1px solid var(--bw-line)}
.bw-msgs{flex:1;overflow-y:auto;padding:10px;display:flex;flex-direction:column;gap:8px}
.bw-msg{max-width:88%;padding:8px 10px;border-radius:10px;word-break:break-word}
.bw-msg--visitor{align-self:flex-end;background:var(--bw-visitor);color:var(--bw-panel)}
#bridge-widget-root[data-theme="light"] .bw-msg--visitor{color:var(--bw-accent)}
.bw-msg--agent{align-self:flex-start;background:var(--bw-agent)}
.bw-author{font-size:11px;opacity:.75;margin-bottom:2px}
.bw-foot{display:flex;gap:8px;padding:10px;border-top:1px solid var(--bw-line);background:var(--bw-bg)}
.bw-foot input{flex:1;padding:8px 10px;border:1px solid var(--bw-line);border-radius:8px;background:var(--bw-input-bg);color:inherit}
.bw-foot button{padding:8px 14px;border:none;border-radius:8px;background:var(--bw-accent);color:var(--bw-btn-ink);cursor:pointer;font-weight:600}
.bw-foot button:disabled{opacity:.5;cursor:not-allowed}
.bw-err{padding:8px 12px;font-size:12px;color:var(--bw-err);background:var(--bw-err-bg)}
.bw-launcher-host{position:fixed;bottom:16px;right:16px;z-index:99999;display:flex;flex-direction:column;align-items:flex-end;gap:12px;width:auto;height:auto;pointer-events:none}
.bw-launcher-host .bw-launcher{pointer-events:auto;position:relative;z-index:2}
.bw-scrim{
  position:fixed;inset:0;z-index:99998;
  background:rgba(20,24,28,.32);
  opacity:0;pointer-events:none;border:0;padding:0;margin:0;cursor:pointer
}
.bw-scrim.bw-open{pointer-events:auto}
.bw-launcher-host .bw-panel{
  position:absolute;right:0;bottom:calc(100% + 12px);z-index:2;
  width:min(360px,calc(100vw - 32px));height:420px;min-height:0;
  box-shadow:0 18px 50px rgba(20,24,28,.22);
  transform-origin:bottom right;
  opacity:0;transform:translateY(56px) scale(0.88);
  pointer-events:none;visibility:hidden
}
.bw-launcher-host .bw-panel.bw-open{
  opacity:1;transform:translateY(0) scale(1);
  pointer-events:auto;visibility:visible
}
.bw-launcher{
  --bw-accent:#4a6cf7;
  --bw-btn-ink:#fff;
  --bw-ink:#e8e8ec;
  display:inline-flex;align-items:center;justify-content:center;gap:8px;
  min-width:56px;min-height:56px;padding:0 18px;
  border:none;border-radius:999px;cursor:pointer;
  background:var(--bw-accent);color:var(--bw-btn-ink);
  font:600 14px/1 system-ui,-apple-system,sans-serif;
  box-shadow:0 8px 24px rgba(0,0,0,.2);
  transition:transform 120ms ease
}
.bw-launcher:hover{filter:brightness(1.05)}
.bw-launcher:active{transform:scale(0.96)}
.bw-launcher:focus-visible{outline:2px solid var(--bw-accent);outline-offset:3px}
.bw-launcher[data-theme="light"]{
  --bw-accent:#d6ff3f;
  --bw-btn-ink:#14181c;
  --bw-ink:#14181c;
  color:var(--bw-btn-ink)
}
.bw-launcher-icon{display:inline-flex;width:22px;height:22px}
.bw-launcher-icon svg{width:100%;height:100%;fill:currentColor}
.bw-launcher-label{white-space:nowrap}
.bw-launcher[aria-expanded="true"] .bw-launcher-label{display:none}
.bw-launcher[aria-expanded="true"]{padding:0;width:56px}
@media (prefers-reduced-motion:reduce){
  .bw-launcher{transition:none}
}
`
    document.head.appendChild(s)
  }

  function svgIcon(pathD) {
    const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg')
    svg.setAttribute('viewBox', '0 0 24 24')
    svg.setAttribute('aria-hidden', 'true')
    const path = document.createElementNS('http://www.w3.org/2000/svg', 'path')
    path.setAttribute('d', pathD)
    svg.appendChild(path)
    return svg
  }

  function chatIcon() {
    return svgIcon(
      'M4 4h16a2 2 0 0 1 2 2v9a2 2 0 0 1-2 2H9l-5 4v-4H4a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2zm2 4v2h12V8H6zm0 4v2h8v-2H6z',
    )
  }

  function closeIcon() {
    return svgIcon(
      'M18.3 5.7a1 1 0 0 0-1.4 0L12 10.6 7.1 5.7a1 1 0 0 0-1.4 1.4l4.9 4.9-4.9 4.9a1 1 0 1 0 1.4 1.4l4.9-4.9 4.9 4.9a1 1 0 0 0 1.4-1.4L13.4 12l4.9-4.9a1 1 0 0 0 0-1.4z',
    )
  }

  function replaceChildren(el, node) {
    while (el.firstChild) el.removeChild(el.firstChild)
    el.appendChild(node)
  }

  function mount(target, opts) {
    injectStyles()
    const root = document.createElement('div')
    root.id = 'bridge-widget-root'
    root.className = 'bw-panel'
    if (opts.theme) root.setAttribute('data-theme', opts.theme)
    if (opts.launcher) {
      root.setAttribute('aria-hidden', 'true')
      try {
        root.inert = true
      } catch {
        /* ignore */
      }
    }

    const header = document.createElement('div')
    header.className = 'bw-head'
    const title = document.createElement('strong')
    title.textContent = 'Cargando…'
    header.appendChild(title)

    const headActions = document.createElement('div')
    headActions.className = 'bw-head-actions'

    const newBtn = document.createElement('button')
    newBtn.type = 'button'
    newBtn.className = 'bw-action'
    newBtn.textContent = 'Nuevo'
    newBtn.title = 'Empezar un chat nuevo (se pierde el actual sin cuenta Bridge)'
    headActions.appendChild(newBtn)

    const linkBtn = document.createElement('button')
    linkBtn.type = 'button'
    linkBtn.className = 'bw-action'
    linkBtn.textContent = 'Link'
    linkBtn.title = 'Copiar el link de este chat'
    headActions.appendChild(linkBtn)

    let cta = null
    if (!opts.hideCta) {
      cta = document.createElement('a')
      cta.className = 'bw-cta'
      cta.target = '_blank'
      cta.rel = 'noopener noreferrer'
      cta.hidden = true
      headActions.appendChild(cta)
    }

    let closeBtn = null
    if (opts.launcher) {
      closeBtn = document.createElement('button')
      closeBtn.type = 'button'
      closeBtn.className = 'bw-close'
      closeBtn.setAttribute('aria-label', 'Cerrar chat')
      closeBtn.textContent = '\u00d7'
      headActions.appendChild(closeBtn)
    }

    header.appendChild(headActions)

    const hint = document.createElement('p')
    hint.className = 'bw-hint'

    const errBox = document.createElement('div')
    errBox.className = 'bw-err'
    errBox.hidden = true

    const msgs = document.createElement('div')
    msgs.className = 'bw-msgs'

    const foot = document.createElement('div')
    foot.className = 'bw-foot'
    const input = document.createElement('input')
    input.type = 'text'
    input.placeholder = 'Escribí tu mensaje…'
    input.autocomplete = 'off'
    const send = document.createElement('button')
    send.type = 'button'
    send.textContent = 'Enviar'
    foot.appendChild(input)
    foot.appendChild(send)

    root.appendChild(header)
    root.appendChild(hint)
    root.appendChild(errBox)
    root.appendChild(msgs)
    root.appendChild(foot)
    target.appendChild(root)

    let launcher = null
    let scrim = null
    let open = !opts.launcher
    let motionAnims = []
    let motionGen = 0

    const MOTION_MS = 420
    const MOTION_EASE = 'cubic-bezier(0.22, 1, 0.36, 1)'
    const PANEL_FROM = { opacity: 0, transform: 'translateY(56px) scale(0.88)' }
    const PANEL_TO = { opacity: 1, transform: 'translateY(0) scale(1)' }

    function prefersReducedMotion() {
      return (
        typeof matchMedia === 'function' &&
        matchMedia('(prefers-reduced-motion: reduce)').matches
      )
    }

    function cancelMotion() {
      for (const a of motionAnims) {
        try {
          a.cancel()
        } catch {
          /* ignore */
        }
      }
      motionAnims = []
    }

    function runMotion(el, keyframes, onDone) {
      if (!el || typeof el.animate !== 'function' || prefersReducedMotion()) {
        if (onDone) onDone()
        return null
      }
      const anim = el.animate(keyframes, {
        duration: MOTION_MS,
        easing: MOTION_EASE,
        fill: 'forwards',
      })
      motionAnims.push(anim)
      // Only fire onDone when the animation finishes naturally — not on cancel().
      anim.finished
        .then(() => {
          if (onDone) onDone()
        })
        .catch(() => {
          /* cancelled or aborted */
        })
      return anim
    }

    function setPanelClosedExtras() {
      root.style.visibility = 'hidden'
      try {
        root.inert = true
      } catch {
        /* ignore */
      }
    }

    function syncLauncherChrome() {
      if (!launcher) return
      launcher.setAttribute('aria-expanded', open ? 'true' : 'false')
      const icon = launcher.querySelector('.bw-launcher-icon')
      if (icon) replaceChildren(icon, open ? closeIcon() : chatIcon())
      launcher.setAttribute(
        'aria-label',
        open ? 'Cerrar chat' : 'Abrir chat',
      )
    }

    function setOpen(next) {
      if (opts.launcher && open === next) return
      open = next
      if (!opts.launcher) {
        syncLauncherChrome()
        return
      }

      cancelMotion()
      const gen = ++motionGen
      root.setAttribute('aria-hidden', open ? 'false' : 'true')
      syncLauncherChrome()

      if (open) {
        try {
          root.inert = false
        } catch {
          /* ignore */
        }
        root.style.visibility = 'visible'
        root.classList.add('bw-open')
        if (scrim) {
          scrim.classList.add('bw-open')
          scrim.hidden = false
        }
        // End-state styles first so fill:forwards lands cleanly; WAAPI still plays from→to.
        root.style.opacity = '0'
        root.style.transform = PANEL_FROM.transform
        runMotion(root, [PANEL_FROM, PANEL_TO], () => {
          if (gen !== motionGen || !open) return
          root.style.opacity = ''
          root.style.transform = ''
          try {
            input.focus()
          } catch {
            /* ignore */
          }
        })
        if (scrim) {
          scrim.style.opacity = '0'
          runMotion(scrim, [{ opacity: 0 }, { opacity: 1 }], () => {
            if (gen !== motionGen || !open) return
            scrim.style.opacity = ''
          })
        }
      } else {
        root.classList.add('bw-open') // keep visible while closing anim runs
        const finishClose = () => {
          if (gen !== motionGen || open) return
          root.classList.remove('bw-open')
          root.style.opacity = ''
          root.style.transform = ''
          setPanelClosedExtras()
          if (scrim) {
            scrim.classList.remove('bw-open')
            scrim.hidden = true
            scrim.style.opacity = ''
          }
        }
        if (prefersReducedMotion()) {
          finishClose()
          return
        }
        runMotion(root, [PANEL_TO, PANEL_FROM], finishClose)
        if (scrim) runMotion(scrim, [{ opacity: 1 }, { opacity: 0 }])
      }
    }

    if (opts.launcher) {
      target.classList.add('bw-launcher-host')
      scrim = document.createElement('button')
      scrim.type = 'button'
      scrim.className = 'bw-scrim'
      scrim.setAttribute('aria-label', 'Cerrar chat')
      scrim.hidden = true
      // Scrim covers the page; keep it on body so fixed inset works outside the FAB host.
      document.body.appendChild(scrim)

      launcher = document.createElement('button')
      launcher.type = 'button'
      launcher.className = 'bw-launcher'
      if (opts.theme) launcher.setAttribute('data-theme', opts.theme)
      launcher.setAttribute('aria-expanded', 'false')
      launcher.setAttribute('aria-controls', 'bridge-widget-root')
      launcher.setAttribute('aria-label', 'Abrir chat')
      const icon = document.createElement('span')
      icon.className = 'bw-launcher-icon'
      replaceChildren(icon, chatIcon())
      const label = document.createElement('span')
      label.className = 'bw-launcher-label'
      label.textContent = 'Preguntá'
      launcher.appendChild(icon)
      launcher.appendChild(label)
      target.appendChild(launcher)

      launcher.addEventListener('click', () => setOpen(!open))
      scrim.addEventListener('click', () => setOpen(false))
      if (closeBtn) {
        closeBtn.addEventListener('click', () => setOpen(false))
      }
      document.addEventListener('keydown', (ev) => {
        if (ev.key === 'Escape' && open) {
          setOpen(false)
        }
      })
    }

    let tid = resolveThreadId(opts)
    let pollTimer = null
    let sending = false
    let claimed = false

    function updateHint() {
      hint.textContent = claimed
        ? 'Vinculado con tu cuenta Bridge — no necesitás guardar el link.'
        : 'Sin cuenta Bridge, guardá el link. Si lo perdés, empezás de cero.'
    }
    updateHint()

    function chatLinkUrl() {
      // On /p/:slug keep the shareable link key-free; the landing HTML embeds
      // the site key. widget.html still needs #key=…&chat=….
      if (opts.syncHash && isPrettyPublicPath()) {
        return (
          location.origin + location.pathname + '#chat=' + encodeURIComponent(tid)
        )
      }
      const params =
        'key=' + encodeURIComponent(opts.key) + '&chat=' + encodeURIComponent(tid)
      if (opts.syncHash) {
        return location.origin + location.pathname + '#' + params
      }
      return opts.base + '/widget.html#' + params
    }

    async function copyLink() {
      const url = chatLinkUrl()
      try {
        await navigator.clipboard.writeText(url)
      } catch {
        window.prompt('Copiá este link para no perder tu chat:', url)
        return
      }
      const prev = linkBtn.textContent
      linkBtn.textContent = 'Copiado ✓'
      setTimeout(() => {
        linkBtn.textContent = prev
      }, 1400)
    }

    // The server only stores the claim (site_id/thread_id/user_id) — it
    // never sees the site *secret*, so it can't hand back an openable link
    // later. Bridge's own UI ("Mis chats guardados") reads this shared
    // localStorage map (same origin) to offer an "Abrir" button for claims
    // made from this same browser.
    function rememberClaimedLink() {
      try {
        const m = SITE_KEY_PARSE.exec(opts.key || '')
        if (!m) return
        const mapKey = 'bridge_claimed_links'
        const raw = localStorage.getItem(mapKey)
        const map = raw ? JSON.parse(raw) : {}
        map[m[1] + ':' + tid] = chatLinkUrl()
        localStorage.setItem(mapKey, JSON.stringify(map))
      } catch {
        /* ignore */
      }
    }

    async function attemptClaim() {
      // Claim needs the Bridge session cookie on the *same* origin as the
      // API — only meaningful when running on widget.html itself (the
      // visitor may be logged into Bridge in that same tab/browser).
      if (!opts.syncHash) return
      try {
        const res = await fetch(opts.base + '/api/v1?path=widget/claim', {
          method: 'POST',
          credentials: 'include',
          headers: authHeaders(opts.key),
          body: JSON.stringify({ threadId: tid }),
        })
        if (!res.ok) return
        const data = await res.json().catch(() => ({}))
        if (data && data.ok) {
          claimed = true
          updateHint()
          rememberClaimedLink()
        }
      } catch {
        /* sin sesión Bridge o sin red: el chat sigue anónimo */
      }
    }

    function newChat() {
      if (sending) return
      tid = uuid()
      try {
        localStorage.setItem(storageKeyFor(opts.key), tid)
      } catch {
        /* ignore */
      }
      if (opts.syncHash) syncHashChat(opts.key, tid)
      claimed = false
      updateHint()
      showErr('')
      renderMessages([])
      void poll()
      void attemptClaim()
    }

    newBtn.addEventListener('click', () => newChat())
    linkBtn.addEventListener('click', () => void copyLink())

    function showErr(msg) {
      if (!msg) {
        errBox.hidden = true
        errBox.textContent = ''
        return
      }
      errBox.hidden = false
      errBox.textContent = msg
    }

    function safeHttpUrl(raw) {
      try {
        const u = new URL(String(raw || ''))
        if (u.protocol !== 'http:' && u.protocol !== 'https:') return null
        return u.href
      } catch {
        return null
      }
    }

    function setCta(href, label) {
      if (!cta || opts.hideCta) return
      if (!href) {
        cta.hidden = true
        cta.removeAttribute('href')
        if (cta.parentNode) cta.parentNode.removeChild(cta)
        return
      }
      cta.href = href
      cta.textContent = label || 'Abrir en Bridge'
      cta.hidden = false
      if (!cta.parentNode) headActions.insertBefore(cta, closeBtn || null)
    }

    function renderMessages(list) {
      while (msgs.firstChild) msgs.removeChild(msgs.firstChild)
      for (const m of list) {
        const bubble = document.createElement('div')
        bubble.className =
          'bw-msg ' +
          (m.authorType === 'visitor' ? 'bw-msg--visitor' : 'bw-msg--agent')
        if (m.authorType === 'agent') {
          const au = document.createElement('div')
          au.className = 'bw-author'
          au.textContent = m.author
          bubble.appendChild(au)
        }
        bubble.appendChild(document.createTextNode(m.body))
        msgs.appendChild(bubble)
      }
      msgs.scrollTop = msgs.scrollHeight
    }

    async function fetchMe() {
      const res = await fetch(opts.base + '/api/v1?path=widget/me', {
        headers: authHeaders(opts.key),
      })
      const data = await res.json().catch(() => ({}))
      if (!res.ok || !data.ok) {
        throw new Error(data.error || 'No se pudo cargar el widget')
      }
      title.textContent = data.agentName || data.siteName || 'Chat'
      if (opts.hideCta) {
        setCta(null)
        return
      }
      const raw = typeof data.ctaUrl === 'string' ? data.ctaUrl.trim() : ''
      const href = raw ? safeHttpUrl(raw) : null
      setCta(href, data.ctaLabel)
    }

    async function poll() {
      try {
        const url =
          opts.base +
          '/api/v1?path=widget/messages&thread=' +
          encodeURIComponent(tid) +
          '&limit=40'
        const res = await fetch(url, { headers: authHeaders(opts.key) })
        const data = await res.json().catch(() => ({}))
        if (res.ok && data.ok && Array.isArray(data.messages)) {
          renderMessages(data.messages)
          showErr('')
        }
      } catch {
        /* ignore poll errors */
      }
    }

    async function sendMsg() {
      const body = input.value.trim()
      if (!body || sending) return
      sending = true
      send.disabled = true
      showErr('')
      try {
        const res = await fetch(opts.base + '/api/v1?path=widget/messages', {
          method: 'POST',
          headers: authHeaders(opts.key),
          body: JSON.stringify({ threadId: tid, body }),
        })
        const data = await res.json().catch(() => ({}))
        if (!res.ok || !data.ok) {
          throw new Error(data.error || 'No se pudo enviar')
        }
        input.value = ''
        await poll()
        setTimeout(poll, 1500)
        setTimeout(poll, 4000)
      } catch (e) {
        showErr(e instanceof Error ? e.message : String(e))
      } finally {
        sending = false
        send.disabled = false
      }
    }

    send.addEventListener('click', () => void sendMsg())
    input.addEventListener('keydown', (ev) => {
      if (ev.key === 'Enter' && !ev.shiftKey) {
        ev.preventDefault()
        void sendMsg()
      }
    })

    void (async () => {
      try {
        await fetchMe()
        await poll()
        pollTimer = setInterval(poll, 5000)
        void attemptClaim()
      } catch (e) {
        showErr(e instanceof Error ? e.message : String(e))
      }
    })()

    return function destroy() {
      cancelMotion()
      if (pollTimer) clearInterval(pollTimer)
      root.remove()
      if (launcher) launcher.remove()
      if (scrim) scrim.remove()
    }
  }

  const el = scriptEl()
  const key = siteKey(el)
  const base = apiBase(el)
  if (!key || !base) {
    console.warn('[bridge-widget] falta data-site-key o src válido')
    return
  }

  const theme = ((el && el.getAttribute('data-theme')) || '').trim().toLowerCase()
  const hideCta = el && el.getAttribute('data-hide-cta') === '1'
  const wantLauncher = el && el.getAttribute('data-launcher') === '1'
  const chatId = (el && el.getAttribute('data-chat-id')) || ''
  // "Running inside widget.html" — keeps `#chat=` in sync and lets Link copy
  // the current page's URL instead of a separate standalone link.
  const syncHash =
    Boolean(el && el.getAttribute('data-sync-hash') === '1') ||
    (el && el.getAttribute('data-target')) === 'bridge-widget-frame'

  const targetId = (el && el.getAttribute('data-target')) || ''
  let target = targetId ? document.getElementById(targetId) : null
  let floating = false
  if (!target) {
    target = document.createElement('div')
    target.id = 'bridge-widget-mount'
    document.body.appendChild(target)
    floating = true
  }

  // Launcher: explicit data-launcher=1, or floating mount (no sized embed target).
  const launcher = wantLauncher || (floating && !targetId)

  if (launcher) {
    target.classList.add('bw-launcher-host')
    // Clear any host page sizing that would reserve a closed empty panel.
    target.style.width = 'auto'
    target.style.height = 'auto'
  } else if (floating) {
    target.style.cssText =
      'position:fixed;bottom:16px;right:16px;width:min(360px,calc(100vw - 32px));height:420px;z-index:99999'
  }

  mount(target, { key, base, theme, hideCta, launcher, chatId, syncHash })
})()
