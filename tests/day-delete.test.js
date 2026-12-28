import { test } from 'node:test'
import assert from 'node:assert/strict'
import { blank, day, add, edit, occurrence, expand, useZone } from '../src/core.js'
import { dayDelete } from '../src/day-delete.js'
useZone('Europe/Moscow')
const t = day(),
  tomorrow = add(t, 1),
  later = add(t, 2)
const event = (p) => blank({ type: 'event', title: 'Лекция', date: tomorrow, ...p })
const map = (list) => Object.fromEntries(list.map((x) => [x.id, x]))
test('С завтра — только завтрашние события, весь день и время, без лимита на выборку', () => {
  const rows = map([
    event({ date: t }),
    event({ date: later }),
    event({ type: 'task' }),
    event({ time: '22:30', zone: 'UTC' }),
    event({ date: t, time: '23:30', zone: 'UTC' }),
    ...Array.from({ length: 100 }, () => event()),
  ])
  const plan = dayDelete('Удали все мероприятия с завтра.', rows)
  assert.equal(plan.review.date, tomorrow)
  assert.equal(plan.review.items.length, 101)
  assert.ok(plan.rows.every((x) => x.deleted && x.type === 'event'))
  assert.equal(dayDelete('Удали все завтрашние события', { ...rows, ...map(plan.rows) }).rows, undefined)
  assert.equal(dayDelete('Удали все мероприятия', rows).rows, undefined)
  assert.equal(dayDelete('Удали все мероприятия с завтра кроме пары', rows), null)
  assert.equal(dayDelete('Не удали все мероприятия с завтра', rows), null)
})
test('Одно повторение и перенесённая встреча из той же серии не удаляют серию', () => {
  let series = event({ date: t, time: '09:00', alerts: [15], repeat: 'daily' })
  series = edit(series, occurrence(series, later), { date: tomorrow, time: '17:00' })
  const plan = dayDelete('Удали все мероприятия на завтра', map([series]))
  assert.equal(plan.rows.length, 1)
  assert.equal(plan.review.items.length, 2)
  assert.deepEqual(
    expand(plan.rows, t, add(t, 3)).map((x) => x.date),
    [t, add(t, 3)],
  )
  assert.equal(series.exceptions[later].deleted, undefined)
})
