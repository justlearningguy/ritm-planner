import { input, setup, transcript } from './live-protocol.js'
import { openAndroidLive } from './store.js'

// A disabled track delivers silence. Only a new press may enable it again.
let spare, expiry
export function releaseMic() {
  clearTimeout(expiry)
  spare?.getTracks().forEach((t) => t.stop())
  spare = null
}
export function parkMic(stream) {
  releaseMic()
  if (!stream) return
  stream.getTracks().forEach((t) => {
    t.enabled = false
  })
  spare = stream
  if (document.hidden) releaseMic()
  else expiry = setTimeout(releaseMic, 12000)
}
export function openMic(stillHolding) {
  const track = spare?.getAudioTracks()[0]
  if (track?.readyState === 'live' && !track.muted) {
    clearTimeout(expiry)
    const stream = spare
    spare = null
    track.enabled = true
    return stream
  }
  releaseMic()
  return navigator.mediaDevices
    .getUserMedia({
      audio: {
        channelCount: { ideal: 1 },
        latency: { ideal: 0.01 },
        echoCancellation: { ideal: true },
        noiseSuppression: { ideal: true },
        autoGainControl: { ideal: true },
      },
    })
    .catch((error) => {
      const retryable =
        ['NotReadableError', 'AbortError', 'OverconstrainedError', 'TrackStartError'].includes(error.name) ||
        (error.name === 'Error' && /could(n't| not) start audio source/i.test(error.message))
      if (!retryable || !stillHolding()) throw error
      return navigator.mediaDevices.getUserMedia({ audio: true })
    })
}
export function recorder(stream) {
  const mime = ['audio/webm;codecs=opus', 'audio/ogg;codecs=opus', 'audio/mp4'].find((t) =>
    MediaRecorder.isTypeSupported?.(t),
  )
  try {
    return new MediaRecorder(stream, { ...(mime ? { mimeType: mime } : {}), audioBitsPerSecond: 96000 })
  } catch {
    return new MediaRecorder(stream)
  }
}

// Loading the processor never requests microphone access. It runs in parallel
// with permission/driver setup. MediaRecorder independently archives the hold.
export function prepareLive() {
  let ctx
  try {
    ctx = new AudioContext({ sampleRate: 16000, latencyHint: 'interactive' })
    if (ctx.sampleRate !== 16000 || !ctx.audioWorklet) throw Error()
    const loaded = Promise.all([ctx.resume(), ctx.audioWorklet.addModule('./mic-processor.js')]).then(
      () => true,
      () => false,
    )
    return { ctx, loaded }
  } catch {
    ctx?.close()
    return null
  }
}

export function streamVoice(audio, stream, words, onPreview) {
  let socket,
    node,
    source,
    ready = false,
    stopping = false,
    flushed = false,
    settled = false,
    frameCount = 0
  let final = '',
    partial = '',
    timer,
    finish
  const queue = []
  const result = new Promise((resolve) => {
    finish = resolve
  })
  function settle(error) {
    if (settled) return
    settled = true
    clearTimeout(timer)
    node?.disconnect()
    source?.disconnect()
    audio?.ctx.close().catch(() => {})
    socket?.close()
    finish({ text: final.trim(), error, partial })
  }
  const fail = () => settle('Поток прерван. Повторите распознавание из архива.')
  const pending = () => {
    clearTimeout(timer)
    timer = setTimeout(fail, 11000)
  }
  function deliver() {
    if (!ready || settled) return
    if (socket.readyState !== WebSocket.OPEN || socket.bufferedAmount > 1048576) return fail()
    for (const bytes of queue) {
      if (socket.bufferedAmount > 1048576) return fail()
      socket.send(openAndroidLive ? input(btoa(String.fromCharCode(...new Uint8Array(bytes)))) : bytes)
    }
    queue.length = 0
    if (flushed) socket.send(openAndroidLive ? input(false) : 'end')
  }
  function end() {
    if (stopping || settled) return result
    stopping = true
    pending()
    if (node) node.port.postMessage('flush')
    else fail()
    return result
  }
  async function start() {
    pending()
    if (!audio || !(await audio.loaded) || settled) return fail()
    const { ctx } = audio
    node = new AudioWorkletNode(ctx, 'voice-frames', { channelCount: 1, channelCountMode: 'explicit' })
    node.onprocessorerror = fail
    source = ctx.createMediaStreamSource(stream)
    node.port.onmessage = ({ data }) => {
      if (settled || flushed) return
      if (data === null) {
        flushed = true
        source.disconnect()
        node.disconnect()
        if (!frameCount) return fail()
      } else {
        queue.push(data)
        frameCount++
      }
      deliver()
    }
    source.connect(node).connect(ctx.destination)
    const url = new URL('/api/dictate', location.href)
    url.protocol = location.protocol === 'https:' ? 'wss:' : 'ws:'
    const handshake = openAndroidLive ? setup(words) : JSON.stringify({ words })
    socket = openAndroidLive ? openAndroidLive() : new WebSocket(url)
    socket.onopen = () => socket.send(handshake)
    socket.onerror = socket.onclose = fail
    socket.onmessage = ({ data }) => {
      if (settled) return
      try {
        const raw = JSON.parse(typeof data === 'string' ? data : new TextDecoder().decode(data))
        const msg = openAndroidLive ? transcript(raw) : raw
        if (msg.error) return settle(msg.error)
        if (msg.ready && !ready) {
          if (openAndroidLive) socket.send(input(true))
          ready = true
          if (!stopping) clearTimeout(timer)
          deliver()
        }
        if (msg.final) {
          final += msg.final
          partial = ''
        }
        if (msg.partial) partial = msg.partial
        if (msg.final || msg.partial) onPreview((final + partial).trim())
        if (msg.done && flushed) settle(final.trim() ? '' : 'Не удалось разобрать речь.')
      } catch {
        fail()
      }
    }
  }
  start().catch(fail)
  return { end, result }
}
