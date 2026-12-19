// How it goes with a collection of any size: made-up discs in a folder, read by a server of its own
// and looked at in a hidden browser. How long it takes to read them, to open, and the memory it needs.
//
//   node tools/sizes.mjs [--discs 0,1,500,3000] [--tracks 12] [--keep folder]
import { execFileSync, spawn } from 'node:child_process'
import { link, mkdir, mkdtemp, rm, stat, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { parseArgs } from 'node:util'
import { openPage } from './browser.mjs'
import { flacFile } from './made.mjs'
import { cover } from './pretend.mjs'

const { values } = parseArgs({ options: { discs: { type: 'string', default: '0,1,500,3000' }, tracks: { type: 'string', default: '12' }, keep: { type: 'string' } } })
const tracks = Number(values.tracks)
const root = values.keep ? resolve(values.keep) : (await mkdtemp(join(tmpdir(), 'shelfworn-sizes-')))
await mkdir(root, { recursive: true })
const PORT = 47811
const wait = (/** @type {number} */ ms) => new Promise((resolve) => setTimeout(resolve, ms))
const ask = async (/** @type {string} */ what, /** @type {object | undefined} */ body = undefined) => (await fetch(`http://127.0.0.1:${PORT}/api/${what}`, body && { method: 'POST', body: JSON.stringify(body) })).json()
/** Megabytes of some processes and those they started. @param {number} pid */
const memory = (pid) => Number(execFileSync('powershell', ['-NoProfile', '-Command', `$all = Get-CimInstance Win32_Process; $ids = @(${pid}); do { $n = $ids.Count; $ids = @($ids + @($all | Where-Object { $ids -contains $_.ParentProcessId } | ForEach-Object { $_.ProcessId }) | Select-Object -Unique) } while ($ids.Count -gt $n); ($ids | ForEach-Object { (Get-Process -Id $_ -ErrorAction SilentlyContinue).PrivateMemorySize64 } | Measure-Object -Sum).Sum / 1MB`], { encoding: 'utf8', windowsHide: true }).trim().replace(',', '.'))

/** @param {number} n */
async function make(n) {
  const music = join(root, `music-${n}`)
  if (await stat(music).catch(() => null)) return music
  await mkdir(music)
  const covers = await Promise.all(Array.from({ length: 12 }, async (_, i) => {
    const path = join(root, `cover-${i}.png`)
    await writeFile(path, cover(i))
    return path
  }))
  for (let i = 0; i < n; i++) {
    const artist = `Somebody ${Math.floor(i / 3) + 1}`
    const dir = join(music, artist, `${1960 + (i % 60)} - Record number ${i + 1}`)
    await mkdir(dir, { recursive: true })
    await link(covers[i % 12], join(dir, 'cover.png'))
    // As long as what is read of a real one; the rest would never be looked at.
    await Promise.all(Array.from({ length: tracks }, (_, k) => writeFile(join(dir, `${k + 1} Song.flac`), Buffer.concat([flacFile({ title: `Song ${k + 1}`, artist, album: `Record number ${i + 1}`, number: k + 1, year: 1960 + (i % 60) }), Buffer.alloc(16384)]))))
  }
  return music
}

/** The app's own server, with a data folder of its own; ready once it answers. @param {string} data */
async function serve(data) {
  const from = performance.now()
  const child = spawn(process.execPath, ['server/index.mjs'], { env: { ...process.env, PORT: String(PORT), SHELFWORN_DATA: data, LOCALAPPDATA: data }, windowsHide: true, stdio: ['ignore', 'pipe', 'inherit'] })
  await new Promise((resolve) => child.stdout.once('data', resolve))
  return { child, ms: performance.now() - from }
}
const settled = async () => {
  for (;;) {
    const s = await ask('library')
    if (s.phase === 'ready' || s.phase === 'new') return s
    await wait(20)
  }
}

try {
  for (const n of values.discs.split(',').map(Number)) {
    const music = await make(n)
    const data = join(root, `data-${n}-${Date.now()}`)
    const first = await serve(data)
    let t = performance.now()
    await ask('library/folders', { folders: [music] })
    const s = await settled()
    const reading = performance.now() - t
    const busy = memory(first.child.pid ?? 0)
    first.child.kill()
    const again = await serve(data)
    t = performance.now()
    await settled()
    const check = performance.now() - t
    t = performance.now()
    const { page, close, pid } = await openPage({ width: 1920, height: 1080, gpu: true, running: PORT, first: n === 0 })
    if (n) {
      await page.evaluate(() => /** @type {any} */ (window).cds.freeze(false))
      await page.waitForFunction(() => /** @type {any} */ (window).cds.shown(), { timeout: 60000, polling: 50 })
    } else await page.waitForSelector('#music[open]')
    const seen = performance.now() - t
    await wait(4000)
    const index = (await stat(join(data, 'library.json')).catch(() => ({ size: 0 }))).size / 1e6
    console.log(`${n} discs (${s.discs} seen, ${s.files} files): read in ${(reading / 1000).toFixed(1)} s; opens again: server ${Math.round(again.ms)} ms, looks for changes ${Math.round(check)} ms, browser and first discs ${Math.round(seen)} ms; index ${index.toFixed(1)} MB; memory: server ${Math.round(memory(again.child.pid ?? 0))} MB (${Math.round(busy)} just after reading), browser ${Math.round(memory(pid))} MB`)
    await close()
    again.child.kill()
    await wait(300)
    await rm(data, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 })
  }
} finally {
  if (!values.keep) await rm(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 300 })
}
process.exit()
