import { writeFileSync } from 'node:fs'
import { z } from 'zod'

const { WORKERS_CI, WORKERS_CI_BRANCH, STOCKROOM_PREVIEW_BRANCH, STOCKROOM_PREVIEW_DB, STOCKROOM_DATABASE_ID } = process.env
if (WORKERS_CI !== '1' || !WORKERS_CI_BRANCH || WORKERS_CI_BRANCH === 'main' ||
    WORKERS_CI_BRANCH !== STOCKROOM_PREVIEW_BRANCH || STOCKROOM_DATABASE_ID ||
    !z.string().uuid().safeParse(STOCKROOM_PREVIEW_DB).success)
  throw new Error('Expected an isolated database and a branch-specific preview trigger.')

writeFileSync('.wrangler/private-preview.json', JSON.stringify({
  main: '../preview-worker.ts',
  compatibility_date: '2025-06-01',
  workers_dev: true,
  preview_urls: true,
  assets: { directory: './private-dist', run_worker_first: ['/api/*'] },
  previews: { d1_databases: [{ binding: 'PREVIEW_DB', database_id: STOCKROOM_PREVIEW_DB }] },
}), { mode: 0o600 })
