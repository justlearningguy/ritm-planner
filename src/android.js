import { useEffect } from 'react'
import { get, mutate } from './store'
import { notificationPlan } from './notifications'
import { toast } from './ui'

export const android = window.RitmAndroid

async function receive(openMessage) {
  const pending = JSON.parse(android.pending())
  if (pending.length) {
    await mutate((st) => {
      const known = new Set(st.chat.map((m) => m.id))
      for (const { id, message, deliveredAt } of pending) {
        if (known.has(id)) continue
        known.add(id)
        if (id.startsWith('alarm:')) st.seen = { ...st.seen, [id.slice(6)]: true }
        if (id.startsWith('window:')) st.nudged = { ...st.nudged, [message.keys[0]]: id.slice(-10) }
        st.chat.push({ ...message, at: deliveredAt, repliedAt: deliveredAt })
      }
    })
    android.acknowledge(JSON.stringify(pending.map((item) => item.id)))
  }
  const id = android.opened()
  if (id) openMessage(id)
}

export function useAndroidNotifications(state, today, openMessage) {
  const { settings, dirty, rows, seen, nudged, chat } = state
  const ready = android && !!settings.tz
  useEffect(() => {
    if (!ready) return
    const importMessages = () => receive(openMessage).catch(() => toast('Не удалось загрузить уведомления.'))
    window.addEventListener('ritm-notifications', importMessages)
    window.addEventListener('ritm-permission', importMessages)
    importMessages()
    if (android.permission() === 'default') android.requestPermission()
    return () => {
      window.removeEventListener('ritm-notifications', importMessages)
      window.removeEventListener('ritm-permission', importMessages)
    }
  }, [ready])

  // Draft edits write the whole IndexedDB record. Only replan on calendar or delivery changes.
  const revision = ready && JSON.stringify([today, settings, dirty, rows, seen, nudged, chat.length])
  useEffect(() => {
    if (!ready) return
    const refresh = () => {
      try {
        if (!android.schedule(JSON.stringify(notificationPlan(get())))) throw Error()
      } catch {
        toast('Не удалось обновить напоминания Android.')
      }
    }
    const timer = setTimeout(refresh, 150)
    const onHide = () => {
      if (document.hidden) {
        clearTimeout(timer)
        refresh()
      }
    }
    document.addEventListener('visibilitychange', onHide)
    return () => {
      clearTimeout(timer)
      document.removeEventListener('visibilitychange', onHide)
    }
  }, [revision])
}
