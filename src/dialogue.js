import { timetable, photoLessons } from './timetable.js'
import { commandsPlan } from './actions.js'
import { answerTime, continuing, reminderSeries } from './reminder.js'
import { describe, fmt, statuses, repeats, tintNames, occurrence } from './core.js'

const isReminder = /напомн|напомина[йю]|напоминать|будильник/i
const editing =
  /перенес|переноси|поменя|измен|обнови|сдвинь|исправ|удал|отмен|уже существ|для (?:эт|мо)|у (?:эт|мо)/i
const wantsTime = /во сколько|в какое время|когда|уточни.*время|время.*напом/i

export function continueReminder(text, state) {
  const p = state.pending
  if (p?.kind !== 'newReminder') return
  if (/^(?:отмена|отмени|не надо|нет|передумал[а]?|не нужно)[.!]?$/i.test(text))
    return { reply: 'Хорошо, не буду ставить напоминание.' }
  const time = answerTime(text)
  if (!time || !p.ops?.length) return
  return createReminders(
    p.ops.map((o) => ({ ...o, time: o.time || time })),
    state,
    {},
    p.request,
  )
}

function createReminders(ops, state, ctx, request) {
  const prepared = ops.map((o) => reminderSeries(o, request, o.time))
  const pending = { kind: 'newReminder', request, ops: prepared }
  if (prepared.some((o) => !o.time)) return { reply: 'Во сколько напомнить?', pending }
  if (prepared.some((o) => !o.date || (o.until && o.date > o.until)))
    return { reply: 'На какой день поставить напоминание?', pending: { kind: 'newReminder', request } }
  const plan = commandsPlan(
    prepared,
    state,
    {
      items: [],
      projects: Object.values(state.rows).filter((r) => r.type === 'project' && !r.deleted),
      ...ctx,
    },
    request,
  )
  if (plan.rows?.length === 1 && !plan.reply) {
    const r = plan.rows[0]
    if (r.repeat === 'daily' && r.alerts.includes(0))
      plan.reply =
        'Напомню каждый день в ' +
        r.time +
        ' с ' +
        fmt(r.date, 'd MMMM') +
        (r.until ? ' по ' + fmt(r.until, 'd MMMM') : '') +
        '.'
  }
  return plan
}

export function conversationPlan(data, state, ctx, text, photo) {
  let ops = data.operations
  const follow = !photo && continuing(state, text)
  const request = follow ? state.pending.request : text
  const reminder = !photo && (follow || (isReminder.test(text) && !editing.test(text)))
  if (!ops.length) {
    const reply = data.text || data.question || 'Уточни, пожалуйста, что ты имеешь в виду?'
    if (reminder && wantsTime.test(reply)) return { reply, pending: { kind: 'newReminder', request } }
    if (
      /^(?:готово[!.,]?\s*|я )?(?:напомню|добавил[а]? |перен[её]с |изменил |поставил |создал |сохранил |удалил |запомнил |запланировал |добавлено|изменено|установлено)/i.test(
        reply,
      )
    )
      return { reply: 'Запись пока не сохранена. Уточни, что нужно сделать.' }
    return { reply }
  }
  if (
    !photo &&
    /^(?:на сколько|на какое время|во сколько|что|когда|где|покажи|какие|найди|сколько|почему|какой|при ч[её]м|прич[её]м)\s/i.test(
      text,
    )
  )
    return { reply: data.question || 'Я не менял расписание. О какой записи идёт речь?' }
  if (follow && ops.some((o) => o.action !== 'create'))
    return { reply: 'О чём и когда напомнить? Существующие записи не менял.', pending: state.pending }
  if (!photo && answerTime(text) && ops.some((o) => o.target) && !ctx.history?.at(-1)?.keys?.length)
    return { reply: 'К какому делу относится это время?' }
  if (
    reminder &&
    ops.every((o) => o.action === 'create' && o.title && (!o.type || o.type === 'task')) &&
    (follow ||
      ops.some((o) => o.alerts?.length || o.repeat === 'daily') ||
      /по утрам|каждое утро|^напомни/i.test(text))
  ) {
    const time = follow && answerTime(text)
    const plan = createReminders(
      time ? ops.map((o) => ({ ...o, time: o.time || time })) : ops,
      state,
      ctx,
      request,
    )
    if (plan.pending || plan.reply) return plan
    plan.reply = data.reply || data.text || data.question || ''
    return plan
  }
  if (photo) {
    const lessons = photoLessons(ops, text)
    if (lessons?.reply) return lessons
    if (lessons) {
      const plan = commandsPlan(lessons.ops, state, ctx, text, false)
      return { ...plan, verifyImport: true }
    }
  } else {
    const normalized = timetable(ops, text)
    if (normalized.reply) return normalized
    ops = normalized.ops
  }
  const plan = commandsPlan(ops, state, ctx, text, photo)
  plan.reply = [plan.rows?.length && (data.reply || data.text), plan.reply, data.question]
    .filter(Boolean)
    .join('\n')
  return plan
}

const fields = {
  title: 'Название',
  date: 'Дата',
  time: 'Время',
  duration: 'Длительность, мин',
  place: 'Место',
  status: 'Статус',
  alerts: 'За сколько минут напомнить',
  repeat: 'Повтор',
  until: 'До',
  deadline: 'Срок',
  priority: 'Приоритет',
  project: 'Проект',
  tags: 'Метки',
  steps: 'Шаги',
  notes: 'Заметки',
  tint: 'Цвет',
  type: 'Тип',
  zone: 'Часовой пояс',
  snooze: 'Отложено до',
  window: 'Период',
  deleted: 'В корзине',
}
function label(k, v, rows) {
  if (k === 'status') return statuses[v]
  if (k === 'repeat') return repeats[v]
  if (k === 'tint') return tintNames[v] || 'Авто'
  if (k === 'project') return rows[v]?.title || '—'
  if (k === 'deleted') return v ? 'Да' : 'Нет'
  if (k === 'steps') return v.map((s) => (s.done ? '✓ ' : '') + s.title).join(', ') || '—'
  if (k === 'type') return { task: 'Задача', event: 'Событие', fact: 'Факт', project: 'Проект' }[v]
  if (k === 'window' && v) return fmt(v.start) + ' – ' + fmt(v.end)
  if (k === 'snooze') return v ? new Date(v).toLocaleString('ru') : '—'
  if (['date', 'until', 'deadline'].includes(k)) return fmt(v) || '—'
  return String(v ?? '') || '—'
}
export function changes(plan, rows) {
  if (plan.review || !plan.rows?.length || (!plan.verifyImport && !plan.rows.some((r) => rows[r.id]))) return ''
  const all = { ...rows, ...Object.fromEntries(plan.rows.map((r) => [r.id, r])) }
  function diff(old, r) {
    return Object.entries(fields)
      .filter(([k]) => JSON.stringify(old[k]) !== JSON.stringify(r[k]))
      .map(([k, name]) => name + ' · ' + label(k, old[k], rows) + ' → ' + label(k, r[k], all))
      .join('\n')
  }
  return plan.rows
    .map((r) => {
      const old = rows[r.id]
      if (!old) return 'Добавить · ' + describe(r)
      const edits = Object.entries(r.exceptions)
        .filter(([d, x]) => JSON.stringify(old.exceptions[d]) !== JSON.stringify(x))
        .map(([d, x]) => fmt(d) + '\n' + diff(occurrence(old, d), x))
      return [
        old.title + (old.repeat !== 'none' && !edits.length ? ' · вся серия' : ''),
        diff(old, r),
        plan.signalPreview,
        ...edits,
      ]
        .filter(Boolean)
        .join('\n')
    })
    .join('\n\n')
}
