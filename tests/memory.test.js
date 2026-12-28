import test from 'node:test'
import assert from 'node:assert/strict'
import { DateTime as D } from 'luxon'
import { blank, backup, restore, expand, day, add, check, alarms } from '../src/core.js'
import { externalRequest, factText } from '../src/memory.js'
import { briefing, applySuggestion, planSuggestion, routines } from '../src/routines.js'
import { entries } from '../src/capture.js'
import { cloudContext } from '../src/smart.js'
import { gemini } from '../gemini.js'
const now = D.local(2027, 2, 12, 10, 0),
  date = day(now)
const map = (...list) => Object.fromEntries(list.map((r) => [r.id, r]))
const state = (...list) => ({ rows: map(...list), settings: { briefing: 'off' }, chat: [] })
const request = (s, ...list) => externalRequest(s, map(...list), now)
const record = (s) => request(s).rows[0]
const event = (title, time, duration = 60) => blank({ title, time, duration, type: 'event', date })
test('Обещание — одна задача до выполнения, включая офлайн и повторный ввод', () => {
  const p = record('Я обещал Диме отправить конспект')
  assert.equal(p.type, 'task')
  assert.equal(p.memory.kind, 'promise')
  assert.equal(record('Обещание: отдать книгу').memory.kind, 'promise')
  assert.equal(request('Я обещал Диме отправить конспект', p).rows, undefined)
  assert.deepEqual(request('Что я обещал Диме?', p).cards, [p.id])
  assert.deepEqual(request('Что я обещал Ване?', p).cards, [])
  assert.deepEqual(request('Покажи мои обещания', { ...p, status: 2 }).cards, [])
  assert.equal(request('Я обещал это?')?.rows, undefined)
})
test('Люди, падежи, дни рождения, встречи и релевантность контекста', () => {
  const person = record('Дима любит чай'),
    b = record('У Димы день рождения 12 февраля')
  const meeting = record('Договорились с Димой встретиться завтра в 11:00')
  assert.equal(meeting.type, 'event')
  assert.equal(meeting.date, add(date, 1))
  assert.deepEqual(meeting.alerts, [0])
  const st = state(person, b, meeting, record('Анна любит теннис'))
  const profile = externalRequest('Что ты помнишь о Диме?', st.rows)
  assert.deepEqual(profile.facts, [person.id, b.id])
  assert.deepEqual(profile.cards, [meeting.id])
  assert.deepEqual(externalRequest('Когда у Димы день рождения?', st.rows).facts, [b.id])
  assert.deepEqual(routines(st, now)[0].facts, [b.id])
  assert.deepEqual(cloudContext(st, 'Что подарить Диме?').ctx.facts, [factText(person), factText(b)])
  assert.deepEqual(cloudContext(st, 'Запланируй мой день').ctx.facts, [])
  assert.ok(request('У Димы день рождения 31 февраля').reply)
  assert.ok(!request('Дима не любит чай', person).rows)
})
test('Вещи — запрос, расхождение, явное перемещение, удаление', () => {
  const p = record('Я положил паспорт в верхний ящик')
  assert.equal(p.place, 'в верхний ящик')
  assert.deepEqual(request('Где паспорт?', p).facts, [p.id])
  assert.ok(!request('Паспорт лежит в шкафу', p).rows)
  const next = request('Я переложил паспорт в шкаф', p).rows[0]
  assert.equal(next.id, p.id)
  assert.equal(next.place, 'в шкаф')
  assert.equal(request('Где паспорт?', { ...next, deleted: true })?.facts, undefined)
})
test('Решение с причиной, дата, копия и отклонение подменённых полей', () => {
  const r = record('Я решил изучать Python, потому что он нужен для работы')
  assert.equal(r.notes, 'он нужен для работы')
  assert.equal(r.memory.created, date)
  assert.deepEqual(request('Почему я решил изучать Python?', r).facts, [r.id])
  const s = state(r, record('Идея: сделать стол'), record('Дима любит чай'), record('Я обещал вернуть книгу'))
  s.settings.suggestions = false
  const restored = restore(JSON.parse(JSON.stringify(backup(s))))
  assert.deepEqual(restored.rows, Object.values(s.rows))
  assert.deepEqual(restored.settings, s.settings)
  assert.throws(() => check({ ...r, memory: { ...r.memory, kind: 'promise' } }))
})
test('Свободное время, пауза после сообщения, нет повторов и напоминаний после завершения', () => {
  const p = record('Я обещал Диме вернуть ключи')
  const st = state(p, event('Учёба', '09:30', 90))
  assert.deepEqual(routines(st, now), [])
  const free = now.plus({ hours: 1 })
  const [msg] = routines(st, free)
  assert.deepEqual(msg.keys, [p.id])
  st.chat.push(msg)
  assert.deepEqual(routines(st, free.plus({ hours: 2 })), [])
  assert.ok(routines(st, free.plus({ days: 1 })).length)
  st.rows[p.id].status = 2
  assert.deepEqual(routines(st, free.plus({ days: 1 })), [])
})
test('Брифинг, пересечения, приоритет, часовая граница, защита от повторов', () => {
  const st = state(event('Лекция', '10:00'), event('Встреча', '10:30'), blank({ title: 'Проект', priority: 3 }))
  st.settings.briefing = '09:00'
  const b = briefing(st.rows, now)
  assert.match(b.reply, /Пересекаются/)
  assert.match(b.reply, /Проект/)
  assert.equal(b.cards.length, 3)
  assert.deepEqual(routines(st, now.set({ hour: 8 })), [])
  st.chat = routines(st, now)
  assert.equal(st.chat.length, 1)
  assert.deepEqual(routines(st, now), [])
})
test('Брифинг разделяет просрочку, текущие и будущие планы и убирает занятие точно в его конце', () => {
  const lesson = event('Занятие', '08:00', 90)
  const next = blank({ title: 'Купить билеты', date, time: '16:00', priority: 2 })
  const late = blank({ title: 'Сдать отчёт', date: add(date, -1), deadline: date })
  const st = state(lesson, next, late)
  st.settings.briefing = '08:00'
  const morning = now.set({ hour: 9, minute: 5 })
  const groups = [
    { title: 'Не завершено в срок', keys: [late.id] },
    { title: 'Сейчас', keys: [lesson.id] },
    { title: 'Предстоит сегодня', keys: [next.id] },
  ]
  const b = briefing(st.rows, morning)
  assert.deepEqual(b.briefGroups, groups)
  assert.deepEqual(b.cards, [late.id, lesson.id, next.id])
  const [automatic] = routines(st, morning)
  assert.deepEqual(automatic.briefGroups, groups)
  assert.deepEqual(automatic.keys, b.cards)
  const after = briefing(st.rows, morning.set({ minute: 30 }))
  assert.deepEqual(after.cards, [late.id, next.id])
  assert.doesNotMatch(after.reply, /Занятие/)
})
test('Брифинг показывает всю просрочку, задачи только со сроком и важные без даты по одному разу', () => {
  const late = [1, 2, 3, 10].map((n) => blank({ title: 'Отчёт ' + n, date: add(date, -n) }))
  const missed = blank({ title: 'Письмо', deadline: add(date, -1), priority: 3 })
  const due = blank({ title: 'Только срок', deadline: date })
  const important = blank({ title: 'Главное', priority: 2 })
  const done = blank({ title: 'Готово', date, status: 2 })
  const b = briefing(map(...late, missed, due, important, done), now)
  assert.deepEqual(b.briefGroups, [
    { title: 'Не завершено в срок', keys: [missed.id, ...late.map((r) => r.id)] },
    { title: 'Предстоит сегодня', keys: [due.id] },
    { title: 'Важные без даты', keys: [important.id] },
  ])
})
test('Брифинг учитывает переход через полночь и стандартные полчаса без длительности', () => {
  const current = blank({ title: 'Доделать', date: add(date, -1), time: '23:50' })
  const finished = { ...event('Ужин', '23:30', 40), date: add(date, -1) }
  const rows = map(current, finished)
  const night = now.set({ hour: 0, minute: 10 })
  const b = briefing(rows, night)
  assert.deepEqual(b.briefGroups, [{ title: 'Сейчас', keys: [current.id] }])
  assert.doesNotMatch(b.reply, /Ужин/)
  assert.deepEqual(briefing(rows, night.set({ minute: 20 })).briefGroups, [
    { title: 'Не завершено в срок', keys: [current.id] },
  ])
})
test('Брифинг сохраняет карточку со сроком сегодня, даже если план поставлен на завтра', () => {
  const due = blank({ title: 'Отдать книгу', date: add(date, 1), time: '11:00', deadline: date })
  const b = briefing(map(due), now)
  assert.deepEqual(b.briefGroups, [{ title: 'Предстоит сегодня', keys: [due.id] }])
  assert.match(b.reply, /В приоритете · Отдать книгу/)
})
test('Перенос одного вхождения с перепроверкой свободного времени и сигнала', () => {
  const p = blank({
    date: add(date, -1),
    title: 'Читать',
    time: '12:00',
    duration: 45,
    repeat: 'daily',
    alerts: [10],
  })
  const rows = map(p, event('Учёба', '10:00'))
  const { proposal } = planSuggestion(rows, 'move', now)
  assert.equal(proposal.when.time, '11:00')
  assert.deepEqual(p.exceptions, {})
  assert.throws(() => applySuggestion(map(p, event('Врач', '11:00')), proposal, now), /занято/)
  const [changed] = applySuggestion(rows, proposal, now).rows
  assert.equal(changed.time, '12:00')
  const items = expand([changed], date, date)
  assert.equal(items.length, 2)
  assert.equal(items[0].time, '11:00')
  assert.equal(alarms(items[0])[0], +now.set({ minute: 50 }))
})
test('Подготовка только до экзамена и только один раз, с шагами и сигналом', () => {
  const exam = { ...event('Экзамен по анализу', '09:00'), date: add(date, 1) }
  const st = state(exam)
  const [msg] = routines(st, now)
  const [prep] = applySuggestion(st.rows, msg.proposal, now).rows
  assert.equal(prep.steps.length, 3)
  assert.equal(prep.date, date)
  assert.deepEqual(prep.alerts, [0])
  assert.throws(() => applySuggestion(map(exam, prep), msg.proposal, now))
  assert.ok(!planSuggestion(map({ ...exam, date }), 'prep', now))
})
test('Идеи вспоминаются через неделю и перестают после превращения в задачу', () => {
  const idea = record('Хочу прочитать Дюну')
  const st = state(idea)
  assert.deepEqual(routines(st, now), [])
  const future = now.plus({ days: 7 })
  st.chat = routines(st, future)
  assert.equal(st.chat.length, 1)
  assert.deepEqual(routines(st, future.plus({ days: 1 })), [])
  const [task] = applySuggestion(st.rows, st.chat[0].proposal, future).rows
  assert.equal(task.type, 'task')
  st.rows[task.id] = task
  assert.deepEqual(routines(st, future.plus({ days: 10 })), [])
})
test('Скриншот без истории и планов, только предложения с цитатой. Закрытый перечень полей', async () => {
  const text = 'Разбери переписку'
  const { ctx } = cloudContext(state(record('Дима любит чай'), event('Секрет', '10:00')), text, true)
  assert.deepEqual(Object.keys(ctx).sort(), ['mode', 'today', 'zone'])
  const op = {
    action: 'capture',
    title: 'Встреча',
    kind: 'event',
    date,
    time: '10:00',
    evidence: '12.02.2027 в 10:00',
  }
  const old = process.env.GEMINI_API_KEY
  process.env.GEMINI_API_KEY = 'mock'
  try {
    const data = await gemini(
      { ctx, text, model: 'auto', photo: { mimeType: 'image/png', data: 'AA==' } },
      async (_, opts) => {
        const request = JSON.parse(opts.body)
        assert.equal(request.tools[0].functionDeclarations.length, 1)
        assert.doesNotMatch(opts.body, /Секрет|Дима/)
        return {
          ok: true,
          json: async () => ({
            candidates: [
              { content: { parts: [{ functionCall: { name: 'apply', args: { operations: [op, op] } } }] } },
            ],
          }),
        }
      },
    )
    const result = entries(data.operations, {})
    assert.equal(result.proposals.length, 1)
    assert.equal(entries([op], map(result.proposals[0].row)).proposals.length, 0)
    assert.equal(
      entries(
        [
          { ...op, time: '' },
          { ...op, evidence: 'завтра в 10:00' },
        ],
        {},
      ).proposals.length,
      0,
    )
    assert.throws(() => entries([{ ...op, action: 'delete' }], {}))
    assert.throws(() => entries([{ ...op, target: 'secret' }], {}))
  } finally {
    if (old === undefined) delete process.env.GEMINI_API_KEY
    else process.env.GEMINI_API_KEY = old
  }
})
test('Обычная команда с упоминанием пароля не перехватывается памятью', () => {
  assert.equal(request('Добавь задачу сменить пароль'), undefined)
  assert.ok(!request('Запомни пароль 12345678').rows)
  assert.ok(!request('Не запоминай, что Дима любит чай').rows)
})
test('Привязка обещания к человеку и точный ответ на вопрос о нём', () => {
  const p = record('Я обещал прислать конспект Диме')
  assert.equal(p.memory.person, 'Диме')
  assert.deepEqual(request('Что я обещал Диме?', p).cards, [p.id])
  assert.deepEqual(request('Что я обещал Диме?', { ...p, title: 'Передать тетрадь' }).cards, [p.id])
})
test('Разговор о делах не передаёт несвязанные сведения о хранении вещей', () => {
  const st = state(record('Я положил паспорт в верхний ящик'))
  assert.deepEqual(cloudContext(st, 'Добавь паспорт в список документов').ctx.facts, [])
})
