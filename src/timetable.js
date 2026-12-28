import { DateTime } from 'luxon'
import { add, day, fmt, zone } from './core.js'

const names = ['понедельник', 'вторник', 'среда', 'четверг', 'пятница', 'суббота', 'воскресенье']
const headings =
  /(?:^|[^а-яё])(понедельник|вторник|сред[ау]|четверг|пятниц[ау]|суббот[ау]|воскресенье|пн|вт|ср|чт|пт|сб|вс)(?=$|[^а-яё])/gi
const weekday = (word) =>
  names.findIndex(
    (name, i) => word === ['пн', 'вт', 'ср', 'чт', 'пт', 'сб', 'вс'][i] || name === word.replace(/у$/, 'а'),
  ) + 1
const classes =
  /(?:^|[^а-яё])(?:пар[аыуе]?|урок[аиов]*|лекци[яиюй]|семинар[ыаов]*|заняти[еяй]|предметы)(?=$|[^а-яё])/i
const homework = /домашн|подготов|сдать|прочита|повтори[ть]|до пары|к паре|купить|задани|сделать|задач[уа]/i
const relative = /(послезавтра|завтра|сегодня)(?![а-яё])/gi
export function calendarFacts() {
  const today = day()
  const label = (i) => {
    const date = add(today, i)
    return date + ' · ' + fmt(date, 'cccc')
  }
  return {
    today: label(0),
    tomorrow: label(1),
    dayAfterTomorrow: label(2),
    nextDays: Array.from({ length: 11 }, (_, i) => label(i + 3)),
  }
}
export function calendarAnswer(text) {
  const q = text
    .toLowerCase()
    .trim()
    .replace(/[.?!]+$/, '')
  if (
    /^(?:какой (?:у (?:тебя|меня) )?часовой пояс|(?:сегодня|завтра) [а-яё]+[.!] какой у тебя часовой пояс)$/.test(
      q,
    )
  )
    return {
      reply:
        'Часовой пояс приложения — ' +
        zone() +
        '. Сегодня ' +
        fmt(day(), 'cccc, d MMMM yyyy') +
        ', завтра ' +
        fmt(add(day(), 1), 'cccc, d MMMM yyyy') +
        '.',
    }
  const dates = [...q.matchAll(relative)]
  if (dates.length !== 1) return
  const word = dates[0][1]
  const date = add(day(), ['сегодня', 'завтра', 'послезавтра'].indexOf(word))
  const label = word[0].toUpperCase() + word.slice(1) + ' — ' + fmt(date, 'cccc, d MMMM yyyy') + '.'
  if (
    /^(?:(?:какой|какое) (?:сегодня|завтра|послезавтра) (?:день(?: недели)?|число)|(?:сегодня|завтра|послезавтра) (?:какой день(?: недели)?|какое число|понедельник|вторник|среда|четверг|пятница|суббота|воскресенье))$/.test(
      q,
    )
  )
    return { reply: label }
  if (
    /почему|зачем|перепутал/.test(q) &&
    classes.test(q) &&
    /закинул|добавил|поставил|записал|перепутал/.test(q)
  )
    return {
      reply:
        label +
        ' Если я взял занятия из другой колонки расписания, это моя ошибка. Вот что стоит в календаре на этот день.',
      agenda: { date, kind: 'event' },
    }
}

// Ground class dates in the user's headings, independently of the date guessed by the model.
export function timetable(ops, text) {
  const headers = [...text.toLowerCase().matchAll(headings)]
  const schedule =
    classes.test(text) ||
    (headers.length >= 2 && !/задач|список дел/i.test(text) && /расписани|\d{1,2}[:.]\d\d/i.test(text))
  const days = [...text.toLowerCase().matchAll(relative)]
  const now = DateTime.local()
  const selectedDate =
    days.length === 1 && (!headers.length || days[0].index < headers[0].index)
      ? add(day(now), ['сегодня', 'завтра', 'послезавтра'].indexOf(days[0][1]))
      : null
  const slots = []
  const result = ops.map(({ weekday: specified, ...op }) => {
    if (
      op.action !== 'create' ||
      (!op.lesson && !specified && !schedule) ||
      homework.test(op.title || '') ||
      (!op.lesson && ops.length === 1 && homework.test(text))
    )
      return op
    const title = op.title?.trim().toLowerCase()
    const sections = headers.filter((h, i) => {
      const block = text.slice(h.index, headers[i + 1]?.index).toLowerCase()
      return title && block.includes(title)
    })
    const number =
      sections.length === 1
        ? weekday(sections[0][1])
        : headers.length === 1
          ? weekday(headers[0][1])
          : specified
    if (selectedDate) {
      if (number && DateTime.fromISO(selectedDate).weekday !== number) return null
      op.date = selectedDate
    } else if (number && number >= 1 && number <= 7) {
      const offset = (number - now.weekday + 7) % 7
      if (/следующ[^ ]* недел/i.test(text)) op.date = day(now.startOf('week').plus({ days: number + 6 }))
      else if (!op.date || DateTime.fromISO(op.date).weekday !== number) {
        if (/\d{4}-\d{2}-\d{2}|\d{1,2}\.\d{2}\.\d{4}/.test(text) && op.date) op.date = ''
        else op.date = add(day(now), offset)
      }
    }
    op.type = 'event'
    delete op.allDay
    slots.push(op)
    return op
  })
  if (!slots.length && result.includes(null))
    return { reply: 'День недели в расписании не совпадает с запрошенной датой. Уточни, какие занятия внести.' }
  if (slots.some((op) => !op.date || !op.time))
    return { reply: 'Уточни день и время начала занятий, чтобы я внёс их в календарь.' }
  for (const op of slots) {
    op.lesson ||=
      slots
        .filter((o) => o.date === op.date)
        .sort((a, b) => a.time.localeCompare(b.time))
        .indexOf(op) + 1
  }
  return { ops: result.filter(Boolean) }
}

// An explicitly requested class import is separate from editing an existing bell schedule.
export function photoLessons(ops, text) {
  if (
    !/добав|внеси|запиш|занеси|импортиру|создай/i.test(text) ||
    !/расписани|заняти|пары|пар |урок|лекци/i.test(text) ||
    !ops.some((o) => o.action === 'create')
  )
    return
  const lessons = []
  const unclear = { reply: 'Не удалось сверить предметы и время с расписанием. Уточни день и время занятий.' }
  for (const op of ops) {
    if (
      op.action !== 'create' ||
      !op.title?.trim() ||
      !op.time ||
      !op.evidence ||
      !op.evidence.toLowerCase().includes(op.title.toLowerCase()) ||
      !op.evidence.replaceAll('.', ':').includes(op.time.replace(/^0/, ''))
    )
      return unclear
    const { title, time, date, duration = 0, weekday, place = '', lesson } = op
    lessons.push({ action: 'create', type: 'event', title, time, date, duration, weekday, place, lesson })
  }
  const normalized = timetable(lessons, text + ' расписание пар')
  if (!normalized.ops || normalized.ops.some((op) => !op.date || !op.time)) return unclear
  return normalized
}
