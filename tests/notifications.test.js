import test from 'node:test'
import assert from 'node:assert/strict'
import { DateTime as D } from 'luxon'
import { blank, useZone } from '../src/core.js'
import { notificationPlan, notificationFor } from '../src/notifications.js'

useZone('Europe/Moscow')
const date = '2027-02-12'
const now = D.fromISO(date + 'T08:15')
const at = (time) => +D.fromISO(date + 'T' + time)
const state = (...rows) => ({
  rows: Object.fromEntries(rows.map((r) => [r.id, r])),
  chat: [],
  settings: { tz: 'Europe/Moscow', briefing: 'off', suggestions: false, sound: true },
})

test('Сигналы за последний час догоняются с исходным ключом, прочитанные и старые пропускаются', () => {
  const s = state(
    blank({ id: 'call', title: 'Звонок', date, time: '05:30', zone: 'UTC', alerts: [0, 30, 30, 60, 76] }),
    blank({ title: 'Удалено', date, time: '09:00', alerts: [0], deleted: true }),
    blank({ title: 'Сделано', date, time: '09:00', alerts: [0], status: 2 }),
  )
  s.seen = { ['call#' + at('07:30')]: true }
  const [late, next, ...rest] = notificationPlan(s, now)
  assert.equal(late.at, +now)
  assert.equal(late.id, 'alarm:call#' + at('08:00'))
  assert.deepEqual(late.message, {
    id: late.id,
    keys: ['call'],
    alarm: at('08:00'),
    at: +now,
    reply: 'Напоминание',
  })
  assert.equal(next.at, at('08:30'))
  assert.equal(next.title, 'Звонок')
  assert.equal(next.silent, false)
  assert.deepEqual(rest, [])
  s.chat.push(late.message)
  assert.deepEqual(notificationPlan(s, now), [next])
})

test('Перенесённые вхождения сохраняют исходный ключ, место и название, отменённые пропускаются', () => {
  const r = blank({
    id: 'lesson',
    title: 'Урок',
    date,
    time: '12:30',
    alerts: [0],
    repeat: 'daily',
    until: '2027-02-14',
  })
  r.exceptions[date] = { ...r, title: 'Практика', time: '11:10', place: 'Зал', repeat: 'none', exceptions: {} }
  r.exceptions['2027-02-13'] = { ...r, status: 3, repeat: 'none', exceptions: {} }
  const s = state(r)
  s.settings.sound = false
  const queue = notificationPlan(s, now)
  assert.deepEqual(
    queue.map((n) => n.at),
    [at('11:10'), +D.fromISO('2027-02-14T12:30')],
  )
  assert.equal(queue[0].id, 'alarm:lesson@2027-02-12#' + at('11:10'))
  assert.deepEqual(notificationFor(queue[0].message, s), { title: 'Практика', body: 'Зал', silent: true })
})

test('Горизонт повторов учитывает ранние сигналы, не отрезает одиночные дела и отсрочки', () => {
  const old = blank({
    id: 'old',
    title: 'Старое дело',
    date: '2026-01-01',
    repeat: 'weekly',
    until: '2026-01-01',
  })
  old.exceptions[old.date] = { ...old, snooze: at('12:00'), repeat: 'none', exceptions: {} }
  const s = state(
    blank({ title: 'Отпуск', date: '2028-07-01', time: '12:00', alerts: [0] }),
    blank({ title: 'Зарядка', date: '2027-02-19', time: '10:00', repeat: 'daily', alerts: [10080] }),
    old,
    blank({ title: 'Квитанция', date: '2026-01-01', snooze: at('09:00') }),
  )
  const queue = notificationPlan(s, now)
  assert.equal(queue.length, 33)
  assert.equal(queue[0].at, at('09:00'))
  assert.equal(queue[1].at, at('10:00'))
  assert.deepEqual(queue[2].message.keys, ['old@2026-01-01'])
  assert.equal(queue.at(-2).at, +D.fromISO('2027-03-13T10:00'))
  assert.equal(queue.at(-1).at, +D.fromISO('2028-07-01T12:00'))
})

test('Задача в диапазоне дат напоминает раз в два дня с учётом последнего показа', () => {
  const s = state(blank({ id: 'tax', title: 'Оплатить налог', window: { start: date, end: '2027-02-16' } }))
  s.nudged = { tax: '2027-02-11' }
  const queue = notificationPlan(s, now)
  assert.deepEqual(
    queue.map((n) => n.id),
    ['window:tax:2027-02-13', 'window:tax:2027-02-15'],
  )
  assert.equal(queue[0].at, +D.fromISO('2027-02-13T09:00'))
  assert.equal(queue[0].message.alarm, queue[0].at)
  assert.deepEqual(s.nudged, { tax: '2027-02-11' })
  s.nudged = {}
  assert.equal(notificationPlan(s, now)[0].at, +now)
})

test('При открытии бриф содержит текущие группы и имена, повторный показ исключён', () => {
  const s = state(
    blank({ id: 'class', type: 'event', title: 'Лекция', date, time: '08:00', duration: 90 }),
    blank({ id: 'concert', type: 'event', title: 'Концерт', date, time: '16:00' }),
    blank({ id: 'friend', type: 'fact', title: 'Анна', date: '2000-02-12', memory: { kind: 'birthday' } }),
  )
  s.settings.briefing = '08:00'
  const queue = notificationPlan(s, now)
  assert.equal(queue.length, 1)
  const [n] = queue
  assert.equal(n.at, +now)
  assert.equal(n.id, 'routine:brief:2027-02-12')
  assert.equal(n.message.auto, true)
  assert.deepEqual(n.message.keys, ['class', 'concert'])
  assert.match(n.body, /Сейчас.*Лекция/)
  assert.match(n.body, /Предстоит сегодня.*Концерт/)
  assert.match(n.body, /Анна/)
  s.chat.push(n.message)
  assert.deepEqual(notificationPlan(s, now), [])
})

test('Подсказка ждёт конца занятости, учитывает паузу, симуляция недели не меняет чат', () => {
  const s = state(
    blank({ id: 'tax', title: 'Оплатить налог', priority: 3 }),
    blank({ type: 'event', title: 'Завтрак', date, time: '09:05', duration: 60 }),
  )
  s.settings.briefing = '09:00'
  s.settings.suggestions = true
  const queue = notificationPlan(s, now)
  assert.equal(queue.length, 14)
  assert.equal(new Set(queue.map((n) => n.id)).size, 14)
  assert.equal(queue[0].at, at('09:00'))
  assert.equal(queue[1].at, at('10:05'))
  assert.equal(queue[1].id, 'routine:tasks:2027-02-12')
  assert.match(queue[1].body, /Оплатить налог/)
  assert.equal(queue[3].at, +D.fromISO('2027-02-13T09:45'))
  assert.deepEqual(s.chat, [])
  s.settings.briefing = 'off'
  s.settings.suggestions = false
  assert.deepEqual(notificationPlan(s, now), [])
})

test('Учитываются прошлые автосообщения и сохраняются действия с предложениями', () => {
  const s = state(blank({ id: 'test', type: 'event', title: 'Экзамен', date, time: '16:00' }))
  s.settings.suggestions = true
  s.chat = [{ id: 'routine:brief:2027-02-12', auto: true, at: at('08:45') }]
  const queue = notificationPlan(s, D.fromISO(date + 'T09:05'))
  assert.equal(queue.length, 1)
  assert.equal(queue[0].at, at('09:30'))
  assert.equal(queue[0].message.proposal.target, 'test')
  assert.deepEqual(queue[0].message.proposal.when, { date, time: '09:45' })
  assert.match(queue[0].body, /Экзамен/)
})

test('Подсказка учитывает смежные встречи, отсрочку и начало в ближайшие десять минут', () => {
  const s = state(
    blank({ title: 'Подписать договор', snooze: at('11:10'), priority: 2 }),
    blank({ type: 'event', title: 'Учёба', date, time: '11:20', duration: 60 }),
    blank({ type: 'event', title: 'Встреча', date, time: '12:25', duration: 45 }),
  )
  s.settings.suggestions = true
  const first = notificationPlan(s, now).find((n) => n.message.auto)
  assert.equal(first.at, at('13:10'))
})

test('Один день рождения попадает в бриф даже без карточек и не дублируется подсказкой', () => {
  const s = state(blank({ title: 'Дима', type: 'fact', date, memory: { kind: 'birthday' } }))
  s.settings.briefing = '08:00'
  s.settings.suggestions = true
  const queue = notificationPlan(s, now)
  assert.equal(queue.length, 1)
  assert.match(queue[0].body, /Дима/)
  s.settings.briefing = 'off'
  const [birthday] = notificationPlan(s, now)
  assert.match(birthday.body, /Дима/)
  assert.equal(birthday.id, 'routine:birthday:2027-02-12')
})

test('Проект не блокирует свободное время как встреча', () => {
  const s = state(
    blank({ title: 'Сдать работу', priority: 2 }),
    blank({ type: 'project', title: 'Учёба', date, time: '09:00', duration: 60 }),
  )
  s.settings.suggestions = true
  assert.equal(notificationPlan(s, now)[0].at, at('09:00'))
})

test('Повторное предложение переноса доступно после двух суток ожидания', () => {
  const s = state(blank({ id: 'old', title: 'Письмо', date: '2027-02-09' }))
  s.settings.suggestions = true
  s.chat = [
    {
      id: 'routine:move:2027-02-10',
      at: +D.fromISO('2027-02-10T11:30'),
      auto: true,
      proposal: { kind: 'move', target: 'old' },
    },
  ]
  const [first] = notificationPlan(s, now)
  assert.equal(first.at, at('11:30'))
  assert.equal(first.message.proposal.target, 'old')
})
