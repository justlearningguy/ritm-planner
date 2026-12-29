import { endpoint } from './live-protocol.js'
// Each document owns its own key, even when several tabs share one IndexedDB database.
export function standaloneSession(fetcher = fetch, android = false, vault) {
  let key = '',
    remembered = false
  async function restore() {
    try {
      key = (await vault?.read()) || ''
    } catch {
      key = ''
    }
    remembered = !!key
  }

  function apply(state) {
    state.cloudReady = !!key
    if (!android) state.voiceLive = false
    state.syncAvailable = false
    state.settings.sync = false
    state.settings.push = false
    delete state.syncError
  }

  async function api(path, body = {}, onRetry) {
    if (path === 'forget-key') {
      await vault.clear()
      key = ''
      remembered = false
      return {}
    }
    if (path === 'status') return { ai: !!key, syncAvailable: false }
    if (path === 'gemini-key') {
      const value = (typeof body.key === 'string' && body.key.trim()) || key
      if (!/^[-_a-zA-Z0-9.]{12,512}$/.test(value)) throw Error('Нужен API-ключ Google AI Studio.')
      const response = await fetcher('https://generativelanguage.googleapis.com/v1beta/models?pageSize=1000', {
        headers: { 'x-goog-api-key': value },
        redirect: 'error',
        signal: AbortSignal.timeout(12000),
      })
      if (!response.ok)
        throw Error(
          response.status === 429
            ? 'Google ограничил проверку. Повторите позже.'
            : 'Google отклонил проверку (' + response.status + '). Проверьте ключ и доступ проекта.',
        )
      const models = (await response.json()).models?.map((m) => m.name)
      if (!models?.length) throw Error('Google не вернул список доступных моделей.')
      if (vault) {
        if (body.remember) await vault.save(value)
        else if (remembered) await vault.clear()
        remembered = !!body.remember
      }
      key = value
      return { models }
    }
    if (path === 'gemini') {
      if (!key) throw Error('Подключите Gemini в настройках «Голос и ИИ».')
      const { gemini } = await import('../gemini.js')
      return gemini(body, fetcher, key, onRetry)
    }
    throw Error('Для этой функции нужен сервер Ритма.')
  }
  function openLive() {
    if (!android) throw Error('Потоковая диктовка недоступна.')
    if (!key) throw Error('Подключите Gemini в настройках «Голос и ИИ».')
    const socket = new WebSocket(endpoint + '?key=' + encodeURIComponent(key))
    socket.binaryType = 'arraybuffer'
    return socket
  }
  return { apply, api, openLive, restore, remembered: () => remembered }
}
