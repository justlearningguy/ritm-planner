import test from 'node:test'
import assert from 'node:assert/strict'
import { standaloneSession } from '../src/standalone.js'

const key = 'synthetic-key-0123'
const models = ['models/gemini-3.1-flash-lite', 'models/gemini-transcribe-1']
const list = () => Response.json({ models: models.map((name) => ({ name })) })

test('До подключения нет обращений к сети, включая статус и попытки использовать старое согласие', async () => {
  const tab = standaloneSession(() => assert.fail('Неожиданный запрос'))
  const state = { cloudReady: true, voiceLive: true, syncAvailable: true, settings: { sync: true, push: true } }
  tab.apply(state)
  assert.equal(state.cloudReady, false)
  assert.equal(state.voiceLive, false)
  assert.equal(state.syncAvailable, false)
  assert.equal(state.settings.sync, false)
  assert.equal(state.settings.push, false)
  assert.deepEqual(await tab.api('status'), { ai: false, syncAvailable: false })
  await assert.rejects(tab.api('gemini', { key, model: 'auto', text: 'Тест' }), /Подключите/)
  await assert.rejects(tab.api('gemini-key', { key: 'short' }), /ключ/)
  await assert.rejects(tab.api('sync', {}), /сервер/)
})

test('Доступ действует только в подключённой вкладке и не попадает в состояние', async () => {
  const first = standaloneSession(async (url, req) => {
    assert.equal(url, 'https://generativelanguage.googleapis.com/v1beta/models?pageSize=1000')
    assert.equal(req.headers['x-goog-api-key'], key)
    assert.equal(req.redirect, 'error')
    assert.equal(req.body, undefined)
    return list()
  })
  const second = standaloneSession(() => assert.fail('Другая вкладка не подключена'))
  assert.deepEqual(await first.api('gemini-key', { key: ' ' + key + ' ' }), { models })
  assert.deepEqual(await first.api('gemini-key', {}), { models })
  assert.equal((await first.api('status')).ai, true)
  assert.equal((await second.api('status')).ai, false)
  const shared = { settings: {} }
  first.apply(shared)
  assert.equal(shared.cloudReady, true)
  assert.ok(!JSON.stringify(shared).includes(key))
  second.apply(shared)
  assert.equal(shared.cloudReady, false)
  first.apply(shared)
  assert.equal(shared.cloudReady, true)
  await assert.rejects(second.api('gemini', { audio: 'fake' }), /Подключите/)
})

test('Ключ после отказа и пустого списка моделей не открывает доступ', async () => {
  for (const reply of [new Response('', { status: 403 }), Response.json({ models: [] })]) {
    const tab = standaloneSession(async () => reply)
    await assert.rejects(tab.api('gemini-key', { key }), /Google/)
    assert.equal((await tab.api('status')).ai, false)
  }
})

test('Текст и запись передаются через общий адаптер с проверенным ключом только в заголовке', async () => {
  const tab = standaloneSession(async (url, req) => {
    assert.equal(req.headers['x-goog-api-key'], key)
    assert.equal(req.redirect, 'error')
    if (url.endsWith('?pageSize=1000')) return list()
    assert.equal(new URL(url).hostname, 'generativelanguage.googleapis.com')
    assert.ok(!url.includes(key) && !req.body.includes(key))
    const input = JSON.parse(req.body)
    const part = input.contents[0].parts[0]
    if (part.inlineData) {
      assert.match(url, /gemini-transcribe-1:generateContent$/)
      assert.deepEqual(part.inlineData, { mimeType: 'audio/wav', data: 'fake' })
      assert.deepEqual(input.generationConfig.audioTranscriptionConfig, {
        languageCodes: ['ru-RU'],
        customVocabulary: ['Вуз'],
      })
    } else {
      assert.match(url, /gemini-3.1-flash-lite:streamGenerateContent\?alt=sse$/)
      assert.equal(JSON.parse(part.text).request, 'Завтра')
    }
    return Response.json({ candidates: [{ content: { parts: [{ text: 'Ответ' }] } }] })
  })
  await tab.api('gemini-key', { key })
  assert.equal((await tab.api('gemini', { model: 'auto', text: 'Завтра', key: 'ignored' })).text, 'Ответ')
  assert.equal((await tab.api('gemini', { audio: 'fake', words: [' Вуз ', 'Вуз'] })).text, 'Ответ')
})

test('Для прямой диктовки требуется ключ текущего сеанса, режим сохраняется только на Android', async () => {
  const apk = standaloneSession(async () => list(), true)
  const state = { settings: {}, voiceLive: true }
  apk.apply(state)
  assert.equal(state.voiceLive, true)
  assert.throws(() => apk.openLive(), /Подключите/)
  await apk.api('gemini-key', { key })
  apk.apply(state)
  assert.equal(state.cloudReady, true)
  const pages = standaloneSession(async () => list())
  pages.apply(state)
  assert.equal(state.voiceLive, false)
  assert.throws(() => pages.openLive(), /недоступ/)
})

test('Сохранение проверенного ключа между запусками, отказ при замене, удаление без запросов', async () => {
  let saved = ''
  const vault = {
    read: async () => saved,
    save: async (v) => {
      saved = v
    },
    clear: async () => {
      saved = ''
    },
  }
  const a = standaloneSession(async () => list(), true, vault)
  await a.api('gemini-key', { key, remember: true })
  assert.equal(saved, key)
  const bad = standaloneSession(async () => new Response('', { status: 403 }), true, vault)
  await assert.rejects(bad.api('gemini-key', { key: 'another-invalid-key', remember: true }))
  assert.equal(saved, key)
  const b = standaloneSession(() => assert.fail('Запуск должен работать офлайн'), true, vault)
  await b.restore()
  assert.equal((await b.api('status')).ai, true)
  const st = { settings: {} }
  b.apply(st)
  assert.ok(!JSON.stringify(st).includes(key))
  await b.api('forget-key')
  assert.equal(saved, '')
  assert.equal((await b.api('status')).ai, false)
})
