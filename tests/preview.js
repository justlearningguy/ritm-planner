import { testHost } from './test-host.js'
import assert from 'node:assert/strict'
import { chromium } from 'playwright'
const baseURL = await testHost()
const browser = await chromium.launch()
const page = await browser.newPage({ viewport: { width: 1440, height: 900 } })
page.on('pageerror', (err) => console.log(err))
page.on('console', (m) => console.log(m.text().slice(0, 300)))
await page.goto(baseURL)
await page.waitForSelector('.intro')
await page.evaluate(() => document.fonts.ready)
assert.ok(
  await page.evaluate(
    async () => (await document.fonts.load('16px "Onest Variable"', 'Чат Calendar')).length >= 2,
  ),
)
assert.equal(await page.locator('select,input[type=date],input[type=datetime-local]').count(), 0)
console.log('Onest — кириллица и латиница загружены')
await page.screenshot({ path: '/tmp/ritm.png' })
await page.setViewportSize({ width: 390, height: 844 })
await page.screenshot({ path: '/tmp/phone.png' })
await browser.close()
