// Explicit opt-in only. Each selected scenario makes one real request.
import { chromium } from 'playwright'
import { blank, key, alarms, add, day, useZone } from '../src/core.js'
import { cloudContext, prepare } from '../src/smart.js'
import { execute } from '../src/commands.js'
import assert from 'node:assert/strict'
useZone('Europe/Moscow')
const date = add(day(), 1)
const lessons = ['Алгебра', 'Геометрия', 'История'].map((title, i) =>
  blank({
    title,
    date,
    time: ['08:00', '09:40', '11:20'][i],
    duration: 60,
    type: 'event',
    lesson: i + 1,
    alerts: [15],
  }),
)
const task = blank({ title: 'Пойти в магазин', date, time: '16:00', alerts: [120] })
const book = blank({ title: 'Прочитать главу', duration: 45 })
const rows = Object.fromEntries([...lessons, task, book].map((x) => [x.id, x]))
const chat = [
  {
    text: 'Добавь три пары в вузе завтра с восьми: алгебра, геометрия, история',
    keys: lessons.map(key),
    done: true,
    reply: '',
  },
]
const texts = [
  'На сколько у меня завтра стоит напоминание пойти в магазин?',
  'каждая длится по 1.5ч',
  'Это новое расписание начала и концов пар',
  'Поставь задачу «Прочитать главу» завтра в свободный слот после 13:00',
]
const base = 'http://127.0.0.1:4173'
for (const n of new Set(process.argv.slice(2).map(Number))) {
  if (!texts[n]) continue
  let photo
  if (n === 2) {
    const b = await chromium.launch()
    try {
      const page = await b.newPage({ viewport: { width: 600, height: 330 } })
      await page.setContent(
        '<body style="font:28px/1.9 Arial;padding:18px"><b>Новое расписание звонков</b><hr>1 пара 08:30 – 10:00<br>2 пара 10:15 – 11:45<br>3 пара 12:00 – 13:30</body>',
      )
      photo = { mimeType: 'image/png', data: (await page.screenshot()).toString('base64') }
    } finally {
      await b.close()
    }
  }
  const text = texts[n],
    { ctx } = cloudContext({ rows, chat: n === 0 ? [] : chat }, text, photo)
  const result = await fetch(base + '/api/gemini', {
    method: 'POST',
    headers: { origin: base, 'content-type': 'application/json' },
    body: JSON.stringify({ ctx, text, model: 'auto', photo }),
  }).then((r) => r.json())
  console.log(n, JSON.stringify(result).slice(0, 1300))
  if (result.error) break
  try {
    const plan = execute(prepare(result.operations, rows, ctx, text, photo), rows, ctx, !!photo, text)
    if (n === 0) {
      assert.match(result.text, /14:00/)
      assert.equal(result.cards.length + plan.rows.length, 0)
    }
    if (n === 1)
      assert.deepEqual(
        plan.rows.map((r) => r.duration),
        [90, 90, 90],
      )
    if (n === 2) {
      assert.deepEqual(
        plan.rows.sort((a, b) => a.lesson - b.lesson).map((r) => r.time),
        ['08:30', '10:15', '12:00'],
      )
      assert.ok(plan.rows.every((r) => r.duration === 90 && alarms(r).length === 1))
    }
    if (n === 3) {
      assert.equal(plan.rows[0].id, book.id)
      assert.equal(plan.rows[0].type, 'task')
      assert.ok(plan.rows[0].time >= '13:00')
      console.log(plan.rows[0].time)
    }
    console.log(n, 'OK')
  } catch (e) {
    console.log(n, 'CHECK', e.message)
  }
}
