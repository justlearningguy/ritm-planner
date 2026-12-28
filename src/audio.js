import { api, media, mutate, get } from './store'
import { uid } from './core'
export function base64(blob) {
  return new Promise((ok, no) => {
    const reader = new FileReader()
    reader.onload = () => ok(reader.result.split(',')[1])
    reader.onerror = no
    reader.readAsDataURL(blob)
  })
}
export async function samples(blob) {
  const ac = new AudioContext()
  try {
    const audio = await ac.decodeAudioData(await blob.arrayBuffer())
    const off = new OfflineAudioContext(1, Math.max(1, Math.ceil(audio.duration * 16000)), 16000)
    const src = off.createBufferSource()
    src.buffer = audio
    src.connect(off.destination)
    src.start()
    return (await off.startRendering()).getChannelData(0)
  } finally {
    await ac.close()
  }
}
export function wav(data) {
  const a = new ArrayBuffer(44 + data.length * 2),
    v = new DataView(a)
  const put = (i, t) => [...t].forEach((c, k) => v.setUint8(i + k, c.charCodeAt(0)))
  const n = (i, x) => v.setUint32(i, x, true)
  put(0, 'RIFF')
  n(4, a.byteLength - 8)
  put(8, 'WAVEfmt ')
  n(16, 16)
  n(20, 65537)
  n(24, 16000)
  n(28, 32000)
  n(32, 1048578)
  put(36, 'data')
  n(40, data.length * 2)
  data.forEach((x, i) => v.setInt16(44 + 2 * i, Math.max(-1, Math.min(1, x)) * 32767, true))
  return new Blob([a], { type: 'audio/wav' })
}
export async function keepClip(blob) {
  if (!blob?.size) throw Error('Нет звука. Проверьте доступ к микрофону.')
  const id = uid()
  await media(id, blob)
  await mutate((s) => s.clips.unshift({ id, at: Date.now(), runs: [] }))
  return id
}
export function voiceWords() {
  return [
    ...new Set(
      (get().voiceWords || '')
        .split(/[,;\n]/)
        .map((w) => w.trim().slice(0, 100))
        .filter(Boolean),
    ),
  ].slice(0, 1000)
}
export async function transcribe(id, recording, lossless = false) {
  const start = performance.now()
  const blob = recording || (await media(id))
  let audioType = blob.type.split(';')[0]
  const direct = !lossless && ['audio/webm', 'audio/ogg'].includes(audioType)
  const payload = direct ? blob : wav(await samples(blob))
  if (payload.size > 13 * 1024 * 1024) throw Error('Запись слишком длинная для одного запроса.')
  const { text } = await api('gemini', {
    audio: await base64(payload),
    audioType: payload.type.split(';')[0],
    words: voiceWords(),
  })
  if (!text?.trim()) throw Error('Речь не обнаружена.')
  return saveText(id, text.trim(), start, 'google')
}
export async function saveText(id, text, start, engine) {
  const ms = Math.round(performance.now() - start)
  await mutate((s) => {
    const clip = s.clips.find((c) => c.id === id)
    if (!clip) throw Error('Запись удалена.')
    clip.runs.push({ engine, text, ms })
    clip.original ??= text
  })
  return text
}
