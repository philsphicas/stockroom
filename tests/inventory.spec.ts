import { expect, test } from '@playwright/test'
import { readFile } from 'node:fs/promises'
import { unzipSync } from 'fflate'

test('initial inventory counts nested packages offline and syncs once', async ({ page, context }, info) => {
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
    await page.getByLabel('Item name').fill('Soft tissue')
    await page.getByRole('combobox', { name: 'Count in' }).selectOption('roll')
    await page.getByText('+ Add larger unit').click()
    await page.getByLabel('Contains (rolls)').fill('6')
    await page.getByText('+ Add larger unit').click()
    await page.getByLabel('Contains (packs)').fill('5')
    await page.getByLabel('Usually request').selectOption('1')
    await page.getByLabel('Usually buy').selectOption('2')
    await page.getByText('Save item').click()
    await expect(page.locator('.tile')).toHaveCount(1)
    await settled()
  }
  await page.setViewportSize({ width: 390, height: 844 })
  await expect(page.getByRole('button', { name: /^Requests/ })).toBeVisible()
  await page.evaluate(() => window.scrollTo(0, 0))
  await page.screenshot({ path: info.outputPath('phone.png') })
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(390)
  await page.getByLabel('Initial inventory', { exact: true }).click()
  await context.setOffline(true)
  if (process.env.PRIVATE_SEED) {
    await page.getByText('Count zero').click()
    await expect(page.locator('.inventory h2')).toHaveText('Pacific Bold')
    await page.getByText('Skip').click()
    await page.getByText('Skip').click()
    await expect(page.locator('.inventory h2')).toHaveText('Charmin Ultra Soft')
  }
  await page.getByLabel(/Full cases/).fill('1')
  await page.getByLabel(/Additional packs/).fill('2')
  await page.getByLabel('Loose rolls').fill('3')
  await expect(page.getByText('Total: 45 rolls')).toBeVisible()
  await expect(page.getByText('Save & next')).toBeInViewport({ ratio: 1 })
  await page.screenshot({ path: info.outputPath('count.png') })
  await page.getByText('Save & next').click()
  await expect(page.getByText('45 rolls in stock')).toBeAttached()
  await page.reload()
  await expect(page.locator('.sync-detail')).toContainText(process.env.PRIVATE_SEED ? '2 pending' : '1 pending')
  await expect(page.getByText('45 rolls in stock')).toBeAttached()
  await context.setOffline(false)
  await settled()
  await page.reload()
  await settled()
  const state = (await (await page.request.get('/api/state')).json()).state
  expect(state.items[process.env.PRIVATE_SEED ? 3 : 0].stock).toBe(45)
  if (process.env.PRIVATE_SEED) {
    expect(state.items[0].stock).toBe(0)
    expect(state.items[1].stock).toBeNull()
  }
})
