import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { once } from 'node:events'
import webpush from 'web-push'
import { blank, uid } from '../src/core.js'

test('SQLite → перезапуск → планирование Push → повтор безопасен → отложить → завершить', async () => {
  process.env.DATA_DIR = mkdtempSync(join(tmpdir(), 'ritm-server-'))
  process.env.ACCESS_TOKEN = 'test-ritm'
  process.env.PORT = '0'
  process.env.HOST = '127.0.0.1'
  let instance
  const sent = []
  const original = webpush.sendNotification
  webpush.sendNotification = async (sub, body) => sent.push(JSON.parse(body))
  const launch = async (i) => {
    instance = await import('../server.js?instance=' + i)
    if (!instance.listener.listening) await once(instance.listener, 'listening')
  }
  async function post(path, data, auth = true) {
    const r = await fetch('http://127.0.0.1:' + instance.listener.address().port + '/api/' + path, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: auth ? 'Bearer test-ritm' : '' },
      body: JSON.stringify(data),
    })
    if (!auth) {
      assert.equal(r.status, 401)
      return
    }
    assert.equal(r.status, 200)
    return r.json()
  }
  try {
    await launch(1)
    await post('status', {}, false)
    const row = blank({ title: 'Проверить', snooze: Date.now() - 1000 })
    const changes = [{ row, op: uid(), rev: 0 }]
    await post('sync', { changes })
    assert.equal((await post('sync', { changes })).items[0].rev, 1)
    assert.equal(
      (await post('sync', { changes: [{ row: { ...row, title: 'Конфликт' }, op: uid(), rev: 0 }] })).items[0]
        .row.title,
      'Проверить',
    )
    await post('push', {
      id: 'phone',
      sound: true,
      delay: 5,
      sub: { endpoint: 'https://fcm.googleapis.com/fake' },
    })
    await instance.shutdown()
    await launch(2)
    await instance.tick()
    await instance.tick()
    assert.equal(sent.length, 1)
    assert.equal(sent[0].silent, false)
    const a = await post('action', { ...sent[0], action: 'snooze' })
    assert.ok(a.at > Date.now() + 290000)
    assert.deepEqual(await post('action', { ...sent[0], action: 'snooze' }), a)
    await instance.shutdown()
    await launch(3)
    await instance.tick()
    assert.equal(sent.length, 1)
    const first = (await post('sync', { changes: [] })).items[0]
    assert.equal(first.rev, 2)
    assert.equal(first.row.snooze, a.at)
    await post('sync', { changes: [{ op: uid(), rev: 2, row: { ...first.row, snooze: Date.now() - 1000 } }] })
    await instance.tick()
    assert.equal(sent.length, 2)
    await post('action', { ...sent[1], action: 'done' })
    assert.equal((await post('sync', { changes: [] })).items[0].row.status, 2)
  } finally {
    await instance?.shutdown()
    webpush.sendNotification = original
  }
})
