import { readFile } from 'node:fs/promises'
import { Miniflare } from 'miniflare'
import config from '../cloudflare.config.ts'

const mf = new Miniflare({
  cf: false,
  resourcePersistencePath: '.wrangler/state/v3',
  workers: [{
    config: {
      name: 'local-db',
      compatibilityDate: config.worker.compatibilityDate,
      env: { DB: config.worker.env.DB },
      manifest: {
        mainModule: 'db.js',
        modules: { 'db.js': { type: 'esm', contents: 'export default {}' } },
      },
    },
  }],
})

try {
  const db = await mf.getD1Database('DB')
  for (const file of process.argv.slice(2)) {
    await db.prepare(await readFile(file, 'utf8')).run()
  }
} finally {
  await mf.dispose()
}
