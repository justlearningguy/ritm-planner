import { calendarFacts } from './timetable.js'
import { continuing } from './reminder.js'
import { mentions, personOf, factText } from './memory.js'
import { correspondence, captureContext } from './capture.js'
import { DateTime as D } from 'luxon'
import { day, add, fmt, expand, key, alarms, occurrence, zone, moment } from './core.js'
import { context, execute } from './commands.js'

export function cloudContext(state, text, photo) {
  if (correspondence(text, photo)) return { ctx: captureContext() }
  const rows = Object.values(state.rows)
  const known = new Map()
  if (photo)
    for (const m of state.chat) {
      if (!m.done || m.undone || !m.keys?.length || !/пар[аыуе]?\s|вуз|лекци/i.test(m.text)) continue
      const group = m.keys.map((k) => state.rows[k.split('@')[0]])
      if (group.length > 1 && group.every((r) => r?.type === 'event' && r.time && r.date === group[0].date))
        group.sort((a, b) => a.time.localeCompare(b.time)).forEach((r, i) => known.set(r.id, i + 1))
    }
  const follow = !photo && continuing(state, text)
  const last = state.chat.at(-1)
  const chat = last?.failed && last.text === text ? state.chat.slice(0, -1) : state.chat
  const turns = chat
    .filter(
      (m) =>
        (!follow || (!m.auto && !m.alarm)) &&
        !m.undone &&
        !m.failed &&
        !m.private &&
        (m.reply !== undefined || m.alarm) &&
        !m.facts?.length &&
        !/забудь|запомни|помнишь|пароль|ключ api/i.test(m.text || ''),
    )
    .slice(follow ? -1 : -5)
  const history = turns.map((m) => ({
    user: m.text?.slice(0, 1200),
    assistant: m.alarm ? 'Напоминание' : m.reply?.slice(0, 900),
    keys: (
      m.refs ||
      m.keys ||
      (m.agenda
        ? expand(rows, m.agenda.date, m.agenda.date)
            .filter((x) => x.localDate === m.agenda.date && (!m.agenda.kind || x.type === m.agenda.kind))
            .map(key)
        : [])
    ).slice(0, 16),
  }))
  // A hidden exchange breaks references. A retry of the same request keeps its original context.
  const latest = turns.at(-1) === chat.at(-1) ? turns.at(-1) : undefined
  const recent = follow || !latest ? [] : history.at(-1)?.keys || []
  const older = turns.at(-2)
  const linked =
    !photo &&
    !follow &&
    latest &&
    !recent.length &&
    older &&
    older === chat.at(-2) &&
    !older.dismissed &&
    !older.proposal &&
    /(?:^|[^а-яё])(?:он[аои]?|е[её]|его|их|них|не[йё]|нему|это[йту]?|эту|эти|ими|ним|предыдущ[а-я]+)(?![а-яё])/i.test(
      text,
    )
  const previous = linked ? history.at(-2).keys.slice(0, 8) : []
  const ctx = context(rows, text, !!photo, [...recent, ...previous])
  // Only direct references can drive local changes.
  ctx.recentKeys = recent
  ctx.calendar = calendarFacts()
  if (follow) {
    ctx.items = []
    ctx.projects = []
    ctx.pendingReminder = true
  }
  if (!photo) {
    const relevant = rows.filter(
      (r) =>
        r.type === 'fact' &&
        !r.deleted &&
        r.memory &&
        r.memory.kind !== 'thing' &&
        mentions(text, personOf(r) || r.title),
    )
    ctx.facts.push(...relevant.slice(0, 4).map(factText))
  }
  if (
    state.settings &&
    /настрой|тем[уыа]|режим|зву[кч]|пояс|отлож|модел|интерфейс|брифинг|подсказк/i.test(text)
  ) {
    const { dark = false, simple = false, sound, delay, tz, model } = state.settings
    ctx.settings = { dark, simple, sound, delay, tz, model }
    if (/брифинг|подсказк/i.test(text))
      Object.assign(ctx.settings, {
        briefing: state.settings.briefing ?? '08:00',
        suggestions: state.settings.suggestions !== false,
      })
  }
  const proposal = latest?.proposal
  if (proposal?.kind === 'move' && !latest.done) {
    const item = ctx.items.find((i) => i.key === proposal.target)
    const [id, origin] = proposal.target.split('@')
    const row = item && occurrence(state.rows[id], origin)
    // Only the task is referenced. The user supplies a new time independently of the suggested slot.
    if (
      latest.dismissed ||
      !row ||
      proposal.zone !== zone() ||
      ['title', 'date', 'time', 'duration'].some((field) => row[field] !== proposal[field]) ||
      JSON.stringify(row.alerts) !== JSON.stringify(proposal.alerts)
    )
      ctx.recentKeys = []
  }
  const ids = [
    ...new Set(
      [
        ...(latest?.projects || []),
        ...(latest?.keys || []).map((k) => state.rows[k.split('@')[0]]?.project),
      ].filter((id) => state.rows[id]?.type === 'project' && !state.rows[id].deleted),
    ),
  ]
  if (
    ids.length === 1 &&
    /туда|в него|в (?:этот|тот же) проект|этого проекта|его проект|название проекта|переименуй его/i.test(text)
  ) {
    const { id, title, project } = state.rows[ids[0]]
    ctx.recentProject = id
    if (!ctx.projects.some((p) => p.id === id)) ctx.projects.push({ id, title, parent: project })
  }
  ctx.history = history.map(({ keys, ...turn }, i) => ({
    ...turn,
    keys: i === history.length - 1 ? ctx.recentKeys : i === history.length - 2 ? previous : undefined,
  }))
  for (const item of ctx.items) {
    const r = state.rows[item.key.split('@')[0]]
    if (r.lesson || known.has(r.id)) item.lesson = r.lesson || known.get(r.id)
    if (r.window) item.window = r.window
    if (!photo && /напом|сигнал|уведом|будильник/i.test(text)) {
      const entry = occurrence(r, item.key.split('@')[1])
      item.reminderTimes = alarms(entry).map((t) => D.fromMillis(t).toFormat('yyyy-MM-dd HH:mm'))
    }
    for (const k of Object.keys(item))
      if (
        item[k] === '' ||
        item[k] === 0 ||
        item[k] === undefined ||
        (Array.isArray(item[k]) && !item[k].length)
      )
        delete item[k]
  }
  return { ctx }
}
const norm = (s) => s.toLowerCase().replaceAll('ё', 'е')
export function quickAnswer(text, rows, ctx) {
  const q = norm(text).trim()
  const relative = q.includes('послезавтра') ? 2 : q.includes('завтра') ? 1 : q.includes('сегодня') ? 0 : null
  const refs = ctx.recentKeys
  const move = q
    .replace(/[, ]+/g, ' ')
    .match(
      /^(?:слушай )?(?:перенеси|(?:можешь |можно )?перенести) (эту задачу|это напоминание|это событие|ее|его|это) на (сегодня|завтра|послезавтра)(.*?)[?!.]*$/,
    )
  if (move && !/свободн|куда-нибудь/.test(q)) {
    const [, subject, when, tail] = move
    const item = refs.length === 1 && ctx.items.find((i) => i.key === refs[0])
    const previous = ctx.history?.at(-2)?.keys
    if (
      !refs.length &&
      previous?.length === 1 &&
      ctx.items.some((i) => i.key === previous[0] && !(i.status >= 2))
    )
      return
    if (!item || item.status >= 2 || (subject === 'эту задачу' && item.type !== 'task'))
      return { reply: 'Какую запись перенести? Уточните название и дату.' }
    const op = { action: 'update', target: item.key, date: add(day(), relative) }
    if (!tail) return execute([op], rows, ctx, false, text)
    const clock = tail.match(
      /^ (?:утром )?(?:например )?(?:(напоминание|напомни|сигнал) )?(?:в |на )?([01]?\d|2[0-3])(?::([0-5]\d))?(?: утра)?$/,
    )
    if (!clock) {
      if (/^ утром$|напоминание|сигнал/.test(tail))
        return { reply: 'Уточните время начала задачи и время напоминания.' }
      return
    }
    const [, reminder, hour, minutes = '00'] = clock
    const time = hour.padStart(2, '0') + ':' + minutes
    const at = moment({ date: op.date, time, zone: zone() })
    if (!at || +at <= Date.now() || (tail.includes('утр') && +hour >= 12))
      return { reply: 'Уточните дату и время в будущем.' }
    op.time = time
    if (!reminder) return execute([op], rows, ctx, false, text)
    if (item.alerts?.length > 1) return { reply: 'У записи несколько напоминаний. Какое из них перенести?' }
    const lead = item.alerts?.[0] ?? 0
    const start = at.plus({ minutes: lead })
    if (day(start) !== op.date || (tail.includes('утром') && start.hour >= 12))
      return { reply: 'На какое время поставить начало задачи и напоминание?' }
    op.time = start.toFormat('HH:mm')
    op.alerts = [lead]
    const plan = execute([op], rows, ctx, false, text)
    plan.signalPreview = 'Напоминание в ' + time + ', начало в ' + op.time + '.'
    plan.reply =
      'Перенёс «' + item.title + '» на ' + when + '. Напоминание в ' + time + ', начало в ' + op.time + '.'
    return plan
  }
  if (
    relative !== null &&
    /свободн.{0,12}(слот|окно|время)|куда-нибудь/.test(q) &&
    /^(поставь|запланируй|перенеси|размести)/.test(q) &&
    !/(утро|вечер|днем|после|до |час|минут|\d|кроме|между|только|или|напомни)/.test(q)
  ) {
    const targets = ctx.items.filter((i) => i.type === 'task' && !i.status && q.includes(norm(i.title)))
    const one =
      targets.length === 1
        ? targets[0]
        : !targets.length && refs.length === 1 && /эту|ее |ее$/.test(q)
          ? ctx.items.find((i) => i.key === refs[0] && i.type === 'task')
          : null
    if (one) {
      const ops = prepare(
        [{ action: 'update', target: one.key, date: add(day(), relative), freeSlot: true }],
        rows,
        ctx,
        text,
      )
      return execute(ops, rows, ctx, false, text)
    }
  }
  if (
    /^(добавь|создай|запиши) (задачу|напоминание)[ ,]+.+ на новогодних праздниках[.!]?$/.test(q) &&
    !/[0-9]|кроме|ежедневно|кажд/.test(q)
  ) {
    const title = text
      .trim()
      .replace(/^\S+ \S+[ ,]+/, '')
      .replace(/ на новогодних праздниках[.!]?$/i, '')
    return execute(
      prepare([{ action: 'create', type: 'task', title }], rows, ctx, text),
      rows,
      ctx,
      false,
      text,
    )
  }
  if (
    /(?:^| )(на сколько|на какое время|во сколько|когда|в котором часу)(?: |[?]|$)/.test(q) &&
    /напоминани|напомнишь|сигнал|уведомлени/.test(q) &&
    !/(и |или |также )(где|когда|во сколько|зачем|како)|перенес|поставь|списк|подробн|карточ|формат|отложи|установи|удали|измени|добавь|за сколько|разниц|заранее|почему|сколько раз|до начала|событи[ея] и/.test(
      q,
    )
  ) {
    const candidates = ctx.items.filter((x) => relative === null || x.date === add(day(), relative))
    const exact = candidates.filter((x) => q.includes(norm(x.title)))
    const match = exact.length
      ? exact
      : ctx.items.filter(
          (x) =>
            (relative === null || x.date === add(day(), relative)) &&
            (norm(x.title)
              .split(/[^а-яa-z0-9]+/)
              .some((t) => t.length >= 4 && q.includes(t)) ||
              (/эт[оу]|нему|ней/.test(q) && refs.includes(x.key))),
        )
    if (match.length === 1) {
      const [id, d] = match[0].key.split('@'),
        x = occurrence(rows[id], d)
      const times = alarms(x).map((t) => {
        const at = D.fromMillis(t)
        return (
          (relative !== null && day(at) === add(day(), relative) ? '' : fmt(day(at)) + ' ') +
          'в ' +
          at.toFormat('HH:mm')
        )
      })
      return {
        reply: times.length
          ? /только (?:время|цифр)/.test(q)
            ? times.map((t) => t.slice(-5)).join(', ')
            : 'Напоминание ' + times.join(', ') + '.'
          : 'У этой записи нет активного напоминания.',
        refs: [match[0].key],
      }
    }
  }
  const length = q.match(
    /^(?:кажд[а-я]+|все|они)(?: из них)?(?: пары| пара)?(?: длится| длятся| идет| идут| длительность)?(?: по)? (\d+(?:[.,]\d+)?)\s*(ч(?:аса?|асов)?|мин(?:ут[аы]?)?)[.!]?$/,
  )
  if (
    length &&
    refs.length &&
    refs.every((k) => ctx.items.some((i) => i.key === k && i.type === 'event' && i.time))
  ) {
    const duration = Number(length[1].replace(',', '.')) * (length[2].startsWith('ч') ? 60 : 1)
    if (duration > 0 && Number.isInteger(duration))
      return execute(
        refs.map((target) => ({ action: 'update', target, duration })),
        rows,
        ctx,
        false,
        text,
      )
  }
}
export function slot(rows, task, date, minutes, from = '09:00', until = '21:00', now = Date.now()) {
  const start = D.fromISO(date + 'T' + from),
    finish = D.fromISO(date + 'T' + until)
  if (!start.isValid || !finish.isValid || finish <= start || !Number.isInteger(minutes) || minutes < 1)
    throw Error('Уточните день, длительность и часы для поиска.')
  const busy = expand(Object.values(rows), add(date, -7), date)
    .filter((x) => x.status < 2 && key(x) !== task && x.localTime)
    .map((x) => [+moment(x), +moment(x) + (x.duration || 30) * 60000])
  for (
    let t = Math.max(+start, Math.ceil(now / 900000) * 900000);
    t + minutes * 60000 <= +finish;
    t += 900000
  ) {
    if (!busy.some(([a, b]) => t < b && t + minutes * 60000 > a)) return D.fromMillis(t).toFormat('HH:mm')
  }
  throw Error('Свободного окна не нашлось. Выбрать другой день?')
}
export function prepare(ops, rows, ctx, text, photo) {
  const lessons = ops.filter((o) => o.action === 'create' && o.type === 'event' && o.time)
  return ops.map((raw) => {
    const { freeSlot, notBefore, notAfter, ...op } = raw
    if (photo) return op
    if (
      op.action === 'update' &&
      rows[op.target?.split('@')[0]]?.type === 'task' &&
      !/преврати|сделай событи|тип на событи/i.test(text)
    )
      delete op.type
    if (lessons.includes(raw) && /пар[аыуе]?\s|вуз|лекци/i.test(text) && !op.lesson && lessons.length > 1)
      op.lesson =
        lessons
          .filter((x) => x.date === raw.date)
          .sort((a, b) => a.time.localeCompare(b.time))
          .indexOf(raw) + 1
    if (
      op.action === 'create' &&
      op.type !== 'event' &&
      !op.date &&
      /новогодн.+праздник/i.test(text) &&
      !op.window
    ) {
      const y = D.local().year + (day().slice(5) > '01-08' ? 1 : 0)
      op.window = { start: y + '-01-01', end: y + '-01-08' }
    }
    if (
      freeSlot ||
      (/свободн|куда-нибудь|окно|слот/i.test(text) &&
        op.action === 'update' &&
        op.date &&
        rows[op.target?.split('@')[0]]?.type === 'task')
    ) {
      const item = ctx.items.find((x) => x.key === op.target)
      if (!item || item.type !== 'task' || !op.date || op.action !== 'update')
        throw Error('Какую задачу и на какой день поставить?')
      op.duration = op.duration || item.duration || 30
      op.time = slot(rows, item.key, op.date, op.duration, notBefore || undefined, notAfter || undefined)
      op.zone = zone()
      delete op.type
    }
    return op
  })
}
export function windowDue(r, today, last) {
  return (
    r.type === 'task' &&
    !r.deleted &&
    r.status < 2 &&
    !r.date &&
    r.window &&
    today >= r.window.start &&
    today <= r.window.end &&
    (!last || add(last, 2) <= today)
  )
}
