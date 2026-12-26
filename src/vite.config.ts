import { cloudflare } from '@cloudflare/vite-plugin'
import { bindings } from 'cf/config'
import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'

export default defineConfig(({ command, mode }) => {
  const localWorker = command === 'serve' && mode === 'worker'
  return {
    cacheDir: localWorker ? 'node_modules/.vite-worker' : undefined,
    plugins: [
      react(),
      (localWorker || command === 'build') && cloudflare({
        persistState: { path: '.wrangler/state' },
        remoteBindings: false,
        types: { generate: !localWorker },
        config(config) {
          if (!localWorker) return config
          const { LOCAL_AI_TOKEN, LOCAL_AI_ACCOUNT } = process.env
          Object.assign(config.worker.env ??= {}, LOCAL_AI_TOKEN && LOCAL_AI_ACCOUNT
            ? {
                LOCAL_AI_TOKEN: bindings.text(LOCAL_AI_TOKEN),
                LOCAL_AI_ACCOUNT: bindings.text(LOCAL_AI_ACCOUNT),
              }
            : { CHAT_DISABLED: bindings.text('true') })
          return config
        },
      }),
    ],
  }
})
