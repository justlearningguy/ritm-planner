import { DateTime } from 'luxon'
import { parse } from './commands.js'
import { day, add } from './core.js'

// Interpret a short answer only while the assistant is waiting for a reminder.
export function answerTime(text) {
  const s = text
    .toLowerCase()
    .replace(/[,.!?]+$/g, '')
    .replace(/^(?:давай|например|пусть будет)\s+/, '')
    .replace(/,?\s+(?:например|пожалуйста)$/, '')
    .replace(/^(?:в|на)\s+/, '')
    .trim()
  if (s.length > 32 || /завтра|сегодня|через|кажд|ежедн/.test(s)) return false
  const parsed = parse('в ' + s)
  return !parsed.title && parsed.wantedTime
}
export function continuing(state, text) {
  return (
    state.pending?.kind === 'newReminder' &&
    (answerTime(text) ||
      /^(?:завтра|сегодня|послезавтра|по утрам|каждое утро|каждый день|утром|вечером|в будни|с понедельника)(?: (?:в |на )?\d{1,2}(?:[:.]\d\d)?(?: утра| вечера)?)?[.!]?$/i.test(
        text,
      ))
  )
}
export function reminderSeries(raw, request, time) {
  const op = { ...raw, time }
  const now = DateTime.local()
  const today = day(now)
  const daily = /по утрам|по вечерам|кажд(?:ое утро|ый день|ый вечер)|ежедневно/i.test(request)
  if (daily && (!op.repeat || op.repeat === 'none')) op.repeat = 'daily'
  let period = op.window
  if (daily && /новогодн.+праздник/i.test(request)) {
    const year = now.year + (today.slice(5) > '01-08' ? 1 : 0)
    period = { start: year + '-01-01', end: year + '-01-08' }
  }
  if (period && op.repeat && op.repeat !== 'none') {
    op.date = period.start
    op.until = period.end
    delete op.window
  }
  if (time) {
    const next = time <= now.toFormat('HH:mm') ? add(today, 1) : today
    if (op.repeat && op.repeat !== 'none') {
      if (!op.date || op.date < next) op.date = next
    } else if (!op.date && !op.window && next === today) op.date = today
    if (!op.alerts?.length) op.alerts = [0]
  }
  return op
}
