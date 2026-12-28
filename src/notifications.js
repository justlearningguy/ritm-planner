import { DateTime as D } from 'luxon'
import { active, add, alarms, day, expand, key, moment, occurrence } from './core.js'
import { routines } from './routines.js'
import { windowDue } from './smart.js'

function rowFor(rows, target) {
  const [id, origin] = target.split('@')
  const root = rows[id]
  return root?.exceptions[origin] || root
}

export function notificationFor(message, state) {
  const silent = !state.settings.sound
  if (message.alarm) {
    const row = rowFor(state.rows, message.keys[0])
    return { title: row?.title || message.reply, body: row?.place || 'Ритм', silent }
  }
  function titles(keys) {
    const names = keys.map((k) => rowFor(state.rows, k)?.title).filter(Boolean)
    return names.slice(0, 3).join(', ') + (names.length > 3 ? ' и ещё ' + (names.length - 3) : '')
  }
  if (message.briefGroups) {
    const lines = message.briefGroups.map((group) => group.title + ' · ' + titles(group.keys))
    if (message.facts?.length) lines.push('День рождения · ' + titles(message.facts))
    return { title: 'Утренний бриф', body: lines.join('\n') || message.reply, silent }
  }
  return { title: message.reply, body: titles(message.keys || message.facts || []) || 'Ритм', silent }
}

function planRoutines(state, now, items, enqueue) {
  const { settings } = state
  const suggestions = settings.suggestions !== false
  const briefing = settings.briefing || '08:00'
  if (!suggestions && briefing === 'off') return
  // Only check times when eligibility can change. Simulate delivery without writing to the chat.
  const chat = state.chat.filter((m) => m.auto || m.id?.startsWith('routine:'))
  const candidates = new Set()
  const through = +now.startOf('day').plus({ days: 7 })
  const busy = []
  function suggestAfter(at) {
    if (at < +now || at >= through) return
    for (const [start, end] of busy) {
      if (at < start) break
      if (at < end) at = end
    }
    const hour = D.fromMillis(at).hour
    if (hour >= 9 && hour < 21 && at < through) candidates.add(at)
  }
  function afterMessage(m) {
    if (!suggestions || !m.auto || !m.at) return
    suggestAfter(m.at + 45 * 60000)
    if (m.proposal?.kind === 'move' || m.proposal?.kind === 'prep')
      suggestAfter(+D.fromMillis(m.at).plus({ days: 2 }))
  }
  if (suggestions) {
    const changes = []
    for (const row of items) {
      if (!active(row) || row.status >= 2) continue
      if (row.snooze) changes.push(row.snooze)
      if (!row.time) continue
      const start = +moment(row)
      const end = start + (row.duration || 30) * 60000
      if (end <= +now || start >= through) continue
      busy.push([start - 10 * 60000, end])
      if (row.type === 'task') changes.push(end)
    }
    busy.sort((a, b) => a[0] - b[0])
    for (const at of changes) suggestAfter(at)
    for (const m of chat) afterMessage(m)
  }
  for (let i = 0; i < 7; i++) {
    const date = day(now.plus({ days: i }))
    if (briefing !== 'off') candidates.add(Math.max(+now, +D.fromISO(date + 'T' + briefing)))
    if (suggestions) suggestAfter(Math.max(+now, +D.fromISO(date + 'T09:00')))
  }
  while (candidates.size) {
    const at = Math.min(...candidates)
    candidates.delete(at)
    for (const message of routines({ ...state, chat }, D.fromMillis(at))) {
      enqueue(message)
      chat.push(message)
      afterMessage(message)
    }
  }
}

function planWindow(row, last, now, enqueue) {
  for (let i = 0; i < 7; i++) {
    const date = day(now.plus({ days: i }))
    if (!windowDue(row, date, last)) continue
    const at = i ? +D.fromISO(date + 'T09:00') : +now
    enqueue({ id: 'window:' + row.id + ':' + date, alarm: at, at, keys: [row.id], reply: 'Напоминание' })
    last = date
  }
}

export function notificationPlan(state, now = D.local()) {
  const rows = Object.values(state.rows)
  const seen = new Set(state.chat.map((m) => m.id))
  const plan = []
  function enqueue(message) {
    const { id, at } = message
    if (seen.has(id)) return
    seen.add(id)
    plan.push({ id, at, ...notificationFor(message, state), message })
  }
  const date = day(now)
  const until = +now.plus({ days: 30 })
  function schedule(row) {
    for (const alarm of alarms(row)) {
      if (alarm < +now - 3600000 || (row.origin && alarm >= until && alarm !== row.snooze)) continue
      const target = key(row)
      const tag = target + '#' + alarm
      if (!state.seen?.[tag])
        enqueue({ id: 'alarm:' + tag, alarm, at: Math.max(+now, alarm), keys: [target], reply: 'Напоминание' })
    }
  }
  // An alert can precede the occurrence by a week. Snoozes can outlive the entire series.
  const series = rows.filter((r) => r.repeat !== 'none')
  const items = expand(series, add(date, -7), add(date, 37))
  for (const row of items) schedule(row)
  for (const row of rows) {
    if (row.deleted) continue
    if (row.window) planWindow(row, state.nudged?.[row.id], now, enqueue)
    if (row.repeat === 'none') {
      schedule(row)
      items.push(row)
    } else
      for (const [origin, exception] of Object.entries(row.exceptions))
        if (exception.snooze) schedule(occurrence(row, origin))
  }
  planRoutines(state, now, items, enqueue)
  return plan.sort((a, b) => a.at - b.at)
}
