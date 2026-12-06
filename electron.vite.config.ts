import { resolve } from 'node:path'
import { defineConfig } from 'electron-vite'
import react from '@vitejs/plugin-react'
import tailwindcss from '@tailwindcss/vite'
import type { Plugin } from 'vite'

const alias = { '@shared': resolve('shared') }

/**
 * Injects a strict Content-Security-Policy into the renderer HTML for production builds only.
 * In development Vite needs inline scripts and a websocket for HMR, so no policy is injected there.
 */
const productionCsp: Plugin = {
  name: 'visionary-production-csp',
  apply: 'build',
  transformIndexHtml(html) {
    const policy = [
      "default-src 'none'",
      "script-src 'self'",
      "style-src 'self' 'unsafe-inline'",
      "img-src 'self' data:",
      "font-src 'self'",
      "connect-src 'self'",
      "base-uri 'none'",
      "form-action 'none'"
    ].join('; ')
    return html.replace(
      '<!--csp-->',
      `<meta http-equiv="Content-Security-Policy" content="${policy}" />`
    )
  }
}

export default defineConfig({
  main: {
    resolve: { alias },
    build: {
      rollupOptions: { input: { index: resolve('electron/main/index.ts') } }
    }
  },
  preload: {
    resolve: { alias },
    build: {
      rollupOptions: { input: { index: resolve('electron/preload/index.ts') } }
    }
  },
  renderer: {
    root: resolve('src'),
    resolve: { alias: { ...alias, '@': resolve('src') } },
    plugins: [react(), tailwindcss(), productionCsp],
    build: {
      rollupOptions: { input: { index: resolve('src/index.html') } }
    }
  }
})
