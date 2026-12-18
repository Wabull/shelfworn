// node server/index.mjs [--open]: serves the page and, with --open, shows it in its own window.
import { readFile } from 'node:fs/promises'
import { createServer } from 'node:http'
import { languageFor, WORDS } from '../src/words.js'
import { createApp } from './app.mjs'
import { freeOnCard } from './card.mjs'
import { openCollection } from './collection.mjs'
import { closeBrowser, closeLeftover, openWindow } from './window.mjs'

const PORT = Number(process.env.PORT) || 47800
const address = `http://127.0.0.1:${PORT}/`
const open = process.argv.includes('--open')
const extra = process.argv.filter((a) => a.startsWith('--window-'))

/** @type {NodeJS.Timeout | undefined} */
let leaving
/** Opened from the shortcut there is no console to close: it stops with its last window. */
function onWindows(/** @type {number} */ windows) {
  clearTimeout(leaving)
  if (!open || windows > 0) return
  // A reload closes and opens again at once.
  leaving = setTimeout(() => {
    closeBrowser()
    process.exit()
  }, 1500)
}

// Optional: { "output": "aimp" } lets AIMP make the sound, through B-Side, instead of the page.
// And { "outside": "the-pc.example.ts.net" }: the one name a telephone may come by, through something
// that brings it here over HTTPS. It can look and listen; AIMP and the rest of the PC stay closed to it.
const { output = 'direct', outside = '' } = JSON.parse(await readFile(new URL('../config.json', import.meta.url), 'utf8').catch(() => '{}'))
if (typeof outside !== 'string' || !/^([a-z0-9-]+(\.[a-z0-9-]+)+(:\d+)?)?$/.test(outside)) throw new Error('config.json: "outside" is one whole name in small letters, like the-pc.example.ts.net')
const { shrink } = outside ? await import('./shrink.mjs') : { shrink: undefined }

void freeOnCard() // wakes the card, so the page has its answer sooner
const app = await openCollection().then(
  (collection) => createApp(collection, { output, onWindows, outside, shrink }),
  (error) => {
    console.error(error)
    return createServer((req, res) => {
      res.writeHead(500, { 'content-type': 'text/plain; charset=utf-8' })
      res.end(`${WORDS[languageFor(/\blanguage=(\w+)/.exec(req.headers.cookie ?? '')?.[1] ?? req.headers['accept-language'])].no_library}\n\n${error.message}`, () => process.exit(1))
    })
  }
)
app.on('error', (/** @type {NodeJS.ErrnoException} */ error) => {
  if (error.code !== 'EADDRINUSE') throw error
  console.log(`Already open at ${address}`)
  if (open) openWindow(address, extra)
})
app.listen(PORT, '127.0.0.1', () => {
  console.log(address)
  if (!open) return
  closeLeftover()
  openWindow(address, extra)
})
