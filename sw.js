const scope = self.registration.scope
const root = scope === location.origin + '/'
const prefix = 'ritm-shell:' + scope + ':'
const cache = prefix + '8d52f2ae-064f-4231-9588-ae5faa8ce18f'
self.addEventListener('install', (e) =>
  e.waitUntil(
    caches
      .open(cache)
      .then((c) => c.addAll(["./","./192.png","./512.png","./index.html","./manifest.webmanifest","./mic-processor.js","./assets/dates-Bu5Q6wcC.js","./assets/gemini-Dbx4t92J.js","./assets/index-3RPNBZ1E.css","./assets/index-CID-lb-D.js","./assets/onest-cyrillic-ext-wght-normal-CkEkC8KF.woff2","./assets/onest-cyrillic-wght-normal-B1unPqxC.woff2","./assets/onest-extra-wght-normal-DgIwDW4N.woff2","./assets/onest-latin-ext-wght-normal-CsKv2t6p.woff2","./assets/onest-latin-wght-normal-NAtTzReS.woff2","./assets/onest-math-wght-normal-DO0yjht7.woff2","./assets/onest-symbols-wght-normal-Da8XXiU7.woff2","./assets/onest-vietnamese-wght-normal-BHgUdNt_.woff2","./assets/speech-hints-BAYY-LyS.js","./assets/validation-CqUsRmpM.js"]))
      .then(() => self.skipWaiting()),
  ),
)
self.addEventListener('activate', (e) =>
  e.waitUntil(
    caches
      .keys()
      .then((keys) =>
        Promise.all(
          keys
            .filter((k) => (k.startsWith(prefix) && k !== cache) || (root && /^ritm-[a-f0-9-]{36}$/.test(k)))
            .map((k) => caches.delete(k)),
        ),
      )
      .then(async () => {
        // Remove only previously downloaded speech weights on upgrade.
        if (root && (await caches.has('transformers-cache'))) {
          const old = await caches.open('transformers-cache')
          for (const req of await old.keys()) {
            if (/^https:\/\/huggingface\.co\/Xenova\/whisper-(tiny|base|small)\//i.test(req.url))
              await old.delete(req)
          }
        }
        return self.clients.claim()
      }),
  ),
)
self.addEventListener('fetch', (e) => {
  const u = new URL(e.request.url)
  if (!u.href.startsWith(scope) || u.pathname.startsWith('/api/')) return
  if (u.pathname === new URL('./share', scope).pathname && e.request.method === 'POST') {
    e.respondWith(
      (async () => {
        const form = await e.request.formData(),
          id = crypto.randomUUID(),
          c = await caches.open('ritm-shared')
        await c.put('/share/' + id, new Response(form))
        return Response.redirect(scope + '?view=chat&share=' + id, 303)
      })(),
    )
    return
  }
  if (e.request.method === 'GET')
    e.respondWith(
      (async () => {
        const c = await caches.open(cache),
          req = e.request.mode === 'navigate' ? scope : e.request
        const hit = await c.match(req)
        if (hit) return hit
        return fetch(e.request)
      })(),
    )
})
self.addEventListener('push', (e) => {
  const d = e.data.json()
  e.waitUntil(
    self.registration.showNotification(d.title, {
      icon: './192.png',
      body: d.body,
      silent: d.silent,
      tag: d.tag,
      data: d,
      actions: d.id
        ? [
            { action: 'snooze', title: 'Отложить на ' + d.delay + ' мин' },
            { action: 'done', title: 'Выполнено' },
          ]
        : [],
    }),
  )
})
self.addEventListener('notificationclick', (e) => {
  const d = e.notification.data || {}
  e.notification.close()
  e.waitUntil(
    (async () => {
      if (e.action && d.rev) {
        try {
          const r = await fetch('/api/action', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ ...d, action: e.action }),
          })
          const data = await r.json()
          if (!r.ok) throw Error(data.error)
          for (const client of await clients.matchAll()) client.postMessage({ sync: true })
          await self.registration.showNotification(data.message, {
            silent: true,
            data: { ...d, rev: null },
            tag: d.tag,
          })
          return
        } catch (err) {
          await self.registration.showNotification('Не удалось подтвердить действие', {
            body: err.message + '. Откройте запись для проверки',
            data: d,
          })
          return
        }
      }
      const url = d.messageId
        ? scope + '?message=' + encodeURIComponent(d.messageId)
        : scope +
          '?' +
          new URLSearchParams({
            open: d.id || '',
            origin: d.origin || '',
            action: e.action || '',
            tag: d.tag || '',
          })
      for (const c of await clients.matchAll({ type: 'window' })) {
        c.postMessage({ url })
        await c.focus()
        return
      }
      await clients.openWindow(url)
    })(),
  )
})
