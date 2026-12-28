import { testHost } from './test-host.js'
import { chromium } from 'playwright'
import assert from 'node:assert/strict'
const baseURL = await testHost()
const b = await chromium.launch()
try {
  const page = await b.newPage({ viewport: { width: 390, height: 844 } })
  page.setDefaultTimeout(4500)
  await page.route('**/api/gemini', (r) => r.abort())
  await page.goto(baseURL)
  await page.getByText('Да, верно').click()
  await page.waitForFunction(() => !document.querySelector('.zonePrompt'))
  const input = page.getByLabel('Сообщение')
  const send = async (text) => {
    const n = await page.locator('.exchange').count()
    await input.fill(text)
    await input.press('Enter')
    await page.waitForFunction(
      (n) =>
        document.querySelectorAll('.exchange').length > n &&
        !document.querySelector('.messages').innerText.includes('Обрабатываю'),
      n,
    )
  }
  const answer = page.locator('.answer').last()
  await send('Создай проект Вуз')
  await send('Добавь туда задачу купить ручку')
  await answer
    .locator('.chatEntry')
    .filter({ hasText: /Купить ручку.*Вуз/ })
    .waitFor()
  await send('Добавь ивент линейная алгебра завтра в 09:40 на 90 минут в проект Вуз')
  let confirmations = 0
  page.on('dialog', (d) => {
    assert.match(d.message(), /Линейная алгебра[\s\S]*Зелёный/)
    confirmations++
    return confirmations === 1 ? d.dismiss() : d.accept()
  })
  await send('изменить цвет линейной алгебры на зелёный')
  await answer.getByText(/оставил всё как было/).waitFor()
  assert.equal(await answer.getByText('Повторить').count(), 0)
  await send('изменить цвет линейной алгебры на зелёный')
  await answer
    .locator('.chatEntry.tint2')
    .filter({ hasText: /Линейная алгебра.*09:40.*11:10.*Вуз/ })
    .waitFor()
  assert.equal(confirmations, 2)
  await page.reload()
  await answer.locator('.chatEntry.tint2').waitFor()
  await page.locator('.tabs').getByText('Календарь').click()
  await page.getByText('Список', { exact: true }).click()
  await page.locator('.result.tint2').filter({ hasText: 'Линейная алгебра' }).waitFor()
  await page.locator('.tabs').getByText('ИИ-чат').click()
  await answer.getByText('Отменить').click()
  await answer.getByText('Действие отменено').waitFor()
  await send('Включи тёмную тему')
  assert.equal(await page.locator('html').getAttribute('data-theme'), 'dark')
  await answer.getByText('Отменить').click()
  await page.waitForFunction(() => document.documentElement.dataset.theme === 'light')
  console.log('Проект, задача, цвет пары в календаре, перезагрузка, отмена цвета и темы прошли')
} finally {
  await b.close()
}
