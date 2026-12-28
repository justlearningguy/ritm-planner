import { chromium, webkit } from 'playwright'
import assert from 'node:assert/strict'
import { blank } from '../src/core.js'
import { testHost } from './test-host.js'

const base = await testHost()
const zone = 'Europe/Moscow'
const date = '2026-12-28'
const rows = [
  blank({ title: 'Семинар', type: 'event', date, time: '08:00', duration: 90, zone }),
  blank({ title: 'Лекция', type: 'event', date, time: '09:40', duration: 90, tint: 3, zone }),
  blank({ title: 'Практика', type: 'event', date, time: '11:20', duration: 90, zone }),
  blank({ title: 'Купить бумагу', date, time: '16:00', alerts: [120], zone }),
  blank({ title: 'Вернуть книгу', date: '2026-12-27', time: '18:00', zone }),
]
for (const engine of [chromium, webkit]) {
  const browser = await engine.launch()
  try {
    const page = await browser.newPage({ timezoneId: zone, viewport: { width: 390, height: 844 } })
    const errors = []
    page.on('pageerror', (e) => errors.push(e.message))
    page.setDefaultTimeout(5000)
    await page.clock.setFixedTime(new Date('2026-12-28T09:05:00+03:00'))
    await page.goto(base)
    await page.getByText('Да, верно').click()
    await page.waitForFunction(() => !document.querySelector('.zonePrompt'))
    await page.evaluate(async (rows) => {
      const read = (req) =>
        new Promise((resolve, reject) => {
          req.onsuccess = () => resolve(req.result)
          req.onerror = () => reject(req.error)
        })
      const db = await read(indexedDB.open('ritm'))
      const store = db.transaction('state', 'readwrite').objectStore('state')
      const state = await read(store.get(1))
      state.rows = Object.fromEntries(rows.map((r) => [r.id, r]))
      Object.assign(state.settings, { dark: true, suggestions: false })
      await read(store.put(state, 1))
      db.close()
    }, rows)
    await page.reload()
    const answers = page.locator('.answer')
    const automatic = answers.first()
    await automatic.getByText('Вернуть книгу').waitFor()
    const groups = (answer) =>
      answer
        .locator('.chatCards section')
        .evaluateAll((sections) =>
          sections.map((section) => [
            section.querySelector('h3')?.innerText.replace(/\s+/g, ' ').trim(),
            ...Array.from(section.querySelectorAll('.cardBody strong'), (title) => title.innerText),
          ]),
        )
    const expected = [
      ['Не завершено в срок 1', 'Вернуть книгу'],
      ['Сейчас 1', 'Семинар'],
      ['Предстоит сегодня 3', 'Лекция', 'Практика', 'Купить бумагу'],
    ]
    assert.deepEqual(await groups(automatic), expected)
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth))
    await page.screenshot({ path: '/tmp/ritm-brief-' + engine.name() + '.png' })
    await page.clock.setFixedTime(new Date('2026-12-28T09:35:00+03:00'))
    await page.reload()
    await automatic.getByText('Вернуть книгу').waitFor()
    assert.deepEqual(await groups(automatic), expected)
    assert.equal(await answers.count(), 1)
    await automatic.getByRole('checkbox', { name: /Вернуть книгу/ }).click()
    await automatic.getByText('Вернуть книгу').waitFor({ state: 'hidden' })
    assert.deepEqual(await groups(automatic), expected.slice(1))
    const input = page.getByLabel('Сообщение')
    await input.fill('Утренний брифинг')
    await input.press('Enter')
    await answers.nth(1).getByText('Лекция').waitFor()
    assert.deepEqual(await groups(answers.nth(1)), expected.slice(2))
    assert.deepEqual(errors, [])
    console.log(engine.name(), '— разовый бриф, разделы, перезагрузка, завершение задачи и новый бриф')
  } finally {
    await browser.close()
  }
}
