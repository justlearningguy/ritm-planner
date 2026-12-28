import assert from 'node:assert/strict'
import { chromium } from 'playwright'
import { testHost } from './test-host.js'
const base = await testHost()
const browser = await chromium.launch()
try {
  for (const android of [false, true]) {
    const page = await browser.newPage({ timezoneId: 'Europe/Moscow' })
    page.setDefaultTimeout(5000)
    const errors = []
    page.on('pageerror', (err) => errors.push(err.message))
    await page.clock.setFixedTime(new Date('2027-02-12T07:50:00+03:00'))
    if (!android)
      await page.addInitScript(() => {
        // Headless Chromium denies native notifications. Capture requests at the system boundary.
        Object.defineProperty(Notification, 'permission', { value: 'granted' })
        ServiceWorkerRegistration.prototype.showNotification = async function (title, options) {
          const shown = JSON.parse(sessionStorage.shown || '[]')
          shown.push([title, options.data.messageId])
          sessionStorage.shown = JSON.stringify(shown)
        }
      })
    if (android)
      await page.addInitScript(() => {
        window.pending = []
        window.RitmAndroid = {
          permission: () => 'granted',
          pending: () => JSON.stringify(window.pending),
          opened: () => '',
          acknowledge: (ids) => {
            window.pending = window.pending.filter((m) => !JSON.parse(ids).includes(m.id))
          },
          schedule: (json) => {
            window.plan = JSON.parse(json)
            return true
          },
        }
      })
    await page.goto(base)
    await page.getByText('Да, верно').click()
    await page.waitForFunction(() => !document.querySelector('.zonePrompt'))
    const input = page.getByLabel('Сообщение')
    await input.fill('Напомни сегодня в 16:00 купить хлеб')
    await input.press('Enter')
    await page.locator('.chatEntry').first().waitFor()
    await page.context().setOffline(true)
    if (android) {
      await page.waitForFunction(() => window.plan?.some((i) => i.id.startsWith('alarm:')))
      const brief = await page.evaluate(() => window.plan.find((i) => i.id === 'routine:brief:2027-02-12'))
      assert.equal(brief.title, 'Утренний бриф')
      await page.clock.setFixedTime(new Date('2027-02-12T08:01:00+03:00'))
      await page.evaluate((item) => {
        window.pending = [{ ...item, deliveredAt: Date.now() }]
        window.dispatchEvent(new Event('ritm-notifications'))
        window.dispatchEvent(new Event('ritm-notifications'))
      }, brief)
      await page.waitForFunction(() => !window.pending.length)
      await page.locator('.exchange').last().getByText('12 февр. 2027 · 08:01').waitFor()
      assert.equal(await page.locator('.exchange').count(), 2)
      await page.locator('.exchange').last().getByRole('checkbox').click()
      await page.waitForFunction(() => !window.plan.some((i) => i.id.startsWith('alarm:')))
    } else {
      await page.evaluate(() => navigator.serviceWorker.ready.then(() => true))
      await page.clock.setFixedTime(new Date('2027-02-12T08:01:00+03:00'))
      await page.reload()
      await page.getByText(/Предстоит сегодня/).waitFor()
      const notices = () => page.evaluate(() => JSON.parse(sessionStorage.shown))
      await page.waitForFunction(() => !!sessionStorage.shown)
      assert.deepEqual(await notices(), [['Утренний бриф', 'routine:brief:2027-02-12']])
      await page.reload()
      await page.getByText(/Предстоит сегодня/).waitFor()
      assert.equal((await notices()).length, 1)
    }
    assert.deepEqual(errors, [])
    console.log(
      android ? 'Android — очередь, получение и отмена' : 'Chromium — уведомление о брифе без повторов',
    )
    await page.close()
  }
} finally {
  await browser.close()
}
