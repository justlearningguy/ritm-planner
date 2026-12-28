import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, existsSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { once } from 'node:events'

test('Локальный Gemini без синхронизации сохраняет ключ между запусками', async (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'ritm-local-'))
  Object.assign(process.env, {
    DATA_DIR: dir,
    HOST: '127.0.0.1',
    PORT: '0',
    ACCESS_TOKEN: '',
    GEMINI_API_KEY: '',
  })
  const realFetch = globalThis.fetch
  const key = 'fake-google-credential'
  let checks = 0
  t.mock.method(globalThis, 'fetch', (url, opts) => {
    assert.equal(new URL(url).hostname, 'generativelanguage.googleapis.com')
    assert.equal(opts.headers['x-goog-api-key'], key)
    checks++
    return Response.json({ models: [{ name: 'models/gemini-transcribe-1' }] })
  })
  for (let i = 0; i < 2; i++) {
    process.env.GEMINI_API_KEY = ''
    const server = await import('../server.js?local=' + i)
    try {
      if (!server.listener.listening) await once(server.listener, 'listening')
      const origin = 'http://127.0.0.1:' + server.listener.address().port
      async function post(path, body = {}) {
        const r = await realFetch(origin + '/api/' + path, {
          method: 'POST',
          headers: { origin, 'Content-Type': 'application/json' },
          body: JSON.stringify(body),
        })
        assert.equal(r.status, 200)
        return r.json()
      }
      const status = await post('status')
      assert.equal(status.syncAvailable, false)
      assert.equal(status.ai, !!i)
      assert.ok(!JSON.stringify(status).includes(key))
      await post('gemini-key', i ? {} : { key })
      assert.equal((await post('status')).ai, true)
      assert.equal(existsSync(join(dir, 'ritm.txt')), false)
    } finally {
      await server.shutdown()
    }
  }
  assert.equal(checks, 2)
})
