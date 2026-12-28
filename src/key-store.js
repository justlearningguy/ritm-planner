import { openDB } from 'idb'

export function keyStore(bridge) {
  if (bridge) {
    const save = (value) => {
      if (!bridge.saveGeminiKey(value)) throw Error('Android не смог сохранить изменения ключа.')
    }
    return { read: () => bridge.readGeminiKey(), save, clear: () => save('') }
  }
  const open = () =>
    openDB('ritm-connection', 1, {
      upgrade(db) {
        db.createObjectStore('vault')
      },
    })
  return {
    async read() {
      const saved = await (await open()).get('vault', 'gemini')
      if (!saved) return ''
      const bytes = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: saved.iv }, saved.key, saved.data)
      return new TextDecoder().decode(bytes)
    },
    async save(value) {
      const key = await crypto.subtle.generateKey({ name: 'AES-GCM', length: 256 }, false, [
        'encrypt',
        'decrypt',
      ])
      const iv = crypto.getRandomValues(new Uint8Array(12))
      const data = await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, key, new TextEncoder().encode(value))
      await (await open()).put('vault', { key, iv, data }, 'gemini')
    },
    async clear() {
      await (await open()).delete('vault', 'gemini')
    },
  }
}
