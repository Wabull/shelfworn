// Serpent, without anybody hearing it: a hidden, muted browser plays made-up sounds whose notes are known.
// It has to wake only when asked, raise the discs of the notes that sound and no others, at the moment they
// are heard, leave the sound alone, rest in a pause, and put every disc back where it was.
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
  tone: '0.5*sin(2*PI*100*t)',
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
const KINDS = Object.keys(SOUNDS)
const nameOf = (/** @type {string} */ id) => KINDS[Number(id.slice(1)) % KINDS.length]
const collection = {
  ...made,
  tracks: (/** @type {string} */ id) => [{ id: `t${id.slice(1)}`, title: 'Test', seconds: 60 }],
  audio: async (/** @type {string} */ id) => ({ path: join(dir, `${nameOf(id)}.flac`), size: (await stat(join(dir, `${nameOf(id)}.flac`))).size, missing: null })
}
await mkdir('shots', { recursive: true })
const { page, close } = await openPage({ ...(gpu ? { width: 1536, height: 864 } : { width: 400, height: 225 }), gpu, collection, query: gpu ? '' : 'sharp=0.4', open: true })
const step = (/** @type {string} */ text) => console.log(`ok  ${text}`)
const wait = (/** @type {number} */ ms) => new Promise((resolve) => setTimeout(resolve, ms))
const look = () => page.evaluate(() => {
  const { snake, state, now, serpent, placed } = /** @type {any} */ (window).cds
  return {
    on: snake.on, ear: Boolean(snake.ear), here: serpent.here(), gone: serpent.view().gone, settled: serpent.settled(), n: serpent.room().n, view: state.view, scroll: state.scroll, playing: now.playing, energy: serpent.levels().energy(),
    chosen: Boolean(state.chosen), places: placed().map((/** @type {any} */ p) => [p.album, ...p.position.toArray().map((/** @type {number} */ v) => Number(v.toFixed(2)))].join(' ')).sort()
  }
})
const back = async () => {
  for (let i = 0; i < 100; i++) {
    const s = await look()
    if (s.gone === 0 && !s.ear) return s
    await wait(100)
  }
  throw new Error('it does not calm down')
}
/** Once nothing is on its way, however slow the computer is. */
const atRest = async () => {
  let was = await look()
  for (let i = 0; i < 60; i++) {
    await wait(400)
    const is = await look()
    if (String(is.places) === String(was.places)) return is
    was = is
  }
  throw new Error('it never comes to rest')
}
/** Presses some keys quickly. @param {string} keys */
const press = (keys) => page.evaluate((keys) => {
  for (const [i, key] of [...keys].entries()) setTimeout(() => window.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true })), i * 120)
  return new Promise((resolve) => setTimeout(resolve, keys.length * 120 + 60))
}, keys)
const play = async (/** @type {string} */ name) => {
  const kind = KINDS.indexOf(name)
  await page.evaluate((kind, of) => {
    const { cds } = /** @type {any} */ (window)
    cds.player.volume(1)
    const slot = Array.from({ length: of }, (_, i) => i).find((i) => Number(cds.rows.album(i).id.slice(1)) % of === kind)
    void cds.player.play(cds.rows.album(slot).id)
  }, kind, KINDS.length)
  await page.waitForFunction((kind, of) => { const { now } = /** @type {any} */ (window).cds; return now.playing && Number(now.albumId.slice(1)) % of === kind }, { timeout: 15000 }, kind, KINDS.length)
}
/** Until it has swum and is the sound. */
const settles = () => page.waitForFunction(() => /** @type {any} */ (window).cds.serpent.settled() === 1, { timeout: 60000 })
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
  const before = await atRest()
  await press('12')
  assert.equal((await look()).on, false)
  await press('1')
  step('with music, 1 and 2 pressed once do nothing else either')

  await wait(1000)
  await press('1212')
  let s = await look()
  assert.ok(s.on && s.n === 19, JSON.stringify({ ...s, places: 0 }))
  await settles()
  // What it shows, read as often as it can be, against the sound itself with the moment each of it leaves for the speakers.
  const heard = await page.evaluate(async () => {
    const { cds } = /** @type {any} */ (window)
    const { createLevels } = await import(/** @type {string} */ ('/src/serpent.js'))
    const { context, loud } = cds.player.output()
    const { ear } = cds.snake
    const levels = createLevels(ear.n)
    const code = `registerProcessor('tap2', class extends AudioWorkletProcessor { process([i]) { if (i[0]) this.port.postMessage({ at: currentTime, s: i[0].slice() }); return true } })`
    await context.audioWorklet.addModule(URL.createObjectURL(new Blob([code], { type: 'text/javascript' })))
    const tap = new AudioWorkletNode(context, 'tap2')
    loud.connect(tap)
    /** @type {number[]} */
    const sound = []
    /** @type {number[]} */
    const drums = []
    let quiet = 0
    tap.port.onmessage = ({ data: { at, s } }) => {
      if (sound.length < 120000) sound.push(...s)
      const loudest = Math.max(...s.map(Math.abs))
      if (loudest > 0.35 && quiet > 30) drums.push(at)
      quiet = loudest > 0.35 ? 0 : quiet + 1
    }
    /** @type {number[]} */
    const beats = []
    let up = false
    let last = performance.now()
    const end = last + 6000
    while (performance.now() < end) {
      await new Promise((resolve) => setTimeout(resolve, 8))
      const t = performance.now()
      levels.step(ear.hear(), (t - last) / 1000)
      last = t
      /** @type {boolean} */
      const high = levels.level[1] > (up ? 0.45 : 0.6)
      if (high && !up) beats.push(context.currentTime - context.outputLatency)
      up = high
    }
    loud.disconnect(tap)
    return { beats, drums, sound, energy: levels.energy() }
  })
  const gaps = heard.beats.slice(1).map((t, i) => (t - heard.beats[i]) * 1000)
  assert.ok(heard.beats.length >= 11 && heard.beats.length <= 13, `${heard.beats.length} beats in six seconds at 120 a minute`)
  assert.ok(gaps.slice(1).every((g) => Math.abs(g - 500) < 70), `uneven beats: ${gaps.map(Math.round)}`)
  const late = heard.beats.slice(1, -1).map((b) => heard.drums.map((d) => (b - d) * 1000).sort((p, q) => Math.abs(p) - Math.abs(q))[0]).sort((p, q) => p - q)
  const usual = late[late.length >> 1]
  assert.ok(Math.abs(usual) < 60, `the discs rise ${usual.toFixed(0)} ms after the drum: ${late.map(Math.round)}`)
  await page.screenshot({ path: 'shots/serpent.png' })
  step(`it settles as the sound, and follows the drum: one every ${Math.round(gaps.reduce((a, b) => a + b, 0) / gaps.length)} ms, seen ${usual.toFixed(0)} ms after it is heard`)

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
  const [was, is] = [before.places, (await atRest()).places].map((places) => places.map((/** @type {string} */ p) => p.split(' ')))
  assert.ok(was.length === is.length && was.every((/** @type {string[]} */ p, /** @type {number} */ i) => p.every((v, n) => (n ? Math.abs(Number(v) - Number(is[i][n])) < 0.05 : v === is[i][0]))), 'every disc where it was')
  step('a click calms it, the music goes on, and every disc is back where it was')

  for (const [key, what] of [['x', 'any key'], ['Escape', 'Escape']]) {
    await press('1212')
    assert.equal((await look()).on, true, `awake before ${what}`)
    await press(key)
    assert.equal((await look()).on, false, what)
    await back()
  }
  step('so do any other key and Escape')

  await play('tone')
  await press('1212')
  await settles()
  await wait(1500)
  const { level, middle } = await page.evaluate(async () => {
    const { middles } = await import(/** @type {string} */ ('/src/players/bank.js'))
    const { level } = /** @type {any} */ (window).cds.serpent.levels()
    return { level: [...level], middle: /** @type {number[]} */ (middles(level.length)) }
  })
  const raised = middle.filter((_, i) => level[i] > 0.15).map(Math.round)
  assert.ok(raised.length > 0 && raised.every((f) => f > 55 && f < 190), `a tone of 100 Hz raises the discs of ${raised} Hz`)
  assert.ok(Math.max(...level) > 0.85)
  step(`a tone of 100 Hz raises the discs of ${raised.join(' and ')} Hz, and no others`)

  await press(' ')
  await wait(1000)
  s = await look()
  assert.deepEqual([s.on, s.here, s.playing], [true, true, false], 'a pause leaves it there')
  const asleep = await page.evaluate(async () => {
    const { frames, serpent } = /** @type {any} */ (window).cds
    for (let i = 0; i < 40; i++) {
      const before = frames.length
      await new Promise((resolve) => setTimeout(resolve, 800))
      if (frames.length === before) return { still: true, highest: Math.max(...serpent.levels().level) }
    }
    return { still: false, highest: 1 }
  })
  assert.ok(asleep.still && asleep.highest < 0.01, `at rest nothing is drawn: ${JSON.stringify(asleep)}`)
  await press(' ')
  await page.waitForFunction(() => Math.max(.../** @type {any} */ (window).cds.serpent.levels().level) > 0.5, { timeout: 8000 })
  step('in a pause the discs lie down and nothing more is drawn, and they rise again with the music')
  await press('x')
  await back()

  await play('calm')
  await press('1212')
  await settles()
  s = await look()
  assert.ok(s.on && s.energy > 0.03, JSON.stringify(s.energy))
  step(`a calm, faint track raises them too: energy ${s.energy.toFixed(2)}, and ${heard.energy.toFixed(2)} with the drum`)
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
