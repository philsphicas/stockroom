import { expect, test, type Page } from '@playwright/test'
import { empty } from '../src/model'

const button = (p: Page, name: string) => p.getByRole('button', { name, exact: true })
const settled = (p: Page) => expect(p.getByText(/0 pending · Saved offline/)).toBeVisible()

test('logout protects pending work and signs out only this browser across tabs', async ({ page, browser, baseURL }, info) => {
  const owner = await browser.newPage({ baseURL })
  await owner.goto('/')
  await button(owner, 'Start local household').click()
  await settled(owner)
  await owner.getByLabel('Household access').click()
  await expect(button(owner, 'Set up a passkey')).toHaveCount(0)
  await button(owner, 'Add device').click()
  const code = await owner.locator('.pair input').inputValue()
  await page.goto('/')
  await page.getByLabel('One-time invitation code').fill(code)
  await button(page, 'Join household').click()
  await settled(page)
  await page.setViewportSize({ width: 390, height: 844 })
  const other = await page.context().newPage()
  await other.goto('/')
  await settled(other)
  await page.context().setOffline(true)
  await button(other, 'Shopping').click()
  await button(other, 'Add one-off').click()
  await other.getByLabel('What to buy').fill('Offline example')
  await button(other, 'Add to list').click()
  await expect(other.locator('.sync-detail')).toContainText('1 pending')
  await page.getByLabel('Household access').click()
  await button(page, 'Log out').click()
  await expect(page.getByRole('dialog')).toContainText(/Reconnect|pending changes/)
  await page.getByRole('dialog').getByText('Cancel', { exact: true }).click()
  await page.context().setOffline(false)
  await settled(other)
  await settled(page)
  const starts: string[] = []
  page.on('request', request => {
    if (request.url().includes('/api/email')) starts.push(request.url())
  })
  await page.getByLabel('Household access').click()
  await expect(page.locator('.device')).toHaveCount(2)
  await page.screenshot({ path: info.outputPath('logout-phone.png') })
  await button(page, 'Log out').click()
  await button(page, 'Log out').click()
  for (const tab of [page, other]) {
    await expect(button(tab, 'Show Stockroom approval QR code')).toBeVisible()
    await expect(tab.locator('.tile')).toHaveCount(0)
  }
  expect((await page.request.get('/api/state')).status()).toBe(401)
  await page.reload()
  await expect(button(page, 'Show Stockroom approval QR code')).toBeVisible()
  expect(starts).toEqual([])
  await page.context().setOffline(true)
  await other.reload()
  await expect(other.getByText('Offline · retry connection')).toBeVisible()
  await expect(other.locator('.tile')).toHaveCount(0)
  expect((await owner.request.get('/api/state')).ok()).toBe(true)
  await owner.close()
  await other.close()
})

test.describe('configured Access origin', () => {
  test.use({ serviceWorkers: 'block' })
  test('setup never enrolls a new device and logout returns to explicit sign-in', async ({ page, baseURL }, info) => {
    const device = { id: 'browser', name: 'Test browser', role: 'member' }
    let enrolled = true
    const visits: string[] = []
    await page.route('**/api/state', route => route.fulfill(enrolled ?
      { json: { device, state: empty(), revision: 1, cloudflare: true } } :
      { status: 401, json: { error: 'Enrollment required.', email: true } }))
    await page.route('**/api/devices', route => route.fulfill({ json: [device] }))
    await page.route('**/api/logout', route => {
      expect(route.request().headers()['x-stockroom-device']).toBe(device.id)
      enrolled = false
      return route.fulfill({ json: { cloudflare: true } })
    })
    await page.route('**/cdn-cgi/access/logout?*', route => {
      const target = new URL(route.request().url()).searchParams.get('returnTo')!
      expect(target).toBe(baseURL + (enrolled ? '/?passkey=ready' : '/?access=logout'))
      visits.push('logout')
      return route.fulfill({ contentType: 'text/html', body: `<script>location.replace(${JSON.stringify(target)})</script>` })
    })
    page.on('request', req => {
      if (req.url().includes('/api/email')) visits.push(new URL(req.url()).search)
    })
    await page.goto('/')
    await page.getByLabel('Household access').click()
    await button(page, 'Set up a passkey').click()
    await expect(page.getByRole('dialog')).toContainText('stays signed in')
    await button(page, 'Cancel').click()
    expect(visits).toEqual([])
    await page.getByLabel('Household access').click()
    await button(page, 'Set up a passkey').click()
    await button(page, 'Refresh Cloudflare sign-in').click()
    await expect(button(page, 'Open Cloudflare')).toBeEnabled()
    expect(visits).toEqual(['logout'])
    for (const width of [1280, 320]) {
      await page.setViewportSize({ width, height: 760 })
      const dialog = page.getByRole('dialog')
      await expect(dialog).toContainText('Don’t have a passkey? Set one up')
      expect(await dialog.evaluate(el => el.scrollWidth <= el.clientWidth)).toBe(true)
      await dialog.screenshot({ path: info.outputPath(`setup-${width}.png`) })
    }
    await button(page, 'Open Cloudflare').click()
    const inventory = async () => {
      await expect(page.getByRole('heading', { name: 'On the shelves' })).toBeVisible()
      await expect(page.getByRole('dialog')).toHaveCount(0)
      await expect(page).toHaveURL(baseURL + '/')
    }
    await inventory()
    await page.goto('/?passkey=returned')
    await inventory()
    await page.reload()
    await inventory()
    await page.goto('about:blank')
    await page.goto('/#signed-in')
    await inventory()
    expect(visits).toEqual(['logout', '?setup=1'])
    await page.getByLabel('Household access').click()
    await expect(button(page, 'Set up a passkey')).toBeEnabled()
    await button(page, 'Log out').click()
    await expect(page.getByRole('dialog')).toContainText('all Cloudflare Access apps')
    await button(page, 'Log out').click()
    await expect(button(page, 'Sign in with passkey or email')).toBeEnabled()
    await page.reload()
    await expect(button(page, 'Sign in with passkey or email')).toBeVisible()
    expect(visits).toEqual(['logout', '?setup=1', 'logout'])
  })

  for (const failure of ['lost response', 'cache cleanup']) {
    test(`finishes Access logout after ${failure}`, async ({ page }) => {
      let enrolled = true
      const device = { id: 'example', name: 'Example', role: 'member' }
      await page.route('**/api/state', route => route.fulfill(enrolled ?
        { json: { device, state: empty(), revision: 1, cloudflare: true } } :
        { status: 401, json: { email: true } }))
      await page.route('**/api/devices', route => route.fulfill({ json: [device] }))
      await page.route('**/api/logout', route => {
        enrolled = false
        return failure === 'lost response' ? route.abort() : route.fulfill({ json: { cloudflare: true } })
      })
      await page.route('**/cdn-cgi/access/logout?*', route => route.fulfill({ body: 'Access logout' }))
      await page.goto('/')
      await page.getByLabel('Household access').click()
      if (failure === 'cache cleanup') await page.evaluate(() => {
        caches.delete = async () => { throw new Error('Cache unavailable') }
      })
      await button(page, 'Log out').click()
      await button(page, 'Log out').click()
      await expect(page).toHaveURL(/\/cdn-cgi\/access\/logout\?returnTo=/)
      expect(enrolled).toBe(false)
    })
  }
})
