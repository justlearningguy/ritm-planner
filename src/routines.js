import { DateTime as D } from 'luxon'
import { add, blank, check, day, edit, expand, fmt, key, moment, occurrence, zone } from './core.js'
import { slot } from './smart.js'
import { memoryRow } from './memory.js'

const duration = (r) => r.duration || 30
const end = (r) => +moment(r) + duration(r) * 60000
function missed(r, date, now) {
  const due = r.localDate || r.deadline
  return r.type === 'task' && (r.localTime ? end(r) <= +now : due && due < date)
}
const active = (rows, date) =>
  expand(Object.values(rows), add(date, -7), add(date, 2)).filter((r) => r.status < 2)
function overdue(rows, items, date, now) {
  const tasks = items.filter((r) => missed(r, date, now))
  for (const r of Object.values(rows)) {
    if (
      !r.deleted &&
      r.type === 'task' &&
      r.repeat === 'none' &&
      r.status < 2 &&
      r.date &&
      r.date < add(date, -7) &&
      !tasks.some((t) => t.id === r.id)
    )
      tasks.push(r)
  }
  return tasks.sort((a, b) => b.priority - a.priority || b.date.localeCompare(a.date))
}
function birthdays(rows, date) {
  return Object.values(rows).filter(
    (r) => !r.deleted && r.memory?.kind === 'birthday' && r.date.slice(5) === date.slice(5),
  )
}
export function briefing(rows, now = D.local()) {
  const date = day(now),
    items = active(rows, date)
  const remaining = items.filter((r) => r.localTime && r.localDate <= date && end(r) > +now)
  const current = remaining.filter((r) => +moment(r) <= +now)
  const upcoming = items.filter((r) =>
    r.localDate === date
      ? !r.localTime || +moment(r) > +now
      : r.type === 'task' && r.deadline === date && (!r.localDate || r.localDate > date),
  )
  const important = items.filter(
    (r) =>
      r.type === 'task' && (r.deadline === date || (r.priority >= 2 && (!r.localDate || r.localDate === date))),
  )
  const past = overdue(rows, items, date, now)
  const undated = important.filter((r) => !r.localDate && (!r.deadline || r.deadline > date))
  const briefGroups = [
    { title: 'Не завершено в срок', keys: past.map(key) },
    { title: 'Сейчас', keys: current.map(key) },
    { title: 'Предстоит сегодня', keys: upcoming.map(key) },
    { title: 'Важные без даты', keys: undated.map(key) },
  ].filter((group) => group.keys.length)
  const people = birthdays(rows, date)
  const lines = [fmt(date, 'cccc, d MMMM yyyy')]
  if (people.length) lines.push('День рождения у ' + people.map((r) => r.title).join(', '))
  if (important.length) lines.push('В приоритете · ' + important.map((r) => r.title).join(', '))
  let last
  const conflicts = []
  for (const r of remaining.filter((r) => r.duration)) {
    if (last && +moment(r) < end(last)) conflicts.push('«' + last.title + '» и «' + r.title + '»')
    if (!last || end(last) < end(r)) last = r
  }
  if (conflicts.length) lines.push('Пересекаются · ' + conflicts.slice(0, 3).join(', '))
  const keys = briefGroups.flatMap((group) => group.keys)
  if (!keys.length && !people.length) lines.push('На сегодня записей нет.')
  return { reply: lines.join('\n'), cards: keys, briefGroups, facts: people.map((r) => r.id) }
}
export function preparation(r) {
  if (/экзамен|зач[её]т|защит[ауы] (?:диплом|проект)/i.test(r.title))
    return ['Повторить основные темы', 'Подготовить документы и принадлежности', 'Проверить время и аудиторию']
  if (/поездк|перел[её]т|рейс |вылет|путешеств|командировк|поезд (?:в|№)/i.test(r.title))
    return ['Проверить билеты и документы', 'Собрать вещи', 'Рассчитать дорогу до отправления']
  if (/собеседован|презентаци|выступлени/i.test(r.title))
    return ['Проверить материалы', 'Подготовить вопросы', 'Проверить адрес или ссылку']
}
function suggestion(rows, r, kind, now) {
  const target = key(r),
    minutes = kind === 'move' ? duration(r) : 30
  const action = {
    kind,
    target,
    title: r.title,
    date: r.date,
    time: r.time,
    minutes,
    zone: zone(),
    duration: r.duration,
    alerts: r.alerts,
  }
  if (kind !== 'idea') {
    for (let i = 0; i < 3; i++) {
      const date = add(day(now), i)
      if (kind === 'prep' && date > r.localDate) break
      try {
        const time = slot(
          rows,
          kind === 'move' ? target : '',
          date,
          minutes,
          '09:00',
          '21:00',
          +now + 5 * 60000,
        )
        const when = D.fromISO(date + 'T' + time)
        if (kind === 'prep' && +when + minutes * 60000 > +(moment(r) || D.fromISO(r.date))) break
        action.when = { date, time }
        break
      } catch {
        /* Try the next day. */
      }
    }
    if (!action.when) return
  }
  return action
}

export function applySuggestion(rows, a, now = D.local()) {
  const [id, origin] = a.target.split('@'),
    root = rows[id]
  if (!root || root.deleted || a.zone !== zone()) throw Error('Изменились запись или часовой пояс.')
  const r = occurrence(root, origin)
  if (
    r.deleted ||
    r.status >= 2 ||
    a.date !== r.date ||
    a.time !== r.time ||
    a.title !== r.title ||
    a.duration !== r.duration ||
    JSON.stringify(a.alerts) !== JSON.stringify(r.alerts)
  )
    throw Error('Запись изменилась. Проверьте её в карточке.')
  if (a.when) {
    const { date, time } = a.when
    if (
      +D.fromISO(date + 'T' + time) <= +now ||
      slot(rows, a.kind === 'move' ? a.target : '', date, a.minutes, time, '21:00', +now) !== time
    )
      throw Error('Окно уже занято или прошло. Запросите новый вариант в чате.')
  }
  if (a.kind === 'move') {
    const row = edit(root, r, {
      ...a.when,
      zone: zone(),
      duration: a.minutes,
      alerts: r.alerts.length ? r.alerts : [0],
    })
    return { rows: [row], keys: [a.target] }
  }
  if (Object.values(rows).some((x) => !x.deleted && x.memory?.link === a.target))
    throw Error('Задача уже существует.')
  let task
  if (a.kind === 'prep' && r.type === 'event' && preparation(r)) {
    task = memoryRow(
      'prep',
      {
        title: 'Подготовка · ' + r.title,
        ...a.when,
        duration: a.minutes,
        alerts: [0],
        steps: preparation(r).map((title) => ({ title, done: false })),
      },
      null,
      day(now),
    )
  } else if (a.kind === 'idea' && r.memory?.kind === 'idea') {
    task = blank({ title: r.title })
  } else throw Error('Проверьте предложение.')
  if (a.kind === 'prep') task.memory.link = a.target
  else task.source = 'idea:' + a.target
  if (task.source && Object.values(rows).some((x) => !x.deleted && x.source === task.source))
    throw Error('Задача уже существует.')
  return { rows: [check(task)], keys: [task.id] }
}
function candidate(kind, r, a) {
  if (!a) return
  const intro =
    kind === 'move'
      ? 'Перенести незавершённую задачу?'
      : kind === 'prep'
        ? 'Подготовиться заранее?'
        : 'Вернёмся к идее?'
  return { reply: intro, proposal: a, ...(kind === 'idea' ? { facts: [r.id] } : { keys: [key(r)] }) }
}
export function planSuggestion(rows, kind, now = D.local(), skip = new Set()) {
  const date = day(now),
    items = active(rows, date),
    all = Object.values(rows).filter((r) => !r.deleted)
  const pool =
    kind === 'move'
      ? overdue(rows, items, date, now)
      : kind === 'idea'
        ? all.filter((r) => r.memory?.kind === 'idea' && !all.some((t) => t.source === 'idea:' + r.id))
        : items.filter(
            (r) =>
              r.type === 'event' &&
              r.localDate >= date &&
              preparation(r) &&
              !all.some((t) => t.memory?.link === key(r)),
          )
  for (const r of pool) {
    if (skip.has(key(r)) || r.snooze > +now) continue
    const msg = candidate(kind, r, suggestion(rows, r, kind, now))
    if (msg) return msg
  }
}
export function routineRequest(text, rows) {
  const q = text
    .trim()
    .toLowerCase()
    .replace(/[?.!]+$/, '')
  if (/^(?:дай |покажи |сделай |мой )?(?:утренний )?(?:брифинг|сводк[ау] на сегодня|обзор дня)$/.test(q))
    return briefing(rows)
  const kind = /^(?:предложи перенос|куда перенести незаверш[её]нные|перенос просроченных)/.test(q)
    ? 'move'
    : /^(?:к чему подготовиться|помоги подготовиться|что подготовить)(?: сегодня| завтра)?$/.test(q)
      ? 'prep'
      : /^(?:напомни идею|верн[её]мся к идеям)$/.test(q)
        ? 'idea'
        : null
  if (kind) return planSuggestion(rows, kind) || { reply: 'Сейчас нет подходящего предложения.' }
}

// Pure evaluation. Re-run inside the IndexedDB transaction to deduplicate tabs and restarts.
export function routines(state, now = D.local()) {
  const { settings, rows, chat } = state,
    date = day(now),
    clock = now.toFormat('HH:mm')
  const seen = new Set(chat.map((m) => m.id))
  function message(kind, data) {
    return { ...data, id: 'routine:' + kind + ':' + date, auto: true, at: +now }
  }
  const at = settings.briefing || '08:00'
  if (at !== 'off' && clock >= at && clock < '13:00' && !seen.has('routine:brief:' + date)) {
    const b = briefing(rows, now)
    if (b.cards.length || b.facts.length)
      return [message('brief', { reply: b.reply, facts: b.facts, keys: b.cards, briefGroups: b.briefGroups })]
  }
  if (settings.suggestions === false || clock < '09:00' || clock >= '21:00') return []
  const previous = chat.filter((m) => m.auto)
  if (previous.some((m) => +now - m.at < 45 * 60000)) return []
  const items = active(rows, date)
  if (items.some((r) => r.localTime && +moment(r) <= +now + 10 * 60000 && end(r) > +now)) return []
  const sent = (k) => seen.has('routine:' + k + ':' + date)
  if (!sent('birthday') && !sent('brief')) {
    const people = birthdays(rows, date)
    if (people.length)
      return [message('birthday', { reply: 'Сегодня день рождения', facts: people.map((r) => r.id) })]
  }
  for (const kind of ['prep', 'move']) {
    if (sent(kind)) continue
    const skip = new Set(
      previous
        .filter((m) => m.proposal?.kind === kind && m.at > +now.minus({ days: 2 }))
        .map((m) => m.proposal.target),
    )
    const msg = planSuggestion(rows, kind, now, skip)
    if (msg) return [message(kind, msg)]
  }
  if (!sent('tasks')) {
    const tasks = Object.values(rows).filter(
      (r) =>
        !r.deleted &&
        r.type === 'task' &&
        r.status < 2 &&
        r.repeat === 'none' &&
        (!r.time || (r.memory?.kind === 'promise' && end(r) < +now)) &&
        !r.window &&
        r.snooze <= +now &&
        (!r.date || r.date <= date) &&
        (r.memory?.kind === 'promise' ||
          r.memory?.kind === 'agreement' ||
          r.priority >= 2 ||
          (r.deadline && r.deadline <= date) ||
          r.date === date),
    )
    const due = tasks.filter(
      (r) => !previous.some((m) => m.proposal?.target === r.id && day(D.fromMillis(m.at)) === date),
    )
    if (due.length)
      return [
        message('tasks', { reply: 'Сейчас есть свободное время. Что можно закрыть?', keys: due.map(key) }),
      ]
  }
  if (!sent('idea')) {
    const skip = new Set()
    for (const r of Object.values(rows).filter((r) => r.memory?.kind === 'idea')) {
      const last = previous.findLast((m) => m.proposal?.target === r.id)
      if (
        !r.memory.interval ||
        date < add(last ? day(D.fromMillis(last.at)) : r.memory.created, r.memory.interval)
      )
        skip.add(r.id)
    }
    const msg = planSuggestion(rows, 'idea', now, skip)
    if (msg) return [message('idea', msg)]
  }
  return []
}
