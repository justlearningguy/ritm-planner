import express from 'express'
import { once } from 'node:events'
import { readFileSync } from 'node:fs'
import { chromium, webkit } from 'playwright'
import assert from 'node:assert/strict'
for (const engine of [webkit, chromium]) {
  const b = await engine.launch()
  const page = await b.newPage({
    viewport: { width: 390, height: 844 },
    timezoneId: 'Europe/Moscow',
    hasTouch: true,
  })
  const errors = [],
    calls = []
  page.on('pageerror', (e) => errors.push(e.message))
  page.on('dialog', (d) => d.accept())
  page.setDefaultTimeout(5000)
  await page.clock.setFixedTime(new Date('2027-02-12T10:00:00+03:00'))
  const testApp = express()
  testApp.use(express.static('dist'), express.json())
  testApp.post('/api/status', (_, res) => res.json({ ai: true, syncAvailable: false }))
  testApp.post('/api/gemini-key', (_, res) => res.json({ models: [] }))
  testApp.post('/api/gemini', (req, res) => {
    calls.push(req.body)
    res.json({
      operations: [
        {
          action: 'capture',
          kind: 'promise',
          title: 'Принести альбом',
          person: 'Оля',
          evidence: 'Я принесу альбом',
        },
        {
          action: 'capture',
          kind: 'event',
          title: 'Встреча в парке',
          date: '2027-02-13',
          time: '14:00',
          evidence: '13.02.2027 в 14:00 в парке',
        },
      ],
    })
  })
  const server = testApp.listen(0, '127.0.0.1')
  await once(server, 'listening')
  const input = page.getByLabel('Сообщение')
  const answer = page.locator('.answer').last()
  const send = async (text) => {
    await input.waitFor()
    await input.fill(text)
    await input.press('Enter')
    await page.waitForFunction(
      (q) =>
        Array.from(document.querySelectorAll('.bubble')).at(-1)?.innerText.trim() === q &&
        !document.querySelector('.messages').innerText.includes('Обрабатываю'),
      text,
    )
  }
  const button = (name) => page.getByRole('button', { name, exact: true })
  try {
    await page.goto('http://127.0.0.1:' + server.address().port)
    await page.getByText('Да, верно').click()
    await page.waitForFunction(() => !document.querySelector('.zonePrompt'))
    await send('Я положил паспорт в верхний ящик')
    await answer.getByText(/верхний ящик/).click()
    await page.getByLabel('Где лежит').fill('в сейфе')
    await button('Сохранить').click()
    await page.locator('dialog').waitFor({ state: 'hidden' })
    await send('Дима любит кофе')
    await send('Я обещал Диме прислать конспект')
    await page.reload()
    await send('Где мой паспорт?')
    assert.match(await answer.innerText(), /в сейфе/)
    await send('Что ты помнишь о Диме?')
    assert.match(await answer.innerText(), /кофе/)
    await answer.getByRole('checkbox').click()
    await answer.locator('[aria-checked=true]').waitFor()
    await send('Что я обещал Диме?')
    assert.match(await answer.innerText(), /не нашёл/)
    await send('Я решил изучать Python, потому что нужен на работе')
    await send('История решений')
    assert.match(await answer.innerText(), /нужен на работе/)
    await send('Идея: сделать фотокнигу')
    await send('Напомни идею')
    await answer.getByText('В задачи', { exact: true }).click()
    await answer.locator('.chatEntry').waitFor()
    await answer.getByText('Отменить').click()
    await answer.getByText('Действие отменено').waitFor()
    await send('Добавь событие экзамен завтра в 11:00')
    await send('К чему подготовиться?')
    await answer.getByText('Добавить подготовку').click()
    await answer.locator('.chatEntry').filter({ hasText: 'Подготовка' }).waitFor()
    await send('Утренний брифинг')
    assert.match(await answer.innerText(), /Подготовка/)
    await button('Меню').click()
    await button('Настройки').click()
    await page.getByText('Голос и ИИ').click()
    await button('Подключить').click()
    await button('Проверить подключение').waitFor()
    await button('Закрыть').click()
    if (await page.locator('.scrim').isVisible())
      await page.locator('.scrim').click({ position: { x: 375, y: 220 } })
    await page.locator('.composer input[type=file]').setInputFiles('dist/192.png')
    await page.getByText('Разобрать переписку').click()
    await page.waitForFunction(() =>
      document.querySelector('.composer textarea')?.value.includes('Разбери переписку'),
    )
    await page.reload()
    await page.locator('.attached img').waitFor()
    assert.match(await input.inputValue(), /Разбери переписку/)
    assert.equal(calls.length, 0)
    await input.press('Enter')
    await page.locator('.memoCheck').first().waitFor()
    assert.equal(calls.length, 1)
    assert.ok(calls[0].photo.data === readFileSync('dist/192.png').toString('base64'))
    assert.deepEqual(Object.keys(calls[0].ctx).sort(), ['mode', 'today', 'zone'])
    assert.equal(await page.locator('.memoCheck input:checked').count(), 0)
    await page.locator('.memoCheck input').first().check()
    await button('Добавить · 1').click()
    await answer.locator('.chatEntry').waitFor()
    assert.match(await answer.innerText(), /альбом/)
    assert.doesNotMatch(await answer.innerText(), /парке/)
    await send('Покажи обещания')
    assert.match(await answer.innerText(), /альбом/)
    assert.equal(calls.length, 1)
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true)
    assert.deepEqual(errors, [])
    console.log(
      engine.name(),
      '390px · факт, правка, перезапуск, обещание, решение, задача из идеи, отмена, подготовка, брифинг, выбор из переписки',
    )
  } catch (e) {
    console.error(
      errors,
      calls.length,
      await page.locator('dialog').allInnerTexts(),
      await answer.innerText({ timeout: 400 }).catch(() => ''),
    )
    throw e
  } finally {
    server.close()
    await b.close()
  }
}
