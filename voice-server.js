import { WebSocket, WebSocketServer } from 'ws'

import { speechHints } from './src/speech-hints.js'
export { speechHints }

// The browser can stream only microphone PCM, never arbitrary model instructions.
export function voiceRelay(
  server,
  authorized,
  connect = () =>
    new WebSocket(
      'wss://generativelanguage.googleapis.com/ws/google.ai.generativelanguage.v1beta.GenerativeService.BidiGenerateContent?key=' +
        encodeURIComponent(process.env.GEMINI_API_KEY),
      { handshakeTimeout: 9000 },
    ),
) {
  const wss = new WebSocketServer({ noServer: true, maxPayload: 32768 })
  server.on('upgrade', (req, socket, head) => {
    if (req.url !== '/api/dictate' || !authorized(req) || !process.env.GEMINI_API_KEY) {
      socket.destroy()
      return
    }
    wss.handleUpgrade(req, socket, head, (browser) => {
      let remote,
        ready = false,
        ended = false
      const send = (obj) => {
        if (browser.readyState === WebSocket.OPEN) browser.send(JSON.stringify(obj))
      }
      const fail = (reason = 'Не удалось подключить потоковое распознавание.') => {
        send({ error: reason })
        browser.close()
      }
      const idle = () => setTimeout(() => fail('Поток диктовки не отвечает.'), 15000)
      let timer = idle()
      browser.on('close', () => {
        clearTimeout(timer)
        remote?.terminate()
      })
      browser.on('error', () => browser.terminate())
      browser.on('message', (data, binary) => {
        try {
          if (!remote && !binary) {
            const hints = speechHints(JSON.parse(data).words)
            remote = connect()
            remote.on('error', () => fail())
            remote.on('close', (code) =>
              fail(code === 1008 ? 'Нет доступа к Gemini Transcribe Live.' : 'Поток диктовки прервался.'),
            )
            remote.on('open', () =>
              remote.send(
                JSON.stringify({
                  setup: {
                    model: 'models/gemini-transcribe-live-1',
                    generationConfig: { responseModalities: ['TEXT'] },
                    inputAudioTranscription: hints,
                    realtimeInputConfig: { automaticActivityDetection: { disabled: true } },
                  },
                }),
              ),
            )
            remote.on('message', (raw) => {
              try {
                const response = JSON.parse(raw)
                if (response.error)
                  return fail(
                    response.error.code === 429 ? 'Лимит Gemini исчерпан.' : 'Gemini не принял поток.',
                  )
                if (response.setupComplete && !ready) {
                  ready = true
                  remote.send(JSON.stringify({ realtimeInput: { activityStart: {} } }))
                  send({ ready: true })
                }
                const c = response.serverContent
                if (!c) return
                const partial = c.interimInputTranscription?.text,
                  final = c.inputTranscription?.text
                if (partial || final) send({ partial, final })
                if (ended && (c.turnComplete || c.generationComplete || c.inputTranscription?.finished)) {
                  send({ done: true })
                  browser.close()
                }
              } catch {
                fail()
              }
            })
            return
          }
          if (!ready || ended || remote.readyState !== WebSocket.OPEN || remote.bufferedAmount > 1048576)
            return fail()
          clearTimeout(timer)
          timer = idle()
          if (binary && data.length && data.length % 2 === 0) {
            remote.send(
              JSON.stringify({
                realtimeInput: { audio: { mimeType: 'audio/pcm;rate=16000', data: data.toString('base64') } },
              }),
            )
          } else if (!binary && data.toString() === 'end') {
            ended = true
            remote.send(JSON.stringify({ realtimeInput: { activityEnd: {} } }))
          } else fail()
        } catch {
          fail()
        }
      })
    })
  })
  return () => {
    for (const ws of wss.clients) ws.terminate()
    wss.close()
  }
}
