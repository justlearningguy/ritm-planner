import test from 'node:test'
import assert from 'node:assert/strict'
import { blank, day, add, key, alarms, check, expand } from '../src/core.js'
import { execute } from '../src/commands.js'
import { cloudContext, quickAnswer, prepare, windowDue, slot } from '../src/smart.js'
import { planSuggestion } from '../src/routines.js'
import { changes } from '../src/dialogue.js'
import { gemini } from '../gemini.js'
const date = add(day(), 1)
const task = blank({ title: 'Пойти в магазин', date, time: '16:00', alerts: [120] })
const map = (rows) => Object.fromEntries(rows.map((r) => [r.id, r]))
test('Вопрос о сигнале даёт 14:00 без карточек, напоминание остаётся в контексте', () => {
  const state = { rows: map([task]), chat: [] }
  const text = 'На сколько у меня завтра стоит напоминание пойти в магазин?'
  const answer = quickAnswer(text, state.rows, cloudContext(state, text).ctx)
  assert.equal(answer.reply, 'Напоминание в 14:00.')
  assert.ok(!answer.cards)
  assert.deepEqual(cloudContext(state, text).ctx.items[0].reminderTimes, [date + ' 14:00'])
  const terse = 'Скажи только время, во сколько завтра напоминание пойти в магазин?'
  assert.equal(quickAnswer(terse, state.rows, cloudContext(state, terse).ctx).reply, '14:00')
  state.chat.push({ alarm: Date.now(), keys: [task.id] })
  const { ctx } = cloudContext(state, 'перенеси эту задачу на завтра')
  assert.equal(ctx.history.at(-1).assistant, 'Напоминание')
  assert.deepEqual(ctx.recentKeys, [task.id])
})
test('Каждая длится по 1.5ч и фото звонков для текущих пар', () => {
  const text = 'Добавь завтра 3 пары в вузе',
    ctx = { items: [] }
  const ops = ['08:00', '09:40', '11:20'].map((time, i) => ({
    action: 'create',
    type: 'event',
    title: ['Мат. анализ', 'Алгебра', 'Python'][i],
    date,
    time,
    alerts: [10],
  }))
  const plan = execute(prepare(ops, {}, ctx, text), {}, ctx, false, text)
  const state = { rows: map(plan.rows), chat: [{ text, done: true, reply: '', keys: plan.results.map(key) }] }
  const next = 'каждая длится по 1.5ч'
  const changed = quickAnswer(next, state.rows, cloudContext(state, next).ctx)
  assert.deepEqual(
    changed.rows.map((r) => r.duration),
    [90, 90, 90],
  )
  state.rows = map(changed.rows)
  const req = 'Это новое расписание начала и концов пар'
  const context = cloudContext(state, req, true).ctx
  const target = plan.rows[0].id
  const patch = { action: 'update', target, time: '08:30', duration: 90, evidence: '1 пара 08:30–10:00' }
  const res = execute([patch], state.rows, context, true, req)
  assert.equal(res.rows[0].time, '08:30')
  assert.equal(alarms(res.rows[0])[0] - alarms(plan.rows[0])[0], 1800000)
  assert.equal(execute([{ ...patch, duration: 60 }], state.rows, context, true, req).rows.length, 0)
  assert.equal(execute([{ ...patch, target: plan.rows[1].id }], state.rows, context, true, req).rows.length, 0)
})
test('Окно в календаре сохраняет задачу и учитывает занятую пару', () => {
  const t = blank({ title: 'Почитать', duration: 45 })
  const rows = map([t, blank({ type: 'event', title: 'Пара', time: '09:00', duration: 90, date })])
  const text = 'Поставь её в свободный слот завтра'
  const ctx = cloudContext({ rows, chat: [{ reply: '', keys: [t.id] }] }, text).ctx
  const plan = quickAnswer(text, rows, ctx)
  assert.equal(plan.rows[0].time, '10:30')
  assert.equal(plan.rows[0].id, t.id)
  assert.equal(plan.rows[0].type, 'task')
  assert.equal(expand(plan.rows, date, date).length, 1)
  assert.throws(() => slot(rows, t.id, date, 45, '09:00', '10:45'))
})
test('Задача на праздники без даты, напоминания ограничены периодом и статусом', () => {
  const text = 'Добавь задачу, прочитать роман на новогодних праздниках'
  const t = check(quickAnswer(text, {}, cloudContext({ rows: {}, chat: [] }, text).ctx).rows[0])
  assert.equal(t.date, '')
  const { start, end } = t.window
  assert.ok(windowDue(t, start))
  assert.ok(!windowDue(t, add(start, 1), start))
  assert.ok(windowDue(t, add(start, 2), start))
  assert.ok(!windowDue(t, add(end, 1)))
  assert.ok(!windowDue({ ...t, status: 2 }, start))
})
test('Авто и короткие идентификаторы вызова Gemini', async () => {
  process.env.GEMINI_API_KEY = 'mock'
  const ctx = { items: [{ key: task.id, title: task.title }], recentKeys: [task.id] }
  for (const text of ['Привет', 'Распланируй неделю']) {
    const r = await gemini({ text, model: 'auto', ctx }, async (url, init) => {
      const sent = JSON.parse(JSON.parse(init.body).contents[0].parts[0].text)
      assert.equal(sent.ctx.items[0].key, 'k0')
      assert.equal(sent.ctx.recentKeys[0], 'k0')
      return Response.json({
        candidates: [
          {
            content: {
              parts: [
                {
                  functionCall: {
                    name: 'apply',
                    args: { operations: [{ action: 'update', target: 'k0', duration: 60 }] },
                  },
                },
              ],
            },
          },
        ],
      })
    })
    assert.equal(r.operations[0].target, task.id)
    assert.equal(r.model, text === 'Привет' ? 'gemini-3.1-flash-lite' : 'gemini-3.5-flash-lite')
  }
})

test('Ответ Gemini с пустой правой границей свободного окна', () => {
  const task = blank({ title: 'Прочитать главу', duration: 45 })
  const text = 'Поставь задачу «Прочитать главу» завтра в свободный слот после 13:00'
  const rows = map([task])
  const { ctx } = cloudContext({ rows, chat: [] }, text)
  const ops = prepare(
    [
      {
        action: 'update',
        notAfter: '',
        target: task.id,
        date,
        notBefore: '13:00',
        type: 'task',
        freeSlot: true,
      },
    ],
    rows,
    ctx,
    text,
  )
  const res = execute(ops, rows, ctx, false, text)
  assert.equal(res.rows[0].time, '13:00')
  assert.equal(res.rows[0].id, task.id)
  assert.equal(res.rows[0].duration, 45)
})

const moveRequest = 'Слушай, можешь перенести эту задачу на завтра утром, например, напоминание на 10:00 утра?'
function moveFixture(alerts = [30]) {
  const row = blank({ title: 'Отправить отчёт', date: add(day(), -1), time: '18:00', alerts })
  const rows = map([row, task])
  const message = planSuggestion(rows, 'move')
  const state = { rows, chat: [{ reply: '', keys: [task.id] }, message] }
  const answer = (text = moveRequest) => quickAnswer(text, rows, cloudContext(state, text).ctx)
  return { answer, row, rows, message }
}

test('В ответ на подсказку сигнал в 10:00 означает начало в 10:30 даже после истечения окна', () => {
  const { answer, rows, row, message } = moveFixture()
  message.proposal.when = { date: row.date, time: '20:00' }
  const plan = answer()
  assert.ok(plan?.rows)
  assert.deepEqual(
    plan.rows.map((r) => r.id),
    [row.id],
  )
  const [moved] = plan.rows
  assert.equal(moved.date, date)
  assert.equal(moved.time, '10:30')
  assert.deepEqual(alarms(moved), [new Date(date + 'T10:00').getTime()])
  assert.match(plan.reply, /напоминание в 10:00/i)
  assert.match(plan.reply, /10:30/)
  assert.match(changes(plan, rows), /10:30/)
  assert.match(changes(plan, rows), /10:00/)
  assert.equal(row.time, '18:00')
})
test('Перенос на послезавтра в 10 утра задаёт время начала', () => {
  const { answer } = moveFixture()
  const plan = answer('Можешь перенести её на послезавтра в 10 утра?')
  assert.ok(plan?.rows)
  const [moved] = plan.rows
  assert.equal(moved.date, add(day(), 2))
  assert.equal(moved.time, '10:00')
  assert.deepEqual(moved.alerts, [30])
})
test('При нескольких карточках или сигналах, изменении или отклонении подсказки перенос требует уточнения', () => {
  for (const [fixture, change] of [
    [moveFixture(), ({ message }) => message.keys.push(task.id)],
    [moveFixture(), ({ message }) => (message.dismissed = true)],
    [moveFixture(), ({ row }) => (row.time = '19:00')],
    [moveFixture(), ({ row }) => (row.status = 2)],
    [moveFixture(), ({ row }) => (row.deleted = true)],
    [moveFixture([30, 5])],
  ]) {
    change?.(fixture)
    const plan = fixture.answer()
    assert.ok(plan?.reply)
    assert.ok(!plan.rows?.length)
  }
})

test('Уточнение после ответа без карточки сохраняет ссылку для Gemini без автоматического выбора', () => {
  const row = blank({ title: 'Тренировка', date: add(day(), 4), time: '10:00', duration: 90 })
  const rows = map([row])
  const chat = [
    { text: 'Покажи тренировку', reply: '', keys: [row.id] },
    { text: 'Когда лучше её провести?', reply: 'Утром.' },
  ]
  for (const text of ['А сколько она длится?', 'Перенеси эту задачу на завтра']) {
    const { ctx } = cloudContext({ rows, chat }, text)
    assert.deepEqual(ctx.recentKeys, [])
    assert.equal(ctx.items[0]?.key, row.id)
    assert.deepEqual(ctx.history[0].keys, [row.id])
    assert.equal(quickAnswer(text, rows, ctx), undefined)
  }
  assert.deepEqual(cloudContext({ rows, chat }, 'Привет').ctx.items, [])
})

test('Скрытая реплика разрывает ссылку, повтор той же ошибки сохраняет её', () => {
  const rows = map([task])
  const first = { reply: '', keys: [task.id] }
  const failed = { text: moveRequest, failed: true, reply: 'Ошибка' }
  for (const last of [
    { private: true, reply: '' },
    { undone: true, reply: '' },
    { ...failed, text: 'Другая тема' },
  ]) {
    const { ctx } = cloudContext({ rows, chat: [first, last] }, moveRequest)
    assert.deepEqual(ctx.recentKeys, [])
    assert.ok(!quickAnswer(moveRequest, rows, ctx)?.rows)
  }
  const { ctx } = cloudContext({ rows, chat: [first, failed] }, moveRequest)
  assert.deepEqual(ctx.recentKeys, [task.id])
})

test('Запрос на конкретный день получает расписание только за этот день', () => {
  const dates = Array.from({ length: 8 }, (_, offset) => add(day(), offset))
  const rows = map(dates.map((date) => blank({ type: 'event', title: 'Алгебра', time: '09:00', date })))
  const weekday = new Intl.DateTimeFormat('ru', { weekday: 'long' }).format(new Date(dates[5] + 'T12:00'))
  for (const [q, offset] of [
    ['Какие у меня пары послезавтра и есть ли окно между ними?', 2],
    ['А послезавтра?', 2],
    ['Покажи расписание через 4 дня', 4],
    ['Покажи расписание через четыре дня', 4],
    ['Какие у меня занятия, если день — ' + weekday + '?', 5],
  ]) {
    const { ctx } = cloudContext({ rows, chat: [] }, q)
    assert.deepEqual(
      ctx.items.map((i) => i.date),
      [dates[offset]],
      q,
    )
  }
})
