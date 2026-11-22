import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'

export default defineConfig({
  plugins: [react()],
  server: {
    port: 5210,
    proxy: {
      // Mientras no corra `vercel dev` local, leé el chat de prod.
      '/api': {
        target: 'https://email-templates-kappa.vercel.app',
        changeOrigin: true,
        secure: true,
      },
    },
  },
})
