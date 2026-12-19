// Serpent, without anybody hearing it: a hidden, muted browser plays a made-up drum and a made-up
// calm track. It has to wake only when asked, follow the real beat, leave the sound alone, and put
// every disc back where it was.
//
//   node tools/serpent.mjs [--gpu]      (needs ffmpeg)
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { mkdir, mkdtemp, readFile, rm, stat } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { parseArgs } from 'node:util'
import { openPage } from './browser.mjs'
import { pretendCollection } from './pretend.mjs'

const { values } = parseArgs({ options: { gpu: { type: 'boolean' } } })
const gpu = Boolean(values.gpu)
const RATE = 44100
const dir = await mkdtemp(join(tmpdir(), 'cds-3d-serpent-'))
const ffmpeg = (/** @type {string[]} */ ...args) => execFileSync('ffmpeg', ['-v', 'error', '-y', ...args], { windowsHide: true })
const beat = 'mod(t,0.5)'
const SOUNDS = {
  drum: `0.75*sin(2*PI*58*${beat})*exp(-${beat}*14)+0.12*random(1)*exp(-mod(t,0.25)*30)+0.08*sin(2*PI*440*t)`,
  calm: '0.05*sin(2*PI*220*t)+0.04*sin(2*PI*277*t)+0.03*sin(2*PI*330*t)'
}
for (const [name, sound] of Object.entries(SOUNDS)) {
  ffmpeg('-f', 'lavfi', '-i', `aevalsrc='${sound}':s=${RATE}:d=60`, '-sample_fmt', 's16', join(dir, `${name}.wav`))
  ffmpeg('-i', join(dir, `${name}.wav`), join(dir, `${name}.flac`))
}
ffmpeg('-i', join(dir, 'drum.wav'), '-f', 'f32le', join(dir, 'drum.pcm'))
const pcm = await readFile(join(dir, 'drum.pcm'))
const original = new Float32Array(pcm.buffer, pcm.byteOffset, pcm.length / 4)

const made = pretendCollection(80)
const nameOf = (/** @type {string} */ id) => (Number(id.slice(1)) % 2 ? 'calm' : 'drum')
const collection = {
  ...made,
  tracks: (/** @type {string} */ id) => [{ id: `t${id.slice(1)}`, title: 'Test', seconds: 60 }],
  audio: async (/** @type {string} */ id) => ({ path: join(dir, `${nameOf(id)}.flac`), size: (await stat(join(dir, `${nameOf(id)}.flac`))).size, missing: null })
}
await mkdir('shots', { recursive: true })
const { page, close } = await openPage({ ...(gpu ? { width: 1536, height: 864 } : { width: 400, height: 225 }), gpu, collection, query: gpu ? '' : 'sharp=0.4' })
const step = (/** @type {string} */ text) => console.log(`ok  ${text}`)
const wait = (/** @type {number} */ ms) => new Promise((resolve) => setTimeout(resolve, ms))
const look = () => page.evaluate(() => {
  const { snake, state, now, mixAt, dance, placed } = /** @type {any} */ (window).cds
  return {
    on: snake.on, ear: Boolean(snake.ear), n: snake.n, view: state.view, scroll: state.scroll, playing: now.playing, much: mixAt(state.scroll).serpent, dance: dance.of(0, snake.n).now,
    chosen: Boolean(state.chosen), places: placed().map((/** @type {any} */ p) => [p.album, ...p.position.toArray().map((/** @type {number} */ v) => Number(v.toFixed(2)))].join(' ')).sort()
  }
})
const back = async () => {
  for (let i = 0; i < 100; i++) {
    const s = await look()
    if (s.much === 0 && !s.ear) return s
    await wait(100)
  }
  throw new Error('it does not calm down')
}
/** Presses some keys quickly. @param {string} keys */
const press = (keys) => page.evaluate((keys) => {
  for (const [i, key] of [...keys].entries()) setTimeout(() => window.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true })), i * 120)
  return new Promise((resolve) => setTimeout(resolve, keys.length * 120 + 60))
}, keys)
const play = async (/** @type {string} */ name) => {
  await page.evaluate(async (odd) => {
    const { cds } = /** @type {any} */ (window)
    cds.player.volume(1)
    const slot = [0, 1, 2, 3].find((i) => Number(cds.rows.album(i).id.slice(1)) % 2 === odd)
    void cds.player.play(cds.rows.album(slot).id)
  }, name === 'calm' ? 1 : 0)
  await page.waitForFunction((odd) => { const { now } = /** @type {any} */ (window).cds; return now.playing && Number(now.albumId.slice(1)) % 2 === odd }, { timeout: 15000 }, name === 'calm' ? 1 : 0)
}
try {
  await page.evaluate(() => /** @type {any} */ (window).cds.freeze(false))
  await page.waitForFunction(() => /** @type {any} */ (window).cds.ready(), { timeout: 60000 })
  await page.emulateMediaFeatures([{ name: 'prefers-reduced-motion', value: 'reduce' }])
  await press('1212')
  await wait(1500)
  assert.deepEqual([(await look()).on, (await look()).playing], [false, false], 'nor does it put on music for who asks for less motion')
  await page.emulateMediaFeatures([{ name: 'prefers-reduced-motion', value: 'no-preference' }])
  for (const keys of ['1234561', '121', '1122', '12621']) {
    await press(keys)
    assert.deepEqual([(await look()).on, (await look()).playing], [false, false], keys)
    await wait(850)
  }
  step('going from view to view it goes on sleeping, and nothing sounds')

  await press('1212')
  await press('x') // called, and let go before it sounds
  await wait(2500)
  assert.equal((await look()).on, false, 'another key sends it away')
  if ((await look()).playing) await press(' ')
  await page.waitForFunction(() => !(/** @type {any} */ (window).cds.now.playing))
  await wait(850)
  await press('1212')
  await page.waitForFunction(() => /** @type {any} */ (window).cds.snake.on, { timeout: 15000 })
  const front = await page.evaluate(() => { const { now, rows, state } = /** @type {any} */ (window).cds; return [now.playing, now.albumId === rows.album(Math.round(state.goal)).id] })
  assert.deepEqual(front, [true, true])
  step('in silence it puts on the disc in front, and wakes when it sounds')
  await press('x')
  await back()

  await play('drum')
  await wait(1500)
  const before = await look()
  await press('12')
  assert.equal((await look()).on, false)
  await press('1')
  step('with music, 1 and 2 pressed once do nothing else either')

  await wait(1000)
  await press('1212')
  let s = await look()
  assert.ok(s.on && s.ear && s.n === 60, JSON.stringify({ ...s, places: 0 }))
  await wait(gpu ? 2500 : 5000)
  // What it dances to, read as often as the picture is drawn, against the clock of the music.
  const heard = await page.evaluate(async () => {
    const { cds } = /** @type {any} */ (window)
    const { createDance } = await import(/** @type {string} */ ('/src/serpent.js'))
    const dance = createDance()
    const { context, loud } = cds.player.output()
    const ear = cds.player.ear()
    const code = `registerProcessor('tap2', class extends AudioWorkletProcessor { process([i]) { if (i[0]) this.port.postMessage(i[0].slice()); return true } })`
    await context.audioWorklet.addModule(URL.createObjectURL(new Blob([code], { type: 'text/javascript' })))
    const tap = new AudioWorkletNode(context, 'tap2')
    loud.connect(tap)
    /** @type {number[]} */
    const sound = []
    tap.port.onmessage = (e) => void (sound.length < 120000 && sound.push(...e.data))
    /** @type {number[]} */
    const beats = []
    let up = false
    let last = performance.now()
    const end = last + 6000
    while (performance.now() < end) {
      await new Promise((resolve) => setTimeout(resolve, 12))
      const t = performance.now()
      dance.step(ear.hear(), (t - last) / 1000)
      last = t
      const { beat } = dance.of(0, 60).now
      if (beat > 0.5 && !up) beats.push(t)
      up = beat > 0.35
    }
    ear.stop()
    loud.disconnect(tap)
    return { beats, sound, energy: dance.of(0, 60).now.energy }
  })
  const gaps = heard.beats.slice(1).map((t, i) => t - heard.beats[i])
  assert.ok(heard.beats.length >= 11 && heard.beats.length <= 13, `${heard.beats.length} beats in six seconds at 120 a minute`)
  assert.ok(gaps.slice(1).every((g) => Math.abs(g - 500) < 70), `uneven beats: ${gaps.map(Math.round)}`)
  await page.screenshot({ path: 'shots/serpent.png' })
  step(`it wakes with the music, and the beats it follows are the drum's: one every ${Math.round(gaps.reduce((a, b) => a + b, 0) / gaps.length)} ms`)

  const close16 = (/** @type {number} */ a, /** @type {number} */ b) => Math.abs(a - b) < 1 / 32768
  let at = -1
  for (let k = 0; k < original.length - 100000 && at < 0; k++) {
    let same = true
    for (let i = 0; i < 500 && same; i++) same = close16(heard.sound[1000 + i], original[k + i])
    if (same) at = k
  }
  assert.ok(at >= 0, 'what sounds is the track')
  for (let i = 0; i < 90000; i++) assert.ok(close16(heard.sound[1000 + i], original[at + i]), `sample ${i} is not the track's`)
  step('while it listens the sound is the same, sample by sample')

  await page.mouse.click(200, 100)
  s = await back()
  await wait(600)
  s = await look()
  assert.equal(s.chosen, false, 'the click does nothing else')
  assert.deepEqual([s.scroll, s.playing], [before.scroll, true])
  await press('2') // the view it was in before
  await wait(1500)
  // The last hundredth of their way takes them a while.
  const [was, is] = [before.places, (await look()).places].map((places) => places.map((/** @type {string} */ p) => p.split(' ')))
  assert.ok(was.length === is.length && was.every((/** @type {string[]} */ p, /** @type {number} */ i) => p.every((v, n) => (n ? Math.abs(Number(v) - Number(is[i][n])) < 0.05 : v === is[i][0]))), 'every disc where it was')
  step('a click calms it, the music goes on, and every disc is back where it was')

  for (const [key, what] of [['x', 'any key'], ['Escape', 'Escape'], [' ', 'a pause']]) {
    await press('1212')
    assert.equal((await look()).on, true, `awake before ${what}`)
    await press(key)
    assert.equal((await look()).on, false, what)
    await back()
  }
  assert.equal((await look()).playing, false)
  step('so do any other key, Escape and a pause')

  await play('calm')
  await press('1212')
  await wait(gpu ? 3000 : 6000)
  s = await look()
  assert.ok(s.on && s.dance.beat < 0.1 && s.dance.energy < heard.energy * 0.75, JSON.stringify([s.dance, heard.energy]))
  step(`a calm track moves it calmly: energy ${s.dance.energy.toFixed(2)}, and ${heard.energy.toFixed(2)} with the drum`)
  await press('x')
  await back()
  await page.emulateMediaFeatures([{ name: 'prefers-reduced-motion', value: 'reduce' }])
  await press('1212')
  assert.equal((await look()).on, false)
  step('for whoever asks for less motion it never wakes')
} finally {
  await close()
  await rm(dir, { recursive: true, force: true })
}
process.exit()
