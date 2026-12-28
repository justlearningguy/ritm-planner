import test from 'node:test'
import assert from 'node:assert/strict'
import { blank, expand, alarms, add, day } from '../src/core.js'
import { cloudContext } from '../src/smart.js'
import { conversationPlan, continueReminder, changes } from '../src/dialogue.js'
import { DateTime, Settings } from 'luxon'

const math = blank({ title: 'Математика', type: 'event', date: add(day(), 1), time: '10:00' })
const state = { rows: { [math.id]: math }, chat: [{ reply: '', keys: [math.id] }] }
const text =
  'Мне задали прочитать Мастера и Маргариту и Замятина Мы на новогодних праздниках. Напоминаю по утрам, что их можно послушать аудиокнигой во время прогулки'
const title = 'Послушать «Мастера и Маргариту» и «Мы» на прогулке'
const data = { operations: [{ action: 'create', title, alerts: [0], type: 'task' }] }
const ask = () => conversationPlan(data, state, cloudContext(state, text).ctx, text)
test('На праздниках по утрам → в 9, например. Только новая серия, с сигналом каждый день', () => {
  const now = Settings.now
  try {
    Settings.now = () => Date.UTC(2026, 11, 28, 11)
    const plan = ask()
    assert.match(plan.reply, /во сколько/i)
    assert.equal(plan.rows, undefined)
    const answer = continueReminder('в 9, например', { ...state, pending: structuredClone(plan.pending) })
    assert.equal(answer.rows.length, 1)
    const [r] = answer.rows
    assert.equal(r.title, title)
    assert.notEqual(r.id, math.id)
    assert.deepEqual([r.date, r.until, r.time, r.repeat], ['2027-01-01', '2027-01-08', '09:00', 'daily'])
    const dates = expand([r], '2026-12-31', '2027-01-09')
    assert.equal(dates.length, 8)
    for (const entry of dates) assert.equal(DateTime.fromMillis(alarms(entry)[0]).toFormat('HH:mm'), '09:00')
  } finally {
    Settings.now = now
  }
})
test('Уточнение нового напоминания не наследует старую математику и не допускает update', () => {
  const pending = ask().pending
  const st = {
    ...state,
    pending,
    chat: [
      ...state.chat,
      { text, reply: 'Во сколько напомнить?' },
      { auto: true, reply: 'Сводка', keys: [math.id] },
    ],
  }
  const { ctx } = cloudContext(st, 'в 9, например')
  assert.deepEqual(ctx.recentKeys, [])
  assert.deepEqual(ctx.items, [])
  const bad = conversationPlan(
    { operations: [{ action: 'update', time: '09:00', target: math.id }] },
    st,
    ctx,
    'в 9, например',
  )
  assert.ok(!bad.rows)
  assert.equal(continueReminder('Почему небо синее?', st), undefined)
  assert.equal(continueReminder('отмена', st).pending, undefined)
})
test('Вопрос без операций тоже сохраняет тему. Разговорные ответы не теряются', () => {
  const plan = conversationPlan({ operations: [], text: 'Во сколько напоминать?' }, state, {}, text)
  assert.ok(plan.pending)
  assert.equal(
    conversationPlan(
      { operations: [], text: 'Булгаков создал сложную сатиру.' },
      state,
      {},
      'Что думаешь о книге?',
    ).reply,
    'Булгаков создал сложную сатиру.',
  )
})
test('Повтор без границ и разовое напоминание на завтра', () => {
  for (const [q, op, repeat] of [
    ['Напоминай по утрам пить воду', {}, 'daily'],
    ['Напомни завтра пить воду', { date: add(day(), 1) }, 'none'],
  ]) {
    const plan = conversationPlan(
      { operations: [{ ...op, action: 'create', title: 'Пить воду', alerts: [0] }] },
      state,
      {},
      q,
    )
    const [r] = continueReminder('в девять утра', { ...state, pending: plan.pending }).rows
    assert.equal(r.repeat, repeat)
    assert.equal(r.time, '09:00')
    assert.equal(r.until, '')
  }
})
test('Перед правкой видны старое и новое значения. Новые записи не требуют подтверждения', () => {
  assert.match(
    changes({ rows: [{ ...math, time: '09:00' }] }, state.rows),
    /Математика[\s\S]*10:00[\s\S]*09:00/,
  )
  assert.equal(changes({ rows: [blank({ title: 'Книги' })] }, state.rows), '')
})

test('Завтра 29 декабря — вторник в Самаре. Учебный график с днями недели создаёт события', () => {
  const now = Settings.now,
    original = Settings.defaultZone
  try {
    Settings.defaultZone = 'Europe/Samara'
    Settings.now = () => Date.UTC(2026, 11, 27, 21)
    const text = 'Добавь расписание пар по дням. Понедельник: 08:00 Анализ. Вторник: 09:00 Алгебра'
    const { ctx } = cloudContext(state, text)
    assert.equal(ctx.calendar.tomorrow, '2026-12-29 · вторник')
    const plan = conversationPlan(
      {
        operations: [
          { action: 'create', title: 'Анализ', type: 'task', date: '2026-12-29', time: '08:00' },
          { action: 'create', title: 'Алгебра', type: 'task', date: '2026-12-30', time: '09:00' },
        ],
      },
      state,
      ctx,
      text,
    )
    assert.deepEqual(
      plan.rows.map((r) => [r.date, r.type, r.lesson]),
      [
        ['2026-12-28', 'event', 1],
        ['2026-12-29', 'event', 1],
      ],
    )
    const plain = conversationPlan(
      { operations: [{ action: 'create', title: 'Подготовиться к паре', type: 'task', date: '2026-12-29' }] },
      state,
      ctx,
      'Добавь задачу подготовиться к паре',
    )
    assert.equal(plain.rows[0].type, 'task')
  } finally {
    Settings.now = now
    Settings.defaultZone = original
  }
})
test('Не создавать задачи вместо пар при нехватке времени и не подменять день недели', () => {
  const text = 'Внеси пары на завтра'
  const ctx = cloudContext(state, text).ctx
  const plan = conversationPlan(
    { operations: [{ action: 'create', type: 'task', title: 'Биология', date: day() }] },
    state,
    ctx,
    text,
  )
  assert.equal(plan.rows, undefined)
  assert.match(plan.reply, /время|во сколько/i)
  const result = conversationPlan(
    { operations: [{ action: 'create', type: 'task', title: 'Биология', time: '08:30', date: day() }] },
    state,
    ctx,
    text,
  )
  assert.equal(result.rows[0].date, add(day(), 1))
  assert.equal(result.rows[0].type, 'event')
})

import { calendarAnswer } from '../src/timetable.js'
import { notificationPlan } from '../src/notifications.js'
test('Проверка дня недели из чата без Gemini и план локальных сигналов', () => {
  const now = Settings.now,
    original = Settings.defaultZone
  try {
    Settings.defaultZone = 'Europe/Samara'
    Settings.now = () => Date.UTC(2026, 11, 28, 11)
    const question = calendarAnswer('Завтра вторник. Почему ты закинул уроки понедельника?')
    assert.match(question.reply, /вторник, 29 декабря 2026/)
    assert.equal(question.agenda.date, '2026-12-29')
    assert.match(calendarAnswer('Завтра вторник. Какой у тебя часовой пояс?').reply, /Europe\/Samara/)
    const plan = ask()
    const [r] = continueReminder('в 9, например', { ...state, pending: plan.pending }).rows
    const planned = notificationPlan({
      rows: { [r.id]: r },
      chat: [],
      settings: { suggestions: false, briefing: 'off' },
    })
    assert.equal(planned.length, 8)
    assert.ok(planned.every(({ message, at }) => message.alarm === at && DateTime.fromMillis(at).hour === 9))
  } finally {
    Settings.now = now
    Settings.defaultZone = original
  }
})
test('Расписание с фото требует проверки, не меняет существующие записи и отклоняет неверную колонку', () => {
  const q = 'Добавь расписание пар по фото на завтра'
  const ctx = cloudContext(state, q, true).ctx
  const dayAfter = DateTime.local().plus({ days: 1 })
  const op = {
    action: 'create',
    type: 'task',
    title: 'Физика',
    weekday: dayAfter.weekday,
    time: '11:25',
    date: dayAfter.toISODate(),
    evidence: 'Физика 11:25',
  }
  const plan = conversationPlan({ operations: [op] }, state, ctx, q, true)
  assert.equal(plan.rows[0].type, 'event')
  assert.match(changes(plan, state.rows), /Физика/)
  const bad = conversationPlan(
    { operations: [{ ...op, weekday: DateTime.local().weekday }] },
    state,
    ctx,
    q,
    true,
  )
  assert.ok(!bad.rows?.length)
})
test('Уточнение времени не затирает время другой задачи из набора', () => {
  const ops = [
    { action: 'create', title: 'Чай', time: '08:00', date: add(day(), 1), alerts: [0] },
    { action: 'create', title: 'Вода', date: add(day(), 1), alerts: [0] },
  ]
  const plan = conversationPlan({ operations: ops }, state, {}, 'Напомни завтра про чай в 8 и про воду')
  const result = continueReminder('в 9', { ...state, pending: plan.pending })
  assert.deepEqual(
    result.rows.map((r) => r.time),
    ['08:00', '09:00'],
  )
})

test('Выбор только завтрашних пар из разных колонок, обычные дела с днями недели остаются задачами', () => {
  const now = Settings.now
  try {
    Settings.now = () => Date.UTC(2026, 11, 28, 10)
    const text = 'Добавь только пары на завтра. Пн: 10:00 Химия. Вт: 12:00 Право.'
    const ops = [
      { action: 'create', title: 'Химия', date: '2026-12-29', time: '10:00' },
      { action: 'create', title: 'Право', date: '2026-12-30', time: '12:00' },
    ]
    const plan = conversationPlan({ operations: ops }, state, cloudContext(state, text).ctx, text)
    assert.deepEqual(
      plan.rows.map((r) => [r.title, r.date]),
      [['Право', '2026-12-29']],
    )
    const errands = 'Внеси задачи. Пн: 10:00 Химия. Вт: 12:00 Право.'
    const result = conversationPlan({ operations: ops }, state, cloudContext(state, errands).ctx, errands)
    assert.ok(result.rows.every((r) => r.type === 'task'))
  } finally {
    Settings.now = now
  }
})
