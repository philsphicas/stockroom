import { accessSync, mkdirSync, writeFileSync } from 'node:fs'
import { z } from 'zod'

const env = z.object({
  WORKERS_CI: z.literal('1'),
  WORKERS_CI_BRANCH: z.literal('main'),
  STOCKROOM_WORKER: z.string().regex(/^[a-z0-9-]+$/),
  STOCKROOM_DATABASE_ID: z.string().uuid(),
}).parse(process.env)
for (const path of ['worker.ts', 'dist/index.html', 'dist/sw.js']) accessSync(path)

// Domains are managed separately. Never provision storage or run migrations from a build.
mkdirSync('.wrangler', { recursive: true })
writeFileSync('.wrangler/builds.json', JSON.stringify({
  name: env.STOCKROOM_WORKER,
  main: '../worker.ts',
  compatibility_date: '2025-06-01',
  workers_dev: true,
  preview_urls: false,
  assets: { directory: '../dist', run_worker_first: ['/api/*'] },
  d1_databases: [{ binding: 'DB', database_id: env.STOCKROOM_DATABASE_ID }],
}), { mode: 0o600 })
