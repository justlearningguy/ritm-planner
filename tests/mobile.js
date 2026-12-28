import { testHost } from './test-host.js'
import { chromium, devices } from 'playwright'
import assert from 'node:assert/strict'
const baseURL = await testHost()
const b = await chromium.launch()
try {
  const page = await b.newPage({ ...devices['Pixel 7'], timezoneId: 'Europe/Moscow' })
  page.setDefaultTimeout(5000)
  const base = baseURL
  const errors = []
  page.on('pageerror', (e) => errors.push(e.message))
  await page.route('**/api/gemini', (r) => r.abort())
  await page.goto(base)
  await page.getByText('Да, верно').click()
  await page.waitForFunction(() => !document.querySelector('.zonePrompt'))
  const input = page.getByLabel('Сообщение')
  const last = page.locator('.answer').last()
  const send = async (text) => {
    await input.fill(text)
    await page.getByRole('button', { name: 'Отправить', exact: true }).tap()
  }
  await send('Напомни завтра в 16:00 пойти в магазин')
  await last.locator('.chatEntry').waitFor()
  const id = await page.evaluate(async () => {
    const db = await new Promise((resolve) => {
      const req = indexedDB.open('ritm')
      req.onsuccess = () => resolve(req.result)
    })
    const st = await new Promise((resolve) => {
      const req = db.transaction('state').objectStore('state').get(1)
      req.onsuccess = () => resolve(req.result)
    })
    return Object.keys(st.rows)[0]
  })
  await send('На сколько у меня завтра стоит напоминание пойти в магазин?')
  await last.getByText('Напоминание в 16:00.').waitFor()
  assert.equal(await last.locator('.chatEntry').count(), 0)
  const url = base + '/?open=' + id + '&tag=' + encodeURIComponent(id + '#' + Date.now())
  for (let i = 0; i < 2; i++) {
    await page.goto(url)
    await last.locator('.alarmTitle').waitFor()
    assert.equal(await page.locator('.alarmTitle').count(), 1)
  }
  assert.equal(await page.getByText(/Обработка прервалась/).count(), 0)
  await send('Перенеси эту задачу на завтра в 17:15')
  await last
    .locator('.chatEntry')
    .filter({ hasText: /магазин.*17:15/ })
    .waitFor()
  await page.getByRole('button', { name: 'Задачи', exact: true }).tap()
  await page
    .locator('.task')
    .filter({ hasText: /магазин.*17:15/ })
    .waitFor()
  await page.getByRole('button', { name: 'Календарь', exact: true }).tap()
  await page.getByRole('button', { name: 'Список', exact: true }).tap()
  await page
    .locator('.result')
    .filter({ hasText: /магазин.*17:15/ })
    .waitFor()
  await send('Добавь задачу Почитать')
  await last.locator('.chatEntry').filter({ hasText: 'Почитать' }).waitFor()
  await send('Поставь её в свободный слот завтра')
  await last
    .locator('.chatEntry')
    .filter({ hasText: /Почитать.*09:00/ })
    .waitFor()
  await page.getByRole('button', { name: 'Задачи', exact: true }).tap()
  assert.equal(
    await page
      .locator('.task')
      .filter({ hasText: /Почитать.*09:00/ })
      .count(),
    1,
  )
  assert.deepEqual(errors, [])
  console.log(
    'Chromium Pixel 7 — прямой ответ, URL уведомления дважды, перенос через контекст, список и календарь, свободный слот',
  )
} finally {
  await b.close()
}
