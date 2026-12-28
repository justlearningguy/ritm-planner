import { testHost } from './test-host.js'
import { chromium } from 'playwright'
import assert from 'node:assert/strict'
const base = await testHost()
const b = await chromium.launch()
try {
  const p = await b.newPage({ viewport: { width: 360, height: 800 } })
  p.setDefaultTimeout(3500)
  await p.goto(base)
  await p.getByText('Да, верно').click()
  await p.locator('.tabs').getByText('Настройки').click()
  const panel = p.locator('main .settingsPage')
  await panel.waitFor()
  assert.equal(await p.locator('dialog[open]').count(), 0)
  assert.ok((await panel.locator('summary svg').count()) >= 3)
  await p.waitForTimeout(280)
  await p.screenshot({ path: '/private/tmp/ritm-settings-130.png' })
  await p.getByText('Тёмная тема').click()
  await p.setViewportSize({ width: 320, height: 660 })
  for (const row of await panel.locator('summary').all()) {
    await row.click()
    assert.ok(await panel.evaluate((el) => el.scrollWidth <= el.clientWidth))
    await row.click()
  }
  await p.waitForTimeout(280)
  await p.screenshot({ path: '/private/tmp/ritm-settings-dark-130.png' })
} finally {
  await b.close()
}
