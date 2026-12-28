import { test } from 'node:test'
import assert from 'node:assert/strict'
import { Settings } from 'luxon'
import { blank, day, add, expand, edit, check, alarms, backup, restore, display, useZone } from '../src/core.js'
import { local, context, parse, execute } from '../src/commands.js'
import { gemini } from '../gemini.js'
Settings.now = () => Date.parse('2026-12-27T10:00:00Z')
useZone('Europe/Moscow')
const task = (patch = {}) =>
  check(
    blank({
      title: 'Встреча',
      date: day(),
      type: 'event',
      time: '15:00',
      alerts: [0, 15],
      repeat: 'daily',
      ...patch,
    }),
  )
test('Русская речь после распознавания', () => {
  const r = local('Напомни завтра в девять купить молоко', {}).rows[0]
  assert.deepEqual([r.title, r.date, r.time, r.alerts], ['Купить молоко', '2026-12-28', '09:00', [0]])
  const t = local('Напомни в 19:00 выпить таблетку', {}).rows[0]
  assert.deepEqual([t.title, t.time, t.date, t.status], ['Выпить таблетку', '19:00', day(), 0])
  assert.equal(local('Добавь задачу позвонить Анне', {}).rows[0].date, '')
  assert.equal(local('Купить хлеб и позвонить маме', {}).rows.length, 2)
  assert.equal(local('Что завтра?', {}).rows, undefined)
  assert.equal(local('Напомни мне сделать это', {}).rows, undefined)
  assert.equal(local('Добавь напоминание', {}).rows, undefined)
})
test('Неоднозначность и уточнение', () => {
  const p = local('Напомни завтра вечером позвонить Анне', {}),
    x = p.rows[0]
  assert.equal(x.time, '')
  assert.ok(p.reply)
  const updated = local('В 18:45', { [x.id]: x }, p.pending).rows[0]
  assert.equal(updated.time, '18:45')
  assert.equal(updated.id, x.id)
  assert.equal(parse('Напомни в 08:00 выйти').date, '')
})
test('Даты без времени, смена пояса, DST', () => {
  const a = task({ time: '', alerts: [] }),
    b = task({ time: '23:40' })
  assert.equal(display(a, 'Asia/Tokyo').localDate, day())
  assert.equal(display(b, 'Asia/Tokyo').localDate, add(day(), 1))
  assert.throws(() => task({ date: '2026-03-29', time: '02:30', zone: 'Europe/Berlin' }))
  assert.throws(() => task({ date: '2026-10-25', time: '02:30', zone: 'Europe/Berlin' }))
  useZone('Pacific/Kiritimati')
  assert.equal(parse('Напомни завтра в девять купить молоко').date, '2026-12-29')
  useZone('Europe/Moscow')
})
test('Один перенос в серии, длительность и сигналы', () => {
  const r = task()
  const t = local('Перенеси только завтрашнюю встречу на 18:00', { [r.id]: r })
  const list = expand(t.rows, day(), add(day(), 2))
  assert.deepEqual(
    list.map((x) => x.time),
    ['15:00', '18:00', '15:00'],
  )
  assert.deepEqual(alarms(list[1]), [Date.parse('2026-12-28T14:45Z'), Date.parse('2026-12-28T15:00Z')])
  assert.equal(alarms(edit(r, r, { status: 2 })).length, 0)
  const done = edit(t.rows[0], list[1], { status: 2 })
  assert.deepEqual(
    expand([done], day(), add(day(), 2)).map((x) => x.status),
    [0, 2, 0],
  )
})
test('Обработка команд по фото — проверка полей и совпадений', () => {
  const r = task(),
    rows = { [r.id]: r },
    ctx = context([r], '', true),
    cmd = {
      action: 'update',
      target: r.id + '@' + day(),
      time: '17:00',
      evidence: 'Встреча 27 декабря в 17:00',
    }
  const plan = execute([cmd], rows, ctx, true)
  assert.equal(plan.rows[0].exceptions[day()].time, '17:00')
  assert.equal(plan.rows[0].time, '15:00')
  assert.equal(execute([{ ...cmd, time: '' }], rows, ctx, true).rows.length, 0)
  assert.throws(() => execute([{ ...cmd, target: 'unknown' }], rows, ctx, true))
  assert.throws(() => execute([cmd, { ...cmd, time: '28:00' }], rows, ctx, true))
  assert.equal(r.time, '15:00')
})
test('Проверка копии и обновление с v1', () => {
  const r = task(),
    s = restore(backup({ rows: { r }, settings: { tz: 'Europe/Moscow', ai: true }, filters: ['Важно'] }))
  assert.deepEqual(s.rows, [r])
  assert.equal(s.settings.ai, undefined)
  assert.equal(restore({ version: 1, rows: [{ title: 'Входящие' }] }).rows[0].repeat, 'none')
  assert.throws(() => restore({ rows: [r, r], version: 2 }))
})
test('Адаптер Gemini — запрос ru-RU и лимит 429 на подменённом транспорте', async () => {
  process.env.GEMINI_API_KEY = 'test'
  const a = await gemini({ audio: 'test' }, async (url, req) => {
    assert.match(url, /gemini-transcribe-1:generateContent/)
    assert.deepEqual(JSON.parse(req.body).generationConfig.audioTranscriptionConfig.languageCodes, ['ru-RU'])
    return Response.json({ candidates: [{ content: { parts: [{ text: 'Привет' }] } }] })
  })
  assert.equal(a.text, 'Привет')
  await assert.rejects(() => gemini({ audio: 'test' }, async () => new Response('', { status: 429 })), /Лимит/)
})
test('Форматы времени ASR', () => {
  assert.equal(parse('Напомни в 19.00 выпить таблетку').time, '19:00')
  assert.equal(parse('Добавь задачу. Проверить почту.').title, 'Проверить почту')
})
test('Запрос уточнения времени и перенос отдельного дня в диалоге', () => {
  const r = task(),
    rows = { [r.id]: r }
  const q = local('Перенеси только завтрашнюю встречу', rows)
  assert.ok(q.pending)
  const updated = local('На 11:00', rows, q.pending)
  assert.equal(updated.rows[0].exceptions[add(day(), 1)].time, '11:00')
  const a = local('Добавь напоминание', {}),
    b = local('Завтра в 10:00 забрать вещи', {}, a.pending)
  assert.deepEqual(b.rows[0].alerts, [0])
  assert.equal(parse('Напомни через 30 минут выйти').time, '13:30')
})
import { ics } from '../src/ics.js'
test('ICS сохраняет момент UTC, текст и дату без времени', () => {
  const file = ics([task({ repeat: 'none', title: 'Зал, А' }), task({ repeat: 'none', time: '', alerts: [] })])
  assert.ok(file.includes('DTSTART:20261227T120000Z'))
  assert.ok(file.includes('DTSTART;VALUE=DATE:20261227'))
  assert.ok(file.includes('SUMMARY:Зал\\, А'))
  assert.ok(file.includes('TRIGGER:-PT15M'))
})
test('Цвет серии и отдельного вхождения сохраняется в копии', () => {
  const r = task({ tint: 4 })
  const dates = expand([r], day(), add(day(), 2))
  const changed = edit(r, dates[1], { tint: 1 })
  const restored = restore(backup({ rows: { [changed.id]: changed }, settings: {}, filters: [] }))
  assert.deepEqual(
    expand(restored.rows, day(), add(day(), 2)).map((x) => x.tint),
    [4, 1, 4],
  )
  assert.throws(() => check({ ...r, tint: 6 }))
})
import { memoryRequest, dayRequest } from '../src/commands.js'
test('Доступ к полям одной встречи и к серии', () => {
  const x = task(),
    p = blank({ type: 'project', title: 'Работа' }),
    rows = { [x.id]: x, [p.id]: p },
    text = 'Сделай встречу синей в проекте Работа'
  const ctx = context(Object.values(rows), text)
  const op = {
    action: 'update',
    target: x.id + '@' + day(),
    color: 'blue',
    time: '16:15',
    end: day() + 'T17:15',
    deadline: add(day(), 2),
    zone: 'Europe/Moscow',
    alerts: [5, 30],
    place: 'Зал',
    notes: 'Текст',
    project: p.id,
    priority: 3,
    status: 1,
    tags: 'тест',
    steps: [{ title: 'Сверить', done: true }],
  }
  const changed = execute([op], rows, ctx, false, text).rows[0]
  const result = changed.exceptions[day()]
  assert.equal(result.tint, 3)
  assert.equal(result.duration, 60)
  for (const k of [
    'status',
    'priority',
    'notes',
    'place',
    'zone',
    'tags',
    'steps',
    'deadline',
    'project',
    'alerts',
  ])
    assert.deepEqual(result[k], op[k])
  assert.equal(changed.time, '15:00')
  assert.throws(() => execute([{ ...op, color: 'invalid' }], rows, ctx))
  assert.throws(() => execute([{ ...op, scope: 'series' }], rows, ctx, false, text))
  const series = execute(
    [
      {
        action: 'update',
        target: op.target,
        scope: 'series',
        color: 'red',
        repeat: 'weekly',
        until: add(day(), 30),
      },
    ],
    rows,
    ctx,
    false,
    'Поменяй всю серию',
  )
  assert.equal(series.rows[0].tint, 5)
  assert.equal(series.confirm, true)
  assert.equal(series.rows[0].repeat, 'weekly')
  const del = execute([{ action: 'delete', target: op.target }], rows, ctx, false, 'Удали встречу')
  assert.equal(del.confirm, true)
  assert.ok(del.rows[0].exceptions[day()].deleted)
})
test('Автопамять использует только цитату, выбирает контекст и забывает по команде', () => {
  const title = 'Я работаю по будням',
    msg = title + '. Добавь задачу проверить почту.'
  const ops = [
    { action: 'remember', title },
    { action: 'create', title: 'Проверить почту' },
  ]
  const result = execute(ops, {}, context([], msg), false, msg)
  assert.equal(result.rows.length, 2)
  const fact = result.rows.find((x) => x.type === 'fact')
  const rows = { [fact.id]: fact }
  assert.deepEqual(context([fact], 'Распланируй день').facts, [title])
  assert.deepEqual(context([fact], 'Купить хлеб').facts, [])
  assert.equal(execute([ops[0]], {}, context([], 'Привет'), false, 'Привет').rows.length, 0)
  assert.equal(memoryRequest('Что ты помнишь обо мне?', rows).facts[0], fact.id)
  assert.equal(memoryRequest('Забудь по будням', rows).rows[0].deleted, true)
  assert.equal(dayRequest('Что у меня сегодня?').date, day())
})
