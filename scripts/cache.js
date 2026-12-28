import fs from 'node:fs'
import { PNG } from 'pngjs'
import { randomUUID } from 'node:crypto'
for (const n of [192, 512]) {
  const im = new PNG({ width: n, height: n })
  for (let i = 0; i < n * n; i++) {
    const x = ((i % n) + 0.5) / n,
      y = (Math.floor(i / n) + 0.5) / n
    const on = [0.08, 0.28, 0.49, 0.34, 0.14].some(
      (h, j) => Math.hypot(x - 0.5 - (j - 2) * 0.122, Math.max(0, Math.abs(y - 0.5) - h / 2)) < 0.044,
    )
    im.data.set(on ? [255, 255, 255, 255] : [233, 93, 63, 255], 4 * i)
  }
  fs.writeFileSync('dist/' + n + '.png', PNG.sync.write(im))
}
const licenses = fs
  .readdirSync('node_modules', { recursive: true })
  .filter((n) => /^(?:@[^/]+\/)?[^/]+\/licen[sc]e(?:\.txt|\.md)?$/i.test(n))
  .map((n) => n + '\n' + fs.readFileSync('node_modules/' + n, 'utf8'))
fs.writeFileSync('dist/licenses.txt', licenses.join('\n\n'))
const files = fs
  .readdirSync('dist', { recursive: true })
  .filter((n) => !['sw.js', 'licenses.txt'].includes(n) && fs.statSync('dist/' + n).isFile())
  .map((n) => './' + n)
fs.writeFileSync(
  'dist/sw.js',
  fs
    .readFileSync('public/sw.js', 'utf8')
    .replace('BUILD', randomUUID())
    .replace('SHELL', JSON.stringify(['./', ...files])),
)
