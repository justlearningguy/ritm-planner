import { testHost } from './test-host.js'
import { chromium } from 'playwright'
import assert from 'node:assert/strict'
const baseURL = await testHost()
const b = await chromium.launch()
try {
  const page = await b.newPage()
  page.setDefaultTimeout(5000)
  await page.goto(baseURL)
  const btn = (name) => page.getByRole('button', { name, exact: true })
  await btn('Настройки').click()
  await page.getByText('Голос и ИИ').click()
  assert.equal(await page.locator('dialog input[type=password]').count(), 1)
  assert.equal(await page.getByText('Синхронизация').count(), 0)
  assert.ok(await page.getByLabel('Gemini API').isVisible())
  const status = await page.evaluate(async () =>
    (
      await fetch('/api/status', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: '{}',
      })
    ).json(),
  )
  assert.equal(status.syncAvailable, false)
  await page.getByLabel('Gemini API').fill('short')
  page.on('dialog', (d) => d.accept())
  await btn('Подключить').click()
  await page.getByText(/Нужен API-ключ Google/).waitFor()
  const base = new URL(page.url()).origin
  for (const [path, origin] of [
    ['status', 'https://example.org'],
    ['sync', base],
    ['gemini-key', 'https://example.org'],
  ]) {
    const r = await fetch(base + '/api/' + path, {
      method: 'POST',
      headers: { origin, 'Content-Type': 'application/json' },
      body: '{}',
    })
    assert.equal(r.status, 403)
  }
  console.log(
    'Локальное подключение без кода, проверка ключа, блокировка чужого Origin и синхронизации прошли.',
  )
} finally {
  await b.close()
}
