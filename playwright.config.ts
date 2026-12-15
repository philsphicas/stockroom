import { defineConfig } from '@playwright/test'

const path = `.wrangler/test-${crypto.randomUUID()}`
const preview = process.env.STATIC_PREVIEW === '1'
const assets = process.env.PHOTO_ASSETS ? '--assets .wrangler/photo-dist --var PHOTO_PREVIEW:true' :
  process.env.TRIAL_ASSETS ? '--assets .wrangler/trial-dist --var LAYOUT_TRIAL:true' : ''
const seed = process.env.PRIVATE_SEED ? `wrangler d1 execute stockroom --local --persist-to ${path} --file .wrangler/seed.sql && ` : ''
export default defineConfig({
  testMatch: '**/*.spec.ts',
  testIgnore: preview ? ['**/inventory.spec.ts', '**/flows.spec.ts', '**/logout.spec.ts'] : '**/preview.spec.ts',
  timeout: 60000,
  use: { baseURL: 'http://127.0.0.1:8795', browserName: 'webkit' },
  webServer: {
    command: preview ? 'wrangler dev --local --config wrangler.preview.jsonc --ip 127.0.0.1 --port 8795' :
      `wrangler d1 migrations apply stockroom --local --persist-to ${path} && ${seed}wrangler dev --local --ip 127.0.0.1 --port 8795 ${assets} --persist-to ${path} --var LOCAL_DEMO:true`,
    url: 'http://127.0.0.1:8795',
  },
})
