import { keyStore } from './key-store.js'
import { openDB } from 'idb'
import { check, uid, useZone } from './core.js'
import { standaloneSession } from './standalone.js'
export const standalone = !!window.RitmAndroid || location.hostname.endsWith('.github.io')
const session = standalone ? standaloneSession(fetch, !!window.RitmAndroid, keyStore(window.RitmAndroid)) : null
export const rememberedKey = () => session?.remembered()
await session?.restore()
export const openAndroidLive = window.RitmAndroid ? session.openLive : null
const db = openDB('ritm', 2, {
  upgrade(db, old) {
    if (!old) db.createObjectStore('state')
    if (old < 2) db.createObjectStore('media')
  },
})
const channel = new BroadcastChannel('ritm')
let snapshot,
  notify = () => {}
const fresh = () => ({
  rows: {},
  rev: {},
  dirty: {},
  conflicts: {},
  history: [],
  receipts: {},
  chat: [],
  filters: [],
  draft: '',
  clips: [],
  settings: { sound: true, delay: 10, model: 'auto' },
})
export async function load() {
  show({ ...fresh(), ...(await (await db).get('state', 1)) })
}
function show(s) {
  session?.apply(s)
  snapshot = s
  if (s.settings.tz) useZone(s.settings.tz)
  notify()
}
channel.onmessage = load
export const get = () => snapshot
export function subscribe(fn) {
  notify = fn
  return () => {
    notify = () => {}
  }
}
export const media = async (id, blob) => {
  const d = await db
  if (blob === null) return d.delete('media', id)
  if (blob === undefined) {
    const saved = await d.get('media', id)
    // Existing installations store raw Blob/File objects.
    return saved?.buffer instanceof ArrayBuffer ? new Blob([saved.buffer], { type: saved.type }) : saved
  }
  // WebKit can reject file-backed Blob objects when cloning them into IndexedDB.
  const buffer = await blob.arrayBuffer()
  return d.put('media', { buffer, type: blob.type }, id)
}
export async function mutate(fn) {
  const tx = (await db).transaction('state', 'readwrite')
  const st = { ...fresh(), ...(await tx.store.get(1)) }
  delete st.settings.simple
  delete st.settings.toggle
  delete st.settings.ai
  delete st.settings.engine
  delete st.settings.size
  delete st.token
  delete st.usage
  session?.apply(st)
  fn(st)
  if (session) {
    delete st.cloudReady
    if (!window.RitmAndroid) delete st.voiceLive
  }
  await tx.store.put(st, 1)
  await tx.done
  show(st)
  channel.postMessage(1)
  return st
}
export const prefs = (p) => mutate((s) => Object.assign(s.settings, p))
export const same = (a, b) => JSON.stringify(a) === JSON.stringify(b)
export function write(s, rows, expected, op = uid(), prefs, baseline) {
  if (s.receipts[op]) return
  const changes = {}
  for (const raw of rows) {
    const r = check(raw),
      id = r.id
    if (!same(s.rows[id], expected[id])) throw Error('Запись уже изменилась. Откройте её заново.')
    if (s.conflicts[id]) throw Error('Сначала разрешите конфликт в настройках')
    changes[id] = { prev: s.rows[id], next: r }
    s.rows[id] = r
    s.dirty[id] = uid()
  }
  for (const r of rows) {
    const seen = new Set([r.id])
    let p = r.project
    while (p) {
      if (seen.has(p)) throw Error('Цикл вложенности проектов')
      seen.add(p)
      p = s.rows[p]?.project
    }
  }
  let settings
  if (prefs) {
    const prev = {}
    for (const k of Object.keys(prefs)) {
      if (s.settings[k] !== baseline[k]) throw Error('Настройки уже изменились. Повторите запрос.')
      prev[k] = s.settings[k]
    }
    Object.assign(s.settings, prefs)
    settings = { prev, next: prefs }
  }
  if (rows.length || settings) {
    s.history = [{ op, changes, settings }, ...s.history].slice(0, 30)
    s.receipts[op] = true
    if (rows.length) s.hideExamples = true
  }
}
export const commit = (rows, expected = snapshot.rows, op) => mutate((s) => write(s, rows, expected, op))
export function undo(op) {
  return mutate((s) => {
    const entry = s.history.find((h) => !op || h.op === op)
    if (!entry) throw Error('Действие недоступно')
    const rows = [],
      expected = {}
    for (const [id, { prev, next }] of Object.entries(entry.changes)) {
      rows.push(prev || { ...next, deleted: true })
      expected[id] = next
    }
    if (entry.settings) {
      for (const [k, v] of Object.entries(entry.settings.next))
        if (s.settings[k] !== v) throw Error('Настройки уже изменились.')
      Object.assign(s.settings, entry.settings.prev)
    }
    if (rows.length) {
      write(s, rows, expected)
      s.history.shift()
    }
    s.history = s.history.filter((h) => h !== entry)
    for (const msg of s.chat) if (msg.id === entry.op) msg.undone = true
  })
}
export async function api(path, body, onRetry) {
  if (session) return session.api(path, body, onRetry)
  const r = await fetch('/api/' + path, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(path === 'gemini' && !body.audio && !body.photo ? 190000 : 90000),
  })
  const data = await r.json()
  if (!r.ok) throw Error(data.error || 'Ошибка сервера')
  return data
}
let syncing
export function sync() {
  if (!snapshot.syncAvailable || !snapshot.settings.sync || !navigator.onLine) return
  if (syncing) return syncing
  const snap = snapshot
  const changes = Object.entries(snap.dirty)
    .filter(([id]) => !snap.conflicts[id] && snap.rows[id].type !== 'fact')
    .map(([id, op]) => ({ row: snap.rows[id], op, rev: snap.rev[id] || 0 }))
  syncing = api('sync', { changes })
    .then(({ items }) =>
      mutate((s) => {
        if (!s.syncAvailable || !s.settings.sync) return
        for (const { row, rev, op } of items) {
          const id = row.id
          if (s.rev[id] === rev) continue
          if (s.dirty[id] && s.dirty[id] !== op && !same(s.rows[id], row)) {
            if (snap.dirty[id] !== op) s.conflicts[id] = { row, rev }
            else s.rev[id] = rev
            continue
          }
          s.rows[id] = check(row)
          s.rev[id] = rev
          delete s.dirty[id]
          delete s.conflicts[id]
        }
        s.lastSync = Date.now()
        s.syncError = ''
      }),
    )
    .catch((e) =>
      mutate((s) => {
        s.syncError = e.message
      }),
    )
    .finally(() => {
      syncing = null
    })
  return syncing
}
export function resolve(id, local) {
  return mutate((s) => {
    const { row, rev } = s.conflicts[id]
    if (!local) {
      s.rows[id] = row
      delete s.dirty[id]
    } else s.dirty[id] = uid()
    s.rev[id] = rev
    delete s.conflicts[id]
  }).then(sync)
}
