import assert from 'node:assert/strict'
import { chromium } from 'playwright'
import { testHost } from './test-host.js'
import { blank } from '../src/core.js'

const base = await testHost()
const browser = await chromium.launch()
try {
  const page = await browser.newPage({
    timezoneId: 'Europe/Samara',
    viewport: { width: 360, height: 760 },
    serviceWorkers: 'block',
  })
  page.setDefaultTimeout(5500)
  await page.clock.setFixedTime(new Date('2026-12-28T15:27:00+04:00'))
  const calls = [],
    dialogs = []
  page.on('dialog', (d) => {
    dialogs.push(d.message())
    return d.dismiss()
  })
  await page.route('**/api/gemini', async (route) => {
    const body = route.request().postDataJSON()
    calls.push(body)
    const data = body.text.includes('Замятина')
      ? {
          operations: [
            { action: 'create', type: 'task', title: 'Послушать аудиокниги во время прогулки', alerts: [0] },
          ],
        }
      : body.text.includes('физика')
        ? {
            operations: [
              { action: 'create', type: 'task', title: 'Физика', date: '2026-12-30', time: '10:00' },
            ],
          }
        : { operations: [], text: 'Булгаков создал сложную сатиру.' }
    await route.fulfill({ json: data })
  })
  await page.goto(base)
  await page.getByText('Да, верно').click()
  await page.locator('.zonePrompt').waitFor({ state: 'hidden' })
  const db = async (math) =>
    page.evaluate(async (math) => {
      const read = (req) =>
        new Promise((resolve, reject) => {
          req.onsuccess = () => resolve(req.result)
          req.onerror = () => reject(req.error)
        })
      const db = await read(indexedDB.open('ritm'))
      const store = db.transaction('state', 'readwrite').objectStore('state')
      const st = await read(store.get(1))
      if (math) {
        st.rows[math.id] = math
        st.settings.suggestions = false
        st.settings.briefing = 'off'
        st.cloudReady = true
        st.chat = [{ id: 'last', reply: '', keys: [math.id], text: 'Добавь математику' }]
        await read(store.put(st, 1))
      }
      db.close()
      return st
    }, math)
  const math = blank({
    title: 'Математика',
    date: '2026-12-29',
    type: 'event',
    time: '08:00',
    zone: 'Europe/Samara',
  })
  await db(math)
  await page.reload()
  const input = page.getByLabel('Сообщение')
  async function send(q) {
    await input.fill(q)
    await input.press('Enter')
    await page.waitForFunction(
      (q) =>
        [...document.querySelectorAll('.bubble')].at(-1)?.innerText.trim() === q &&
        !document.querySelector('.messages').innerText.includes('Обрабатываю'),
      q,
    )
    return page.locator('.answer').last().innerText()
  }
  assert.match(
    await send(
      'Мне задали прочитать Мастера и Маргариту и Замятина Мы на новогодних праздниках. Напоминаю мне по утрам что их можно послушать аудиокнигой во время прогулки',
    ),
    /Во сколько/,
  )
  await page.reload()
  await input.waitFor()
  await page.context().setOffline(true)
  assert.match(await send('в 9, например'), /каждый день в 09:00/)
  assert.match(await send('Завтра вторник. Почему ты закинул уроки понедельника?'), /вторник, 29 декабря/)
  await page.context().setOffline(false)
  assert.match(await send('Как ты оцениваешь роман?'), /сатиру/)
  await send('Добавь расписание пар. Вторник — физика в 10:00')
  const { rows } = await db()
  assert.equal(rows[math.id].time, '08:00')
  assert.ok(
    Object.values(rows).some((x) => x.title === 'Физика' && x.type === 'event' && x.date === '2026-12-29'),
  )
  assert.ok(
    Object.values(rows).some(
      (x) => x.repeat === 'daily' && x.date === '2027-01-01' && x.until === '2027-01-08' && x.time === '09:00',
    ),
  )
  assert.deepEqual(dialogs, [])
  assert.equal(calls.length, 3)
  console.log('Книги после перезапуска офлайн, вторник, беседа и пары без изменения математики')
} finally {
  await browser.close()
}
