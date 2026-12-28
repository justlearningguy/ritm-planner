import { DateTime as D, IANAZone, Settings } from 'luxon'
import { z } from 'zod'
export const detected = () => Intl.DateTimeFormat().resolvedOptions().timeZone
export const zone = () => D.local().zoneName
export function useZone(tz) {
  if (!IANAZone.isValidZone(tz)) throw Error('Выберите часовой пояс из списка')
  Settings.defaultZone = tz
}
export const day = (d = D.local()) => d.toISODate()
export const add = (s, n) => day(D.fromISO(s).plus({ days: n }))
export const fmt = (s, format = 'd MMMM yyyy') => (s ? D.fromISO(s).setLocale('ru').toFormat(format) : '')
export const cap = (s) => s.charAt(0).toUpperCase() + s.slice(1)
export const uid = () => crypto.randomUUID()
export const tintNames = ['Фиолетовый', 'Оранжевый', 'Зелёный', 'Синий', 'Розовый', 'Красный']
export const statuses = ['В планах', 'В работе', 'Готово', 'Отменено']
export const repeats = {
  none: 'Без повтора',
  daily: 'Каждый день',
  work: 'По будням',
  weekly: 'Каждую неделю',
  monthly: 'Каждый месяц',
  yearly: 'Каждый год',
}
export const blank = (p = {}) => ({
  id: uid(),
  type: 'task',
  title: '',
  date: '',
  time: '',
  zone: zone(),
  duration: 0,
  place: '',
  notes: '',
  priority: 0,
  project: '',
  tags: '',
  deadline: '',
  steps: [],
  status: 0,
  alerts: [],
  repeat: 'none',
  until: '',
  snooze: 0,
  exceptions: {},
  ...p,
})
const date = z.union([z.literal(''), z.iso.date()])
const base = z.object({
  id: z.string().regex(/^[A-Za-z0-9_-]{1,90}$/),
  type: z.enum(['task', 'event', 'project', 'fact']),
  title: z.string().trim().min(1).max(500),
  date,
  time: z.string().regex(/^$|^([01]\d|2[0-3]):[0-5]\d$/),
  zone: z.string().refine((x) => IANAZone.isValidZone(x)),
  duration: z.int().min(0).max(10080),
  place: z.string(),
  notes: z.string(),
  tint: z
    .int()
    .min(0)
    .max(tintNames.length - 1)
    .nullable()
    .optional(),
  priority: z.int().min(0).max(3),
  project: z.string(),
  tags: z.string(),
  deadline: date,
  steps: z.array(z.object({ title: z.string(), done: z.boolean() })),
  status: z.int().min(0).max(3),
  alerts: z.array(z.int().min(0).max(10080)).max(12),
  repeat: z.enum(Object.keys(repeats)),
  until: date,
  snooze: z.int().nonnegative(),
  deleted: z.boolean().optional(),
  source: z.string().optional(),
  memory: z
    .object({
      kind: z.enum(['promise', 'agreement', 'person', 'birthday', 'thing', 'decision', 'idea', 'prep']),
      created: z.iso.date(),
      person: z.string().trim().max(100).optional(),
      interval: z.int().min(0).max(365).optional(),
      link: z.string().max(120).optional(),
    })
    .optional(),
  lesson: z.int().min(1).max(30).optional(),
  window: z
    .object({ start: z.iso.date(), end: z.iso.date() })
    .refine((w) => w.start <= w.end)
    .nullable()
    .optional(),
  offset: z.number().optional(),
})
export function moment(r) {
  if (!r.date || !r.time) return null
  const d = D.fromISO(r.date + 'T' + r.time, { zone: r.zone })
  if (!d.isValid || d.toFormat('HH:mm') !== r.time) return null
  const options = d.getPossibleOffsets()
  return options.length > 1 ? options.find((a) => a.offset === r.offset) || null : d
}
function valid(r) {
  const m = r.memory
  if (m && !r.deleted) {
    const fact = ['thing', 'person', 'birthday', 'decision', 'idea'].includes(m.kind)
    if (
      fact !== (r.type === 'fact') ||
      (!fact && r.type !== 'task' && !(m.kind === 'agreement' && r.type === 'event'))
    )
      throw Error('Неверный тип записи памяти')
    if (m.kind === 'birthday' && !r.date) throw Error('Укажите день рождения')
    if (m.kind === 'thing' && !r.place.trim()) throw Error('Укажите место')
  }
  if ((r.type === 'event' || r.time || r.repeat !== 'none') && !r.date) throw Error('Укажите дату')
  if (r.time && !moment(r))
    throw Error('Проверьте время и пояс. При переводе часов выберите однозначное время.')
  if (r.alerts.length && !r.time) throw Error('Укажите время для напоминания')
  if (r.until && r.until < r.date) throw Error('Конец повтора раньше начала')
  if (r.project === r.id) throw Error('Нельзя вложить проект в себя')
}
export function check(raw) {
  const res = base.extend({ exceptions: z.record(z.iso.date(), base) }).safeParse(raw)
  if (!res.success) throw Error('Проверьте поля записи (' + res.error.issues[0].path.join('.') + ')')
  const r = res.data
  if (Object.hasOwn(Object.prototype, r.id)) throw Error('Недопустимый идентификатор')
  valid(r)
  for (const x of Object.values(r.exceptions)) {
    valid(x)
    if (x.id !== r.id || x.type !== r.type) throw Error('Ошибка в повторении')
  }
  return r
}
export const active = (r) => r && !r.deleted && ['task', 'event'].includes(r.type)
export const key = (r) => r.id + (r.origin ? '@' + r.origin : '')
export function occurs(r, s) {
  if (!s || s < r.date || (r.until && s > r.until)) return false
  const t = D.fromISO(s),
    b = D.fromISO(r.date)
  switch (r.repeat) {
    case 'daily':
      return true
    case 'work':
      return t.weekday <= 5
    case 'weekly':
      return t.weekday === b.weekday
    case 'monthly':
      return t.day === b.day
    case 'yearly':
      return t.month === b.month && t.day === b.day
    default:
      return s === r.date
  }
}
export function occurrence(r, s) {
  if (!s) return r
  if (!r.exceptions[s] && !occurs(r, s)) throw Error('Вхождение не найдено')
  return { ...(r.exceptions[s] || r), date: r.exceptions[s]?.date || s, exceptions: {}, origin: s }
}
export function display(r, tz = zone()) {
  const d = moment(r)?.setZone(tz)
  return { ...r, localDate: d?.toISODate() || r.date, localTime: d?.toFormat('HH:mm') || r.time }
}
export function expand(rows, start, end, tz = zone()) {
  const out = []
  function put(x) {
    if (x.deleted) return
    const a = display(x, tz)
    if (!a.localDate || (a.localDate >= start && a.localDate <= end)) out.push(a)
  }
  for (const r of rows.filter(active)) {
    if (r.repeat === 'none') {
      put(r)
      continue
    }
    const last = add(end, 1)
    for (let s = add(start, -1); s <= last; s = add(s, 1))
      if (!r.exceptions[s] && occurs(r, s)) put(occurrence(r, s))
    for (const s in r.exceptions) put(occurrence(r, s))
  }
  return out.sort((a, b) => (a.localDate + a.localTime).localeCompare(b.localDate + b.localTime))
}
export function edit(root, instance, patch, series = false) {
  if (!root || (root.deleted && patch.deleted !== false)) throw Error('Запись удалена')
  if (
    ['date', 'time', 'zone', 'alerts', 'status'].some((k) => k in patch && patch[k] !== instance[k]) &&
    !('snooze' in patch)
  )
    patch = { ...patch, snooze: 0 }
  if (!instance.origin || series) {
    if (series && patch.deleted === true) return check({ ...root, deleted: true })
    const r = { ...root, ...patch }
    if (series && instance.origin && patch.date)
      r.date = day(
        D.fromISO(root.date).plus({ days: D.fromISO(patch.date).diff(D.fromISO(instance.date), 'days').days }),
      )
    if (
      root.repeat !== 'none' &&
      Object.keys(root.exceptions).length &&
      (r.date !== root.date || r.repeat !== root.repeat)
    )
      throw Error('Есть изменённые вхождения. Меняйте дату отдельно или завершите серию.')
    return check(r)
  }
  const x = { ...instance, ...patch, repeat: 'none', until: '' }
  return check({ ...root, exceptions: { ...root.exceptions, [instance.origin]: x } })
}
export function alarms(r) {
  if (!active(r) || r.status >= 2) return []
  const t = moment(r)?.toMillis()
  return [...new Set([...(t ? r.alerts.map((m) => t - m * 60000) : []), r.snooze].filter(Boolean))].sort(
    (a, b) => a - b,
  )
}
export function describe(r) {
  const x = display(r),
    when = [fmt(x.localDate, 'd MMM yyyy'), x.localTime, x.place].filter(Boolean).join(' · ')
  const bells = alarms(x).map((t) => D.fromMillis(t).setLocale('ru').toFormat('dd.MM.yyyy HH:mm'))
  return [
    x.title,
    when || 'Без срока',
    x.repeat !== 'none' && repeats[x.repeat],
    x.status >= 2 ? statuses[x.status] : bells.length ? 'Сигнал ' + bells.join(', ') : 'Без сигнала',
  ]
    .filter(Boolean)
    .join(' · ')
}
export function backup(data) {
  return { version: 2, rows: Object.values(data.rows), settings: data.settings, filters: data.filters }
}
export function restore(b) {
  if (![1, 2].includes(b.version) || !Array.isArray(b.rows)) throw Error('Неизвестный формат копии')
  const rows = b.rows.map((r) => check(b.version === 1 ? blank(r) : r))
  if (new Set(rows.map((r) => r.id)).size !== rows.length) throw Error('Повтор идентификатора')
  const settings = z
    .object({
      tz: z.string().refine((v) => IANAZone.isValidZone(v)),
      dark: z.boolean(),
      simple: z.boolean(),
      briefing: z.enum(['off', '07:00', '08:00', '09:00', '10:00', '11:00']),
      suggestions: z.boolean(),
      sound: z.boolean(),
      delay: z.int().positive().max(1440),

      model: z.enum(['auto', 'gemini-3.1-flash-lite', 'gemini-3.5-flash-lite']),
    })
    .partial()
    .parse(b.settings || {})
  return { rows, settings, filters: z.array(z.string()).parse(b.filters || []) }
}
