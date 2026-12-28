// Never point offline browser checks at the owner's server. A service worker
// can bypass Playwright route interception, especially on WebKit after reload.
import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { once } from 'node:events'

export async function testHost() {
  Object.assign(process.env, {
    DATA_DIR: mkdtempSync(join(tmpdir(), 'ritm-browser-')),
    PORT: '0',
    HOST: '127.0.0.1',
    ACCESS_TOKEN: '',
    GEMINI_API_KEY: '',
  })
  const server = await import('../server.js')
  if (!server.listener.listening) await once(server.listener, 'listening')
  server.listener.unref()
  process.once('beforeExit', () => server.shutdown())
  return 'http://127.0.0.1:' + server.listener.address().port
}
