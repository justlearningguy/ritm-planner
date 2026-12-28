import { z } from 'zod'
import { IANAZone } from 'luxon'
import { blank, check, detected, day, add } from './core.js'
import { execute, parse } from './commands.js'
import { prepare } from './smart.js'

const norm = (s) =>
  s
    .toLowerCase()
    .replaceAll('ё', 'е')
    .replace(/[«»"“”]/g, '')
    .trim()
    .replace(/[.!]+$/, '')
const stem = (s) =>
  norm(s)
    .split(/[^а-яa-z0-9]+/)
    .filter(Boolean)
    .map((w) =>
      w.length < 5 ? w : w.replace(/(?:ого|ему|ому|ой|ая|ую|ый|ий|ей|ое|яя|ею|ые|ых|а|ы|и|у|е|я)$/, ''),
    )
    .join(' ')
const colors = ['фиолетов', 'оранжев', 'зелен', 'син', 'розов', 'красн']
const names = ['purple', 'orange', 'green', 'blue', 'pink', 'red']
const preferences = z
  .object({
    suggestions: z.boolean(),
    briefing: z.enum(['off', '07:00', '08:00', '09:00', '10:00', '11:00']),
    dark: z.boolean(),
    simple: z.boolean(),
    sound: z.boolean(),
    delay: z.int().min(1).max(1440),
    tz: z.string().refine(IANAZone.isValidZone),
    model: z.enum(['auto', 'gemini-3.1-flash-lite', 'gemini-3.5-flash-lite']),
  })
  .partial()
  .strict()
const labels = {
  suggestions: 'Подсказки в свободное время',
  briefing: 'Утренний брифинг',
  dark: 'Тёмная тема',
  simple: 'Простой режим',
  sound: 'Звук уведомлений',
  delay: 'Отложить на',
  tz: 'Часовой пояс',
  model: 'Модель',
}
export function settingsPlan(patch, state) {
  const checked = preferences.safeParse(patch)
  if (!checked.success || !Object.keys(patch).length) throw Error('Проверьте параметры настройки.')
  const info = Object.entries(patch)
    .map(
      ([k, v]) =>
        labels[k] +
        ' · ' +
        (v === 'off'
          ? 'выкл.'
          : typeof v === 'boolean'
            ? v
              ? 'вкл.'
              : 'выкл.'
            : v + (k === 'delay' ? ' мин' : '')),
    )
    .join('\n')
  if (state.settings.push && ('delay' in patch || 'sound' in patch))
    throw Error('Измените параметры активной Push-подписки в настройках уведомлений.')
  return {
    preferences: { ...patch, ...(patch.tz ? { detected: detected() } : {}) },
    reply: info,
    confirmSettings: !!(patch.tz || patch.model),
  }
}
function projectId(value, projects) {
  if (!value) return ''
  const exact = projects.find((p) => p.id === value)
  if (exact) return exact.id
  const options = projects.filter((p) => norm(p.title) === norm(value))
  if (options.length !== 1)
    throw Error(
      options.length
        ? 'Есть проекты с одинаковым названием. Уточните родительский проект.'
        : 'Не нашёл проект «' + value + '». Создать его?',
    )
  return options[0].id
}
export function commandsPlan(ops, state, ctx, text, photo) {
  if (photo) return execute(ops, state.rows, ctx, true, text)
  if (ops.some((o) => o.action === 'settings')) {
    if (ops.length !== 1 || Object.keys(ops[0]).some((k) => !['action', 'preferences'].includes(k)))
      throw Error('Измените настройки отдельным сообщением.')
    return settingsPlan(ops[0].preferences, state)
  }
  const projects = [...ctx.projects],
    updated = [],
    rest = [],
    rows = { ...state.rows },
    replies = []
  for (const raw of ops) {
    if (raw.action !== 'project') {
      rest.push({ ...raw })
      continue
    }
    const parsed = z
      .object({
        action: z.literal('project'),
        target: z.string().optional(),
        title: z.string().trim().min(1).optional(),
        project: z.string().optional(),
        notes: z.string().optional(),
      })
      .strict()
      .parse(raw)
    const id = projectId(parsed.target, projects)
    const r = id ? { ...rows[id] } : blank({ type: 'project' })
    if (!id && !parsed.title) throw Error('Как назвать проект?')
    if (parsed.title) r.title = parsed.title
    if (parsed.notes !== undefined) r.notes = parsed.notes
    if (parsed.project !== undefined) r.project = projectId(parsed.project, projects)
    if (projects.some((p) => p.id !== r.id && norm(p.title) === norm(r.title) && p.parent === r.project))
      throw Error('Такой проект уже есть.')
    if (updated.some((p) => p.id === r.id)) throw Error('Уточните изменения проекта.')
    rows[r.id] = check(r)
    updated.push(rows[r.id])
    const item = { id: r.id, title: r.title, parent: r.project }
    if (id)
      Object.assign(
        projects.find((p) => p.id === id),
        item,
      )
    else projects.push(item)
    replies.push((id ? 'Изменён проект «' : 'Создан проект «') + r.title + '»')
  }
  for (const op of rest) {
    if (op.action === 'update' && op.target && projects.some((p) => p.id === op.target))
      throw Error('Уточните изменение проекта.')
    if (op.project) op.project = projectId(op.project, projects)
    if (op.action === 'create' && /(?:в|к) (?:проект|список)\s/i.test(text) && !op.project && rest.length === 1)
      throw Error('В какой проект добавить запись?')
  }
  const scope = { ...ctx, projects }
  const plan = execute(prepare(rest, rows, scope, text, false), rows, scope, false, text)
  if (!plan.rows) return plan
  plan.rows.push(...updated)
  plan.results.push(...updated)
  plan.reply = [...replies, plan.reply].filter(Boolean).join('\n')
  return plan
}
export function direct(text, state, ctx, offline) {
  const q = norm(text)
  const color = q.match(
    /^(?:измени(?:ть)?|поменяй|смени|поставь|сделай|перекрась) (?:цвет |цвет плашки )?(.+?) (?:на |в )?(фиолетов|оранжев|зелен|син|розов|красн)(?:ый|ий|ым|им|ую|ей|ой|ая|ое)(?: цвет)?$/,
  )
  if (color) {
    const label = stem(color[1].replace(/^(?:плашки|задачи|задачу|события|пары|ивента) /, ''))
    const candidates = ctx.items.filter(
      (x) =>
        stem(x.title) === label ||
        (/^(его|ее|это|эту задачу|эту пару)$/.test(color[1]) && ctx.recentKeys.includes(x.key)),
    )
    const recent = candidates.filter((x) => ctx.recentKeys.includes(x.key))
    const chosen = recent.length ? recent : candidates
    if (chosen.length === 1)
      return execute(
        [{ action: 'update', target: chosen[0].key, color: names[colors.indexOf(color[2])] }],
        state.rows,
        ctx,
        false,
        text,
      )
    if (chosen.length > 1) return { reply: 'На какую дату изменить цвет?', cards: chosen.map((x) => x.key) }
  }
  const routine = q.match(/^(включи|выключи|отключи) ((?:утренний )?брифинг|подсказки в свободное время)$/)
  if (routine) {
    const enabled = routine[1] === 'включи'
    return settingsPlan(
      routine[2].includes('брифинг') ? { briefing: enabled ? '08:00' : 'off' } : { suggestions: enabled },
      state,
    )
  }
  const toggle = q.match(/^(включи|выключи|отключи) (темную тему|простой режим|звук уведомлений)$/)
  if (toggle)
    return settingsPlan(
      {
        [{ 'темную тему': 'dark', 'простой режим': 'simple', 'звук уведомлений': 'sound' }[toggle[2]]]:
          toggle[1] === 'включи',
      },
      state,
    )
  const create = text.trim().match(/^(?:создай|добавь) проект [«"]?([^«»"\n,]{1,90})[»"]?[.!]?$/i)
  if (create && !/ и | внутри | в проект| под | с | для /i.test(create[1]))
    return commandsPlan([{ action: 'project', title: create[1] }], state, ctx, text)
  const ref = ctx.projects.find((p) => p.id === ctx.recentProject)
  if (ref) {
    text = text
      .trim()
      .replace(
        /^(добавь|создай|перенеси) (?:туда|в него|в этот проект) (задачу|ивент|событие) (.+)$/i,
        (_, v, k, t) => v + ' ' + k + ' ' + t + ' в проект «' + ref.title + '»',
      )
      .replace(/ (?:туда|в него|в этот проект|в тот же проект)[.!]?$/i, () => ' в проект «' + ref.title + '»')
  }
  const match = text
    .trim()
    .match(
      /^(?:добавь|создай|перенеси|помести|перемести) (задачу|событие|ивент) (.+?) в проект [«"]?([^«»"\n]+?)[»"]?[.!]?$/i,
    )
  if (!match) return
  const existing = ctx.items.filter(
    (i) => stem(i.title) === stem(match[2]) && i.type === (norm(match[1]) === 'задачу' ? 'task' : 'event'),
  )
  const project = ctx.projects.filter((p) => norm(p.title) === norm(match[3]))
  if (project.length !== 1 && !offline) return
  const id = projectId(match[3], ctx.projects)
  if (existing.length > 1) return { reply: 'Какую запись перенести?', cards: existing.map((i) => i.key) }
  if (existing.length === 1)
    return commandsPlan([{ action: 'update', target: existing[0].key, project: id }], state, ctx, text)
  if (!/^(добавь|создай)/.test(q)) return offline ? { reply: 'Не нашёл запись. Уточните название.' } : undefined
  if (
    !offline &&
    /напом|повтор|кажд|приоритет|цвет|тег|дедлайн|описани|подзадач|через|[;#]|послезавтра|выходн|праздник| и |по |срок|минут|час/i.test(
      match[2],
    )
  )
    return
  const { ask, wantedTime, remind, ...p } = parse(
    (norm(match[1]) === 'задачу' ? 'задачу ' : 'событие ') + match[2],
  )
  if (
    !offline &&
    (ask ||
      /\d|\bв\b|недел|январ|феврал|марта|апрел|мая|июн|июл|август|сентябр|октябр|ноябр|декабр|утром|вечер/.test(
        p.title,
      ) ||
      (!p.date && p.type === 'event'))
  )
    return
  if (ask) return { reply: ask }
  return commandsPlan([{ action: 'create', ...p, project: id }], state, ctx, text)
}
