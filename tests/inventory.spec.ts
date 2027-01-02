import { expect, test } from '@playwright/test'
import { readFile } from 'node:fs/promises'
import { createServer } from 'node:http'
import { once } from 'node:events'
import { unzipSync } from 'fflate'
import { empty } from '../src/model'

test.beforeEach(async ({ page }) => {
  await page.addInitScript(() => {
    const transaction = IDBDatabase.prototype.transaction
    let first = true
    IDBDatabase.prototype.transaction = function (...args) {
      const close = sessionStorage.getItem('close-db')
      if (this.name.startsWith('stockroom') && (first || close)) {
        first = false
        if (close !== 'always') sessionStorage.removeItem('close-db')
        this.close()
      }
      const tx = transaction.apply(this, args)
      if (tx.mode === 'readwrite' && tx.objectStoreNames.contains('queue') && sessionStorage.getItem('fail-after-write')) {
        sessionStorage.removeItem('fail-after-write')
        tx.addEventListener('complete', () => sessionStorage.setItem('close-db', 'always'))
      }
      return tx
    }
  })
})

test('a 426 upgrades open tabs after edits are durable, without a reload loop', async ({ page, context }) => {
  const device = { id: crypto.randomUUID(), name: 'Test', role: 'member' }
  const snapshot = { device, state: empty(), revision: 1 }
  snapshot.state.extras.push({ id: crypto.randomUUID(), name: 'Tea' })
  const entry = (await readFile('dist/index.html', 'utf8')).match(/assets\/index-[\w-]+\.js/)![0]
  let upgrade = false
  let compatible = false
  let writes = 0
  const server = createServer(async (req, res) => {
    const path = req.url === '/' ? 'index.html' : req.url!.slice(1)
    res.setHeader('Cache-Control', 'no-store')
    if (path === 'api/state' || path === 'api/actions') {
      res.setHeader('Content-Type', 'application/json')
      if (upgrade && !compatible) {
        res.writeHead(426).end(JSON.stringify({ error: 'Update available' }))
      } else {
        if (path === 'api/actions') writes++
        res.end(JSON.stringify(snapshot))
      }
      return
    }
    if (!/^(?:assets\/)?[\w.-]+$/.test(path)) return void res.writeHead(404).end()
    try {
      const file = await readFile('dist/' + (path === 'assets/next.js' ? entry : path))
      const type = path.endsWith('.js') ? 'text/javascript' : path.endsWith('.css') ? 'text/css' :
        path.endsWith('.html') ? 'text/html' : 'application/octet-stream'
      res.setHeader('Content-Type', type)
      // Simulate the new bundle hash in both the HTML and the real worker's precache.
      res.end(upgrade && ['sw.js', 'index.html'].includes(path) ? file.toString().replace(entry, 'assets/next.js') : file)
    } catch { res.writeHead(404).end() }
  })
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  try {
    const address = server.address()
    if (!address || typeof address === 'string') throw new Error('Missing test server')
    await page.goto(`http://127.0.0.1:${address.port}`)
    await expect(page.locator('.sync-detail')).toContainText('Saved offline')
    const other = await context.newPage()
    await other.goto(page.url())
    await expect(other.locator('.sync-detail')).toContainText('Saved offline')
    await page.getByLabel('Shopping', { exact: true }).click()
    await page.getByText('Add one-off').click()
    await page.getByLabel('What to buy').fill('Ginger')
    await page.evaluate(() => new Promise<void>(resolve => {
      void navigator.locks.request('stockroom-cart', () => new Promise<void>(release => {
        window.addEventListener('release-cart', () => release(), { once: true })
        resolve()
      }))
    }))
    await other.getByLabel('Shopping', { exact: true }).click()
    await other.getByText('Add to cart').click()
    upgrade = true
    await other.evaluate(() => window.dispatchEvent(new Event('online')))
    await expect.poll(() => page.evaluate(async () => (await (await fetch('/')).text()).includes('assets/next.js'))).toBe(true)
    await expect(other.locator('script[src="/assets/next.js"]')).toHaveCount(0)
    await page.evaluate(() => window.dispatchEvent(new Event('release-cart')))
    await expect(other.locator('script[src="/assets/next.js"]')).toHaveCount(1)
    await expect(other.getByText('Cart (1)')).toBeVisible()
    await expect(other.locator('[role="alert"]').first()).toContainText('Update available')
    await expect(page.getByLabel('What to buy')).toHaveValue('Ginger')
    await page.getByText('Add to list').click()
    await expect(page.locator('script[src="/assets/next.js"]')).toHaveCount(1)
    await expect(page.getByText('Ginger')).toBeVisible()
    expect(writes).toBe(0)
    compatible = true
    await page.evaluate(() => window.dispatchEvent(new Event('online')))
    await expect.poll(() => writes).toBe(1)
    await expect(page.locator('.sync-detail')).toContainText('0 pending')
  } finally {
    server.close()
    server.closeAllConnections()
  }
})

test('reconnecting after a catalog reset discards the old queue and cart without signing out', async ({ page, context }) => {
  const device = { id: crypto.randomUUID(), name: 'Test', role: 'member', admin: true }
  const catalogId = crypto.randomUUID()
  await page.addInitScript(({ device, state, catalogId }) => {
    const original = window.fetch
    window.fetch = async (url, init) => {
      if (url === '/api/state') {
        const reset = sessionStorage.getItem('reset')
        return Response.json({ device, revision: reset ? 9 : 8, state: reset ? { ...state, catalogId } : state })
      }
      if (url === '/api/actions') {
        sessionStorage.setItem('unexpected-write', 'yes')
        return Response.json({ error: 'Unexpected write' }, { status: 409 })
      }
      return original(url, init)
    }
  }, { device, state: empty(), catalogId })
  await page.goto('/')
  await expect(page.locator('.sync-detail')).toContainText('Saved offline')
  await context.setOffline(true)
  await page.getByLabel('Shopping', { exact: true }).click()
  await page.getByText('Add one-off').click()
  await page.getByLabel('What to buy').fill('Old errand')
  await page.getByText('Add to list').click()
  await page.getByText('Add to cart').click()
  await expect(page.getByText('Cart (1)')).toBeVisible()
  await page.evaluate(() => sessionStorage.setItem('reset', 'yes'))
  await context.setOffline(false)
  await expect(page.getByText(/Pending changes from the old catalog/)).toBeVisible()
  await expect(page.getByText('Cart (0)')).toBeVisible()
  await expect(page.getByText('Old errand')).toHaveCount(0)
  await page.reload()
  await expect(page.locator('.sync-detail')).toContainText('0 pending')
  expect(await page.evaluate(() => sessionStorage.getItem('unexpected-write'))).toBeNull()
})

test('fresh signed-out browser can sign in after a closing connection on startup and 401 cleanup', async ({ page }) => {
  const errors: string[] = []
  page.on('pageerror', error => errors.push(error.message))
  await page.setViewportSize({ width: 390, height: 844 })
  await page.route('**/api/state', async route => {
    const response = await route.fetch()
    expect(response.status()).toBe(401)
    await page.evaluate(() => sessionStorage.setItem('close-db', 'yes'))
    await route.fulfill({ response, json: { bootstrap: false, email: true, error: 'Enrollment required.' } })
  })
  await page.goto('/')
  const primary = page.getByRole('button', { name: 'Admin sign-in' })
  await expect(primary).toBeVisible()
  await expect(page.getByLabel("Device setup QR code")).toBeVisible()
  await expect.poll(() => page.evaluate(() => sessionStorage.getItem('close-db'))).toBeNull()
  await expect(page.getByRole('alert')).toHaveCount(0)
  expect(errors).toEqual([])
})

test.describe('Cloudflare Access handoff', () => {
  test.use({ serviceWorkers: 'block' })
  test('starts enrollment before navigating to the native sign-in page', async ({ page }, info) => {
    await page.route('**/api/state', route => route.fulfill({ status: 401, json: { bootstrap: false, email: true } }))
    const steps: string[] = []
    await page.route('**/api/email-start', async route => {
      expect(route.request().method()).toBe('POST')
      expect(route.request().postDataJSON().name).toBeTruthy()
      steps.push('start')
      await route.fulfill({ json: {} })
    })
    await page.route('**/api/email', async route => {
      steps.push('access')
      await route.fulfill({ contentType: 'text/html', body: 'Access sign-in' })
    })
    await page.goto('/')
    const primary = page.getByRole('button', { name: 'Admin sign-in' })
    for (const width of [1280, 390, 320]) {
      await page.setViewportSize({ width, height: 800 })
      await expect(primary).toBeInViewport()
      await expect(page.getByLabel("Device setup QR code")).toBeInViewport()
      expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(width)
      await page.screenshot({ path: info.outputPath(`signin-${width}.png`) })
    }
    await primary.click()
    await expect(page).toHaveURL(/\/api\/email$/)
    expect(steps).toEqual(['start', 'access'])
  })
})

test('non-JSON responses retain the HTTP status and network interruptions recover without a technical alert', async ({ page }) => {
  await page.addInitScript(() => {
    const original = window.fetch
    window.fetch = async (url, options) => {
      if (url === '/api/state') {
        const failure = sessionStorage.getItem('failure')
        if (failure === 'html') return new Response('<html>Unavailable</html>', { status: 503 })
        if (failure) throw new DOMException('Interrupted', failure)
      }
      return original(url, options)
    }
    sessionStorage.setItem('failure', 'html')
  })
  await page.goto('/')
  await expect(page.getByRole('alert')).toContainText('503')
  await page.getByText('Dismiss').click()
  for (const name of ['TimeoutError', 'AbortError']) {
    await page.evaluate(value => sessionStorage.setItem('failure', value), name)
    await page.getByText('Offline · retry connection').click()
    await expect(page.getByRole('alert')).toHaveCount(0)
  }
  await page.evaluate(() => sessionStorage.removeItem('failure'))
  await page.getByText('Offline · retry connection').click()
  await expect(page.getByText('Start local household')).toBeVisible()
  await expect(page.getByRole('alert')).toHaveCount(0)
})

test('item count saves nested packages offline and syncs once', async ({ page, context }, info) => {
  await page.goto('/')
  await page.getByText('Start local household').click()
  const settled = () => expect(page.locator('.sync-detail')).toHaveText('0 pending · Saved offline')
  await settled()
  if (process.env.PRIVATE_SEED) {
    await expect(page.locator('.tile')).toHaveCount(8)
    await expect.poll(() => page.locator('.tile img').evaluateAll(images =>
      images.filter(img => (img as HTMLImageElement).naturalWidth > 0).length)).toBe(8)
    await page.setViewportSize({ width: 1440, height: 960 })
    await page.screenshot({ path: info.outputPath('shelves.png') })
    await page.getByRole('button', { name: 'Shopping', exact: true }).click()
    await expect(page.locator('.buy a')).toHaveCount(8)
    await page.screenshot({ path: info.outputPath('shopping.png') })
    await page.getByLabel('Close Shopping').click()
    await page.getByLabel('Edit Charmin Ultra Soft').click()
    await page.screenshot({ path: info.outputPath('editor.png') })
    await page.getByLabel('Close', { exact: true }).click()
    await page.getByLabel('Household access').click()
    const download = page.waitForEvent('download')
    await page.getByText('Export inventory & photos').click()
    const photos = Object.entries(unzipSync(await readFile(await (await download).path()))).filter(([key]) => key.endsWith('.jpg'))
    expect(photos).toHaveLength(8)
    for (const [, bytes] of photos) {
      expect(Array.from(bytes.slice(0,2))).toEqual([255,216])
      expect(Array.from(bytes.slice(-2))).toEqual([255,217])
    }
    await page.getByLabel('Close', { exact: true }).click()
  } else {
    await page.getByLabel('Add item').click()
    await page.getByLabel('Item name').fill('Dinner rolls')
    await page.getByLabel('Category').selectOption('Refrigerator')
    await page.getByRole('combobox', { name: 'Count in' }).selectOption('roll')
    await page.getByText('+ Add larger unit').click()
    await page.getByLabel('Contains (rolls)').fill('6')
    await page.getByText('+ Add larger unit').click()
    await page.getByLabel('Contains (packs)').fill('5')
    await page.getByLabel('Usually request').selectOption('1')
    await page.getByLabel('Usually buy').selectOption('2')
    const amounts = [page.getByLabel(/Full cases/), page.getByLabel(/Additional packs/), page.getByLabel('Loose rolls')]
    for (const [j, field] of amounts.entries()) await field.fill(String(j + 1))
    await expect(page.getByText('Total: 45 rolls')).toBeVisible()
    await expect(page.getByLabel('Remove pack')).toBeDisabled()
    for (const field of amounts) await field.clear()
    await expect(page.getByLabel('Remove pack')).toBeEnabled()
    await page.getByText('Save item').click()
    await expect(page.locator('.tile')).toHaveCount(1)
    await settled()
    await page.getByLabel('Edit Dinner rolls').click()
    await expect(page.getByLabel('Category')).toHaveValue('Refrigerator')
    await page.getByLabel('Category').selectOption('Freezer')
    await page.getByText('Save item').click()
    await settled()
    await page.getByRole('button', { name: 'Refrigerator', exact: true }).click()
    await expect(page.locator('.tile')).toHaveCount(0)
    await page.getByRole('button', { name: 'Freezer', exact: true }).click()
    await expect(page.locator('.tile')).toHaveCount(1)
    await page.getByLabel('Edit Dinner rolls').click()
    await page.getByText('Archive item').click()
    await expect(page.locator('.tile')).toHaveCount(0)
    await settled()
    await page.getByRole('button', { name: 'Shopping', exact: true }).click()
    await expect(page.locator('.buy')).toHaveCount(0)
    await page.getByLabel('Close Shopping').click()
    await page.getByText('Archived (1)').click()
    await page.getByRole('button', { name: 'Restore', exact: true }).click()
    await expect(page.locator('.tile')).toHaveCount(1)
    await settled()
  }
  await page.setViewportSize({ width: 390, height: 844 })
  await expect(page.getByRole('button', { name: /^Requests/ })).toBeVisible()
  await page.evaluate(() => window.scrollTo(0, 0))
  await page.screenshot({ path: info.outputPath('phone.png') })
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(390)
  await context.setOffline(true)
  if (process.env.PRIVATE_SEED) {
    await page.locator('.tile .edit').first().click()
    await page.getByRole('dialog').getByText('Count', { exact: true }).click()
    await page.getByLabel('Count type').selectOption('out')
    await page.getByText('Save count').click()
  }
  await page.getByLabel(process.env.PRIVATE_SEED ? 'Edit Charmin Ultra Soft' : 'Edit Dinner rolls').click()
  await page.getByRole('dialog').getByText('Count', { exact: true }).click()
  await page.getByLabel(/Full cases/).fill('1')
  await page.getByLabel(/Additional packs/).fill('2')
  await page.getByLabel('Loose rolls').fill('3')
  await expect(page.getByText('Total: 45 rolls')).toBeVisible()
  await expect(page.getByText('Save count')).toBeInViewport({ ratio: 1 })
  await page.screenshot({ path: info.outputPath('count.png') })
  await page.evaluate(() => {
    sessionStorage.setItem('close-db', 'yes')
    sessionStorage.setItem('fail-after-write', 'yes')
  })
  await page.getByText('Save count').click()
  await expect(page.getByText('45 rolls in stock')).toBeAttached()
  await expect(page.locator('.sync-detail')).toContainText('Cache not ready')
  await expect(page.getByText(/Browser storage is unavailable/)).toBeAttached()
  await page.evaluate(() => {
    sessionStorage.removeItem('close-db')
    window.dispatchEvent(new Event('pageshow'))
  })
  await expect(page.locator('.sync-detail')).toContainText('Saved offline')
  await expect(page.getByText(/Browser storage is unavailable/)).toHaveCount(0)
  await page.reload()
  await expect(page.locator('.sync-detail')).toContainText(process.env.PRIVATE_SEED ? '2 pending' : '1 pending')
  await expect(page.getByText('45 rolls in stock')).toBeAttached()
  const counts: string[] = []
  const reconnect = Date.now()
  page.on('request', request => {
    if (request.url().endsWith('/api/actions') && request.postDataJSON().action.type === 'count')
      counts.push(request.postDataJSON().id)
  })
  await context.setOffline(false)
  await settled()
  await page.reload()
  await settled()
  const state = (await (await page.request.get('/api/state')).json()).state
  expect(counts).toHaveLength(process.env.PRIVATE_SEED ? 2 : 1)
  await expect(page.getByText(/InvalidStateError/)).toHaveCount(0)
  const counted = state.items[process.env.PRIVATE_SEED ? 3 : 0]
  expect(counted.stock).toBe(45)
  expect(counted.verified).toBeLessThan(reconnect)
  expect(counted.updated).toBeGreaterThanOrEqual(reconnect)
  if (process.env.PRIVATE_SEED) {
    expect(state.items[0].stock).toBe(0)
    expect(state.items[1].stock).toBeNull()
  }
  await context.clearCookies()
  await page.evaluate(() => {
    sessionStorage.setItem('close-db', 'always')
    window.dispatchEvent(new Event('pageshow'))
  })
  await expect(page.getByLabel("Device setup QR code")).toBeVisible()
  await expect(page.getByText(/Browser storage is unavailable/)).toBeVisible()
  await context.setOffline(true)
  await page.evaluate(() => sessionStorage.removeItem('close-db'))
  await page.reload()
  await expect(page.getByText('Offline · retry connection')).toBeVisible()
  await expect(page.locator('.tile')).toHaveCount(0)
})
