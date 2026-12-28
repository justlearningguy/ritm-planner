import { testHost } from './test-host.js'
import { chromium } from 'playwright'
import { readFileSync } from 'node:fs'
import assert from 'node:assert/strict'
// No physical microphone. The two paid calls require an explicit flag and synthetic fixture.
const online = process.argv[2] === '--google'
const baseURL = online ? 'http://127.0.0.1:4173' : await testHost()
const speech = online ? readFileSync(process.argv[3]).toString('base64') : ''
const b = await chromium.launch()
try {
  for (const live of [false, true]) {
    const page = await b.newPage({ viewport: { width: 390, height: 844 } })
    page.setDefaultTimeout(6000)
    page.on('pageerror', (e) => console.log('page error', e.message))
    page.on('dialog', (d) => d.accept())
    let count = 0,
      frames = 0
    await page.route('**/api/gemini-key', (r) =>
      r.fulfill({
        json: {
          models: [
            'models/gemini-3.1-flash-lite',
            'models/gemini-3.5-flash-lite',
            'models/gemini-transcribe-1',
          ],
        },
      }),
    )
    await page.route('**/api/gemini', async (r) => {
      const body = r.request().postDataJSON()
      if (live || !body.audio || ++count > 1) return r.abort()
      assert.equal(body.audioType, 'audio/webm')
      assert.deepEqual(body.words, ['линейная алгебра'])
      if (online) await r.continue()
      else await r.fulfill({ json: { text: 'Тест записи' } })
    })
    if (!online)
      await page.routeWebSocket('**/api/dictate', (s) => {
        count++
        s.onMessage((data) => {
          if (count === 2 && typeof data !== 'string') {
            s.send(JSON.stringify({ partial: 'Незавершённая фраза' }))
            s.close()
            return
          }
          if (data === 'end') {
            s.send(JSON.stringify({ final: ' диктовки' }))
            s.send(JSON.stringify({ done: true }))
          } else if (typeof data === 'string') {
            assert.deepEqual(JSON.parse(data).words, ['линейная алгебра'])
            s.send(JSON.stringify({ ready: true }))
          } else {
            assert.ok(data.length <= 3200)
            if (++frames === 1) s.send(JSON.stringify({ partial: 'Тес' }))
            if (frames === 4) s.send(JSON.stringify({ final: 'Тест' }))
          }
        })
      })
    await page.goto(baseURL)
    await page.getByText('Да, верно').click()
    await page.waitForFunction(() => !document.querySelector('.zonePrompt'))
    const btn = (name) => page.getByRole('button', { name, exact: true })
    await btn('Меню').click()
    await btn('Настройки').click()
    await page.getByText('Голос и ИИ', { exact: true }).click()
    await page.getByLabel('Gemini API').fill('test-only')
    await btn('Подключить').click()
    await page.getByText(/Ключ проверен/).waitFor()
    await page.getByPlaceholder('Имена и термины через запятую').fill('линейная алгебра')
    if (live) {
      await page.getByLabel('Диктовка', { exact: false }).first().click()
      await page.locator('[data-value=live]').click()
    }
    await btn('Закрыть').click()
    if (await page.locator('.scrim').count()) await page.keyboard.press('Escape')
    await page.evaluate(async (speech) => {
      const ac = new AudioContext()
      const dest = ac.createMediaStreamDestination()
      const sound = speech ? ac.createBufferSource() : ac.createOscillator()
      if (speech)
        sound.buffer = await ac.decodeAudioData(Uint8Array.from(atob(speech), (c) => c.charCodeAt(0)).buffer)
      sound.connect(dest)
      window.calls = 0
      navigator.mediaDevices.getUserMedia = async () => {
        window.calls++
        await ac.resume()
        return dest.stream
      }
      window.track = dest.stream.getAudioTracks()[0]
      const start = MediaRecorder.prototype.start
      MediaRecorder.prototype.start = function (...args) {
        start.apply(this, args)
        if (!window.started) {
          sound.start()
          window.started = true
        }
      }
      const observer = new MutationObserver(() => {
        if (!window.seen && document.querySelector('.voicePreview')) window.seen = Date.now()
      })
      observer.observe(document.body, { childList: true, subtree: true })
    }, speech)
    const m = await btn('Микрофон').boundingBox()
    await page.mouse.move(m.x + 12, m.y + 12)
    const press = Date.now()
    await page.mouse.down()
    await page.getByText('Слушаю', { exact: true }).waitFor()
    const listening = Date.now() - press
    await page.waitForTimeout(online ? 8170 : 980)
    assert.equal(await page.getByLabel('Сообщение').inputValue(), '')
    if (!live) assert.equal(count, 0)
    if (live && !online) assert.ok(frames >= 4)
    const release = Date.now()
    await page.mouse.up()
    await page.waitForFunction(() => !document.querySelector('.voiceStatus'), null, { timeout: 93000 })
    const elapsed = Date.now() - release
    const text = await page.getByLabel('Сообщение').inputValue()
    const first = await page.evaluate(() => window.seen)
    console.log({
      live,
      listening,
      preview: first ? first - press : null,
      elapsed,
      text,
      error: await page.locator('.toast').allTextContents(),
    })
    assert.equal(await page.locator('.exchange').count(), 0)
    if (!online) {
      assert.equal(text, live ? 'Тест диктовки' : 'Тест записи')
      assert.equal(await page.evaluate(() => window.track.enabled), false)
      if (live) {
        const mic = await btn('Микрофон').boundingBox()
        await page.mouse.move(mic.x + 10, mic.y + 10)
        await page.mouse.down()
        await page.getByText('Идёт запись · поток недоступен').waitFor()
        await page.waitForTimeout(380)
        await page.mouse.up()
        await page.getByText(/Поток прерван/).waitFor()
        assert.equal(await page.getByLabel('Сообщение').inputValue(), 'Тест диктовки')
        await btn('Меню').click()
        await btn('Настройки').click()
        await page.getByText('Голос и ИИ', { exact: true }).click()
        await page.getByText('Архив аудио', { exact: true }).click()
        await page.getByText(/Незавершённая фраза/).waitFor()
        await page.evaluate(() => {
          const play = HTMLMediaElement.prototype.play
          HTMLMediaElement.prototype.play = function () {
            this.onplaying = () => {
              window.heard = true
            }
            return play.call(this)
          }
        })
        await btn('Послушать').first().click()
        await page.waitForFunction(() => window.heard)
        console.log('Обрыв потока, сохранность черновика и фрагмента, воспроизведение из архива прошли.')
      }
      if (!live) {
        const next = await btn('Микрофон').boundingBox()
        await page.mouse.move(next.x + 10, next.y + 10)
        await page.mouse.down()
        await page.getByText('Слушаю', { exact: true }).waitFor()
        assert.equal(await page.evaluate(() => window.calls), 1)
        assert.equal(await page.evaluate(() => window.track.enabled), true)
        await page.mouse.up()
      }
    }
    await page.close()
  }
} finally {
  await b.close()
}
