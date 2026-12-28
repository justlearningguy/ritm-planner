import { chromium, webkit } from 'playwright'
import assert from 'node:assert/strict'
import { blank } from '../src/core.js'
import { testHost } from './test-host.js'

const base = await testHost()
const zone = 'Europe/Moscow'
const date = '2026-12-28'
const rows = [
  blank({ title: 'Доклад', date, time: '10:00', alerts: [60], zone }),
  blank({ title: 'Библиотека', window: { start: date, end: date }, zone }),
]
for (const engine of [chromium, webkit]) {
  const browser = await engine.launch()
  try {
    const page = await browser.newPage({
      timezoneId: 'UTC',
      viewport: { width: 390, height: 844 },
      serviceWorkers: 'block',
    })
    const errors = []
    page.on('pageerror', (e) => errors.push(e.message))
    page.setDefaultTimeout(5000)
    const clock = (time) => page.clock.setFixedTime(new Date(date + 'T' + time + ':20+03:00'))
    await clock('09:05')
    await page.goto(base)
    await page.getByText('Да, верно').click()
    await page.waitForFunction(() => !document.querySelector('.zonePrompt'))
    await page.evaluate(
      async ({ zone, rows }) => {
        const read = (req) =>
          new Promise((resolve, reject) => {
            req.onsuccess = () => resolve(req.result)
            req.onerror = () => reject(req.error)
          })
        const db = await read(indexedDB.open('ritm'))
        const store = db.transaction('state', 'readwrite').objectStore('state')
        const state = await read(store.get(1))
        Object.assign(state.settings, { tz: zone, suggestions: false })
        state.cloudReady = true
        state.rows = Object.fromEntries(rows.map((r) => [r.id, r]))
        state.chat = [
          { id: 'old', text: 'Старый вопрос', reply: 'Старый ответ' },
          { id: 'pending', text: 'Прерванный запрос', sentAt: Date.parse('2026-12-28T09:03:00+03:00') },
        ]
        await read(store.put(state, 1))
        db.close()
      },
      { zone, rows },
    )
    await page.reload()
    const exchanges = page.locator('.exchange')
    const stamps = (scope) => scope.locator('time').allInnerTexts()
    const alarms = exchanges.filter({ has: page.locator('.alarmTitle') })
    const late = alarms.filter({ hasText: 'Доклад' })
    const onTime = alarms.filter({ hasText: 'Библиотека' })
    const brief = exchanges.filter({ hasText: 'Доклад', hasNot: page.locator('.alarmTitle') })
    await late.waitFor()
    await brief.waitFor()
    assert.deepEqual(await stamps(exchanges.first()), [])
    const interrupted = exchanges.filter({ hasText: 'Прерванный запрос' })
    await interrupted.getByText(/Обработка прервалась/).waitFor()
    assert.deepEqual(await stamps(interrupted), ['28 дек. 2026 · 09:03', '28 дек. 2026 · 09:05'])
    assert.deepEqual(await stamps(brief), ['28 дек. 2026 · 09:05'])
    assert.deepEqual(await stamps(late), ['28 дек. 2026 · 09:05'])
    assert.match(await late.locator('.alarmTitle').innerText(), /09:00/)
    assert.deepEqual(await stamps(onTime), ['28 дек. 2026 · 09:05'])
    assert.doesNotMatch(await onTime.locator('.alarmTitle').innerText(), /09:05/)

    const input = page.getByLabel('Сообщение')
    const send = async (text) => {
      const request = Promise.withResolvers()
      await page.route('**/api/gemini', request.resolve, { times: 1 })
      await input.fill(text)
      await input.press('Enter')
      await exchanges.last().getByText('Обрабатываю…').waitFor()
      assert.equal(await page.locator('.bubble').last().innerText(), text)
      return request.promise
    }
    await clock('09:06')
    const first = await send('Расскажи о космосе')
    const question = exchanges.filter({ hasText: 'Расскажи о космосе' })
    assert.deepEqual(await stamps(question), ['28 дек. 2026 · 09:06'])
    await clock('09:08')
    await first.fulfill({ json: { operations: [], text: 'Ответ про космос' } })
    await question.getByText('Ответ про космос').waitFor()
    const pair = ['28 дек. 2026 · 09:06', '28 дек. 2026 · 09:08']
    assert.deepEqual(await stamps(question), pair)
    await clock('09:12')
    await page.reload()
    await question.waitFor()
    assert.deepEqual(await stamps(question), pair)
    assert.deepEqual(await stamps(brief), ['28 дек. 2026 · 09:05'])

    const failed = await send('Расскажи о метеорах')
    await clock('09:13')
    await failed.fulfill({ status: 503, json: { error: 'Нет связи' } })
    await exchanges.last().getByText('Повторить').waitFor()
    assert.deepEqual(await stamps(exchanges.last()), ['28 дек. 2026 · 09:12', '28 дек. 2026 · 09:13'])

    const id = rows[0].id
    const tag = id + '#' + Date.parse('2026-12-28T09:10:00+03:00')
    for (const time of ['09:14', '09:17']) {
      await clock(time)
      await page.goto(base + '/?open=' + id + '&tag=' + encodeURIComponent(tag))
      await exchanges.last().locator('.alarmTitle').filter({ hasText: '09:10' }).waitFor()
      assert.deepEqual(await stamps(exchanges.last()), ['28 дек. 2026 · 09:14'])
    }
    assert.deepEqual(errors, [])
    console.log(engine.name(), '— время брифа, напоминаний, запроса, ответа, ошибки и восстановления чата')
  } finally {
    await browser.close()
  }
}
