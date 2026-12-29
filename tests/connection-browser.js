import assert from 'node:assert/strict'
import { chromium } from 'playwright'
import { testHost } from './test-host.js'
const base = await testHost()
const b = await chromium.launch()
try {
  const p = await b.newPage({ viewport: { width: 360, height: 740 }, serviceWorkers: 'block' })
  p.setDefaultTimeout(4500)
  const site = 'https://ritm-test.github.io'
  await p.route(site + '/**', async (r) => {
    const res = await fetch(base + new URL(r.request().url()).pathname)
    return r.fulfill({
      body: Buffer.from(await res.arrayBuffer()),
      contentType: res.headers.get('content-type') || 'text/plain',
    })
  })
  let calls = 0
  await p.route('https://generativelanguage.googleapis.com/**', (r) => {
    calls++
    return r.fulfill({ json: { models: [{ name: 'models/gemini-3.1-flash-lite' }] } })
  })
  p.on('dialog', (d) => d.accept())
  const settings = async () => {
    await p.goto(site)
    await p.locator('.tabs').getByText('Настройки').click()
    await p.getByText('Голос и ИИ', { exact: true }).click()
  }
  await settings()
  await p.getByLabel('Запомнить ключ на устройстве').check()
  await p.getByLabel('Gemini API').fill('test-standalone-key')
  await p.getByRole('button', { name: 'Подключить', exact: true }).click()
  await p.getByText('Проверить подключение').waitFor()
  await settings()
  await p.getByPlaceholder('Сохранён на устройстве').waitFor()
  assert.equal(calls, 1)
  let requests = 0
  await p.route('https://generativelanguage.googleapis.com/**', (r) => {
    requests++
    if (requests === 1) return r.fulfill({ status: 503 })
    return r.fulfill({
      contentType: 'text/event-stream',
      body:
        'data: ' +
        JSON.stringify({
          candidates: [{ content: { parts: [{ text: 'Одна маленькая звезда' }] }, finishReason: 'STOP' }],
        }) +
        '\n\n',
    })
  })
  await p.locator('.tabs').getByText('ИИ-чат').click()
  await p.getByText('Да, верно').click()
  await p.locator('.zonePrompt').waitFor({ state: 'hidden' })
  const input = p.getByLabel('Сообщение')
  await input.fill('Придумай название для книги о космосе')
  await input.press('Enter')
  await p.getByText(/Повторяю запрос/).waitFor()
  await p.getByText('Одна маленькая звезда').waitFor()
  assert.equal(requests, 2)
  assert.equal(await p.locator('.exchange').count(), 1)
  await settings()
  await p.getByText('Отключить и удалить ключ').click()
  await p.getByRole('button', { name: 'Подключить', exact: true }).waitFor()
  await settings()
  await p.getByRole('button', { name: 'Подключить', exact: true }).waitFor()
  assert.equal(calls, 1)
} finally {
  await b.close()
}
