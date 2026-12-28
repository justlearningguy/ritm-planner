import { voiceRelay } from './voice-server.js'
import express from 'express'
import { DatabaseSync } from 'node:sqlite'
import { mkdirSync, readFileSync, writeFileSync, existsSync, renameSync } from 'node:fs'
import { randomBytes } from 'node:crypto'
import webpush from 'web-push'
import { gemini } from './gemini.js'
import { check, edit, occurrence, expand, key, alarms, day, add, uid } from './src/core.js'
const dir = process.env.DATA_DIR || 'data'
mkdirSync(dir, { recursive: true, mode: 0o700 })
const file = dir + '/auth.json'
if (!existsSync(file)) writeFileSync(file, JSON.stringify(webpush.generateVAPIDKeys()), { mode: 0o600 })
const auth = JSON.parse(readFileSync(file)),
  token = process.env.ACCESS_TOKEN?.trim()
const keyPath = dir + '/gemini.key'
const envKey = process.env.GEMINI_API_KEY?.trim()
if (!envKey && existsSync(keyPath)) process.env.GEMINI_API_KEY = readFileSync(keyPath, 'utf8').trim()
webpush.setVapidDetails(
  process.env.VAPID_SUBJECT || 'mailto:admin@example.org',
  auth.publicKey,
  auth.privateKey,
)
const db = new DatabaseSync(dir + '/planner.db')
db.exec(`PRAGMA journal_mode=WAL;
 CREATE TABLE IF NOT EXISTS items(id TEXT PRIMARY KEY, rev INTEGER, op TEXT, body TEXT);
 CREATE TABLE IF NOT EXISTS devices(id TEXT PRIMARY KEY, body TEXT);
 CREATE TABLE IF NOT EXISTS sent(id TEXT PRIMARY KEY, at INTEGER);
 CREATE TABLE IF NOT EXISTS actions(id TEXT PRIMARY KEY, result TEXT);`)
const items = () =>
  db
    .prepare('SELECT * FROM items')
    .all()
    .map(({ body, rev, op }) => ({ row: JSON.parse(body), rev, op }))
function save(row, rev, op) {
  db.prepare('INSERT OR REPLACE INTO items VALUES(?,?,?,?)').run(
    row.id,
    rev + 1,
    op,
    JSON.stringify(check(row)),
  )
}
function atomic(fn) {
  db.exec('BEGIN IMMEDIATE')
  try {
    const result = fn()
    db.exec('COMMIT')
    return result
  } catch (e) {
    db.exec('ROLLBACK')
    throw e
  }
}
const app = express()
app.disable('x-powered-by')
app.use((req, res, next) => {
  res
    .set('X-Content-Type-Options', 'nosniff')
    .set('Referrer-Policy', 'no-referrer')
    .set(
      'Content-Security-Policy',
      "default-src 'self'; img-src 'self' blob: data:; media-src 'self' blob:; script-src 'self'; style-src 'self' 'unsafe-inline'; connect-src 'self'; frame-ancestors 'none'; base-uri 'none'",
    )
  next()
})
function localOrigin(req) {
  const { localAddress, remoteAddress, localPort } = req.socket
  const loopback = ['127.0.0.1', '::1']
  const host = req.headers.host
  return (
    loopback.includes(localAddress) &&
    loopback.includes(remoteAddress) &&
    ['localhost', '127.0.0.1', '[::1]'].some((h) => new URL('http://' + h + ':' + localPort).host === host) &&
    req.headers.origin === 'http://' + host &&
    !req.headers.forwarded &&
    !req.headers['x-forwarded-for'] &&
    (!req.headers['sec-fetch-site'] || req.headers['sec-fetch-site'] === 'same-origin')
  )
}
app.use(
  '/api',
  (req, res, next) => {
    res.set('Cache-Control', 'no-store')
    if (token) {
      if (req.headers.authorization !== 'Bearer ' + token)
        return res.status(401).json({ error: 'Нет доступа к серверу.' })
    } else {
      if (
        !localOrigin(req) ||
        req.method !== 'POST' ||
        !req.is('application/json') ||
        !['/status', '/gemini-key', '/gemini'].includes(req.path)
      )
        return res.status(403).json({ error: 'Доступно только из локального приложения.' })
    }
    next()
  },
  express.json({ limit: '18mb' }),
)
app.post('/api/status', (req, res) =>
  res.json({ syncAvailable: !!token, ai: !!process.env.GEMINI_API_KEY, key: auth.publicKey }),
)
app.post('/api/gemini-key', async (req, res) => {
  const supplied = typeof req.body?.key === 'string' ? req.body.key.trim() : ''
  const value = supplied || process.env.GEMINI_API_KEY
  if (!value || !/^[-_a-zA-Z0-9.]{12,512}$/.test(value) || value === token)
    return res.status(400).json({ error: 'Нужен API-ключ Google AI Studio.' })
  if (supplied && envKey && envKey !== supplied)
    return res.status(409).json({ error: 'Ключ задан в GEMINI_API_KEY. Измените его на сервере.' })
  try {
    const r = await fetch('https://generativelanguage.googleapis.com/v1beta/models?pageSize=1000', {
      headers: { 'x-goog-api-key': value },
      redirect: 'error',
      signal: AbortSignal.timeout(12000),
    })
    if (!r.ok)
      return res.status(400).json({
        error:
          r.status === 429
            ? 'Google ограничил проверку. Повторите позже.'
            : 'Google отклонил проверку (' + r.status + '). Проверьте ключ и доступ проекта.',
      })
    const names = (await r.json()).models?.map((m) => m.name)
    if (!names?.length) return res.status(400).json({ error: 'Google не вернул список доступных моделей.' })
    if (supplied && !envKey) {
      const tmp = keyPath + '.' + randomBytes(8).toString('hex')
      writeFileSync(tmp, value, { mode: 0o600, flag: 'wx' })
      renameSync(tmp, keyPath)
      process.env.GEMINI_API_KEY = value
    }
    res.json({ models: names })
  } catch (e) {
    res.status(502).json({
      error:
        e.code === 'EACCES' || e.code === 'ENOSPC'
          ? 'Не удалось сохранить ключ на сервере.'
          : 'Не удалось проверить ключ. Проверьте соединение сервера с Google.',
    })
  }
})
app.post('/api/gemini', async (req, res) => {
  try {
    res.json(await gemini(req.body))
  } catch (e) {
    res.status(502).json({ error: e.message })
  }
})
app.post('/api/sync', (req, res) => {
  const result = atomic(() => {
    for (const { row, rev, op } of req.body.changes) {
      const old = db.prepare('SELECT rev FROM items WHERE id=?').get(row.id)
      if ((old?.rev || 0) === rev && row.type !== 'fact') save(row, rev, op)
    }
    return items()
  })
  res.json({ items: result })
})
const push = (device, payload) =>
  webpush.sendNotification(
    device.sub,
    JSON.stringify({ ...payload, silent: !device.sound, delay: device.delay }),
    { TTL: 3600, urgency: 'high', timeout: 12000 },
  )
app.post('/api/push', async (req, res) => {
  const { id, sub, sound, delay, test } = req.body
  if (!sub) {
    db.prepare('DELETE FROM devices WHERE id=?').run(id)
    return res.json({ ok: true })
  }
  const url = new URL(sub.endpoint)
  if (
    url.protocol !== 'https:' ||
    !/(^|\.)(fcm\.googleapis\.com|push\.services\.mozilla\.com|push\.apple\.com|notify\.windows\.com)$/.test(
      url.hostname,
    ) ||
    url.port
  )
    throw Error('Неизвестная служба Push')
  if (test) await push(req.body, { title: 'Тестовое уведомление', body: 'Ритм • Проверьте звук' })
  db.prepare('INSERT OR REPLACE INTO devices VALUES(?,?)').run(id, JSON.stringify({ id, sub, sound, delay }))
  res.json({ ok: true })
})
app.post('/api/action', (req, res) => {
  const { id, origin, action, rev, tag, delay } = req.body
  const answer = atomic(() => {
    const done = db.prepare('SELECT result FROM actions WHERE id=?').get(tag)
    if (done) return JSON.parse(done.result)
    const entry = items().find((i) => i.row.id === id)
    if (!entry || entry.rev !== rev) throw Error('Запись изменилась. Откройте Ритм и проверьте её.')
    const x = occurrence(entry.row, origin)
    if (!['done', 'snooze'].includes(action) || !alarms(x).some((t) => tag === key(x) + '#' + t))
      throw Error('Сигнал изменился')
    const patch =
      action === 'done' ? { status: 2 } : { snooze: Date.now() + Math.max(1, Math.min(1440, delay)) * 60000 }
    save(edit(entry.row, x, patch), rev, uid())
    const result = { message: patch.snooze ? 'Отложено на ' + delay + ' мин' : 'Выполнено', at: patch.snooze }
    db.prepare('INSERT INTO actions VALUES(?,?)').run(tag, JSON.stringify(result))
    return result
  })
  res.json(answer)
})
let running = false
export async function tick() {
  if (running) return
  running = true
  try {
    const devices = db
      .prepare('SELECT body FROM devices')
      .all()
      .map((x) => JSON.parse(x.body))
    if (!devices.length) return
    const now = Date.now()
    db.prepare('DELETE FROM sent WHERE at<?').run(now - 86400000 * 3)
    for (const { row, rev } of items()) {
      if (!row.alerts.length && !row.snooze && !Object.keys(row.exceptions).length) continue
      if (row.deleted) continue
      const xs = expand([row], add(day(), -2), add(day(), 9))
      if (row.snooze && row.repeat === 'none' && !xs.length) xs.push(row)
      for (const [origin, x] of Object.entries(row.exceptions))
        if (x.snooze && !xs.some((a) => a.origin === origin)) xs.push({ ...x, origin })
      for (const x of xs)
        for (const at of alarms(x)) {
          if (at > now || at < now - 3600000) continue
          const tag = key(x) + '#' + at
          if (db.prepare('SELECT id FROM actions WHERE id=?').get(tag)) continue
          for (const d of devices) {
            const sent = d.id + ':' + tag
            if (db.prepare('SELECT id FROM sent WHERE id=?').get(sent)) continue
            try {
              await push(d, {
                tag,
                at,
                rev,
                id: x.id,
                origin: x.origin,
                title: x.title.slice(0, 120),
                body: x.place.slice(0, 100) || 'Напоминание • Ритм',
              })
              db.prepare('INSERT OR IGNORE INTO sent VALUES(?,?)').run(sent, now)
            } catch (e) {
              if ([404, 410].includes(e.statusCode)) db.prepare('DELETE FROM devices WHERE id=?').run(d.id)
              else console.error('Push', e.statusCode || 'offline')
            }
          }
        }
    }
  } finally {
    running = false
  }
}
const timer = token && setInterval(() => tick().catch(console.error), 10000)
app.use(express.static('dist', { setHeaders: (r) => r.set('Cache-Control', 'no-cache') }))
app.use((err, req, res, next) =>
  res.status(400).json({ error: err.statusCode ? 'Ошибка запроса ' + err.statusCode : err.message }),
)
export const listener = app.listen(Number(process.env.PORT || 4173), process.env.HOST || '127.0.0.1', (err) => {
  if (err) throw err
  console.log('Ритм запущен на порту ' + (process.env.PORT || 4173))
})

const stopVoice = voiceRelay(listener, (req) =>
  token
    ? req.headers.authorization === 'Bearer ' + token && req.headers.origin === 'https://' + req.headers.host
    : localOrigin(req),
)
export async function shutdown() {
  stopVoice()
  clearInterval(timer)
  await new Promise((resolve) => listener.close(resolve))
  db.close()
}
