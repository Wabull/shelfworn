// A single invented record, served by the real app. No library scan or access to the
// person's browser profile. Run with --record for a silent automated browser check.
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { once } from 'node:events'
import puppeteer from 'puppeteer-core'
import sharp from 'sharp'
import { createApp } from '../server/app.mjs'
import { CHROME, onlyHere, openPage, silentDj, waitFromOutside } from './browser.mjs'
import { cover } from './pretend.mjs'
import { record } from './scratch-record.mjs'

const hz = 48000
const seconds = 64
function beat() {
  const frames = hz * seconds
  const wav = Buffer.alloc(44 + frames * 2)
  wav.write('RIFF')
  wav.writeUInt32LE(wav.length - 8, 4)
  wav.write('WAVEfmt ', 8)
  wav.writeUInt32LE(16, 16)
  wav.writeUInt16LE(1, 20)
  wav.writeUInt16LE(1, 22)
  wav.writeUInt32LE(hz, 24)
  wav.writeUInt32LE(2 * hz, 28)
  wav.writeUInt16LE(2, 32)
  wav.writeUInt16LE(16, 34)
  wav.write('data', 36)
  wav.writeUInt32LE(frames * 2, 40)
  const bass = [0, 0, 7, 10, 3, 3, 12, 7, -2, -2, 5, 7, -5, -5, 2, 5]
  let seed = 123
  const tau = 2 * Math.PI
  for (let i = 0; i < frames; i++) {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0
    const noise = seed / 2 ** 31 - 1
    const t = i / hz
    const n = Math.floor(t * 4) % 16
    const b = t % 0.5
    const s = t % 0.25
    const p = s * tau * 55 * 2 ** (bass[n] / 12)
    const kick = Math.sin(tau * (54 * b + 2.5 * (1 - Math.exp(-b * 45)))) * Math.exp(-b * 16)
    const snare = t % 1 < 0.5 ? 0 : (noise + 0.5 * Math.sin(tau * 190 * b)) * Math.exp(-b * 23)
    const hat = noise * Math.exp(-(t % 0.125) * (n % 2 ? 50 : 115))
    const env = Math.min(1, 500 * s, 500 * (0.25 - s))
    const chord = Math.sin(4 * p) + Math.sin(6 * p) + 0.6 * Math.sin(9 * p + Math.sin(13 * p))
    const music = (0.22 * Math.sin(p) + 0.1 * Math.sin(2 * p) + 0.11 * chord * Math.exp(-s * 8)) * env
    const sample = music + 0.4 * kick + 0.19 * snare + 0.08 * hat
    wav.writeInt16LE(Math.round(Math.tanh(sample) * 30000), 44 + 2 * i)
  }
  return wav
}

const folder = await mkdtemp(join(tmpdir(), 'shelfworn-scratch-'))
const path = join(folder, 'Side A.wav')
const wav = beat()
await writeFile(path, wav)
const label = Buffer.from(`<svg width="1000" height="1000" xmlns="http://www.w3.org/2000/svg">
  <path d="M0 98H1000V347H0Z" fill="#142135"/><circle cx="772" cy="730" r="155" fill="#ff684a"/>
  <g fill="#fff3cb" font-family="Arial" font-weight="bold">
    <text x="113" y="224" font-size="105">SIDEWAYS</text>
    <text x="122" y="306" font-size="45" letter-spacing="12">DUSK CIRCUIT</text>
  </g><path d="M460 0h80v74h-80Z" fill="#ff684a"/></svg>`)
const bytes = await sharp(cover(7)).composite([{ input: label }]).png().toBuffer()
const collection = {
  albums: [{ id: 'sideways', title: 'Sideways', artist: 'Dusk Circuit', year: 2026, tracks: 1, hasCover: true }],
  cover: async () => ({ type: 'image/png', bytes }),
  tracks: () => [{ id: 'a', title: 'In the Groove', seconds }],
  audio: async () => ({ path, size: wav.length, missing: null })
}

/** @param {import('puppeteer-core').Page} page */
async function start(page) {
  await page.waitForFunction(() => /** @type {any} */ (window).cds?.ready(), { timeout: 60000 })
  await page.evaluate(async () => {
    const { cds } = /** @type {any} */ (window)
    await cds.bringClose(cds.albums[0], { open: 1, opening: true })
    cds.state.since = 99
    cds.freeze(false)
    cds.wake()
    await cds.player.play(cds.albums[0].id)
  })
  await page.waitForFunction(() => /** @type {any} */ (window).cds.now.playing)
}

try {
  if (process.argv.includes('--record')) {
    const { page, close } = await openPage({ width: 1024, height: 640, gpu: 'integrated', query: 'light&sharp=1', collection })
    try {
      await start(page)
      await record(page, folder)
    } finally {
      await close()
    }
  } else {
    const server = createApp(collection, { ask: silentDj })
    server.listen(0, '127.0.0.1')
    await once(server, 'listening')
    const port = /** @type {import('node:net').AddressInfo} */ (server.address()).port
    const browser = await puppeteer.launch({
      executablePath: CHROME, headless: false, defaultViewport: null,
      args: [onlyHere(), '--autoplay-policy=no-user-gesture-required', '--window-size=1120,780']
    })
    try {
      const [page] = await browser.pages()
      waitFromOutside(page)
      await page.evaluateOnNewDocument(() => sessionStorage.setItem('signed', '1'))
      await page.goto(`http://127.0.0.1:${port}/`)
      await start(page)
      console.log('Hold and turn the printed disc. Tap to pause or play. Drag the case to rotate it.')
      await new Promise((resolve) => page.once('close', () => resolve(null)))
    } finally {
      server.close()
      server.closeAllConnections()
      await browser.close()
    }
  }
} finally {
  await rm(folder, { recursive: true, force: true })
}
