;(function () {
  'use strict'

  const STORAGE_THREAD = 'bridge_widget_thread_id'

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

  function threadId() {
    let id = ''
    try {
      id = localStorage.getItem(STORAGE_THREAD) || ''
    } catch {
      /* ignore */
    }
    if (!id) {
      id = uuid()
      try {
        localStorage.setItem(STORAGE_THREAD, id)
      } catch {
        /* ignore */
      }
    }
    return id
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
#bridge-widget-root{font-family:system-ui,-apple-system,sans-serif;font-size:14px;line-height:1.4;color:#e8e8ec;box-sizing:border-box}
#bridge-widget-root *{box-sizing:border-box}
.bw-panel{display:flex;flex-direction:column;height:100%;min-height:320px;background:#1a1b23;border:1px solid #333;border-radius:12px;overflow:hidden}
.bw-head{padding:10px 12px;background:#12131a;border-bottom:1px solid #333;display:flex;align-items:center;justify-content:space-between;gap:8px}
.bw-head strong{font-size:13px}
.bw-cta{font-size:12px;color:#8ab4ff;text-decoration:none;white-space:nowrap}
.bw-cta:hover{text-decoration:underline}
.bw-msgs{flex:1;overflow-y:auto;padding:10px;display:flex;flex-direction:column;gap:8px}
.bw-msg{max-width:88%;padding:8px 10px;border-radius:10px;word-break:break-word}
.bw-msg--visitor{align-self:flex-end;background:#2d4a7a}
.bw-msg--agent{align-self:flex-start;background:#2a2b36}
.bw-author{font-size:11px;opacity:.75;margin-bottom:2px}
.bw-foot{display:flex;gap:8px;padding:10px;border-top:1px solid #333;background:#12131a}
.bw-foot input{flex:1;padding:8px 10px;border:1px solid #444;border-radius:8px;background:#0e0f14;color:inherit}
.bw-foot button{padding:8px 14px;border:none;border-radius:8px;background:#4a6cf7;color:#fff;cursor:pointer}
.bw-foot button:disabled{opacity:.5;cursor:not-allowed}
.bw-err{padding:8px 12px;font-size:12px;color:#f88;background:#3a1515}
`
    document.head.appendChild(s)
  }

  function mount(target, opts) {
    injectStyles()
    const root = document.createElement('div')
    root.id = 'bridge-widget-root'
    root.className = 'bw-panel'

    const header = document.createElement('div')
    header.className = 'bw-head'
    const title = document.createElement('strong')
    title.textContent = 'Cargando…'
    const cta = document.createElement('a')
    cta.className = 'bw-cta'
    cta.target = '_blank'
    cta.rel = 'noopener noreferrer'
    header.appendChild(title)
    header.appendChild(cta)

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
    root.appendChild(errBox)
    root.appendChild(msgs)
    root.appendChild(foot)
    target.appendChild(root)

    const tid = threadId()
    let pollTimer = null
    let sending = false

    function showErr(msg) {
      if (!msg) {
        errBox.hidden = true
        errBox.textContent = ''
        return
      }
      errBox.hidden = false
      errBox.textContent = msg
    }

    function safeHttpUrl(raw, fallback) {
      try {
        const u = new URL(String(raw || ''), fallback || opts.base)
        if (u.protocol !== 'http:' && u.protocol !== 'https:') return null
        return u.href
      } catch {
        return null
      }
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
      const href = safeHttpUrl(data.ctaUrl, opts.base) || opts.base
      cta.href = href
      cta.textContent = data.ctaLabel || 'Abrir en Bridge'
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
      } catch (e) {
        showErr(e instanceof Error ? e.message : String(e))
      }
    })()

    return function destroy() {
      if (pollTimer) clearInterval(pollTimer)
      root.remove()
    }
  }

  const el = scriptEl()
  const key = siteKey(el)
  const base = apiBase(el)
  if (!key || !base) {
    console.warn('[bridge-widget] falta data-site-key o src válido')
    return
  }

  const targetId = (el && el.getAttribute('data-target')) || ''
  let target = targetId ? document.getElementById(targetId) : null
  if (!target) {
    target = document.createElement('div')
    target.id = 'bridge-widget-mount'
    target.style.cssText =
      'position:fixed;bottom:16px;right:16px;width:min(360px,calc(100vw - 32px));height:420px;z-index:99999'
    document.body.appendChild(target)
  }

  mount(target, { key, base })
})()