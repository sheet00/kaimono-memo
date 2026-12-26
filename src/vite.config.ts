import { cloudflare } from '@cloudflare/vite-plugin'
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
      }),
    ],
  }
})
