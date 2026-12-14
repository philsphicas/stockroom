import { defineConfig } from '@playwright/test'

const path = `.wrangler/test-${crypto.randomUUID()}`
const assets = process.env.TRIAL_ASSETS ? '--assets .wrangler/trial-dist --var LAYOUT_TRIAL:true' : ''
export default defineConfig({
  testMatch: '**/*.spec.ts',
  timeout: 60000,
  use: { baseURL: 'http://127.0.0.1:8795', browserName: 'webkit' },
  webServer: {
    command: `wrangler d1 migrations apply stockroom --local --persist-to ${path} && wrangler dev --local --ip 127.0.0.1 --port 8795 ${assets} --persist-to ${path} --var LOCAL_DEMO:true`,
    url: 'http://127.0.0.1:8795',
  },
})
