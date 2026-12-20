// An external disk that comes and goes while the app is open, also in the middle of a track. The disk
// is a folder with a letter of its own (subst), so it goes as a pulled cable does: all at once.
//
//   node tools/disk.mjs [--gpu]      (needs ffmpeg; nothing sounds; about two minutes)
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { existsSync } from 'node:fs'
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { openLibrary } from '../server/library/library.mjs'
import { openPage } from './browser.mjs'
import { flacFile, JPEG } from './made.mjs'

const RATE = 44100
const letter = [...'ZYXWVUTSRQPONMLK'].find((l) => !existsSync(`${l}:\\`))
assert.ok(letter, 'a free letter')
const disk = `${letter}:`
const dir = await mkdtemp(join(tmpdir(), 'shelfworn-disk-'))
const music = join(dir, 'music')
const subst = (/** @type {string[]} */ ...args) => execFileSync('subst', [disk, ...args], { windowsHide: true, stdio: 'ignore' })
const [connect, pull] = [() => subst(music), () => subst('/d')]
const ffmpeg = (/** @type {string[]} */ ...args) => execFileSync('ffmpeg', ['-v', 'error', '-y', ...args], { windowsHide: true })
const wait = (/** @type {number} */ ms) => new Promise((resolve) => setTimeout(resolve, ms))
const step = (/** @type {string} */ text) => console.log(`ok  ${text}`)

await mkdir(join(music, 'Nobody', 'Long'), { recursive: true })
// Noise, so that every moment is like no other and the file is far longer than what is read ahead.
for (const n of [1, 2]) ffmpeg('-f', 'lavfi', '-i', `anoisesrc=r=${RATE}:d=40:a=0.3:seed=${n}`, '-ac', '2', '-sample_fmt', 's16', '-metadata', `title=Noise ${n}`, join(music, 'Nobody', 'Long', `${n}.flac`))
ffmpeg('-i', join(music, 'Nobody', 'Long', '1.flac'), '-af', 'pan=mono|c0=c0', '-f', 'f32le', join(dir, 'one.pcm'))
for (let i = 1; i <= 5; i++) {
  const disc = join(music, 'Somebody', `Disc ${i}`)
  await mkdir(disc, { recursive: true })
  await writeFile(join(disc, '1.flac'), flacFile({ artist: 'Somebody', album: `Disc ${i}`, title: 'Song', number: 1, year: 1990 + i, picture: JPEG }))
}
const pcm = await readFile(join(dir, 'one.pcm'))
const original = new Float32Array(pcm.buffer, pcm.byteOffset, pcm.length / 4)

let there = false
/** @type {Awaited<ReturnType<typeof openPage>> | null} */
let it = null
try {
  connect()
  there = true
  const library = await openLibrary({ data: join(dir, 'data') })
  await library.setFolders([`${disk}\\`])
  while (library.status().phase !== 'ready') await wait(20)
  assert.equal(library.albums.length, 6)
  const stop = library.watch(500)
  it = await openPage({ width: 700, height: 500, gpu: process.argv.includes('--gpu'), library, open: true })
  const { page } = it
  await page.evaluate(() => /** @type {any} */ (window).cds.freeze(false))
  const at = () => page.evaluate(() => {
    const { now, player, state } = /** @type {any} */ (window).cds
    return { ...now, position: player.position()?.at ?? null, note: document.getElementById('note')?.textContent, quiet: state.chosen?.list?.tracks.filter((/** @type {any} */ t) => t.trouble).length }
  })
  const until = (/** @type {string} */ what, ms = 20000) => page.waitForFunction(`(() => { const { now, player, state } = window.cds; const note = document.getElementById('note').textContent; return ${what} })()`, { timeout: ms, polling: 50 })
  const long = library.albums.find((a) => a.title === 'Long')
  assert.ok(long)
  await page.evaluate(async (id) => {
    const { player, choose, rows } = /** @type {any} */ (window).cds
    choose([...Array(6).keys()].find((slot) => rows.album(slot).id === id))
    await player.play(id)
    while (!player.output()) await new Promise((resolve) => setTimeout(resolve, 1))
    const { context, node } = player.output()
    const code = `registerProcessor('tap', class extends AudioWorkletProcessor { process([i]) { if (i[0]) this.port.postMessage(i[0].slice()); return true } })`
    await context.audioWorklet.addModule(URL.createObjectURL(new Blob([code], { type: 'text/javascript' })))
    const tap = new AudioWorkletNode(context, 'tap')
    node.connect(tap).connect(context.destination)
    /** @type {Float32Array[]} */
    const heard = []
    Object.assign(window, { heard })
    tap.port.onmessage = (e) => heard.push(e.data)
    await player.play(id)
  }, long.id)
  await until('now.playing && state.chosen?.list')
  assert.equal((await at()).quiet, 0)
  await wait(2000)

  pull()
  there = false
  await until('/is not connected/.test(note) && state.chosen.list.tracks.every((t) => t.trouble === "away")')
  assert.ok((await at()).playing, 'what was read before still sounds')
  step('the disk goes: it says so at once, the tracks are struck out, and the music goes on with what it had')
  await until('!now.playing', 60000)
  const held = await at()
  assert.equal(held.albumId, long.id)
  assert.equal(await page.evaluate(() => /** @type {any} */ (window).cds.albums.length), 6)
  step(`it waits at ${held.position?.toFixed(1)} s, in the same track, with every disc still there`)
  await wait(2500)
  connect()
  there = true
  const back = performance.now()
  await until('now.playing')
  step(`the disk is back: it plays again by itself after ${Math.round(performance.now() - back)} ms`)
  await until('/is back/.test(note) && state.chosen.list.tracks.every((t) => !t.trouble)')
  await wait(4000)
  const heard = await page.evaluate(() => /** @type {any} */ (window).heard.flatMap((/** @type {Float32Array} */ b) => [...b]))
  // Without the silence of the wait it has to be the track, whole. The first play was cut short: the last beginning counts.
  const same = (/** @type {number} */ a, /** @type {number} */ b) => Math.abs(a - b) < 1 / 16384
  let begins = -1
  for (let s = 0; s < heard.length - 600 && begins < 0; s++) {
    let k = 0
    while (k < 500 && same(heard[s + k], original[k])) k++
    if (k === 500 && s > 0) begins = s
  }
  assert.ok(begins >= 0, 'the track is in the recording')
  let [k, holes] = [0, 0]
  for (let s = begins; s < heard.length; s++) {
    if (same(heard[s], original[k])) k++
    else if (heard[s] === 0) holes++
    else assert.fail(`sample ${k} is another`)
  }
  assert.ok(k > ((held.position ?? 0) + 2) * RATE)
  step(`nothing was lost nor said twice: ${(k / RATE).toFixed(1)} s of the track, sample by sample, around ${(holes / RATE).toFixed(1)} s of silence`)

  pull()
  there = false
  await until('!now.playing', 60000)
  const gone = await at()
  await until('player.position() && /is not connected/.test(note)')
  await wait(63000)
  connect()
  there = true
  await wait(4000)
  assert.equal((await at()).playing, false)
  await page.evaluate(() => /** @type {any} */ (window).cds.player.resume())
  await until('now.playing')
  const again = await at()
  assert.ok(Math.abs((again.position ?? 0) - (gone.position ?? 0)) < 1, `${again.position} ${gone.position}`)
  step(`after more than a minute it does not start by itself, and goes on from ${again.position?.toFixed(1)} s when asked to`)
  await it.close()
  it = null
  stop()

  // Opened without the disk: everything is there, and the covers come with it.
  pull()
  there = false
  const later = await openLibrary({ data: join(dir, 'data') })
  await later.refresh()
  const stopLater = later.watch(500)
  it = await openPage({ width: 700, height: 500, gpu: process.argv.includes('--gpu'), library: later, open: true })
  await it.page.evaluate(() => /** @type {any} */ (window).cds.freeze(false))
  const blind = () => /** @type {Awaited<ReturnType<typeof openPage>>} */ (it).page.evaluate(() => {
    const { albums, skins } = /** @type {any} */ (window).cds
    return [albums.length, [...skins.values()].filter((s) => s.skin?.blind).length]
  })
  await it.page.waitForFunction(() => /** @type {any} */ (window).cds.ready(), { timeout: 60000 })
  assert.deepEqual(await blind(), [6, 5])
  connect()
  there = true
  await it.page.waitForFunction(() => [.../** @type {any} */ (window).cds.skins.values()].every((s) => s.skin && !s.skin.blind), { timeout: 30000 })
  step('opened without the disk the discs are there, and their covers come when it does')
  stopLater()
} finally {
  await it?.close()
  if (there) pull()
  await rm(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 300 })
}
process.exit()
