import test from 'node:test'
import assert from 'node:assert/strict'
import { gemini } from '../gemini.js'

const turn = { text: 'Расскажи о космосе', model: 'auto', ctx: { items: [] } }
const frame = (part, finishReason) =>
  'data: ' + JSON.stringify({ candidates: [{ content: { parts: [part] }, finishReason }] }) + '\r\n\r\n'
const stream = (s) => new Response(s, { headers: { 'content-type': 'text/event-stream' } })

test('Чат повторяет зависший запрос с другой моделью, собирает ответ по частям', async () => {
  const urls = []
  const result = await gemini(
    turn,
    async (url) => {
      urls.push(url)
      if (urls.length === 1) throw new DOMException('timeout', 'TimeoutError')
      return stream(frame({ text: 'Две ' }) + frame({ text: 'звезды' }, 'STOP'))
    },
    'mock',
  )
  assert.equal(result.text, 'Две звезды')
  assert.equal(urls.length, 2)
  assert.match(urls[0], /3\.1-flash-lite:streamGenerateContent\?alt=sse/)
  assert.match(urls[1], /3\.5-flash-lite:/)
  assert.equal(result.model, 'gemini-3.5-flash-lite')
})
test('Оборванные действия отбрасываются, ручная модель не переключается', async () => {
  const model = 'gemini-3.5-flash-lite'
  let count = 0
  const op = { functionCall: { name: 'apply', args: { operations: [{ action: 'create', title: 'Тест' }] } } }
  const result = await gemini(
    { ...turn, model },
    async (url) => {
      assert.ok(url.includes(model))
      return stream(frame(op, ++count === 1 ? undefined : 'STOP'))
    },
    'mock',
  )
  assert.equal(count, 2)
  assert.equal(result.operations.length, 1)
})
test('При кратковременных ошибках максимум две попытки, для лимитов и медиа одна', async () => {
  for (const [status, extra, n] of [
    [503, {}, 2],
    [408, {}, 2],
    [403, {}, 1],
    [429, {}, 1],
    [503, { audio: 'abc' }, 1],
    [503, { photo: { mimeType: 'image/png', data: 'abc' } }, 1],
  ]) {
    let count = 0
    await assert.rejects(
      gemini(
        { ...turn, ...extra },
        async () => {
          count++
          return new Response('', { status })
        },
        'mock',
      ),
    )
    assert.equal(count, n, String(status))
  }
})
test('Реплики имеют роли, карточки привязаны к диалогу, фотоинструкций в тексте нет', async () => {
  const ctx = {
    items: [{ key: 'real' }],
    history: [
      { user: 'Покажи', assistant: '', keys: ['real'] },
      { user: 'Где?', assistant: 'В парке' },
    ],
  }
  await gemini(
    { ...turn, ctx },
    async (_, init) => {
      const body = JSON.parse(init.body)
      assert.deepEqual(
        body.contents.map((t) => t.role),
        ['user', 'model', 'user', 'model', 'user'],
      )
      assert.match(body.contents[1].parts[0].text, /k0/)
      assert.equal(body.contents[3].parts[0].text, 'В парке')
      assert.doesNotMatch(body.systemInstruction.parts[0].text, /расписание звонков/)
      assert.equal(JSON.parse(body.contents.at(-1).parts[0].text).ctx.history, undefined)
      return stream(frame({ text: 'ok' }, 'STOP'))
    },
    'mock',
  )
})

test('Медленный ответ с прогрессом через 30 и 60 секунд не обрывается', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] })
  let calls = 0
  const reply = gemini(
    turn,
    async (_, init) => {
      calls++
      return new Response(
        new ReadableStream({
          start(c) {
            init.signal.addEventListener('abort', () => c.error(init.signal.reason))
            const enc = new TextEncoder()
            setTimeout(() => c.enqueue(enc.encode(frame({ text: 'Первый ' }))), 30000)
            setTimeout(() => c.enqueue(enc.encode(frame({ text: 'второй' }, 'STOP'))), 60000)
          },
        }),
        { headers: { 'Content-Type': 'text/event-stream' } },
      )
    },
    'mock',
  )
  for (let i = 0; i < 2; i++) {
    t.mock.timers.tick(30000)
    await new Promise((resolve) => setImmediate(resolve))
  }
  assert.equal((await reply).text, 'Первый второй')
  assert.equal(calls, 1)
})
