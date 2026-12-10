import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'
import tailwindcss from '@tailwindcss/vite'
import { fileURLToPath } from 'node:url'

const shared = fileURLToPath(new URL('../shared', import.meta.url))

export default defineConfig({
  plugins: [react(), tailwindcss()],
  resolve: { alias: { '@shared': shared } },
  server: {
    port: 5173,
    fs: { allow: ['..'] },
    // Optional dev-only proxy so a local API that cannot see a country header can be exercised.
    proxy: process.env.GAPLINE_DEV_COUNTRY
      ? { '/api': { target: process.env.GAPLINE_DEV_API ?? 'http://localhost:8787', changeOrigin: true, headers: { 'x-country': process.env.GAPLINE_DEV_COUNTRY } } }
      : undefined,
  },
})
