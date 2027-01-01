import { expect, test, type Page } from '@playwright/test'
import { empty } from '../src/model'

const button = (p: Page, name: string) => p.getByRole('button', { name, exact: true })
const settled = (p: Page) => expect(p.getByText(/0 pending · Saved offline/)).toBeVisible()

test('logout protects pending work and signs out only this browser across tabs', async ({ page, browser, baseURL }, info) => {
  const owner = await browser.newPage({ baseURL })
  await owner.goto('/')
  await button(owner, 'Start local household').click()
  await settled(owner)
  const start = page.waitForResponse('**/api/pair/start')
  await page.goto('/')
  const { approval } = await (await start).json()
  await owner.goto(`/#approve=${approval}`)
  await owner.getByLabel('Device name').fill('Test phone')
  await button(owner, 'Approve').click()
  await expect(owner.getByText(/Approved\./)).toBeVisible()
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
  await button(page, 'Remove this device').click()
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
  await expect(page.locator('.device')).toHaveCount(0)
  await page.screenshot({ path: info.outputPath('logout-phone.png') })
  await button(page, 'Remove this device').click()
  await button(page, 'Remove this device').click()
  for (const tab of [page, other]) {
    await expect(tab.getByLabel("Device setup QR code")).toBeVisible()
    await expect(tab.locator('.tile')).toHaveCount(0)
  }
  expect((await page.request.get('/api/state')).status()).toBe(401)
  await page.reload()
  await expect(page.getByLabel("Device setup QR code")).toBeVisible()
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
  for (const enrolled of [true, false]) {
    test(`admin sign-in resumes approval with enrolled=${enrolled}`, async ({ page }) => {
      const device = { id: crypto.randomUUID(), role: 'member', name: 'Test' }
      const approval = crypto.randomUUID()
      let admin = false
      await page.route('**/api/state', route => route.fulfill(enrolled || admin ?
        { json: { device: { ...device, admin }, state: empty(), revision: 1, cloudflare: true } } :
        { status: 401, json: { email: true } }))
      await page.route('**/api/email-start', route => route.fulfill({ json: {} }))
      await page.route('**/api/email', route => {
        admin = true
        return route.fulfill({ contentType: 'text/html', body: `<script>location.replace('/#signed-in')</script>` })
      })
      await page.goto(`/#approve=${approval}`)
      await button(page, 'Admin sign-in').click()
      await expect(page.locator('.match-code')).toHaveText(approval.slice(0, 6).toUpperCase())
      await expect(page.getByLabel('Device name')).toBeVisible()
    })
  }
  test('failed promotion keeps inventory open and explains how to retry', async ({ page }) => {
    const device = { id: crypto.randomUUID(), name: 'Kitchen', role: 'member' }
    await page.route('**/api/state', route => route.fulfill({ json: { device, state: empty(), revision: 1, cloudflare: true } }))
    await page.goto('/#email-failed')
    await expect(page.getByRole('alert')).toContainText('Admin sign-in failed')
    await button(page, 'Dismiss').click()
    await page.getByLabel('Household access').click()
    await expect(button(page, 'Admin sign-in')).toBeVisible()
  })
  test('setup replaces an expired QR without user input even with a fast clock', async ({ page }) => {
    await page.clock.install({ time: new Date(Date.now() + 3_600_000) })
    let count = 0
    await page.route('**/api/state', route => route.fulfill({ status: 401, json: { email: true } }))
    await page.route('**/api/pair/start', route => route.fulfill({ json: {
      approval: `${++count === 1 ? 'aaaaaa' : 'bbbbbb'}00-1111-4111-8111-111111111111`, lifetime: 1000,
    } }))
    await page.route('**/api/pair/claim', route => route.fulfill({ json: { joined: false } }))
    await page.goto('/')
    await expect(page.locator('.match-code')).toHaveText('AAAAAA')
    await expect(page.locator('.match-code')).toHaveText('BBBBBB')
  })
})
