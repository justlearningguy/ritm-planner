import { DateTime as D } from 'luxon'
import { blank, check, day, fmt, cap, key } from './core.js'
import { parse } from './commands.js'

export const labels = {
  promise: 'Обещание',
  agreement: 'Договорённость',
  person: 'О человеке',
  birthday: 'День рождения',
  thing: 'Где лежит',
  decision: 'Решение',
  idea: 'На потом',
  prep: 'Подготовка',
}
export const norm = (s) =>
  s
    .toLowerCase()
    .replaceAll('ё', 'е')
    .replace(/[.,!?]+$/, '')
    .replace(/\s+/g, ' ')
    .trim()
const stem = (s) => norm(s).replace(/(ому|ами|ой|ей|ом|ем|ию|ии|[ауыеияюь])$/, '')
const words = (s) =>
  norm(s)
    .split(/[^а-яa-z0-9-]+/)
    .filter(Boolean)
export function mentions(text, name) {
  if (!name) return false
  const tokens = words(text)
  return (
    words(name).length > 0 &&
    words(name).every((w) => tokens.some((t) => t === w || (stem(t).length >= 2 && stem(t) === stem(w))))
  )
}
export function personOf(r) {
  return r.memory?.kind === 'birthday' ? r.title : r.memory?.person
}
export function factText(r) {
  switch (r.memory?.kind) {
    case 'person':
      return [personOf(r), r.title].filter(Boolean).join(' · ')
    case 'birthday':
      return r.title + ' · ' + fmt(r.date, 'd MMMM')
    case 'thing':
      return r.title + ' — ' + r.place
    case 'decision':
      return r.title + (r.notes ? ' · ' + r.notes : '')
    default:
      return r.title
  }
}
export function fingerprint(r) {
  return [r.type, r.memory?.kind, stem(personOf(r) || ''), norm(r.title), r.date, r.time, norm(r.place)].join(
    '|',
  )
}
export function memoryRow(kind, fields, person, created = day()) {
  return check(
    blank({
      ...fields,
      memory: { kind, created, ...(person ? { person } : {}), ...(kind === 'idea' ? { interval: 7 } : {}) },
    }),
  )
}
const months = 'января февраля марта апреля мая июня июля августа сентября октября ноября декабря'.split(' ')
function birthday(s) {
  const m = norm(s).match(/^(\d{1,2})(?:[.\/]| )([а-я]+|\d\d?)(?:[. ](\d{4}))?$/)
  if (!m) return
  // Year 2000 denotes a month/day only. The year is never used to infer age.
  const dt = D.fromObject({
    year: Number(m[3] || 2000),
    month: Number(m[2]) || months.indexOf(m[2]) + 1,
    day: +m[1],
  })
  if (dt.isValid) return day(dt)
}

export function memoryPlan(rows, reply = '') {
  return { rows, reply, results: rows, facts: rows.filter((r) => r.type === 'fact').map((r) => r.id) }
}
function show(list, reply = '') {
  return {
    reply: list.length ? reply : 'Пока ничего не нашёл.',
    facts: list.filter((r) => r.type === 'fact').map((r) => r.id),
    cards: list.filter((r) => r.type !== 'fact').map(key),
  }
}
export function externalRequest(text, rows, now = D.local()) {
  const all = Object.values(rows).filter((r) => !r.deleted)
  const info = all.filter((r) => r.memory)
  const of = (kind) => info.filter((r) => r.memory.kind === kind)
  const q = norm(text)
  if (
    /не (?:запоминай|сохраняй|записывай)/i.test(text) ||
    (/пароль|пин[ -]?код|секретный ключ|AIza|\d{7,}/i.test(text) &&
      !/^(?:добавь|поставь|создай|перенеси|измени|напомни|забудь) /.test(q))
  )
    return { reply: 'В память ничего не добавлено.' }
  const input = text
    .trim()
    .replace(/^запомни(?:,? что)?[:, ]+/i, '')
    .replace(/[.!]+$/, '')
    .trim()
  const today = day(now)
  const save = (kind, fields, person) => {
    const row = memoryRow(kind, fields, person, today)
    const old = info.find((r) => fingerprint(r) === fingerprint(row) && r.status < 2)
    if (old) return show([old], 'Уже есть в памяти.')
    return memoryPlan([row])
  }
  const match = (re) => input.match(re)
  let m
  if (
    /^(?:покажи |какие |что |кому |мои |список |про |напомни |есть ли |о чём |о чем |что мы |незакрытые |открытые |договоренности$|обещания$)/i.test(
      q,
    ) &&
    /обеща|договоренност|договорились/.test(q) &&
    !/^(?:мы )?договорились (?:с|о|на) /.test(q)
  ) {
    const kind = /обеща/.test(q) ? 'promise' : 'agreement'
    const tail = q.match(
      /(?:обещал[аи]?|договоренности с|договорились с|обещания для|обещания перед|обещания)\s+([а-я-]+)$/,
    )?.[1]
    return show(
      of(kind).filter(
        (r) =>
          (/выполненн|истори|закрыты[ех] уже/.test(q) ? r.status === 2 : r.status < 2) &&
          (!tail || mentions(r.title + ' ' + (personOf(r) || ''), tail)),
      ),
      kind === 'promise' ? 'Обещания' : 'Договорённости',
    )
  }
  if (
    /^(?:покажи |напомни |мои |все )*(?:решения|истори[яю] решений)|^(?:что (?:я|мы) решил|почему (?:я|мы) решил|когда (?:я|мы) решил)/.test(
      q,
    )
  ) {
    const filter = q.split(/решил[аи]? |решения (?:про |по )?/)[1]
    const terms = words(filter || '').filter(
      (w) => w.length > 3 && !['почему', 'тогда', 'когда', 'именно'].includes(w),
    )
    return show(
      of('decision')
        .reverse()
        .filter((r) => !terms.length || terms.some((w) => mentions(r.title + ' ' + r.notes, w))),
      'История решений',
    )
  }
  if (
    /^(?:(?:покажи|напомни|какие|мои|все|список) )*(?:идеи|идей|книги|фильмы|планы на потом)|^что (?:я )?(?:хотел[аи]? )?(?:прочитать|посмотреть|почитать)/.test(
      q,
    )
  ) {
    return show(
      of('idea').filter((r) =>
        /книг|читать/.test(q)
          ? /читат|книг/i.test(r.title)
          : /фильм|смотреть/.test(q)
            ? /смотр|фильм/i.test(r.title)
            : true,
      ),
      'На потом',
    )
  }
  if (
    (m = q.match(
      /^где (?:у меня |мой |моя |мои |лежит |лежат |находится |хранится |я (?:положил[а]?|оставил[а]?|спрятал[а]?) )*(.+)$/,
    )) ||
    (m = q.match(/^куда я (?:дел|положил|убрал|переложил|спрятал)а? (.+)$/))
  ) {
    const matches = of('thing').filter((r) => mentions(m[1], r.title) || mentions(r.title, m[1]))
    if (matches.length) return show(matches)
  }
  if (/^(покажи |все |мои )*(вещи|места хранения|дни рождения|люди|людей)$/.test(q))
    return show(
      info.filter((r) =>
        /вещи|хранения/.test(q)
          ? r.memory.kind === 'thing'
          : /рождения/.test(q)
            ? r.memory.kind === 'birthday'
            : !!personOf(r),
      ),
    )
  if (
    (m = q.match(
      /^(?:что (?:ты )?(?:помнишь|знаешь|известно|у меня есть) (?:об?|про)|расскажи (?:об?|про)|покажи (?:все )?(?:об?|про)|что (?:любит|предпочитает)|когда день рождения у|когда у|что у меня с) (.+?)(?: день рождения)?$/,
    ))
  ) {
    const name = m[1]
    const found = all.filter(
      (r) =>
        r.status < 2 &&
        ((personOf(r) && mentions(personOf(r), name)) ||
          (['event', 'task'].includes(r.type) && mentions(r.title, name))),
    )
    if (found.length || /день рождения|помнишь/.test(q))
      return show(
        found.filter((r) =>
          q.includes('день рождения')
            ? r.memory?.kind === 'birthday'
            : /что (любит|предпочитает)/.test(q)
              ? r.memory?.kind === 'person'
              : true,
        ),
      )
  }
  if (
    /^(?:добавь|удали|перенеси|создай|напомни|забудь|исправь|измени|поставь|задача|покажи|запланируй) /i.test(
      input,
    )
  )
    return
  if (text.includes('?') || /^(не |если |что |как |почему |когда |кому |где )/.test(q)) return
  if (
    (m = match(
      /^(?:я )?(?:положил|оставил|спрятал|переложил|убрал|храню|кладу)а? (.+?) ((?:в|во|на|за|под|у|между|около) .+)$/i,
    )) ||
    (m = match(/^(.+?) (?:лежит|лежат|хранится|хранятся) (.+)$/i))
  ) {
    const title = cap(m[1]),
      place = m[2]
    const old = of('thing').find((r) => norm(r.title) === norm(title))
    if (old && norm(old.place) !== norm(place)) {
      if (!/переложил/i.test(input))
        return show([old], 'Уже указано другое место. Измените его в карточке или скажите «переложил».')
      return memoryPlan([check({ ...old, place, memory: { ...old.memory, created: today } })])
    }
    return save('thing', { type: 'fact', title, place })
  }
  if (
    (m = match(/^у (.+?) день рождения[ ,:—-]+(.+)$/i)) ||
    (m = match(/^день рождения (?:у )?([а-яё-]+)[ ,:—-]+(.+)$/i))
  ) {
    const date = birthday(m[2])
    if (!date) return { reply: 'Уточните день и месяц рождения.' }
    const old = of('birthday').find((r) => mentions(r.title, m[1]))
    if (old)
      return show(
        [old],
        old.date.slice(5) === date.slice(5)
          ? 'Уже помню.'
          : 'Даты отличаются. Проверьте день рождения в карточке.',
      )
    return save('birthday', { type: 'fact', title: cap(m[1]), date })
  }
  if (
    (m = match(
      /^([А-ЯЁ][а-яё-]+) ((?:любит|не любит|предпочитает|увлекается|работает|учится|жив[её]т|не ест|не пь[её]т) .+)$/i,
    )) ||
    (m = match(/^(?:про|о человеке) (.+?)\s*[:—]\s*(.+)$/i))
  ) {
    if (!/^(я|мы|он|она|они|кто|ты|вы|не|мой|моя|это)$/i.test(m[1])) {
      const old = of('person').find(
        (r) =>
          mentions(r.memory.person, m[1]) &&
          norm(r.title).replace(/^не /, '') === norm(m[2]).replace(/^не /, ''),
      )
      if (old && norm(old.title) !== norm(m[2]))
        return show([old], 'У меня другие сведения. Уточните их в карточке.')
      return save('person', { title: m[2], type: 'fact' }, cap(m[1]))
    }
  }
  if ((m = match(/^(?:(?:я |мы )?решил[аи]?|решение|принял[аи]? решение)[ :,]+(.+)$/i))) {
    const [title, ...why] = m[1].split(/,?\s+(?:потому что|так как|из-за того что|причина:|чтобы)\s+/i)
    return save('decision', { type: 'fact', title: cap(title), notes: why.join(' ') })
  }
  if (
    (m = match(/^(?:идея|на потом|книга|фильм|план на потом)[ :—]+(.+)$/i)) ||
    (match(/^(?:я )?хочу (?:когда-нибудь )?(?:прочитать|посмотреть|почитать|попробовать) .+/i) &&
      !/завтра|сегодня|праздник|выходн|через |\d\d:\d\d|в (?:понедельник|среду|пятниц|суббот|воскресень|четверг|вторник)/i.test(
        input,
      ))
  ) {
    return save('idea', {
      type: 'fact',
      title: cap(
        m && !/^(?:фильм|книга)/i.test(input) ? m[1] : input.replace(/^(?:я )?хочу (?:когда-нибудь )?/i, ''),
      ),
    })
  }
  if (
    (m = match(
      /^(?:я |мы )?(обещал[аи]?|обещаю|обещание|договорились|договорился|договорилась|договор[её]нность)[ ,:]+(.+)$/i,
    ))
  ) {
    const promise = /обещ/i.test(m[1])
    if (/^(?:что )?(?:я )?(?:ему|ей|это|то|такое|что-то)$/i.test(m[2]))
      return { reply: 'О чём договорились? Уточните действие.' }
    const parsed = parse(m[2], now)
    if (!parsed.title || parsed.ask || parsed.repeat !== 'none')
      return { reply: parsed.ask || 'Уточните действие и дату.' }
    const person =
      info.map(personOf).find((name) => name && mentions(parsed.title, name)) ||
      m[2].match(/(?:^| )с ([А-ЯЁ][а-яё-]+)(?: |$)/)?.[1] ||
      (promise ? m[2].match(/(?:^| )([А-ЯЁ][а-яё-]+(?:е|у|ю|ам|ям))(?: |$)/)?.[1] : undefined)
    const event = !promise && /встреч|встрет|созвон|увидеть/i.test(parsed.title)
    if (event && (!parsed.date || !parsed.time)) return { reply: 'Уточните дату и время встречи в сообщении.' }
    const { title, date, time, place, duration } = parsed
    return save(
      promise ? 'promise' : 'agreement',
      { title, date, time, place, duration, type: event ? 'event' : 'task', alerts: time ? [0] : [] },
      person,
    )
  }
}
