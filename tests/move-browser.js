import { testHost } from './test-host.js'
import { chromium } from 'playwright'
import { blank } from '../src/core.js'
import { planSuggestion } from '../src/routines.js'
import { DateTime, Settings } from 'luxon'
import assert from 'node:assert/strict'
const base = await testHost()
const zone = 'Europe/Samara'
Settings.defaultZone = zone
const b = await chromium.launch()
try {
  const p = await b.newPage({
    timezoneId: zone,
    viewport: { width: 360, height: 760 },
    serviceWorkers: 'block',
  })
  p.setDefaultTimeout(4500)
  await p.clock.setFixedTime(new Date('2026-12-28T19:56:00+04:00'))
  const task = blank({
    title: 'Решить 32 вариант',
    date: '2026-12-28',
    time: '18:00',
    alerts: [30],
    duration: 30,
  })
  const rows = { [task.id]: task }
  const msg = {
    ...planSuggestion(rows, 'move', DateTime.fromISO('2026-12-28T18:32:00')),
    auto: true,
    id: 'fixture',
    at: Date.now(),
  }
  let calls = 0
  await p.route('**/api/gemini', (r) => {
    calls++
    return r.abort()
  })
  await p.goto(base)
  await p.getByText('Да, верно').click()
  await p.locator('.zonePrompt').waitFor({ state: 'hidden' })
  await p.evaluate(
    async ({ rows, msg }) => {
      const get = (r) => new Promise((res) => (r.onsuccess = () => res(r.result)))
      const db = await get(indexedDB.open('ritm'))
      const store = db.transaction('state', 'readwrite').objectStore('state')
      const state = await get(store.get(1))
      state.settings.suggestions = false
      state.cloudReady = true
      state.rows = rows
      state.chat = [msg]
      await get(store.put(state, 1))
      db.close()
    },
    { rows, msg },
  )
  await p.reload()
  await p.locator('.suggestion').waitFor()
  let summary
  p.on('dialog', (d) => {
    summary = d.message()
    return d.accept()
  })
  const input = p.getByLabel('Сообщение')
  await input.fill('Слушай, можешь перенести эту задачу на завтра утром, например, напоминание на 10:00 утра?')
  await input.press('Enter')
  await p
    .locator('.answer')
    .last()
    .getByText(/Перенёс/)
    .first()
    .waitFor()
  assert.match(summary, /Напоминание в 10:00, начало в 10:30/)
  assert.equal(calls, 0)
  assert.equal(await p.locator('.suggestion').count(), 0)
  await p.reload()
  assert.match(await p.locator('.chatEntry').last().innerText(), /29 дек.*10:30[\s\S]*10:00/)
} finally {
  await b.close()
}
