import { defineConfig, loadEnv } from 'vite'
import react from '@vitejs/plugin-react'

// https://vite.dev/config/
export default defineConfig(({ mode }) => {
  const env = loadEnv(mode, '.', '')
  const target = env.DEV_BACKEND_URL || 'http://127.0.0.1:8000'
  return {
    plugins: [react()],
    build: { manifest: true, emptyOutDir: true },
    worker: { format: 'es' },
    server: {
      proxy: {
        '/api': { target },
        '/socket.io': { target, ws: true },
        '/healthz': { target },
        '/readyz': { target },
      },
    },
  }
})
