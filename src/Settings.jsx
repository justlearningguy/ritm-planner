import { Bell, Cloud, Database, Globe2, Moon, Sun, AudioLines, ChevronDown, LayoutGrid } from 'lucide-react'
import './settings.css'
import { android } from './android'
import { notificationFor } from './notifications'
import { routines } from './routines'
import { Select, DateField, Time } from './Picker'
import { windowDue } from './smart'
import React, { useState } from 'react'

import { ics } from './ics'

import { backup, restore, zone, uid, expand, day, add, alarms, key, occurrence } from './core'
import { rememberedKey, standalone, get, mutate, api, prefs, resolve, write, sync } from './store'
import { toast } from './ui'
export const permission = () =>
  !android && !('Notification' in window)
    ? 'Недоступно'
    : { default: 'Не запрошено', denied: 'Запрещено', granted: 'Включено' }[
        android ? android.permission() : Notification.permission
      ]
export async function pushSetup(test = false, off = false) {
  const s = get()
  if (!s.settings.sync) throw Error('Включите синхронизацию для фоновых сигналов')
  if (!navigator.serviceWorker || !window.PushManager || !window.Notification)
    throw Error('Web Push недоступен')
  if (!off && (await Notification.requestPermission()) !== 'granted')
    throw Error('Нет разрешения на уведомления')
  const reg = await navigator.serviceWorker.ready
  let sub = await reg.pushManager.getSubscription()
  if (!off && !sub) {
    const { key } = await api('status', {})
    sub = await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: key })
  }
  const id = s.device || uid()
  await api('push', { sub: off ? null : sub, id, sound: s.settings.sound, delay: s.settings.delay, test })
  if (off && sub) await sub.unsubscribe()
  await mutate((st) => {
    st.settings.push = !off
    st.device = id
  })
  toast(off ? 'Подписка отключена' : test ? 'Тест передан службе Push' : 'Подписка сохранена')
}
async function notifyChat(message) {
  if (!message || window.Notification?.permission !== 'granted' || !navigator.serviceWorker) return
  const { title, body, silent } = notificationFor(message, get())
  try {
    const sw = await navigator.serviceWorker.ready
    await sw.showNotification(title, { body, silent, tag: message.id, data: { messageId: message.id } })
  } catch {
    toast('Уведомление не показано. Проверьте разрешения.')
  }
}
let lastCheck
export async function foreground() {
  const state = get()
  if (android || !state.settings.tz) return
  const minute = Math.floor(Date.now() / 60000)
  if (lastCheck !== minute && !document.hidden && !state.chat.some((m) => m.reply === undefined)) {
    lastCheck = minute
    if (routines(state).length) {
      let added
      await mutate((st) => {
        if (st.chat.some((m) => m.reply === undefined)) return
        ;[added] = routines(st)
        if (added) st.chat.push(added)
      })
      void notifyChat(added)
    }
  }
  const remote =
    state.settings.push &&
    navigator.onLine &&
    !state.syncError &&
    !Object.keys(state.dirty).some((id) => state.rows[id]?.type !== 'fact')

  const now = Date.now(),
    rows = Object.values(state.rows)
  for (const r of rows)
    if (windowDue(r, day(), state.nudged?.[r.id])) {
      let added
      await mutate((st) => {
        if (!st.rows[r.id] || !windowDue(st.rows[r.id], day(), st.nudged?.[r.id])) return
        st.nudged = { ...st.nudged, [r.id]: day() }
        added = {
          id: 'window:' + r.id + ':' + day(),
          alarm: now,
          repliedAt: Date.now(),
          keys: [r.id],
          reply: 'Напоминание',
        }
        st.chat.push(added)
      })
      void notifyChat(added)
    }
  const items = expand(rows, add(day(), -2), add(day(), 9))
  for (const r of rows)
    if (!r.deleted && r.snooze && r.repeat === 'none' && !items.some((x) => x.id === r.id)) items.push(r)
  for (const r of rows)
    for (const [d, a] of Object.entries(r.exceptions))
      if (!r.deleted && a.snooze && !items.some((x) => x.id === r.id && x.origin === d))
        items.push(occurrence(r, d))
  for (const x of items)
    for (const at of alarms(x)) {
      const tag = key(x) + '#' + at
      if (at > now || at < now - 3600000 || state.seen?.[tag]) continue
      let added = false
      await mutate((s) => {
        if (s.seen?.[tag]) return
        added = true
        s.chat.push({
          id: 'alarm:' + tag,
          alarm: at,
          repliedAt: Date.now(),
          keys: [key(x)],
          reply: 'Напоминание',
        })
        s.seen = { ...s.seen, [tag]: true }
      })
      if (!added || remote) continue
      toast('Напоминание · ' + x.title)
      if (window.Notification?.permission === 'granted' && navigator.serviceWorker) {
        const sw = await navigator.serviceWorker.ready
        await sw.showNotification(x.title, {
          tag,
          silent: !state.settings.sound,
          body: x.place || 'Ритм',
          data: { id: x.id, origin: x.origin, tag },
          actions: [
            { action: 'snooze', title: 'Отложить' },
            { action: 'done', title: 'Выполнено' },
          ],
        })
      }
    }
}
export function Settings({ state, setModal }) {
  const s = state.settings,
    [remember, setRemember] = useState(() => (state.cloudReady ? !!rememberedKey() : !!android)),
    [secret, setSecret] = useState(''),
    [connecting, setConnecting] = useState(false),
    [msg, say] = useState(''),
    [p, perm] = useState(permission)
  React.useEffect(() => {
    if (!android) return
    const update = () => perm(permission())
    window.addEventListener('ritm-permission', update)
    return () => window.removeEventListener('ritm-permission', update)
  }, [])
  async function run(fn) {
    try {
      say('')
      await fn()
    } catch (e) {
      say(e.message)
    }
  }
  async function connect() {
    setConnecting(true)
    try {
      if (!secret.trim() && !(await api('status', {})).ai) return say('Введите ключ Gemini API.')
      if (
        !confirm(
          'Подключить Gemini? Google получит сообщения, до пяти последних реплик, выбранные данные планов, факты, словарь и аудио ' +
            (state.voiceLive ? 'во время удержания' : 'после отпускания микрофона') +
            '. На бесплатном тарифе данные могут использоваться для улучшения продуктов.',
        )
      )
        return
      if (!window.isSecureContext) throw Error('Для подключения Gemini откройте сайт по HTTPS или localhost.')
      const { models } = await api('gemini-key', { key: secret.trim(), ...(standalone ? { remember } : {}) })
      const missing = [
        ...(s.model === 'auto' ? ['gemini-3.1-flash-lite', 'gemini-3.5-flash-lite'] : [s.model]),
        'gemini-transcribe-1',
      ].filter((m) => !models.includes('models/' + m))
      const message = missing.length
        ? 'Ключ принят. Нет в списке Google — ' + missing.join(', ')
        : 'Ключ проверен. Модели есть в списке Google.'
      await mutate((st) => {
        st.cloudReady = true
      })
      setSecret('')
      say(message)
    } catch (e) {
      say(e.name === 'TypeError' ? 'Сервер недоступен. Проверьте соединение.' : e.message)
    } finally {
      setConnecting(false)
    }
  }
  const request = async () => {
    if (android) {
      if (android.permission() === 'default') {
        await new Promise((resolve) => {
          window.addEventListener('ritm-permission', resolve, { once: true })
          android.requestPermission()
        })
      }
      if (android.permission() !== 'granted') throw Error('Разрешите уведомления Ритма в настройках Android.')
      return
    }
    if (!window.Notification) throw Error('Недоступно')
    await Notification.requestPermission()
    perm(permission())
  }
  function saveFile(calendar = false) {
    const url = URL.createObjectURL(
      new Blob([calendar ? ics(Object.values(get().rows)) : JSON.stringify(backup(get()), null, 2)], {
        type: calendar ? 'text/calendar' : 'application/json',
      }),
    )
    const a = document.createElement('a')
    a.download = 'Ритм-' + day() + (calendar ? '.ics' : '.json')
    a.href = url
    a.click()
    setTimeout(() => URL.revokeObjectURL(url), 5000)
  }
  const restoreFile = async (file) => {
    if (!file) return
    const b = restore(JSON.parse(await file.text()))
    if (
      !confirm(
        'Объединить с текущими данными? Совпадающие записи будут заменены. Записей в копии — ' +
          b.rows.length +
          '. Настройки облака и разрешения не импортируются.',
      )
    )
      return
    await mutate((st) => {
      write(st, b.rows, state.rows)
      Object.assign(st.settings, b.settings)
      st.filters = b.filters
    })
    say('Импортировано записей — ' + b.rows.length)
  }
  return (
    <section className="settingsPage">
      <h1>Настройки</h1>
      <div className="settingsPanel">
        <div className="preferences">
          <button onClick={() => setModal('zone')}>
            <Globe2 />
            <span>
              Часовой пояс<small>{zone()}</small>
            </span>
            <ChevronDown />
          </button>
          <button onClick={() => prefs({ dark: !s.dark })}>
            {s.dark ? <Sun /> : <Moon />}
            <span>{s.dark ? 'Светлая' : 'Тёмная'} тема</span>
            <span className="themeSample" aria-hidden="true" />
          </button>
          <label>
            <LayoutGrid />
            <span>
              Простой режим<small>Чат, календарь и задачи</small>
            </span>
            <input type="checkbox" checked={!!s.simple} onChange={(e) => prefs({ simple: e.target.checked })} />
          </label>
        </div>
        <details>
          <summary>
            <AudioLines />
            <span>
              <span>Голос и ИИ</span>
              <small>{state.cloudReady ? 'Gemini подключён' : 'Gemini и диктовка'}</small>
            </span>
            <ChevronDown />
          </summary>
          {standalone && (
            <small>
              Запросы идут напрямую в Google. Локальные команды, бриф и напоминания работают без ключа.
            </small>
          )}
          <form
            onSubmit={(e) => {
              e.preventDefault()
              connect()
            }}
          >
            <label>
              Gemini API
              <input
                autoComplete="off"
                type="password"
                value={secret}
                onChange={(e) => setSecret(e.target.value)}
                placeholder={
                  state.cloudReady
                    ? standalone
                      ? rememberedKey()
                        ? 'Сохранён на устройстве'
                        : 'Подключён на время сеанса'
                      : 'Сохранён на сервере'
                    : 'Ключ из Google AI Studio'
                }
              />
            </label>
            {standalone && (
              <>
                <label className="inline">
                  <input type="checkbox" checked={remember} onChange={(e) => setRemember(e.target.checked)} />
                  Запомнить ключ на устройстве
                </label>
                <small>
                  {remember
                    ? 'После подключения ключ сохранится на этом устройстве. Используйте только на личном устройстве.'
                    : 'После подключения ключ действует до перезапуска.'}
                </small>
              </>
            )}
            <div className="row wrap">
              {standalone && state.cloudReady && (
                <button
                  type="button"
                  disabled={connecting}
                  onClick={() =>
                    run(async () => {
                      await api('forget-key')
                      await mutate(() => {})
                      setSecret('')
                      setRemember(!!android)
                      say('Gemini отключён. Ключ удалён.')
                    })
                  }
                >
                  Отключить и удалить ключ
                </button>
              )}
              <button type="submit" disabled={connecting} className="primary">
                {connecting ? 'Проверка…' : state.cloudReady ? 'Проверить подключение' : 'Подключить'}
              </button>
              <a href="https://aistudio.google.com/apikey" target="_blank" rel="noreferrer">
                Получить ключ
              </a>
            </div>
          </form>

          <label>
            Диктовка
            <Select
              value={state.voiceLive ? 'live' : 'file'}
              onChange={(e) => {
                const live = e.target.value === 'live'
                if (
                  live &&
                  !confirm(
                    'Включить Gemini Transcribe Live 1? Звук и слова из словаря будут передаваться Google во время удержания. Возможна отдельная плата. На бесплатном тарифе Google может использовать данные для улучшения продуктов. Итог останется в черновике.',
                  )
                )
                  return
                mutate((st) => {
                  st.voiceLive = live
                })
              }}
            >
              <option value="file">После отпускания</option>
              {(!standalone || android) && <option value="live">В реальном времени</option>}
            </Select>
          </label>
          <label>
            Словарь диктовки
            <input
              defaultValue={state.voiceWords || ''}
              maxLength={1800}
              placeholder="Имена и термины через запятую"
              onChange={(e) => {
                const v = e.target.value
                mutate((st) => {
                  st.voiceWords = v
                })
              }}
            />
            <small>Указанные слова передаются Google вместе со звуком.</small>
          </label>
          <button className="sub" onClick={() => setModal('archive')}>
            Архив аудио
          </button>
          {state.cloudReady && <button onClick={() => setModal('preview')}>Данные для ИИ</button>}
          <label>
            Модель чата и фото
            <Select value={s.model} onChange={(e) => prefs({ model: e.target.value })}>
              <option value="auto">Авто</option>
              <option value="gemini-3.1-flash-lite">Gemini 3.1 Flash-Lite</option>
              <option value="gemini-3.5-flash-lite">Gemini 3.5 Flash-Lite</option>
            </Select>
          </label>
        </details>
        {(state.syncAvailable || Object.keys(state.conflicts).length > 0) && (
          <details open={!!state.syncError || !!Object.keys(state.conflicts).length}>
            <summary>
              <Cloud />
              <span>Синхронизация</span>
              <ChevronDown />
            </summary>
            {state.syncAvailable && (
              <label className="inline">
                <input
                  type="checkbox"
                  checked={!!s.sync}
                  onChange={(e) => {
                    const value = e.target.checked
                    run(async () => {
                      if (!value && s.push) await pushSetup(false, true)
                      await prefs({ sync: value })
                      await sync()
                    })
                  }}
                />
                Синхронизировать задачи, события, проекты и сигналы
              </label>
            )}
            {(s.sync || state.syncError) && (
              <p>
                {state.syncError ||
                  (state.lastSync
                    ? 'Последний обмен ' + new Date(state.lastSync).toLocaleString('ru')
                    : 'Нет обмена')}{' '}
                · В очереди {Object.keys(state.dirty).filter((id) => state.rows[id]?.type !== 'fact').length}
              </p>
            )}
            {Object.entries(state.conflicts).map(([id, c]) => (
              <section key={id}>
                <b>Конфликт • {c.row.title}</b>
                <pre>{JSON.stringify({ устройство: state.rows[id], сервер: c.row }, null, 2)}</pre>
                <button onClick={() => resolve(id, true)}>Оставить мою</button>
                <button onClick={() => resolve(id, false)}>Взять серверную</button>
              </section>
            ))}
          </details>
        )}
        <details>
          <summary>
            <Bell />
            <span>
              Уведомления<small>{p}</small>
            </span>
            <ChevronDown />
          </summary>
          <label>
            Утренний брифинг
            <Select value={s.briefing || '08:00'} onChange={(e) => prefs({ briefing: e.target.value })}>
              <option value="off">Выключен</option>
              {['07:00', '08:00', '09:00', '10:00', '11:00'].map((t) => (
                <option key={t} value={t}>
                  {t}
                </option>
              ))}
            </Select>
          </label>
          <label className="inline">
            <input
              type="checkbox"
              checked={s.suggestions !== false}
              onChange={(e) => prefs({ suggestions: e.target.checked })}
            />
            Подсказки в свободное время
          </label>
          <small>
            {android
              ? 'Бриф и подсказки планируются на 7 дней, повторные сигналы — на 30 дней. Открывайте Ритм раз в неделю для обновления.'
              : 'Бриф и подсказки появляются при открытом приложении. Чтобы видеть их в уведомлениях, разрешите показ через «Тест на устройстве».'}
          </small>
          <p>
            {android
              ? 'Чтобы получать сигналы вовремя, разрешите Ритму уведомления и точные будильники в настройках Android.'
              : !state.syncAvailable
                ? 'Напоминания работают при открытом приложении.'
                : s.push
                  ? 'Доставка зависит от сети и настроек устройства.'
                  : 'Для уведомлений при закрытом приложении включите синхронизацию и Push.'}
          </p>
          <label className="inline">
            <input
              type="checkbox"
              checked={s.sound}
              onChange={(e) => {
                const sound = e.target.checked
                run(async () => {
                  await prefs({ sound })
                  if (s.push) await pushSetup()
                })
              }}
            />
            Разрешить системный звук
          </label>
          <label>
            Отложить на
            <Select
              value={s.delay}
              onChange={(e) => {
                const delay = +e.target.value
                run(async () => {
                  await prefs({ delay })
                  if (s.push) await pushSetup()
                })
              }}
            >
              {[...new Set([5, 10, 15, 30, 60, s.delay])]
                .sort((a, b) => a - b)
                .map((n) => (
                  <option value={n} key={n}>
                    {n} мин
                  </option>
                ))}
            </Select>
          </label>
          <div className="row wrap">
            <button
              className="sub"
              onClick={() =>
                run(async () => {
                  await request()
                  if (android) {
                    if (!android.testNotification(!s.sound))
                      throw Error('Проверьте канал уведомлений в настройках Android.')
                  } else if (permission() === 'Включено')
                    await (
                      await navigator.serviceWorker.ready
                    ).showNotification('Ритм · проверка звука', { silent: !s.sound })
                })
              }
            >
              Тест на устройстве
            </button>
            {state.syncAvailable && (
              <button
                className="sub"
                onClick={() =>
                  run(async () => {
                    await pushSetup(true)
                    perm(permission())
                  })
                }
              >
                Подключить и проверить Push
              </button>
            )}
            {s.push && <button onClick={() => run(() => pushSetup(false, true))}>Отключить Push</button>}
          </div>
        </details>
        <details>
          <summary>
            <Database />
            <span>
              Данные и резервная копия<small>JSON, календарь и корзина</small>
            </span>
            <ChevronDown />
          </summary>
          <button className="sub" onClick={() => saveFile()}>
            Скачать копию JSON
          </button>
          <button className="sub" onClick={() => run(() => saveFile(true))}>
            Календарь на год · ICS
          </button>
          <label>
            Восстановить JSON
            <input type="file" accept=".json" onChange={(e) => run(() => restoreFile(e.target.files[0]))} />
          </label>
          <button onClick={() => setModal('trash')}>Корзина</button>
        </details>
        {msg && (
          <p role="status" className="feedback">
            {msg}
          </p>
        )}
      </div>
    </section>
  )
}
