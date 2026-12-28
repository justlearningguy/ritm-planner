import { chromium } from 'playwright'
import { spawn } from 'node:child_process'
import assert from 'node:assert/strict'
import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { once } from 'node:events'
const port = String(20000 + Math.floor(Math.random() * 30000)),
  base = 'http://127.0.0.1:' + port
const temp = mkdtempSync(join(tmpdir(), 'ritm-test-'))
const server = spawn(process.execPath, ['server.js'], {
  env: {
    ...process.env,
    DATA_DIR: temp,
    GEMINI_API_KEY: '',
    ACCESS_TOKEN: 'test-session',
    PORT: port,
    HOST: '127.0.0.1',
  },
  stdio: ['ignore', 'pipe', 'inherit'],
})
let browser, page
const errors = []
try {
  await once(server.stdout, 'data')
  assert.ok((await fetch(base)).ok)
  browser = await chromium.launch({
    args: ['--use-fake-device-for-media-stream', '--use-fake-ui-for-media-stream'],
  })
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 }, timezoneId: 'Europe/Moscow' })
  await ctx.route(base + '/api/**', (r) =>
    r.continue({ headers: { ...r.request().headers(), authorization: 'Bearer test-session' } }),
  )
  page = await ctx.newPage()
  page.setDefaultTimeout(4500)
  page.on('pageerror', (e) => {
    errors.push(e.message)
    console.error(e.stack)
  })
  page.on('dialog', (d) => d.accept())
  await page.goto(base)
  const text = (t) => page.getByText(t, { exact: true }).first(),
    click = (t) => text(t).click(),
    btn = (t) => page.getByRole('button', { name: t, exact: true }).first(),
    input = page.getByLabel('Сообщение')
  const send = async (s) => {
    await input.fill(s)
    await input.press('Enter')
  }
  const checkSettings = async () => {
    assert.equal(await btn('Настройки').getAttribute('aria-current'), 'page')
    await page.getByRole('heading', { name: 'Настройки', exact: true }).waitFor()
    assert.equal(await page.locator('dialog[open]').count(), 0)
    assert.equal(await input.isVisible(), false)
  }
  const checkTabs = async (labels) => {
    const tabs = page.locator('.tabs button')
    assert.deepEqual(await tabs.allInnerTexts(), labels)
    assert.equal(await btn('Меню').count(), 0)
    assert.equal(await page.locator('aside').isVisible(), false)
    await page.evaluate(() => document.fonts.ready)
    assert.ok(
      await tabs.evaluateAll((buttons) =>
        buttons.every((button) => {
          const box = button.getBoundingClientRect()
          const label = button.querySelector('span').getBoundingClientRect()
          return (
            box.left >= 0 &&
            box.right <= innerWidth &&
            box.height >= 44 &&
            label.left >= box.left &&
            label.right <= box.right
          )
        }),
      ),
      'Подписи вкладок должны помещаться в кнопки',
    )
    await btn('Настройки').click()
    await checkSettings()
    await page.getByLabel(/Простой режим/).waitFor()
    await btn('ИИ-чат').click()
  }
  await page.getByText(/Ваш пояс/).waitFor()
  assert.equal(await page.locator('main h1').count(), 0)
  await input.click()
  assert.equal(await input.evaluate((el) => getComputedStyle(el).outlineStyle), 'none')
  await page.keyboard.press('Tab')
  assert.equal(await page.evaluate(() => getComputedStyle(document.activeElement).outlineStyle), 'solid')
  assert.equal(await btn('Сегодня').count(), 0)
  await btn('Задачи').click()
  assert.equal(await page.locator('.landscape').count(), 0)
  const addTask = page.getByRole('button', { name: 'Добавить задачу', exact: true })
  assert.equal(await addTask.count(), 1)
  await page.locator('.sectionHead').getByRole('button', { name: 'Добавить задачу' }).click()
  await text('Ваш часовой пояс').waitFor()
  await page.locator('dialog .choice').click()
  await page.locator('[data-value="Asia/Tokyo"]').click()
  await click('Подтвердить пояс')
  await page.waitForFunction(() => !document.querySelector('.zonePrompt'))
  await page.evaluate(() => navigator.serviceWorker.ready.then(() => true))
  console.log('Часовой пояс подтверждён. Service worker готов')
  await send('Напомни завтра в девять купить молоко')
  await page.locator('.result').filter({ hasText: 'Купить молоко' }).waitFor()
  assert.match(await page.locator('.result').textContent(), /09:00.*09:00/)
  await btn('Задачи').click()
  await text('Купить молоко').waitFor()
  await btn('Календарь').click()
  await click('Список')
  await page.locator('.result').filter({ hasText: 'Купить молоко' }).click()
  await page.locator('dialog .clockInput').fill('10:30')
  await btn('Синий').click()
  await click('Сохранить')
  await page
    .locator('.result')
    .filter({ hasText: /10:30.*10:30/ })
    .waitFor()
  await page.locator('.result.tint3').filter({ hasText: 'Купить молоко' }).waitFor()
  console.log('Чат → список → календарь → изменение времени и сигнала')
  await send('Что у меня завтра?')
  await page.locator('.answer').nth(1).filter({ hasText: '10:30' }).waitFor()
  await send('Добавь задачу проверить счёт')

  await page.locator('.result').filter({ hasText: 'Проверить счёт' }).waitFor()
  await btn('Задачи').click()
  await text('Проверить счёт').waitFor()
  await send('Добавь задачу сегодня в 18 проверить почту')
  await page
    .locator('.result')
    .filter({ hasText: /Проверить почту/i })
    .waitFor()
  await btn('Задачи').click()
  assert.deepEqual(await page.locator('.list h3').allInnerTexts(), ['Сегодня', 'Завтра', 'Без срока'])
  assert.deepEqual(await page.locator('.taskMain > span').allInnerTexts(), [
    'Проверить почту',
    'Купить молоко',
    'Проверить счёт',
  ])
  await btn('ИИ-чат').click()
  await ctx.setOffline(true)
  await page.reload()
  await btn('Задачи').click()
  await text('Проверить счёт').click()
  await page.locator('dialog input').first().fill('Проверить оплату')
  await click('Сохранить')
  await text('Проверить оплату').waitFor()
  await page.reload()
  await btn('Задачи').click()
  await text('Проверить оплату').waitFor()
  await ctx.setOffline(false)
  await page.getByRole('checkbox', { name: /Проверить оплату/ }).click()
  await page.locator('.finished').click()
  await text('Проверить оплату').waitFor()
  console.log('Офлайн-перезагрузка, изменение и завершение задачи')
  await btn('Настройки').click()
  await checkSettings()
  await click('Голос и ИИ')
  await click('Подключить')
  await page.getByText(/Введите ключ Gemini API/).waitFor()
  await page.route('**/api/gemini-key', (r) =>
    r.fulfill({
      json: {
        models: ['models/gemini-transcribe-1', 'models/gemini-3.1-flash-lite', 'models/gemini-3.5-flash-lite'],
      },
    }),
  )
  await page.getByLabel('Gemini API').fill('fake-google-key')
  await click('Подключить')
  await page.getByText(/Ключ проверен/).waitFor()
  await click('Синхронизация')
  await page.getByLabel(/Синхронизировать задачи/).click()
  await page.getByText(/Последний обмен/).waitFor()
  await btn('ИИ-чат').click()
  const data = await fetch(base + '/api/sync', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: 'Bearer test-session' },
    body: '{"changes":[]}',
  }).then((r) => r.json())
  assert.equal(data.items.length, 3)
  assert.equal(data.items.find((i) => i.row.title === 'Проверить оплату').row.status, 2)
  console.log('Записи выгружены на тестовый сервер один раз')
  await btn('Настройки').click()
  assert.equal(
    await page
      .locator('main')
      .getByText(/Расход, цены и лимиты|Whisper/)
      .count(),
    0,
  )
  assert.equal(await page.locator('main details[open]').count(), 0)
  await click('Голос и ИИ')
  assert.equal(await page.locator('main details').first().locator('input[type=checkbox]').count(), 0)
  await btn('ИИ-чат').click()
  let tries = 0
  await page.route('**/api/gemini', async (route) => {
    const body = route.request().postDataJSON()
    if (!body.audio)
      return route.fulfill({
        json: { operations: [{ action: 'create', title: 'Проверить голос', type: 'task' }] },
      })
    assert.ok(body.audio.length > 1000)
    tries++
    if (tries === 1) await route.fulfill({ status: 502, json: { error: 'Лимит Gemini' } })
    else await route.fulfill({ json: { text: 'Добавь задачу проверить голос' } })
  })
  const mic = btn('Микрофон'),
    bounds = await mic.boundingBox()
  await page.mouse.move(bounds.x + 15, bounds.y + 15)
  await page.mouse.down()
  await page.getByPlaceholder('Слушаю').waitFor()
  await page.waitForTimeout(1250)
  assert.equal(tries, 0)
  await ctx.setOffline(true)
  await page.mouse.up()
  await page.getByText(/Нет сети. Повторите/).waitFor()
  assert.equal(tries, 0)
  await ctx.setOffline(false)
  await btn('Настройки').click()
  await click('Голос и ИИ')
  await click('Архив аудио')
  await click('Распознать в черновик')
  await page.getByText(/Лимит Gemini/).waitFor()
  await btn('ИИ-чат').click()
  await btn('Настройки').click()
  await click('Голос и ИИ')
  await click('Архив аудио')
  await click('Распознать в черновик')
  await page.waitForFunction(
    () => document.querySelector('.composer textarea').value === 'Добавь задачу проверить голос',
  )
  assert.equal(await page.locator('.result').filter({ hasText: 'Проверить голос' }).count(), 0)
  await btn('Отправить').click()
  await page.locator('.result').filter({ hasText: 'Проверить голос' }).waitFor()
  await btn('Задачи').click()
  assert.equal(await page.getByText('Проверить голос', { exact: true }).count(), 1)
  console.log('Синтетический микрофон — удержание, отпускание, ошибка, повтор с сохранённым звуком')
  await page.setViewportSize({ width: 390, height: 844 })
  await btn('Календарь').click()
  assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth))
  await btn('Календарь').click()
  for (const mode of ['Месяц', 'Неделя', 'Список', 'День']) {
    await click(mode)
    assert.ok(await page.evaluate(() => document.querySelector('main').scrollWidth <= innerWidth))
  }
  console.log('Мобильная ширина и виды календаря')
  for (const width of [360, 320]) {
    await page.setViewportSize({ width, height: 640 })
    await checkTabs(['ИИ-чат', 'Календарь', 'Задачи', 'Настройки'])
  }
  await btn('Задачи').click()
  await btn('Поиск').click()
  await page.getByPlaceholder(/Название, тег/).fill('молоко')
  await page.locator('.task').filter({ hasText: 'Купить молоко' }).waitFor()
  assert.equal(await page.locator('.task').count(), 1)
  await btn('Задачи').click()
  await btn('Добавить проект').click()
  await page.getByLabel('Название', { exact: true }).fill('Поездка')
  await click('Сохранить')
  await btn('Поездка').click()
  await page.getByRole('heading', { name: 'Поездка' }).waitFor()
  await btn('Изменить проект').click()
  await page.getByLabel('Название', { exact: true }).fill('Отпуск')
  await click('Сохранить')
  await page.getByRole('heading', { name: 'Отпуск' }).waitFor()
  await btn('Задачи').click()
  await btn('Отпуск').waitFor()
  assert.ok(await page.evaluate(() => document.querySelector('main').scrollWidth <= innerWidth))
  await page.setViewportSize({ width: 1280, height: 810 })
  await page.locator('aside').getByRole('button', { name: 'Отпуск' }).click()
  await page.getByRole('heading', { name: 'Отпуск' }).waitFor()
  console.log('Вкладки 320 и 360, поиск, создание и изменение проекта, переход в боковую панель')
  await btn('Календарь').click()
  await btn('Новое событие').click()
  const form = page.locator('dialog')
  await form.getByLabel('Название').fill('Встреча')
  await btn('Розовый').click()
  await form.locator('.clockInput').fill('11:00')
  await form.getByLabel('Повтор').click()
  await page.locator('[data-value=daily]').click()
  await form.getByLabel('Напомнить').click()
  await page.locator('[data-value="15"]').click()
  await click('Сохранить')
  await page.locator('.block.tint4').filter({ hasText: 'Встреча' }).waitFor()
  await page.unroute('**/api/gemini')
  let calls = 0
  await page.route('**/api/gemini', async (route) => {
    const req = route.request().postDataJSON(),
      event = req.ctx.items.find((i) => i.title === 'Встреча' && i.date === req.ctx.now.slice(0, 10))
    assert.ok(event)
    assert.equal(req.photo.mimeType, 'image/png')
    calls++
    await route.fulfill({
      json: {
        operations: [{ action: 'update', target: event.key, time: '16:45', evidence: 'Встреча в 16:45' }],
      },
    })
  })
  await page.locator('.composer input[type=file]').setInputFiles('dist/192.png')
  await page.locator('.attached img').waitFor()
  assert.equal(calls, 0)
  await send('Обнови расписание по фото')
  await page
    .locator('.result')
    .filter({ hasText: /Встреча.*16:45.*16:30/ })
    .waitFor()
  await btn('Календарь').click()
  await page
    .locator('.block')
    .filter({ hasText: /Встреча.*16:45/ })
    .waitFor()
  await btn('Далее').click()
  await page
    .locator('.block')
    .filter({ hasText: /Встреча.*11:00/ })
    .waitFor()
  await btn('ИИ-чат').click()
  await page.locator('.exchange').last().getByText('Отменить', { exact: true }).click()
  await page.getByText('Действие отменено', { exact: false }).first().waitFor()
  await btn('Календарь').click()
  await page
    .locator('.block')
    .filter({ hasText: /Встреча.*11:00/ })
    .waitFor()
  console.log(
    'Создание серии вручную, прикрепление файла, подменённая команда Gemini, один перенос, сигнал и отмена',
  )
  await send('Что у меня завтра?')
  await page.locator('.exchange').last().locator('.chatEntry.tint4').waitFor()
  await page.locator('.exchange').last().locator('.chatEntry.tint3').waitFor()
  await btn('Настройки').click()
  await page.getByLabel(/Простой режим/).click()
  await page.locator('nav button').nth(2).filter({ hasText: 'Задачи' }).waitFor()
  await btn('ИИ-чат').click()
  assert.deepEqual(await page.locator('nav button').allInnerTexts(), ['ИИ-чат', 'Календарь', 'Задачи'])
  await page.keyboard.press('Control+k')
  await page.locator('.chatMain').waitFor()
  await send('Что у меня завтра?')
  const answer = page.locator('.exchange').last()
  await answer.locator('.chatEntry.tint4').filter({ hasText: 'Встреча' }).waitFor()
  await answer.locator('.chatEntry.tint3').filter({ hasText: 'Купить молоко' }).waitFor()
  await page.screenshot({ path: '/tmp/ritm-agenda.png' })
  await page.setViewportSize({ width: 390, height: 844 })
  await page.screenshot({ path: '/tmp/ritm-agenda-phone.png' })
  await page.reload()
  await page.locator('.tabs').getByText('Задачи').waitFor()
  await page.setViewportSize({ width: 320, height: 640 })
  await checkTabs(['ИИ-чат', 'Календарь', 'Задачи', 'Настройки'])
  await btn('Задачи').click()
  assert.equal(await btn('Добавить проект').count(), 0)
  assert.equal(await btn('Поиск').count(), 0)
  assert.equal(await page.locator('.dock .under,.dock .spark').count(), 0)
  await page.setViewportSize({ width: 1280, height: 810 })
  console.log('Простой режим, карточки событий и задач, сохранение режима')
  await page.unroute('**/api/gemini')
  const fact = 'Я работаю по будням'
  let recalled = false
  await page.route('**/api/gemini', async (route) => {
    const req = route.request().postDataJSON()
    if (req.text === fact) return route.fulfill({ json: { operations: [{ action: 'remember', title: fact }] } })
    recalled = req.ctx.facts.includes(fact)
    const target = req.ctx.items.find((x) => x.title === 'Встреча' && x.date === req.ctx.now.slice(0, 10)).key
    return route.fulfill({
      json: {
        operations: [{ action: 'update', target, color: 'blue', time: '14:15', place: 'Офис', alerts: [5] }],
      },
    })
  })
  await send(fact)
  await page.locator('.answer').last().filter({ hasText: 'Запомнено' }).waitFor()
  await page.reload()
  await send('Что ты помнишь обо мне?')
  await page.locator('.answer').last().locator('button.result').filter({ hasText: fact }).waitFor()
  await send('Перенеси встречу сегодня на 14:15 в офис, напомни за 5 минут и сделай плашку синей')
  await page
    .locator('.answer')
    .last()
    .locator('.chatEntry.tint3')
    .filter({ hasText: /Встреча.*14:15.*Офис.*14:10/ })
    .waitFor()
  assert.equal(recalled, true)
  await btn('Календарь').click()
  await page
    .locator('.block.tint3')
    .filter({ hasText: /Встреча.*14:15/ })
    .waitFor()
  await btn('ИИ-чат').click()
  await send('Забудь по будням')
  await page.locator('.answer').last().filter({ hasText: 'Факт удалён' }).waitFor()
  await send('Что ты помнишь обо мне?')
  await page.locator('.answer').last().filter({ hasText: 'Сохранённых фактов нет' }).waitFor()
  console.log(
    'Память после перезапуска, выбор контекста, изменение цвета, места, времени и сигнала, удаление факта',
  )
  await page.evaluate(() => {
    navigator.mediaDevices.getUserMedia = () => Promise.reject(new DOMException('Denied', 'NotAllowedError'))
  })
  await input.fill('Черновик до отказа')
  await btn('Микрофон').click()
  await page.getByText(/Нет доступа к микрофону/).waitFor()
  assert.equal(await input.inputValue(), 'Черновик до отказа')
  console.log('Отказ микрофона не стирает черновик')
  await page.reload()
  await input.waitFor()
  assert.equal(await input.inputValue(), 'Черновик до отказа')
  assert.deepEqual(errors, [])
} catch (e) {
  if (page) {
    console.log((await page.locator('body').innerText()).slice(-1100))
    await page.screenshot({ path: join(tmpdir(), 'ritm-failed.png') })
  }
  throw e
} finally {
  await browser?.close()
  server.kill()
}
