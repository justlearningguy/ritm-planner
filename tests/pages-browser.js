import { chromium } from 'playwright'
import assert from 'node:assert/strict'
import express from 'express'
import { once } from 'node:events'

const app = express()
app.post('/api/status', (_, res) => res.json({ syncAvailable: false }))
app.use('/ritm-planner/', express.static('dist'))
app.use(express.static('dist'))
const server = app.listen(0, '127.0.0.1')
await once(server, 'listening')
const origin = 'http://127.0.0.1:' + server.address().port
const base = origin + '/ritm-planner/'
const browser = await chromium.launch()
try {
  const context = await browser.newContext()
  context.setDefaultTimeout(5000)
  const page = await context.newPage()
  const errors = []
  page.on('pageerror', (e) => errors.push(e.message))
  await page.goto(base + '?view=chat')
  const assets = await page
    .locator('script[src], link[href]')
    .evaluateAll((tags) => tags.map((tag) => tag.src || tag.href))
  for (const url of assets) assert.ok(url.startsWith(base), url + ' должен остаться в папке приложения')
  await page.getByText('Да, верно').click()
  await page.waitForFunction(() => !document.querySelector('.zonePrompt'))
  await page.waitForFunction(() => navigator.serviceWorker.controller)
  assert.equal(page.url(), base)
  assert.equal(await page.evaluate(() => navigator.serviceWorker.controller.scriptURL), base + 'sw.js')
  const manifestURL = await page.locator('link[rel=manifest]').evaluate((tag) => tag.href)
  const manifest = await (await fetch(manifestURL)).json()
  const resolve = (path) => new URL(path, manifestURL).href
  for (const path of [manifest.id, manifest.start_url, manifest.scope]) assert.equal(resolve(path), base)
  for (const { url } of manifest.shortcuts) assert.equal(new URL(resolve(url)).pathname, '/ritm-planner/')
  for (const { src } of manifest.icons) assert.ok(resolve(src).startsWith(base))
  assert.equal(resolve(manifest.share_target.action), base + 'share')

  // Route a notification through the installed worker to its controlled page.
  await page.evaluate(() => {
    navigator.serviceWorker.addEventListener('message', (event) => {
      if (event.data.url) window.clickedURL = new URL(event.data.url, location.href).href
    })
  })
  const worker = context.serviceWorkers().find((w) => w.url() === base + 'sw.js')
  const click = async (data, action = '') => {
    await page.evaluate(() => delete window.clickedURL)
    await worker.evaluate(
      ({ data, action }) => {
        const event = new Event('notificationclick')
        event.notification = { close() {}, data }
        event.action = action
        event.waitUntil = (promise) => promise.catch(() => {}) // No real user gesture to focus the tab.
        self.dispatchEvent(event)
      },
      { data, action },
    )
    await page.waitForFunction(() => window.clickedURL)
    return new URL(await page.evaluate(() => window.clickedURL))
  }
  const message = await click({ messageId: 'routine:brief#1' })
  assert.equal(message.href, base + '?message=routine%3Abrief%231')
  const reminder = await click({ id: 'item', origin: '2026-12-28', tag: 'item#123' }, 'snooze')
  assert.equal(reminder.pathname, '/ritm-planner/')
  assert.deepEqual(Object.fromEntries(reminder.searchParams), {
    open: 'item',
    origin: '2026-12-28',
    action: 'snooze',
    tag: 'item#123',
  })

  const root = await context.newPage()
  await root.goto(origin + '/')
  await root.waitForFunction(() => navigator.serviceWorker.controller)
  assert.equal(await root.evaluate(() => navigator.serviceWorker.controller.scriptURL), origin + '/sw.js')
  await context.setOffline(true)
  for (const tab of [root, page]) {
    await tab.reload()
    await tab.getByLabel('Сообщение').waitFor()
    assert.equal(await tab.evaluate(async () => (await fetch('./mic-processor.js')).ok), true)
  }
  assert.equal(page.url(), base)
  await page.evaluate((action) => {
    const form = document.createElement('form')
    form.action = action
    form.method = 'post'
    form.enctype = 'multipart/form-data'
    form.innerHTML = '<input name="text" value="Заметка из другого приложения">'
    document.body.append(form)
    form.submit()
  }, resolve(manifest.share_target.action))
  await page.waitForFunction(
    () => document.querySelector('textarea')?.value === 'Заметка из другого приложения',
  )
  assert.equal(page.url(), base)
  assert.deepEqual(errors, [])
  const android = await browser.newPage()
  await android.addInitScript(() => {
    window.RitmAndroid = {}
  })
  await android.goto(base)
  await android.getByLabel('Сообщение').waitFor()
  assert.equal(await android.evaluate(async () => (await navigator.serviceWorker.getRegistrations()).length), 0)
  console.log('Chromium — манифест, уведомление, офлайн в / и /ritm-planner/, приём текста')
} finally {
  await browser.close()
  server.close()
}
