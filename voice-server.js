import { WebSocket, WebSocketServer } from 'ws'

import { endpoint, setup, input, transcript } from './src/live-protocol.js'
import { speechHints } from './src/speech-hints.js'
export { speechHints }

// The browser can stream only microphone PCM, never arbitrary model instructions.
export function voiceRelay(
  server,
  authorized,
  connect = () =>
    new WebSocket(endpoint + '?key=' + encodeURIComponent(process.env.GEMINI_API_KEY), {
      handshakeTimeout: 9000,
    }),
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
            const handshake = setup(JSON.parse(data).words)
            remote = connect()
            remote.on('error', () => fail())
            remote.on('close', (code) =>
              fail(code === 1008 ? 'Нет доступа к Gemini Transcribe Live.' : 'Поток диктовки прервался.'),
            )
            remote.on('open', () => remote.send(handshake))
            remote.on('message', (raw) => {
              try {
                const { error, ready: connected, partial, final, done } = transcript(JSON.parse(raw))
                if (error) return fail(error)
                if (connected && !ready) {
                  ready = true
                  remote.send(input(true))
                  send({ ready: true })
                }
                if (partial || final) send({ partial, final })
                if (ended && done) {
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
            remote.send(input(data.toString('base64')))
          } else if (!binary && data.toString() === 'end') {
            ended = true
            remote.send(input(false))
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
