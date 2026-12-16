import path from 'node:path'
import tailwindcss from '@tailwindcss/vite'
import react from '@vitejs/plugin-react'
import type { ProxyOptions } from 'vite'
import { defineConfig } from 'vite'

const rootDir = import.meta.dirname
const API_TARGET = process.env.VITE_API_PROXY ?? 'http://127.0.0.1:3001'

function apiProxy(): ProxyOptions {
  const token = process.env.QUEUE_API_TOKEN?.trim()
  return {
    target: API_TARGET,
    changeOrigin: true,
    configure(proxy) {
      if (!token) {return}
      proxy.on('proxyReq', (proxyReq) => {
        proxyReq.setHeader('Authorization', `Bearer ${token}`)
      })
    },
  }
}

export default defineConfig({
  plugins: [react(), tailwindcss()],
  resolve: {
    alias: {
      '@': path.resolve(rootDir, './src'),
    },
  },
  server: {
    host: true,
    port: 5173,
    proxy: {
      '/api': apiProxy(),
    },
  },
  preview: {
    host: true,
    port: 5173,
    proxy: {
      '/api': apiProxy(),
    },
  },
})
