import { defineConfig, externalizeDepsPlugin } from 'electron-vite'
import react from '@vitejs/plugin-react'
import tailwindcss from '@tailwindcss/vite'
import { resolve } from 'node:path'
import { loadClientConfig } from './scripts/client-config.mjs'

export default defineConfig(({ mode }) => {
  const { apiUrl, updateUrl } = loadClientConfig(mode, __dirname)
  const define = {
    'process.env.EXPO_PUBLIC_YTENSUB_API_URL': JSON.stringify(apiUrl),
    'process.env.YTENSUB_UPDATE_URL': JSON.stringify(updateUrl)
  }
  return {
    main: {
      define,
      plugins: [externalizeDepsPlugin()]
    },
    preload: {
      plugins: [externalizeDepsPlugin()],
      build: {
        rollupOptions: {
          input: {
            index: resolve(__dirname, 'src/preload/index.ts'),
            'webview-preload': resolve(__dirname, 'src/preload/webview-preload.ts')
          }
        }
      }
    },
    renderer: {
      define,
      resolve: {
        alias: { '@renderer': resolve(__dirname, 'src/renderer/src') }
      },
      plugins: [react(), tailwindcss(), {
        name: 'client-api-csp',
        transformIndexHtml(html, ctx) {
          let out = html.replace('__YTENSUB_API_ORIGIN__', new URL(apiUrl).origin)
          if (!ctx.server) {
            // 生产构建收紧 CSP：'unsafe-inline' 脚本与任意 ws: 只是开发期 HMR 需要
            const hardened = out
              .replace("script-src 'self' 'unsafe-inline'", "script-src 'self'")
              .replace(" ws: ", ' ')
            if (hardened === out || /script-src[^;]*'unsafe-inline'|connect-src[^;]*\sws:/.test(hardened)) {
              throw new Error('client-api-csp: index.html CSP changed; update the production hardening rules')
            }
            out = hardened
          }
          return out
        }
      }]
    }
  }
})
