import { add, day, edit, expand, fmt, key } from './core.js'

// Destructive requests for a whole day must use the full local calendar,
// not the limited selection of items sent to the model.
export function dayDelete(text, rows) {
  const q = text
    .toLowerCase()
    .replaceAll('ё', 'е')
    .replace(/[,.!]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .replace(/^пожалуйста /, '')
    .replace(/ пожалуйста$/, '')
  const m = q.match(
    /^(?:удали(?:ть)?|убери|сотри|очисти) (?:из календаря )?(?:все )?(?:(завтрашние|сегодняшние|послезавтрашние) )?(?:мероприятия|события|ивенты)(?: (?:только )?(?:(?:на|с|за) )?(сегодня|завтра|послезавтра))?(?: (?:из календаря|в календаре))?$/,
  )
  if (!m) return null
  if ((!m[1] && !m[2]) || (m[1] && m[2]))
    return { reply: 'За какой день убрать события? Укажите, например, «Удали все мероприятия на завтра».' }
  const offset = { сегодняшние: 0, завтрашние: 1, послезавтрашние: 2, сегодня: 0, завтра: 1, послезавтра: 2 }[
    m[1] || m[2]
  ]
  const date = add(day(), offset)
  const items = expand(
    Object.values(rows).filter((x) => x.type === 'event'),
    date,
    date,
  ).filter((x) => x.localDate === date)
  if (!items.length) return { reply: 'На ' + fmt(date) + ' мероприятий нет.' }
  const changed = new Map()
  for (const item of items)
    changed.set(item.id, edit(changed.get(item.id) || rows[item.id], item, { deleted: true }))
  return {
    rows: [...changed.values()],
    review: { date, items, keys: items.map(key) },
    reply: 'В корзине · ' + items.length + ' за ' + fmt(date) + '.',
  }
}
