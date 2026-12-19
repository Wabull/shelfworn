// The program itself, as a person gets it: opened with made-up music and a data folder of its own,
// hidden and silent, and looked at from outside.
//
//   node tools/program.mjs [path to Shelfworn.exe]
import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { copyFile, mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import puppeteer from 'puppeteer-core'
import { flacFile, JPEG } from './made.mjs'

const program = process.argv[2] ?? 'dist/win-unpacked/Shelfworn.exe'
const dir = await mkdtemp(join(tmpdir(), 'shelfworn-program-'))
const [data, music] = [join(dir, 'data'), join(dir, 'music')]
const step = (/** @type {string} */ text) => console.log(`ok  ${text}`)
const wait = (/** @type {number} */ ms) => new Promise((resolve) => setTimeout(resolve, ms))

await mkdir(join(music, 'Nobody', '2001 - Heard'), { recursive: true })
// Nobody is asked about discs that do not exist.
await mkdir(data)
await writeFile(join(data, 'settings.json'), JSON.stringify({ folders: [], online: false }))
for (const n of [1, 2]) await copyFile('test/tone.flac', join(music, 'Nobody', '2001 - Heard', `0${n} Tone ${n}.flac`))
for (let i = 1; i <= 12; i++) {
  const disc = join(music, `Artist ${i % 4}`, `Disc ${i}`)
  await mkdir(disc, { recursive: true })
  for (let t = 1; t <= 3; t++) await writeFile(join(disc, `${t}.flac`), flacFile({ artist: `Artist ${i % 4}`, album: `Disc ${i}`, title: `Song ${t}`, number: t, year: 1980 + i, picture: JPEG }))
}

const PORT = 9300 + Math.floor(Math.random() * 500)
/** Opens it, and gives its page. */
async function open() {
  const began = performance.now()
  const child = spawn(program, [`--remote-debugging-port=${PORT}`, ...(process.env.CI ? ['--enable-unsafe-swiftshader'] : [])], { env: { ...process.env, SHELFWORN_DATA: data, SHELFWORN_HIDDEN: '1', LOCALAPPDATA: join(dir, 'local') }, stdio: ['ignore', 'pipe', 'pipe'] })
  let said = ''
  for (const from of [child.stdout, child.stderr]) from.on('data', (d) => (said += d))
  /** @type {import('puppeteer-core').Browser | null} */
  let browser = null
  for (const end = performance.now() + 60000; !browser; await wait(100)) {
    if (performance.now() > end || child.exitCode !== null) throw new Error(`It did not open: ${child.exitCode}\n${said}`)
    browser = await puppeteer.connect({ browserURL: `http://127.0.0.1:${PORT}`, defaultViewport: null }).catch(() => null)
  }
  const gone = new Promise((resolve) => child.on('exit', resolve))
  let page
  while (!(page = (await browser.pages()).find((p) => p.url().startsWith('http://127.0.0.1:')))) await wait(50)
  page.on('console', (m) => m.type() === 'error' && console.error('page:', m.text()))
  return { browser, page, child, began, async close() {
    await page.evaluate(() => window.close()).catch(() => {})
    await Promise.race([gone, wait(10000).then(() => Promise.reject(new Error('it did not close with its window')))])
  } }
}

/** @type {Awaited<ReturnType<typeof open>> | null} */
let it = null
try {
  it = await open()
  await it.page.waitForSelector('#music[open]', { timeout: 30000 })
  step(`opened for the first time it asks where the music is, after ${Math.round(performance.now() - it.began)} ms`)
  await it.page.waitForFunction(() => !(/** @type {HTMLButtonElement} */ (document.getElementById('choose')).disabled))
  const ready = it.page.waitForFunction(() => /** @type {any} */ (window).cds?.ready(), { timeout: 90000 })
  await it.page.type('#path', music)
  await it.page.keyboard.press('Enter')
  await it.page.waitForFunction((path) => [...document.querySelectorAll('#folders label')].some((l) => l.textContent?.includes(path)), {}, music)
  await it.page.click('#done')
  await ready
  const seen = await it.page.evaluate(() => ({ discs: /** @type {any} */ (window).cds.albums.length, light: /** @type {any} */ (window).cds.stage.light, drawn: /** @type {any} */ (window).cds.stage.drawn() }))
  assert.equal(seen.discs, 13)
  assert.ok(seen.drawn > 3)
  step(`the ${seen.discs} discs of the folder appear, ${seen.drawn} in the picture, ${seen.light ? 'light' : 'full'} drawing`)

  const safe = await it.page.evaluate(async () => {
    const w = /** @type {any} */ (window)
    const reach = (/** @type {string} */ url) => fetch(url, { mode: 'no-cors' }).then(() => true, () => false)
    return { node: [typeof w.require, typeof w.process, typeof w.module], outside: await reach('https://example.com/'), neighbour: await reach('http://127.0.0.1:1/'), window: window.open('https://example.com/') === null, asks: (await navigator.permissions.query({ name: 'geolocation' })).state }
  })
  assert.deepEqual(safe, { node: ['undefined', 'undefined', 'undefined'], outside: false, neighbour: false, window: true, asks: 'denied' })
  const at = it.page.url()
  await it.page.evaluate(() => void (location.href = 'https://example.com/'))
  await wait(400)
  assert.equal(it.page.url(), at)
  step('its page has no Node, opens no other page and reaches no other address')

  await it.page.evaluate(() => {
    const { cds } = /** @type {any} */ (window)
    return cds.player.play(cds.albums.find((/** @type {any} */ a) => a.title === 'Heard').id)
  })
  await it.page.waitForFunction(() => /** @type {any} */ (window).cds.now.playing, { timeout: 20000 })
  step('a track plays')
  await it.close()
  step('it goes away with its window')

  it = await open()
  await it.page.waitForFunction(() => /** @type {any} */ (window).cds?.shown(), { timeout: 60000 })
  assert.equal(await it.page.evaluate(() => /** @type {any} */ (window).cds.albums.length), 13)
  step(`the next time it opens with them, the first picture after ${Math.round(performance.now() - it.began)} ms`)
  await it.close()
  it = null
} finally {
  it?.child.kill()
  await wait(300)
  await rm(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 300 }).catch(() => console.log(`left behind: ${dir}`))
}
process.exit()
