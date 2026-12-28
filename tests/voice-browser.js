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
  for (const mode of online ? ['file', 'live'] : ['file', 'live', 'apk']) {
    const apk = mode === 'apk'
    const live = mode !== 'file'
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
    if (apk) {
      // The APK loads bundled assets without the relay server's same-origin CSP header.
      await page.route(baseURL + '/', (r) => r.fulfill({ path: 'dist/index.html' }))
      await page.addInitScript(() => {
        window.RitmAndroid = {
          permission: () => 'granted',
          pending: () => '[]',
          opened: () => '',
          schedule: () => true,
        }
      })
      await page.route('https://generativelanguage.googleapis.com/**', (r) => {
        if (new URL(r.request().url()).pathname !== '/v1beta/models') return r.abort()
        assert.equal(r.request().headers()['x-goog-api-key'], 'synthetic-apk-key')
        const models = ['3.1-flash-lite', '3.5-flash-lite', 'transcribe-1', 'transcribe-live-1']
        return r.fulfill({ json: { models: models.map((id) => ({ name: 'models/gemini-' + id })) } })
      })
      await page.routeWebSocket('**/*', (s) => {
        const url = new URL(s.url())
        assert.equal(url.origin, 'wss://generativelanguage.googleapis.com')
        assert.equal(
          url.pathname,
          '/ws/google.ai.generativelanguage.v1beta.GenerativeService.BidiGenerateContent',
        )
        assert.equal(url.searchParams.get('key'), 'synthetic-apk-key')
        const interrupted = ++count === 2
        let started = false
        const reply = (serverContent) => s.send(Buffer.from(JSON.stringify({ serverContent })))
        s.onMessage((data) => {
          const { setup, realtimeInput } = JSON.parse(data)
          if (setup) {
            assert.equal(setup.model, 'models/gemini-transcribe-live-1')
            assert.deepEqual(setup.generationConfig.responseModalities, ['TEXT'])
            assert.deepEqual(setup.inputAudioTranscription, {
              languageCodes: ['ru-RU'],
              customVocabulary: ['линейная алгебра'],
            })
            assert.equal(setup.realtimeInputConfig.automaticActivityDetection.disabled, true)
            s.send(JSON.stringify({ setupComplete: {} }))
          } else if (realtimeInput.activityStart) started = true
          else if (realtimeInput.activityEnd) {
            reply({ inputTranscription: { text: ' диктовки', finished: true }, turnComplete: true })
          } else {
            assert.ok(started)
            assert.equal(realtimeInput.audio.mimeType, 'audio/pcm;rate=16000')
            const pcm = Buffer.from(realtimeInput.audio.data, 'base64')
            assert.ok(pcm.length > 0 && pcm.length <= 3200 && pcm.length % 2 === 0)
            if (interrupted) {
              reply({ interimInputTranscription: { text: 'Незавершённая фраза' } })
              s.close()
              return
            }
            if (++frames === 1) reply({ interimInputTranscription: { text: 'Начало' } })
            if (frames === 6) reply({ inputTranscription: { text: 'Тест' } })
          }
        })
      })
    } else if (!online)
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
    await page.getByLabel('Gemini API').fill(apk ? 'synthetic-apk-key' : 'test-only')
    await btn('Подключить').click()
    await page.getByText(/Ключ проверен/).waitFor()
    await page.getByPlaceholder('Имена и термины через запятую').fill('линейная алгебра')
    if (live) {
      const picker = page.getByLabel('Диктовка', { exact: false }).first()
      if (apk) assert.equal(await picker.innerText(), 'После отпускания')
      await picker.click()
      if (apk) await page.getByText('В реальном времени', { exact: true }).click()
      else await page.locator('[data-value=live]').click()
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
    if (apk) {
      await page.evaluate(() => {
        const capture = navigator.mediaDevices.getUserMedia
        window.requests = []
        navigator.mediaDevices.getUserMedia = async (options) => {
          window.requests.push(options)
          if (window.mode === 'deny') throw new DOMException('Denied', 'NotAllowedError')
          if (window.mode === 'release') await new Promise((resolve) => (window.finishRequest = resolve))
          if (window.mode === 'retry' && options.audio === true) return capture()
          throw new DOMException('Could not start audio source', 'NotReadableError')
        }
        window.mode = 'deny'
      })
      await page.mouse.down()
      await page.getByText(/Нет доступа к микрофону/).waitFor()
      await page.mouse.up()
      assert.equal(await page.evaluate(() => window.requests.length), 1)
      await page.evaluate(() => (window.mode = 'release'))
      await page.mouse.down()
      await page.mouse.up()
      await page.evaluate(() => window.finishRequest())
      await page.locator('.voiceStatus').waitFor({ state: 'hidden' })
      assert.equal(await page.evaluate(() => window.requests.length), 2)
      await page.evaluate(() => (window.mode = 'busy'))
      await page.mouse.down()
      await page.locator('.voiceStatus').waitFor({ state: 'hidden' })
      await page.mouse.up()
      assert.equal(await page.evaluate(() => window.requests.length), 4)
      assert.match(await page.locator('.toast').innerText(), /микрофон.*друг/i)
      assert.equal(count, 0)
      await page.evaluate(() => (window.mode = 'retry'))
    }
    const press = Date.now()
    await page.mouse.down()
    await page.getByText('Слушаю', { exact: true }).waitFor()
    const listening = Date.now() - press
    // Android may hit the composer instead of the original target after the status row appears.
    const menuCancelled = () =>
      page.locator('.composer').evaluate((el) =>
        !el.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true })),
      )
    assert.equal(await menuCancelled(), true)
    const cancelledTouch = (selector) =>
      page.locator(selector).evaluate((el) =>
        !el.dispatchEvent(new Event('touchstart', { bubbles: true, cancelable: true })),
      )
    assert.equal(await cancelledTouch('.composer .mic'), true)
    assert.equal(await cancelledTouch('.composer textarea'), false)
    if (apk) assert.deepEqual(await page.evaluate(() => window.requests.slice(5)), [{ audio: true }])
    if (apk) await page.locator('.voicePreview').filter({ hasText: 'Начало' }).waitFor()
    await page.waitForTimeout(online ? 8170 : 980)
    assert.equal(await page.getByLabel('Сообщение').inputValue(), '')
    if (!live) assert.equal(count, 0)
    if (live && !online) assert.ok(frames >= 4)
    const release = Date.now()
    await page.mouse.up()
    await page.waitForFunction(() => !document.querySelector('.voiceStatus'), null, { timeout: 93000 })
    const elapsed = Date.now() - release
    assert.equal(await menuCancelled(), false)
    const text = await page.getByLabel('Сообщение').inputValue()
    const first = await page.evaluate(() => window.seen)
    console.log({
      live,
      ...(apk && { apk }),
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
        assert.equal(await page.locator('.exchange').count(), 0)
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
