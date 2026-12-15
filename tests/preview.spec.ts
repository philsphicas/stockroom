import { expect, test } from '@playwright/test'

test('static preview uses browser-only samples without household API requests', async ({ page, browser, baseURL }) => {
  const apiCalls: string[] = []
  page.on('request', request => {
    if (new URL(request.url()).pathname.startsWith('/api/')) apiCalls.push(request.url())
  })
  await page.goto('/')
  await expect(page.getByText(/Preview · Sample data/)).toBeVisible()
  await expect(page.getByLabel('Household access')).toHaveCount(0)
  await page.getByLabel('Add item').click()
  await expect(page.getByLabel('Product photo')).toHaveCount(0)
  await page.getByLabel('Close', { exact: true }).click()
  await expect(page.locator('.tile')).toHaveCount(30)
  const chocolate = page.locator('.tile').filter({ hasText: 'Chocolate' }).first()
  await chocolate.locator('.request').click()
  await expect(chocolate).toHaveClass(/selected/)
  await page.reload()
  await expect(chocolate).toHaveClass(/selected/)
  expect(apiCalls).toEqual([])
  const other = await browser.newPage({ baseURL })
  await other.goto('/')
  await expect(other.locator('.tile').filter({ hasText: 'Chocolate' }).first()).toHaveClass('tile')
  await other.close()
})
