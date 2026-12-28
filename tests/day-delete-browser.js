import { testHost } from './test-host.js'
import { chromium } from 'playwright'
import assert from 'node:assert/strict'
const baseURL = await testHost()
const b = await chromium.launch()
try {
  const p = await b.newPage({ viewport: { width: 390, height: 844 } })
  p.setDefaultTimeout(4500)
  let calls = 0
  await p.route('**/api/gemini', (r) => {
    calls++
    return r.abort()
  })
  await p.goto(baseURL)
  await p.getByText('Да, верно').click()
  await p.waitForFunction(() => !document.querySelector('.zonePrompt'))
  async function send(text) {
    const input = p.getByLabel('Сообщение')
    await input.fill(text)
    await input.press('Enter')
  }
  for (const [text, title] of [
    ['Добавь событие алгебра завтра в 09:40', 'Алгебра'],
    ['Добавь событие лекция послезавтра в 10:00', 'Лекция'],
    ['Добавь задачу купить тетрадь завтра', 'Купить тетрадь'],
  ]) {
    await send(text)
    await p.locator('.answer').last().locator('.chatEntry').filter({ hasText: title }).waitFor()
  }
  const cmd = 'удали все мероприятия с завтра'
  await send(cmd)
  await p.locator('.removeList').getByText('Алгебра').waitFor()
  assert.equal(await p.locator('.removeList>div').count(), 1)
  await p.locator('dialog').getByText('Отмена').click()
  await p.getByText('Отменено. Все мероприятия на месте.').waitFor()
  await send(cmd)
  await p.locator('dialog').getByText('В корзину · 1').click()
  await p
    .locator('.answer')
    .last()
    .getByText(/В корзине/)
    .waitFor()
  await p.reload()
  await p.locator('.tabs').getByText('Календарь').click()
  await p.getByText('Список', { exact: true }).click()
  await p.locator('.result').filter({ hasText: 'Лекция' }).waitFor()
  await p.locator('.result').filter({ hasText: 'Купить тетрадь' }).waitFor()
  assert.equal(await p.locator('.result').filter({ hasText: 'Алгебра' }).count(), 0)
  await p.locator('.tabs').getByText('ИИ-чат').click()
  await p.locator('.answer').last().getByText('Отменить').click()
  await p.getByText('Действие отменено').waitFor()
  await p.locator('.tabs').getByText('Календарь').click()
  await p.getByText('Список', { exact: true }).click()
  await p.locator('.result').filter({ hasText: 'Алгебра' }).waitFor()
  assert.equal(calls, 0)
  console.log('Команда со скриншота, отмена, корзина, календарь и восстановление прошли.')
} finally {
  await b.close()
}
