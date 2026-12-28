import test from 'node:test'
import assert from 'node:assert/strict'
import { blank, day, add } from '../src/core.js'
import { direct, commandsPlan } from '../src/actions.js'
import { cloudContext } from '../src/smart.js'
const date = add(day(), 1)
const lessons = ['Мат. анализ', 'Линейная алгебра', 'Python'].map((title, i) =>
  blank({ type: 'event', date, time: ['08:00', '09:40', '11:20'][i], title, duration: 90, tint: 3 }),
)
const rows = Object.fromEntries(lessons.map((x) => [x.id, x]))
const state = { rows, settings: {}, chat: [{ keys: Object.keys(rows), reply: '' }] }
test('Склонение названия пары и зелёная плашка', () => {
  const text = 'изменить цвет линейной алгебры на зелёный'
  const plan = direct(text, state, cloudContext(state, text).ctx, false)
  assert.deepEqual(plan.rows, [{ ...lessons[1], tint: 2 }])
  const duplicate = blank({ ...lessons[1], id: 'other' })
  const ambiguous = { ...state, rows: { ...rows, other: duplicate }, chat: [] }
  assert.equal(direct(text, ambiguous, cloudContext(ambiguous, text).ctx, false).cards.length, 2)
})
test('Gemini создаёт проект с событием и переносит существующее без копии', () => {
  const text = 'Создай проект Вуз, добавь экзамен и перенеси Python в проект Вуз'
  const plan = commandsPlan(
    [
      { action: 'project', title: 'Вуз' },
      { action: 'create', type: 'event', date, time: '16:30', title: 'Экзамен', project: 'Вуз' },
      { action: 'update', target: lessons[2].id, project: 'Вуз' },
    ],
    state,
    cloudContext(state, text).ctx,
    text,
  )
  const [event, lesson, project] = plan.rows
  assert.equal(event.project, project.id)
  assert.deepEqual(lesson, { ...lessons[2], project: project.id })
  assert.equal(project.type, 'project')
})
test('Настройки из Gemini проверяются по схеме, секреты и разрешения недоступны', () => {
  const apply = (preferences) =>
    commandsPlan([{ action: 'settings', preferences }], state, { items: [], projects: [] }, 'Настройки')
  assert.equal(apply({ delay: 12, sound: false }).preferences.delay, 12)
  for (const patch of [{ sync: true }, { cloudReady: true }, { key: 'bad' }, { delay: -3 }, { tz: 'foo' }])
    assert.throws(() => apply(patch))
})
test('Настройки новых сообщений управляются через чат и проверяются', () => {
  assert.deepEqual(direct('Выключи утренний брифинг', state, {}, true).preferences, { briefing: 'off' })
  assert.deepEqual(direct('Включи подсказки в свободное время', state, {}, true).preferences, {
    suggestions: true,
  })
  assert.deepEqual(
    commandsPlan(
      [{ action: 'settings', preferences: { briefing: '09:00' } }],
      state,
      { items: [] },
      'Брифинг в девять',
    ).preferences,
    { briefing: '09:00' },
  )
  assert.throws(() =>
    commandsPlan([{ action: 'settings', preferences: { briefing: '25:00' } }], state, {}, 'Брифинг'),
  )
})
