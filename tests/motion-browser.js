import assert from 'node:assert/strict'
import { chromium, devices, webkit } from 'playwright'
import { testHost } from './test-host.js'

const baseURL = await testHost()
for (const [engine, device] of [
  [chromium, 'Pixel 7'],
  [webkit, 'iPhone 14'],
]) {
  const browser = await engine.launch()
  try {
    const page = await browser.newPage({ ...devices[device], serviceWorkers: 'block' })
    page.setDefaultTimeout(5000)
    const errors = []
    page.on('pageerror', (error) => errors.push(error.message))
    const button = (name) => page.getByRole('button', { name, exact: true })
    const motion = (selector) =>
      page
        .locator(selector)
        .last()
        .evaluate((element) => {
          const style = getComputedStyle(element)
          return (
            style.animationName !== 'none' &&
            style.animationIterationCount === '1' &&
            parseFloat(style.animationDuration) > 0
          )
        })
    await page.goto(baseURL)
    await button('Да, верно').tap()
    await page.locator('.zonePrompt').waitFor({ state: 'hidden' })
    await page.getByLabel('Сообщение').fill('Напомни завтра в девять купить молоко')
    await button('Отправить').tap()
    await page.locator('.chatEntry').waitFor()
    const animations = {
      message: await motion('.bubble'),
      answer: await motion('.answer'),
      card: await motion('.chatEntry'),
    }
    await button('Календарь').tap()
    const add = button('Новое событие')
    const box = await add.boundingBox()
    const plus = await add.locator('svg').boundingBox()
    assert.equal(box.width, box.height, 'Квадратная кнопка добавления')
    assert.ok(Math.abs(box.x + box.width / 2 - plus.x - plus.width / 2) < 1)
    assert.ok(Math.abs(box.y + box.height / 2 - plus.y - plus.height / 2) < 1)
    const allDay = page.locator('.gridHead.all')
    animations.page = await motion('.page')
    animations.grid = await motion('.gridContent')
    animations.press = await add.evaluate((element) =>
      getComputedStyle(element).transitionProperty.includes('scale'),
    )
    assert.equal(await allDay.getByRole('button').count(), 0, 'Нет дублирующего плюса')
    await add.tap()
    await page.getByLabel('Название').fill('Выходной')
    animations.dialog = await motion('dialog[open]')
    assert.ok(await page.getByLabel('Весь день').isChecked())
    await button('Сохранить').tap()
    await allDay.getByText('Выходной').waitFor()
    await button('Неделя').tap()
    assert.deepEqual(await allDay.getByRole('button').allTextContents(), ['Выходной'])
    await allDay.getByText('Выходной').tap()
    assert.equal(await page.getByLabel('Название').inputValue(), 'Выходной')
    await button('Закрыть').tap()
    await button('Месяц').tap()
    animations.month = await motion('.month')
    assert.deepEqual(
      Object.keys(animations).filter((key) => !animations[key]),
      [],
      'Пропущены анимации',
    )
    await page.evaluate(() => {
      window.monthTransitions = 0
      document.addEventListener('animationstart', (event) => {
        if (event.target.matches('.month')) window.monthTransitions++
      })
    })
    await button('Далее').tap()
    await page.waitForFunction(() => window.monthTransitions > 0)

    await page.emulateMedia({ reducedMotion: 'reduce' })
    await button('День').tap()
    assert.equal(await add.evaluate((element) => parseFloat(getComputedStyle(element).transitionDuration)), 0)
    await add.tap()
    await page.getByLabel('Название').waitFor()
    for (const selector of ['.page', '.gridContent', 'dialog[open]']) {
      assert.equal(await motion(selector), false, selector + ' следует настройке уменьшенного движения')
    }
    await button('Закрыть').tap()
    await button('ИИ-чат').tap()
    await page.locator('.chatEntry').waitFor()
    for (const selector of ['.bubble', '.answer', '.chatEntry']) {
      assert.equal(await motion(selector), false, selector + ' следует настройке уменьшенного движения')
    }
    assert.deepEqual(errors, [])
    console.log(device, '— основной плюс, события на весь день, анимации и уменьшенное движение')
  } finally {
    await browser.close()
  }
}
