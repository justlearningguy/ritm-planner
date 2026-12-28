import test from 'node:test'
import assert from 'node:assert/strict'
import { createServer } from 'node:http'
import { once, EventEmitter } from 'node:events'
import { WebSocket } from 'ws'
import { speechHints, voiceRelay } from '../voice-server.js'
test('Подсказка русского языка и словарь диктовки', () => {
  assert.deepEqual(speechHints(['Python', ' Анна', 'Анна']), {
    languageCodes: ['ru-RU'],
    customVocabulary: ['Python', 'Анна'],
  })
  assert.throws(() => speechHints([{ key: 'secret' }]))
  assert.throws(() => speechHints(['']))
})
test('WebSocket передаёт PCM только после setup, отправляет начало и конец вручную', async () => {
  const server = createServer()
  const key = process.env.GEMINI_API_KEY
  process.env.GEMINI_API_KEY = 'test'
  const remote = new EventEmitter()
  const calls = []
  remote.send = (data) => calls.push(JSON.parse(data))
  remote.readyState = 1
  remote.terminate = () => {}
  const stop = voiceRelay(
    server,
    (req) => req.headers.origin === 'http://localhost',
    () => remote,
  )
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  const url = 'ws://127.0.0.1:' + server.address().port + '/api/dictate'
  try {
    const bad = new WebSocket(url, { origin: 'https://example.org' })
    await once(bad, 'error')
    const ws = new WebSocket(url, { origin: 'http://localhost' })
    await once(ws, 'open')
    const next = async () => JSON.parse((await once(ws, 'message'))[0])
    const attached = new Promise((resolve) => remote.once('newListener', resolve))
    ws.send(JSON.stringify({ words: ['Вуз'] }))
    await attached
    remote.emit('open')
    const setup = calls[0].setup
    assert.equal(setup.realtimeInputConfig.automaticActivityDetection.disabled, true)
    assert.equal(setup.model, 'models/gemini-transcribe-live-1')
    const ready = next()
    remote.emit('message', JSON.stringify({ setupComplete: {} }))
    assert.deepEqual(await ready, { ready: true })
    const eof = new Promise((resolve) => {
      remote.send = (data) => {
        const part = JSON.parse(data)
        calls.push(part)
        if (part.realtimeInput.activityEnd) resolve()
      }
    })
    ws.send(Buffer.alloc(3200))
    ws.send('end')
    await eof
    assert.deepEqual(calls[1].realtimeInput, { activityStart: {} })
    assert.equal(calls[2].realtimeInput.audio.mimeType, 'audio/pcm;rate=16000')
    const output = []
    ws.on('message', (data) => output.push(JSON.parse(data)))
    const closed = once(ws, 'close')
    remote.emit(
      'message',
      JSON.stringify({ serverContent: { inputTranscription: { text: 'Тест' }, turnComplete: true } }),
    )
    await closed
    assert.deepEqual(output, [{ final: 'Тест' }, { done: true }])
  } finally {
    stop()
    server.close()
    if (key === undefined) delete process.env.GEMINI_API_KEY
    else process.env.GEMINI_API_KEY = key
  }
})
