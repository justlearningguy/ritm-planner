import { z } from 'zod'
import { day, zone } from './core.js'
import { memoryRow, fingerprint } from './memory.js'

export function correspondence(text, photo) {
  return (
    !!photo &&
    /переписк|диалог|скрин(?:шот)? (?:чата|сообщени)|из чата|из сообщени|обещани|договор[её]нност|договорились|задачи (?:по|с|из) (?:скрин|фото)/i.test(
      text,
    )
  )
}
export function captureContext() {
  return { mode: 'correspondence', today: day(), zone: zone() }
}
const record = z.strictObject({
  action: z.literal('capture'),
  kind: z.enum(['promise', 'agreement', 'task', 'event']),
  title: z.string().trim().min(1).max(500),
  person: z.string().trim().max(100).optional(),
  evidence: z.string().trim().min(3).max(700),
  date: z.union([z.literal(''), z.iso.date()]).optional(),
  time: z
    .string()
    .regex(/^$|^(?:[01]\d|2[0-3]):[0-5]\d$/)
    .optional(),
  place: z.string().max(300).optional(),
})
export function entries(ops, rows) {
  const parsed = z.array(record).max(20).safeParse(ops)
  if (!parsed.success) throw Error('Не получилось проверить записи из переписки. Проверьте снимок и повторите.')
  const items = parsed.data
  const seen = new Set(
    Object.values(rows)
      .filter((r) => !r.deleted)
      .map(fingerprint),
  )
  const proposals = []
  let duplicates = 0,
    unclear = 0
  for (const { title, kind, evidence, date = '', time = '', place = '', person } of items) {
    const type = kind === 'event' ? 'event' : 'task'
    if (
      (type === 'event' && (!date || !time)) ||
      (time && !date) ||
      (time &&
        !Array.from(evidence.matchAll(/(?:^|[^0-9])([0-9]{1,2})[.:]([0-9]{2})(?![0-9])/g)).some(
          ([, h, m]) => h.padStart(2, '0') + ':' + m === time,
        )) ||
      (date &&
        /сегодня|завтра|послезавтра/i.test(evidence) &&
        !/\d{1,2}[./]\d{1,2}|[0-9] [а-я]+[яа]/i.test(evidence))
    ) {
      unclear++
      continue
    }
    const fields = { title, type, date, time, place, alerts: time ? [0] : [] }
    const row = memoryRow(kind === 'promise' ? 'promise' : 'agreement', fields, person)
    if (kind === 'task' && !person) delete row.memory
    if (seen.has(fingerprint(row))) {
      duplicates++
      continue
    }
    proposals.push({ row, evidence })
    seen.add(fingerprint(row))
  }
  return {
    proposals,
    note: [unclear && 'Для части записей уточните дату и время.', duplicates && 'Повторы пропущены.']
      .filter(Boolean)
      .join(' '),
  }
}
