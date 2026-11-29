import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'
import { readFileSync } from 'node:fs'

const pkg = JSON.parse(
  readFileSync(new URL('./package.json', import.meta.url), 'utf-8'),
) as { version: string }

export default defineConfig({
  plugins: [react()],
  define: {
    __APP_VERSION__: JSON.stringify(pkg.version),
  },
  server: {
    port: 5210,
    proxy: {
      // Mientras no corra `vercel dev` local, leé el chat de prod.
      '/api': {
        target: 'https://chat-upload-tempalte.vercel.app',
        changeOrigin: true,
        secure: true,
        configure(proxy) {
          // Prod Set-Cookie includes Secure; strip so http://localhost can store it.
          proxy.on('proxyRes', (proxyRes) => {
            const raw = proxyRes.headers['set-cookie']
            if (!raw) return
            const list = Array.isArray(raw) ? raw : [raw]
            proxyRes.headers['set-cookie'] = list.map((c) =>
              c
                .replace(/;\s*Secure/gi, '')
                .replace(/;\s*Domain=[^;]*/gi, ''),
            )
          })
        },
      },
    },
  },
})
