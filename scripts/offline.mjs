import { createHash } from 'node:crypto'
import { readdirSync, readFileSync, writeFileSync } from 'node:fs'

// Only the static app shell belongs in Cache Storage. Never cache API responses.
const files = readdirSync('dist', { recursive: true })
  .filter((file) => /\.(html|css|js|woff2|png|svg|webmanifest)$/.test(file) && file !== 'sw.js')
  .sort()
const worker = readFileSync('scripts/sw.js', 'utf8')
const version = createHash('sha256').update(worker)
for (const file of files) version.update(file).update(readFileSync('dist/' + file))
const paths = files.map((file) => '/' + file.replaceAll('\\', '/'))
writeFileSync(
  'dist/sw.js',
  'const cacheName = "luka-' +
    version.digest('hex').slice(0, 16) +
    '"\n' +
    'const assets = ' +
    JSON.stringify(paths) +
    '\n' +
    worker,
)
