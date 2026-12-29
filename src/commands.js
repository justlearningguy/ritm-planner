import { DateTime as D } from 'luxon'
import { z } from 'zod'
import {
  blank,
  day,
  zone,
  add,
  cap,
  expand,
  key,
  edit,
  check,
  describe,
  occurrence,
  display,
  active,
  tintNames,
  fmt,
  moment,
} from './core.js'
const hours =
  'ноль час два три четыре пять шесть семь восемь девять десять одиннадцать двенадцать тринадцать четырнадцать пятнадцать шестнадцать семнадцать восемнадцать девятнадцать двадцать'.split(
    ' ',
  )
const norm = (s) =>
  s
    .toLowerCase()
    .replace(/ё/g, 'е')
    .replace(/[.,?!]+$/, '')
    .trim()
const verbs =
  /^(добавь|запиши|создай|поставь|напомни|запланируй|нужно|надо|хочу|купить|сделать|отправить|позвонить|позвоните|подготовить|сходить|забрать|оплатить|встретиться|проверить|выпить|прочитать|задача|встреча|событие|напоминание)(?:\s|$)/i
const question = (s) =>
  /^(?:как|како[йея]|что|почему|когда|сколько|где|кто|подскажи|можешь|есть ли|найди|покажи|распиши|предложи|помоги|разбей)(?:\s|$)/i.test(
    s,
  ) || s.endsWith('?')
export function parse(text, now = D.local()) {
  let s = text
    .trim()
    .replace(/(в|на) (\d{1,2})\.(\d\d)(?=\s|$)/gi, '$1 $2:$3')
    .replace(/[.!]+$/, '')
    .replace(/^(?:пожалуйста,?\s+)?(?:добавь|создай|запиши|поставь|запланируй|нужно|надо|хочу)\s+/i, '')
  const remind = /^(напомни|напоминание)/i.test(s)
  const type = /^(событие|встреч[уа]|мероприятие|пар[уа]|урок|занятие|лекци[юя]|семинар)(?:\s|$)/i.test(s)
    ? 'event'
    : 'task'
  s = s.replace(/^(?:напомни|напоминание|задач[ау]|событие|мероприятие)(?: мне)?[\s:,.]*/i, '')
  let date = '',
    time = '',
    repeat = 'none',
    place = '',
    ask = '',
    alerts = [],
    duration = 0
  const today = day(now)
  const remove = (re, fn) => {
    s = s.replace(re, (...m) => {
      fn(...m)
      return ' '
    })
  }
  remove(
    /(?:каждый день|ежедневно|еженедельно|по будням|каждую неделю|каждый месяц)/i,
    (m) =>
      (repeat =
        { 'по будням': 'work', 'каждый месяц': 'monthly', еженедельно: 'weekly', 'каждую неделю': 'weekly' }[
          norm(m)
        ] || 'daily'),
  )
  remove(
    /(?:^|\s)(?:на )?(послезавтра|завтра|сегодня)(?=\s|,|$)/i,
    (_, m) => (date = add(today, ['сегодня', 'завтра', 'послезавтра'].indexOf(norm(m)))),
  )
  remove(/(?:^|\s)(?:на )?(\d{1,2})\.(\d\d)(?:\.(\d{4}))?(?=\s|,|$)/, (_, d, m, y) => {
    let dt = D.fromISO((y || now.year) + '-' + m + '-' + d.padStart(2, '0'))
    if (!y && day(dt) < today) dt = dt.plus({ years: 1 })
    if (dt.isValid) date = day(dt)
    else ask = 'Уточните дату.'
  })
  remove(
    /(?:^|\s)(?:в |на )?(понедельник|вторник|среду|четверг|пятницу|субботу|воскресенье)(?=\s|,|$)/i,
    (_, m) => {
      const d = 'понедельник вторник среду четверг пятницу субботу воскресенье'.split(' ').indexOf(norm(m)) + 1
      if (d === now.weekday) ask = 'Сегодня или через неделю?'
      else date = add(today, (7 + d - now.weekday) % 7)
    },
  )
  remove(
    /(?:^|\s)через (\d+|полчаса|час|минуту)(?: (минут[уы]?|час(?:а|ов)?|дн(?:ей|я)|день))?(?=\s|,|$)/i,
    (_, qty, unit) => {
      const n = Number(qty) || { полчаса: 30, час: 60, минуту: 1 }[norm(qty)]
      if (!n || (!unit && Number(qty))) {
        ask = 'Через сколько минут или дней?'
        return
      }
      if (unit?.startsWith('д')) {
        date = add(today, n)
        return
      }
      const dt = now.plus({ minutes: unit?.startsWith('час') ? 60 * n : n })
      date = day(dt)
      time = dt.toFormat('HH:mm')
    },
  )
  remove(/(?:напомни(?:ть)? )?за (\d+) минут[уы]?/i, (_, n) => (alerts = [+n]))
  remove(/на (\d+) (минут[уы]?|час(?:а|ов)?)/i, (_, n, u) => (duration = n * (u.startsWith('ч') ? 60 : 1)))
  remove(
    new RegExp(
      '(?:^|\\s)(?:в|на) (\\d{1,2}|' +
        hours.join('|') +
        ')(?:[: ](\\d{2}))?(?: час(?:а|ов)?)?(?: (утра|дня|вечера|ночи))?(?=\\s|,|$)',
      'i',
    ),
    (_, h, m, part) => {
      let n = isNaN(+h) ? hours.indexOf(norm(h)) : +h
      if (part === 'вечера' || part === 'дня') n = (n % 12) + 12
      if (part === 'ночи' && n === 12) n = 0
      if (n > 23 || +m > 59) ask = 'Уточните время.'
      else time = String(n).padStart(2, '0') + ':' + (m || '00')
    },
  )
  remove(
    /(?:^|\s)(?:в (офисе[^,]*|кафе[^,]*|школе|зале[^,]*|парке)|место[: ]+(.+)|по адресу (.+))$/i,
    (_, a, b, c) => (place = (a || b || c).trim()),
  )
  if (
    /(?:утром|дн[её]м|вечером|потом|позже|скоро|на неделе|или |через |примерно|около |завтра(?!ш)|сегодня|в \d)/i.test(
      s,
    )
  ) {
    ask = 'Уточните дату и время.'
    time = ''
    s = s.replace(/утром|вечером|потом|позже|скоро/gi, '')
  }
  if (date && date === today && time && time < now.toFormat('HH:mm') && repeat === 'none') {
    ask = 'Время уже прошло. На какой день запланировать?'
    date = ''
  }
  if (time && !date && !ask) {
    if (time > now.toFormat('HH:mm')) date = today
    else if (repeat !== 'none') date = add(today, 1)
    else ask = 'Это время уже прошло. На какой день поставить сигнал?'
  }
  if (remind && !time) ask ||= 'Когда напомнить? Укажите дату и время.'
  if ((alerts.length || remind) && time && date && !alerts.length) alerts = [0]
  const title = cap(s.replace(/^[ ,:]+|[ ,:]+$/g, '').replace(/\s+/g, ' '))
  return {
    title,
    type,
    date,
    time: date ? time : '',
    repeat,
    place,
    duration,
    alerts: time && date ? alerts : [],
    ask,
    wantedTime: time,
    remind,
  }
}
const colorNames = ['purple', 'orange', 'green', 'blue', 'pink', 'red', 'auto']
function requestedDays(q, today) {
  const dates = new Set()
  const weekday = D.fromISO(today).weekday
  const days = ['понедельник', 'вторник', 'среда', 'четверг', 'пятница', 'суббота', 'воскресенье']
  for (const [, word] of q.matchAll(
    /(?:^|[^а-я])(сегодня|завтра|послезавтра|понедельник|вторник|сред[ау]|четверг|пятниц[ау]|суббот[ау]|воскресенье)(?![а-я])/g,
  )) {
    const relative = ['сегодня', 'завтра', 'послезавтра'].indexOf(word)
    const target = days.indexOf(word.replace(/у$/, 'а')) + 1
    const offset = relative >= 0 ? relative : (target - weekday + 7) % 7
    dates.add(add(today, offset))
  }
  for (const [, qty] of q.matchAll(
    /через (?:(\d{1,2}|один|два|три|четыре|пять|шесть|семь) (?:день|дня|дней)|день)(?![а-я0-9])/g,
  )) {
    const n = !qty || qty === 'один' ? 1 : Number(qty) || hours.indexOf(qty)
    if (n > 0 && n <= 60) dates.add(add(today, n))
  }
  return dates
}

export function context(rows, text, photo = false, recentKeys = []) {
  const now = day(),
    q = norm(text)
  const terms = q
    .split(/[^а-яa-z0-9]+/)
    .filter((t) => t.length > 3)
    .map((t) => t.slice(0, 5))
  const facts = rows
    .filter(
      (r) =>
        r.type === 'fact' &&
        !r.memory &&
        !r.deleted &&
        (/обо мне|помнишь/.test(q) ||
          terms.some((t) => norm(r.title).includes(t)) ||
          (/имя|зовут|обраща/.test(q) && /зовут|имя|называй/i.test(r.title)) ||
          (/план|расписан|встреч|удобн|свобод|когда|назнач|перенес|день|недел|утр|вечер|занят/.test(q) &&
            /работ|уч[её]б|предпочита|просыпаюсь|занят|удобн|утр|вечер|будн|обед|выходн|тренир|ложусь/i.test(
              r.title,
            ))),
    )
    .slice(0, 12)
    .map((r) => r.title)
  const dates = photo ? new Set() : requestedDays(q, now)
  const broad =
    photo ||
    (dates.size > 0 &&
      /^(?:а |и )(?:на |в |во )?\S+$|пар[аыуе]|урок|лекци|заняти|окно|календар|врем[яе]|событи/.test(q)) ||
    /план|расписан|дела|на сегодня|что |свобод|занят|перенеси|найди|задачи|покажи|встречи|напоминания|исправь|обзор|ранее|первую|вторую/.test(
      q,
    )
  const editing =
    /измени|сделай|поменяй|перекрас|плашк|цвет|синю|назначь|поставь|напомин|редакт|отмени|удали|переимен|заверши|верни|обнови|исправ|перенеси|передвинь|подзадач|шаг|описани|приоритет|статус|дедлайн|повтор|отложи/.test(
      q,
    )
  const projects =
    /проект|список|подпапк|папк/.test(q) ||
    rows.some((r) => !r.deleted && r.type === 'project' && q.includes(norm(r.title)))
      ? rows
          .filter((r) => r.type === 'project' && !r.deleted)
          .map(({ id, title, project }) => ({ id, title, parent: project }))
      : []
  const matches = (x) =>
    projects.some((p) => p.id === x.project && q.includes(norm(p.title))) ||
    terms.some((t) => norm(x.title + ' ' + x.place).includes(t)) ||
    q.includes(norm(x.title))
  const list = expand(rows, add(now, -7), add(now, 60))
  for (const x of rows.filter(active))
    if (
      x.repeat === 'none' &&
      x.date &&
      (matches(x) || recentKeys.includes(x.id)) &&
      !list.some((r) => r.id === x.id)
    )
      list.push(display(x))
  const detailed = (x) => !photo && (matches(x) || recentKeys.includes(key(x)))
  const score = (x) =>
    (recentKeys.includes(key(x)) ? 100 : 0) +
    (photo && x.lesson && x.localDate >= now ? 20 : 0) +
    (dates.has(x.localDate) ? 15 : 0) +
    (matches(x) ? 10 : 0) +
    (x.localDate === now || x.localDate === add(now, 1) ? 5 : 0)
  const tasks = list
    .filter(
      (x) =>
        recentKeys.includes(key(x)) ||
        (matches(x) && (!dates.size || editing || dates.has(x.localDate))) ||
        (x.status < 2 &&
          (photo ||
            ((broad || editing) &&
              (dates.size
                ? dates.has(x.localDate)
                : !x.date || (x.localDate >= now && x.localDate <= add(now, /недел/.test(q) ? 7 : 1)))))),
    )
    .sort((a, b) => score(b) - score(a))
    .slice(0, photo ? 80 : broad ? 48 : 20)
  return {
    now: D.local().toISO(),
    zone: zone(),
    facts,
    projects,
    recentKeys,
    items: tasks.map((x) => ({
      key: key(x),
      title: x.title,
      type: x.type,
      date: x.localDate,
      time: x.localTime,
      duration: x.duration,
      place: x.place,
      alerts: x.alerts,
      repeat: x.repeat,
      status: x.status,
      project: x.project,
      ...(detailed(x)
        ? {
            priority: x.priority,
            tags: x.tags,
            deadline: x.deadline,
            until: x.until,
            project: x.project,
            storedZone: x.zone,
            color: colorNames[x.tint] || 'auto',
            snooze: x.snooze,
            steps: x.steps,
            ...(/описани|заметк|подробност/.test(q) ? { notes: x.notes } : {}),
          }
        : {}),
    })),
  }
}
const command = z
  .object({
    action: z.enum(['create', 'update', 'complete', 'remember', 'delete']),
    target: z.string().optional(),
    title: z.string().optional(),
    type: z.enum(['task', 'event']).optional(),
    date: z.string().optional(),
    time: z.string().optional(),
    place: z.string().optional(),
    notes: z.string().optional(),
    duration: z.number().optional(),
    alerts: z.array(z.number()).optional(),
    repeat: z.enum(['none', 'daily', 'weekly', 'work', 'yearly', 'monthly']).optional(),
    allDay: z.boolean().optional(),
    scope: z.enum(['one', 'series']).optional(),
    color: z.enum(colorNames).optional(),
    zone: z.string().optional(),
    end: z
      .string()
      .regex(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/)
      .optional(),
    tags: z.string().optional(),
    deadline: z.string().optional(),
    project: z.string().optional(),
    until: z.string().optional(),
    status: z.int().min(0).max(3).optional(),
    priority: z.int().min(0).max(3).optional(),
    snoozeMinutes: z.int().min(0).max(10080).optional(),
    steps: z
      .array(
        z.union([z.string().trim().min(1), z.object({ title: z.string().trim().min(1), done: z.boolean() })]),
      )
      .optional(),
    lesson: z.int().min(1).max(30).optional(),
    window: z
      .object({ start: z.iso.date(), end: z.iso.date() })
      .refine((w) => w.start <= w.end)
      .nullable()
      .optional(),
    evidence: z.string().optional(),
  })
  .strict()
export function execute(commands, rows, ctx, photo = false, text = '') {
  const out = new Map(),
    results = [],
    questions = [],
    before = [],
    targets = new Set()
  let confirm = false
  function duration(patch, old, end) {
    if (!end) return
    if (patch.duration !== undefined) throw Error('Укажите только конец или длительность.')
    const start = moment({ ...old, ...patch }),
      finish = moment({ zone: patch.zone || old?.zone || zone(), date: end.slice(0, 10), time: end.slice(-5) })
    if (!finish || !start || finish <= start) throw Error('Уточните начало и конец записи.')
    patch.duration = finish.diff(start, 'minutes').minutes
  }
  const list = ctx.items.flatMap(({ key: target }) => {
    const [id, origin] = target.split('@'),
      root = rows[id]
    if (!active(root) || !!origin !== (root.repeat !== 'none')) return []
    const x = occurrence(root, origin)
    return x.deleted ? [] : [display(x)]
  })
  for (const raw of commands) {
    let { action, target, allDay, evidence, color, scope, snoozeMinutes, end, ...patch } = command.parse(raw)
    if (
      photo &&
      (scope === 'series' ||
        color ||
        snoozeMinutes !== undefined ||
        end ||
        Object.keys(patch).some((k) => !['date', 'time', 'duration', 'place', 'type'].includes(k)))
    )
      throw Error('Проверьте изменения по фото. Расписание сохранено без изменений.')
    if (color) patch.tint = color === 'auto' ? null : colorNames.indexOf(color)
    if (snoozeMinutes !== undefined) patch.snooze = snoozeMinutes ? Date.now() + 60000 * snoozeMinutes : 0
    if (
      patch.project &&
      (!ctx.projects?.some((p) => p.id === patch.project) ||
        rows[patch.project]?.type !== 'project' ||
        rows[patch.project].deleted)
    )
      throw Error('Уточните проект.')
    if (patch.status === 2 && !/выполн|готов|заверш|сделал|закрой/i.test(text))
      throw Error('Уточните, выполнена ли задача.')
    if (allDay) Object.assign(patch, { time: '', duration: 0, alerts: [] })
    if (photo && patch.date === list.find((x) => key(x) === target)?.localDate) delete patch.date
    if (photo && patch.type === 'event') delete patch.type
    if (
      photo &&
      (action !== 'update' ||
        !evidence ||
        patch.repeat ||
        patch.type ||
        patch.steps ||
        patch.notes ||
        patch.title ||
        (patch.duration && !evidence.match(/\d+\s*(мин|ч)|\d+:\d+\s*[-–—]\s*\d+:\d+/i)) ||
        (!patch.time && !allDay))
    ) {
      questions.push('Уточните событие, время и длительность или явно выберите «Весь день».')
      continue
    }
    if (patch.steps)
      patch.steps = patch.steps.map((st) => (typeof st === 'string' ? { title: st, done: false } : st))
    let x, root
    if (action === 'remember') {
      const title = patch.title?.trim()
      if (
        !title ||
        title.length > 300 ||
        !norm(text).includes(norm(title)) ||
        /не запоминай|не сохраняй|парол|секрет|ключ|паспорт|пин[ -]?код|диагноз|лекарств|таблетк|дозиров|кредит|банк|\d{7,}|AIza|@/i.test(
          text,
        ) ||
        text.trim().endsWith('?')
      ) {
        if (commands.length === 1) questions.push('Факт не сохранён. Уточните формулировку.')
        continue
      }
      const memory = remember(title, { ...rows, ...Object.fromEntries(out) })
      for (const fact of memory.rows || []) out.set(fact.id, fact)
      before.push(memory.reply)
      continue
    }
    if (action === 'create') {
      if (!patch.title || /^(это|сделать это|напоминание|задача|об этом)$/i.test(patch.title))
        return { reply: 'Что именно нужно сделать?' }
      if (/напомни/i.test(text) && patch.time && patch.date && !patch.alerts?.length) patch.alerts = [0]
      if (!patch.window && /напомни/i.test(text) && !patch.time && !patch.alerts?.length)
        questions.push('Когда напомнить?')
      if (patch.time && patch.date === day() && patch.time < D.local().toFormat('HH:mm') && !patch.repeat)
        return { reply: 'Это время прошло. На какой день сохранить?' }
      if (patch.window)
        before.push(
          'Напомню здесь при открытии приложения раз в два дня с ' +
            fmt(patch.window.start) +
            ' по ' +
            fmt(patch.window.end) +
            '.',
        )
      if (patch.type === 'event' && (!patch.date || (!patch.time && !allDay)))
        return { reply: 'На какую дату и время? Можно указать «весь день».' }
      duration(patch, null, end)
      root = x = check(blank(patch))
    } else {
      const old = list.find((r) => key(r) === target)
      if (!old || !ctx.items.some((i) => i.key === target)) throw Error('Уточните, какую запись изменить.')
      if (targets.has(target)) throw Error('Получены разные команды для одной записи. Уточните перенос.')
      targets.add(target)
      if (photo) {
        const source = (evidence + ' ' + text).toLowerCase().replace(/(\d)[.](\d)/g, '$1:$2')
        const titleMatch = norm(old.title)
          .split(/[^a-zа-я0-9]+/)
          .some((w) => w.length >= 3 && source.includes(w.slice(0, 5)))
        const timeMatch = patch.time && source.includes(patch.time.replace(/^0/, ''))
        const lesson = old.lesson || ctx.items.find((i) => i.key === target)?.lesson
        const bell = /пар|звонк|заняти/i.test(text) && /расписан|начал|конц|звонк/i.test(text) && !titleMatch
        const range = evidence.match(
          /(?:^|[^0-9])(\d{1,2})[^0-9]{1,22}(\d{1,2}[:.]\d\d)\s*[-–—]\s*(\d{1,2}[:.]\d\d)/i,
        )
        const clock = (t) => t.replace('.', ':').padStart(5, '0')
        const bellMatch =
          bell &&
          lesson &&
          range &&
          Number(range[1]) === lesson &&
          !patch.date &&
          !allDay &&
          old.localDate >= day() &&
          patch.duration > 0 &&
          clock(range[2]) === patch.time &&
          D.fromFormat(patch.time, 'HH:mm').plus({ minutes: patch.duration }).toFormat('HH:mm') ===
            clock(range[3])
        if (
          old.type !== 'event' ||
          !(titleMatch || bellMatch) ||
          (allDay && !/весь день|целый день/.test(source)) ||
          (!allDay && !timeMatch) ||
          patch.alerts
        ) {
          questions.push('Уточните дату, название и время для «' + old.title + '» или явно укажите весь день.')
          continue
        }
      }
      if (
        photo &&
        list.some(
          (r) => key(r) !== target && r.localDate === old.localDate && norm(r.title) === norm(old.title),
        )
      )
        throw Error('Несколько похожих событий. Уточните нужное.')
      const series = !!old.origin && scope === 'series'
      if (series) {
        if (!/сери|все|всех|кажд|повтор|регуляр/i.test(text))
          throw Error('Уточните, менять одно вхождение или всю серию.')
        confirm = true
      }
      if (old.origin && !series && (patch.repeat !== undefined || patch.until !== undefined))
        throw Error('Изменить правило повтора для всей серии?')
      if (action === 'delete') {
        if (!/удал|убери|корзин/i.test(text)) throw Error('Уточните, нужно ли удалить запись.')
        confirm = true
        patch = { deleted: true }
      }
      if (action === 'complete' && !/выполн|готов|заверш|сделал|закрой/i.test(text))
        throw Error('Чтобы отметить выполнение, скажите об этом прямо.')
      if (action === 'complete') patch = { status: 2 }
      if (action === 'update' && !Object.keys(patch).length && !allDay && !end)
        throw Error('Уточните изменения')
      if (
        !patch.deleted &&
        (patch.time !== undefined || patch.date !== undefined || end) &&
        !patch.zone &&
        old.zone !== zone()
      )
        Object.assign(patch, {
          zone: zone(),
          date: patch.date ?? old.localDate,
          time: patch.time ?? old.localTime,
        })
      if (!patch.deleted) duration(patch, old, end)
      root = edit(out.get(old.id) || rows[old.id], old, patch, series)
      x = old.origin && !series ? { ...root.exceptions[old.origin], origin: old.origin } : root
      if (x.repeat !== 'none' && !x.origin) x = occurrence(root, root.date)
      if (patch.deleted) before.push('В корзине — ' + old.title)
      else if (series) before.push('Изменена серия «' + root.title + '», кроме отдельных исключений.')
      else if (patch.time !== undefined || patch.date !== undefined) before.push('Было — ' + describe(old))
      if (color) before.push('Цвет — ' + (tintNames[patch.tint] || 'Авто'))
    }
    out.set(root.id, root)
    results.push(x)
  }
  return { confirm, rows: [...out.values()], results, reply: [...before, ...questions].join('\n') }
}

function remember(title, rows) {
  const words = norm(title)
    .split(/\s+/)
    .filter((w) => w.length > 3)
  const facts = Object.values(rows).filter((r) => !r.deleted && r.type === 'fact')
  if (facts.some((r) => norm(r.title) === norm(title))) return { reply: 'Уже помню — ' + title }
  const possible = facts.find(
    (r) =>
      words.some((w) => norm(r.title).includes(w)) ||
      norm(title).split(' ').slice(0, 2).join(' ') === norm(r.title).split(' ').slice(0, 2).join(' '),
  )
  if (possible)
    return {
      reply:
        'Уже записано «' +
        possible.title +
        '». Чтобы исправить, напишите «Исправь факт: старый текст → новый текст».',
    }
  return { rows: [check(blank({ title, type: 'fact' }))], reply: 'Запомнено — ' + title }
}
export function memoryRequest(text, rows) {
  const facts = Object.values(rows).filter((r) => r.type === 'fact' && !r.deleted)
  const q = norm(text)
  if (/^(что (?:ты )?(?:помнишь|знаешь|запомнил)(?: обо мне)?|покажи (?:мои )?(?:факты|память))$/.test(q))
    return {
      reply: facts.length ? 'Вот что я помню' : 'Сохранённых фактов нет.',
      facts: facts.map((x) => x.id),
    }
  const match = text.trim().match(/^(забудь|удали факт|исправь факт|измени факт)[: ,]+(.+)$/i)
  if (!match) return null
  const [from, to] = match[2].split(/\s*(?:→|->)\s*|\s+на\s+/i, 2)
  const remove = /забудь|удали/i.test(match[1])
  const list = facts.filter((x) => norm(x.title).includes(norm(remove ? match[2] : from).replace(/[«»"]/g, '')))
  if (list.length !== 1 || (!remove && !to))
    return {
      reply: 'Уточните факт. Например «Забудь по будням» или «Исправь факт: старый текст → новый текст».',
      facts: facts.map((r) => r.id),
    }
  const row = check({ ...list[0], ...(remove ? { deleted: true } : { title: to }) })
  return { rows: [row], confirm: remove, results: [row], reply: remove ? 'Факт удалён' : 'Обновлено — ' + to }
}
export function local(text, rows, pending) {
  const s = text.trim(),
    q = norm(s),
    ctx = context(Object.values(rows), s)
  const list = expand(Object.values(rows), add(day(), -7), add(day(), 60)).filter((r) => r.status < 2)
  if (pending?.move && rows[pending.move] && !verbs.test(q) && !question(s)) {
    const old = list.find((x) => x.id === pending.move && x.origin === pending.origin)
    const v = parse(s)
    if (old && (v.date || v.wantedTime)) {
      const patch = {
        date: /завтра|сегодня|[0-9]+[.]/.test(q) ? v.date : old.localDate,
        time: v.wantedTime || old.localTime,
        zone: zone(),
      }
      const r = edit(rows[old.id], old, patch)
      return {
        rows: [r],
        results: [old.origin ? { ...r.exceptions[old.origin], origin: old.origin } : r],
        reply: 'Было — ' + describe(old),
      }
    }
  }
  if (/^запомни[ ,:]/i.test(s)) return remember(s.replace(/^запомни[ ,:]+(?:что )?/i, ''), rows)
  if (/что.*помнишь/.test(q)) return { reply: ctx.facts.join('\n') || 'Сохранённых фактов нет.' }
  const p = parse(s)
  if (question(s) || /^(планы|мои задачи)/.test(q)) {
    if (!/план|сегодня|завтра|дела|задач|найди|покажи|расписани|напоминан|встреч|уведомлен/.test(q))
      return {
        reply:
          'Для свободного диалога подключите Gemini в настройках. Локально можно спросить «Что на завтра?».',
      }
    let arr = list
    if (/завтра|сегодня/.test(q)) arr = arr.filter((x) => x.localDate === add(day(), +q.includes('завтра')))
    const name = q.replace(/^(найди|покажи) (?:задачу )?/, '')
    if (name !== q && !/план|сегодня|завтра|задачи|напоминания|расписание|дела/.test(name))
      arr = arr.filter((x) => norm(x.title).includes(name))
    if (/уведомлен|напоминан/.test(q)) arr = arr.filter((x) => x.alerts.length || x.snooze)
    return {
      reply: arr.length ? 'Найдено · ' + arr.length : 'Подходящих записей нет.',
      results: arr,
    }
  }
  if (/^(перенеси|измени|заверши|отметь|переименуй|отложи)/.test(q)) {
    const tomorrow = /завтрашн/.test(q)
    const name = q
      .split(/ (?:на |в \d|выполн)/)[0]
      .replace(/^\S+\s+(?:только )?(?:завтрашнюю )?(?:задачу |напоминание )?/, '')
      .replace(/встречу/, 'встреч')
      .replace(/[«»"]/g, '')
    const arr = list.filter(
      (x) =>
        (norm(x.title).includes(name) || (name === 'встреч' && x.type === 'event')) &&
        (!tomorrow || x.localDate === add(day(), 1)),
    )
    if (arr.length !== 1)
      return { reply: 'Уточните название и дату. Найдено записей — ' + arr.length, results: arr.slice(0, 5) }
    const x = arr[0],
      patch = /^(заверши|отметь)/.test(q)
        ? { status: 2 }
        : /^переименуй/.test(q)
          ? { title: s.split(/ на /i)[1] }
          : /^отложи/.test(q) && p.duration
            ? { snooze: Date.now() + p.duration * 60000 }
            : {
                date: /сегодня|завтра(?!ш)|\d\d\.\d\d|понедельник|вторник|среду|четверг|пятницу|субботу|воскресенье/.test(
                  q,
                )
                  ? p.date
                  : x.localDate,
                time: p.wantedTime || x.localTime,
                zone: zone(),
              }
    if (!patch.status && !patch.snooze && !patch.title && !p.date && !p.wantedTime)
      return {
        reply: 'На какой день или время перенести?',
        results: [x],
        pending: { move: x.id, origin: x.origin },
      }
    const r = edit(rows[x.id], x, patch)
    return {
      rows: [r],
      reply: 'Было — ' + describe(x),
      results: [x.origin ? { ...r.exceptions[x.origin], origin: x.origin } : r],
    }
  }
  if (pending && rows[pending.id] && !verbs.test(q) && (p.date || p.wantedTime)) {
    const x = rows[pending.id],
      date = p.date || x.date,
      time = p.wantedTime || pending.time || x.time
    if (!date || !time) return { reply: 'Уточните дату и время.', pending }
    const r = edit(x, x, { date, time, alerts: pending.remind ? [0] : x.alerts })
    return { rows: [r], results: [r] }
  }
  if (pending?.reminder && !question(s)) return local('Напомни ' + s, rows)
  if (!verbs.test(q))
    return { reply: 'Уточните просьбу. Например, «Добавь задачу купить билеты» или «Что у меня сегодня?»' }
  const parts = s.split(
    /;\s*|(?:,\s*| и )(?=купить|позвонить|отправить|забрать|зайти|оплатить|проверить|сделать|записаться)/i,
  )
  const created = []
  let next
  for (const part of parts) {
    const v = parse(part)
    if (!v.title || /^(это|мне|сделать это|об этом|о ч[её]м-то)$/i.test(v.title))
      return { reply: 'О чём и когда напомнить?', pending: { reminder: true } }
    if (v.type === 'event' && (!v.date || (!v.time && !/весь день/.test(q))))
      return { reply: 'Укажите дату и время события или выберите «Весь день».' }
    const r = check(blank(v))
    created.push(r)
    if (v.ask) next = { id: r.id, time: v.wantedTime, remind: v.remind, ask: v.ask }
  }
  return { rows: created, results: created, reply: next?.ask, pending: next }
}

// Direct calendar reads use the same local data as the calendar, including offline.
export function dayRequest(text) {
  const q = norm(text).replace(/[?,!]/g, '').replace(/\s+/g, ' ')
  const match = q.match(/(?:^| )(послезавтра|завтра|сегодня)(?: |$)/)
  if (!match) return null
  const rest = q.replace(match[1], '').trim()
  if (
    !/^(?:(?:покажи|скажи|мои|мой|что|какие|какой|у|меня|на|запланировано|планы|план|дела|задачи|события|встречи|расписание|по|плану|и|есть|мне|календарь|день|пожалуйста)(?: +|$))*$/.test(
      rest,
    )
  )
    return null
  const date = add(day(), ['сегодня', 'завтра', 'послезавтра'].indexOf(match[1]))
  const tasks = /задачи/.test(rest),
    events = /события|встречи/.test(rest)
  return {
    date,
    kind: tasks === events ? '' : tasks ? 'task' : 'event',
    label: cap(match[1]) + ' · ' + D.fromISO(date).setLocale('ru').toFormat('d MMMM yyyy'),
  }
}
