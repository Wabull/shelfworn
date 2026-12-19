import assert from 'node:assert/strict'
import { test } from 'node:test'
import { createBank, delays, middles, SILENT } from '../src/players/bank.js'
import { createWait } from '../src/players/ear.js'
import { createGesture, createLevels, createSerpent, roomFor } from '../src/serpent.js'

test('only the first two views, twice and quickly, wake it', () => {
  const press = (/** @type {string} */ keys, every = 0.2) => {
    const gesture = createGesture()
    return [...keys].map((key, i) => gesture(key, i * every)).indexOf(true)
  }
  assert.equal(press('1212'), 3)
  assert.equal(press('2121'), 3)
  assert.equal(press('1212', 0.79), 3, 'without hurry')
  assert.equal(press('11212'), 4, 'a key pressed twice starts again')
  assert.equal(press('12121212', 0.81), -1, 'slowly')
})

test('no other way of changing the view wakes it', () => {
  for (const keys of ['12', '121', '212', '1122', '111111', '222222', '123456', '654321', '12312', '121 2', '21341', '131313', '232323', '12621', '1213 21']) {
    const gesture = createGesture()
    ;[...keys].forEach((key, i) => assert.ok(!gesture(key, i * 0.1), `${keys}, at the ${i + 1}`))
  }
  const gesture = createGesture()
  assert.deepEqual([0, 0.2, 0.4, 2, 2.2, 2.4].map((at, i) => gesture('12'[i % 2], at)).filter(Boolean), [], 'a pause between one and the next starts again')
  assert.deepEqual(['1', '2', '1', '2', '1', '2', '1', '2'].map((key, i) => gesture(key, 5 + i * 0.2)), [false, false, false, true, false, false, false, true], 'each time it takes four')
})

const SCREENS = { 'a telephone': 0.46, 'an old screen': 4 / 3, 'a television': 16 / 9, 'a wide screen': 21 / 9, 'a very wide one': 32 / 9 }

/** Music made to be hard: every band jumps between nothing and all, by itself, and at times all at once. @param {number} n */
function wild(n) {
  let seed = 7
  const random = () => (seed = (seed * 16807) % 2147483647) / 2147483647
  let notes = new Float32Array(n).fill(SILENT)
  return (/** @type {number} */ f) => {
    if (f % 5 === 0) notes = Float32Array.from(notes, (v, i) => (f % 90 < 30 ? (((f / 5 + i) % 2) ? 0 : SILENT) : random() < 0.4 ? -60 * random() : v))
    return notes
  }
}

test('no disc is ever over another: coming in, swimming, settling, with the wildest music, changing its mind, and going away', () => {
  for (const [name, aspect] of Object.entries(SCREENS)) {
    const serpent = createSerpent()
    const { n, disc, side } = roomFor(aspect)
    const music = wild(n)
    let [least, seen, whole] = [Infinity, 0, 0]
    for (let f = 0; f < 60 * 30; f++) {
      const t = f / 60
      // Asked for, sent away while it swims, asked for again, sent away once it is the sound, and once more, cut short as it leaves.
      const on = t < 2 || (t > 2.2 && t < 14) || (t > 14.3 && t < 22) || (t > 24 && t < 27)
      serpent.step(1 / 60, { on, ready: true, aspect, notes: t > 10 && t < 11 ? null : music(f) })
      if (!serpent.here()) continue
      seen++
      const all = serpent.discs()
      for (const [k, a] of all.entries()) {
        for (const b of all.slice(k + 1)) least = Math.min(least, Math.hypot(a.x - b.x, a.y - b.y) / disc)
        assert.ok(Math.abs(a.y) + disc / 2 < 1, `${name}: ${k} leaves the picture: ${a.y}`)
        if (serpent.settled() === 1) assert.ok(Math.abs(a.x) + disc / 2 <= side, `${name}: ${k} is cut by the side`)
      }
      if (serpent.settled() === 1) whole++
    }
    assert.ok(seen > 600 && whole > 200, `${name}: it was there ${seen} pictures, and the sound in ${whole}`)
    assert.ok(least >= 1, `${name}: two discs are ${least} discs apart`)
  }
})

test('the view is out of the picture while the snake is in it, and back once it has gone', () => {
  const serpent = createSerpent()
  const step = (/** @type {boolean} */ on, ready = true) => serpent.step(1 / 60, { on, ready, aspect: 16 / 9, notes: null })
  assert.equal(step(false), false, 'asleep it does nothing')
  for (let f = 0; f < 200; f++) step(true, false)
  assert.deepEqual([serpent.here(), serpent.view().light], [false, 1], 'it waits for its covers, and not in the dark')
  for (let f = 0; f < 400; f++) {
    step(f < 250)
    if (serpent.here()) assert.equal(serpent.view().gone, 1)
  }
  let left = 0
  while (step(false)) assert.ok(++left < 120, 'it goes in no time')
  assert.deepEqual(serpent.view().gone, 0)
})

test('between the view and the snake the picture is not left empty', () => {
  for (const aspect of Object.values(SCREENS)) {
    const serpent = createSerpent()
    const { n, disc, side } = roomFor(aspect)
    let empty = 0
    for (let f = 0; f < 400; f++) {
      serpent.step(1 / 60, { on: f < 300, ready: true, aspect, notes: new Float32Array(n).fill(-20) })
      const seen = serpent.here() ? serpent.discs().some((d) => Math.abs(d.x) - disc / 2 < side) : serpent.view().light > 0.1
      if (!seen) empty++
    }
    assert.ok(empty / 60 < 0.1, `${aspect}: nothing for ${empty} pictures, coming and going`)
  }
})

test('it swims about twice before it is the sound, and nothing jumps', () => {
  const serpent = createSerpent()
  const { n, disc } = roomFor(16 / 9)
  const music = Float32Array.from({ length: n }, (_, i) => -14 - i)
  /** @type {{ x: number, y: number }[]} */
  let last = []
  let [bends, way, settles] = [0, 0, 0]
  for (let f = 0; f < 900; f++) {
    serpent.step(1 / 60, { on: f < 780, ready: true, aspect: 16 / 9, notes: music })
    if (!serpent.here()) continue
    const all = serpent.discs().map(({ x, y }) => ({ x, y }))
    if (last.length) all.forEach((d, k) => assert.ok(f > 780 || Math.hypot(d.x - last[k].x, d.y - last[k].y) < disc, `${k} jumps at ${f}`))
    if (serpent.settled() === 0 && last.length && f < 700) {
      const up = Math.sign(all[0].y - last[0].y)
      if (way && up !== way) bends++
      way = up
    }
    if (serpent.settled() > 0 && !settles) settles = f / 60
    last = all
  }
  assert.ok(bends >= 4 && bends <= 8, `its head turns ${bends} times`)
  assert.ok(settles > 2 && settles < 6, `it settles after ${settles} s`)
})

const RATE = 48000
/** What each band is told to be once a sound has lasted. @param {(t: number) => number} sound @param {number} n @param {number} [seconds] */
function heard(sound, n, seconds = 1) {
  const bank = createBank(RATE, n)
  const s = Float32Array.from({ length: RATE * seconds }, (_, i) => sound(i / RATE))
  bank.take(s, s)
  return bank.tell()
}
const tone = (/** @type {number} */ hz) => (/** @type {number} */ t) => Math.sin(2 * Math.PI * hz * t)

test('the bands go from 45 Hz to 16 kHz, the lowest at the left, evenly apart by ear', () => {
  for (const n of [9, 19, 24]) {
    const all = middles(n)
    assert.ok(Math.abs(all[0] - 45) < 0.01 && Math.abs(all[n - 1] - 16000) < 1)
    const steps = all.slice(1).map((f, i) => f / all[i])
    assert.ok(steps.every((s) => Math.abs(s - steps[0]) < 1e-9))
  }
})

test('a tone raises the discs of its own notes, and none far away', () => {
  const { n } = roomFor(16 / 9)
  const all = middles(n)
  for (const hz of [45, 70, 100, 440, 1000, 4000, 10000, 16000]) {
    const levels = createLevels(n)
    const notes = heard(tone(hz), n)
    for (let f = 0; f < 120; f++) levels.step(notes, 1 / 60)
    const best = levels.level.indexOf(Math.max(...levels.level))
    assert.ok(Math.abs(Math.log2(all[best] / hz)) <= 0.5 * Math.log2(all[1] / all[0]) + 0.001, `${hz} Hz raises the one of ${all[best]}`)
    assert.ok(levels.level[best] > 0.85, `${hz} Hz raises it to ${levels.level[best]}`)
    all.forEach((f, i) => Math.abs(Math.log2(f / hz)) > 1 && assert.ok(levels.level[i] < 0.08, `${hz} Hz raises ${f} to ${levels.level[i]}`))
  }
})

test('each ten decibels are as much of the way up', () => {
  const n = 19
  const at = (/** @type {number} */ db) => heard((t) => 10 ** (db / 20) * tone(1000)(t), n)[middles(n).findIndex((f) => f > 900)]
  const [a, b, c] = [at(0), at(-10), at(-20)]
  assert.ok(Math.abs(a - b - 10) < 0.1 && Math.abs(b - c - 10) < 0.1, `${[a, b, c]}`)
})

/** Runs music of one strength in every band through the levels. @param {number} db @param {number} seconds @param {ReturnType<typeof createLevels>} levels */
const run = (db, seconds, levels, hz = 60) => {
  const notes = new Float32Array(levels.level.length).fill(db)
  const out = []
  for (let f = 0; f < seconds * hz; f++) {
    levels.step(notes, 1 / hz)
    out.push({ level: levels.level[3], mark: levels.mark[3] })
  }
  return out
}

test('they rise at once and fall slowly, and the mark stays a while where they were', () => {
  const levels = createLevels(19)
  run(-100, 0.5, levels)
  const up = run(-10, 4, levels)
  const full = up[up.length - 1].level
  assert.ok(full > 0.3)
  const rise = up.findIndex((v) => v.level > full * 0.9) / 60
  const down = run(-100, 3, levels)
  const fall = down.findIndex((v) => v.level < full * 0.1) / 60
  assert.ok(rise < 0.08, `it takes ${rise} s to rise`)
  assert.ok(fall > 0.25 && fall < 0.7, `and ${fall} s to fall`)
  assert.ok(down[Math.round(0.4 * 60)].mark > full * 0.95, 'the mark holds')
  const gone = down.findIndex((v) => v.mark < 0.1) / 60
  assert.ok(gone > 0.7 && gone < 3, `the mark takes ${gone} s`)
  assert.ok([...up, ...down].every((v) => v.mark >= v.level))
})

test('the same at any pace of the screen', () => {
  const ends = [30, 60, 144].map((hz) => {
    const levels = createLevels(19)
    run(-12, 1, levels, hz)
    return run(-40, 0.2, levels, hz).pop()?.level ?? 0
  })
  assert.ok(Math.max(...ends) - Math.min(...ends) < 0.02, `${ends}`)
})

/** A song: a drum, a bass, a voice and a cymbal, about as ordinary music spreads its strength. @param {number} db how loud @param {number} t */
const song = (db, t, n = 19) => Float32Array.from(middles(n), (f) => {
  const gone = (/** @type {number} */ every) => ((t % every) / every) * every
  const fades = f < 130 ? 60 * gone(0.5) : f < 3000 ? 22 * gone(0.75) : 70 * gone(0.25)
  return db - fades - Math.max(0, Math.log2(f / 700)) * 3.3
})

test('a quiet song moves as much as a loud one, and the loud one is not stuck at the top', () => {
  const moves = [-6, -16, -32].map((db) => {
    const levels = createLevels(19)
    /** @type {number[][]} */
    const all = []
    for (let f = 0; f < 60 * 20; f++) {
      levels.step(song(db, f / 60), 1 / 60)
      if (f > 60 * 14) all.push([...levels.level])
    }
    const tops = all.flat().filter((v) => v > 0.97).length / all.flat().length
    assert.ok(tops < 0.1, `${db} dB: at the top ${tops} of the time`)
    return Math.max(...all.map((a) => a[2])) - Math.min(...all.map((a) => a[2]))
  })
  assert.ok(moves.every((m) => m > 0.4), `${moves}`)
  assert.ok(Math.min(...moves) > Math.max(...moves) * 0.75, `${moves}`)
})

test('silence is silence, also after a quiet song', () => {
  const levels = createLevels(19)
  for (let f = 0; f < 60 * 20; f++) levels.step(song(-40, f / 60), 1 / 60)
  run(-95, 4, levels)
  assert.ok(Math.max(...levels.level) < 0.02)
  for (let f = 0; f < 120; f++) levels.step(null, 1 / 60)
  assert.ok(Math.max(...levels.level) < 0.001 && Math.max(...levels.mark) < 0.05)
})

test('what is seen is what is heard then, in the low notes too', () => {
  const n = 19
  for (const hz of [55, 100, 1000, 8000]) {
    const bank = createBank(RATE, n)
    const wait = createWait(n)
    const starts = 1
    for (let i = 0; i < RATE * 2; i += 512) {
      const s = Float32Array.from({ length: 512 }, (_, k) => ((i + k) / RATE >= starts ? tone(hz)((i + k) / RATE) : 0))
      bank.take(s, s)
      wait.put((i + 512) / RATE, bank.tell())
    }
    const best = middles(n).reduce((b, f, i, all) => (Math.abs(Math.log(f / hz)) < Math.abs(Math.log(all[b] / hz)) ? i : b), 0)
    let t = 0.8
    while (wait.tell(t)[best] < -9 && t < 2) t += 0.001
    assert.ok(Math.abs(t - starts) < 0.04, `${hz} Hz is seen ${((t - starts) * 1000).toFixed(0)} ms after it is heard`)
  }
  assert.ok(Math.max(...delays(n)) < 0.15)
})

test('its light never flashes, with a drum as fast as any', () => {
  const serpent = createSerpent()
  const { n } = roomFor(16 / 9)
  /** @type {number[][]} */
  const glows = []
  for (let f = 0; f < 60 * 12; f++) {
    const hit = Math.floor((f / 60) * 9) % 2 === 0 // nine times a second, all or nothing
    serpent.step(1 / 60, { on: true, ready: true, aspect: 16 / 9, notes: new Float32Array(n).fill(hit ? -3 : SILENT) })
    if (f > 60 * 5) glows.push(serpent.discs().map((d) => d.glow))
  }
  for (let k = 0; k < n; k++) {
    const own = glows.map((g) => g[k])
    for (let f = 0; f + 20 < own.length; f++) {
      const third = own.slice(f, f + 20)
      assert.ok(Math.max(...third) - Math.min(...third) < 0.12, `${k} goes from ${Math.min(...third)} to ${Math.max(...third)} in a third of a second`)
    }
  }
})

test('paused it rests: the discs lie down, stop turning, and then nothing is left to draw; and it wakes with the music', () => {
  const serpent = createSerpent()
  const { n } = roomFor(16 / 9)
  const step = (/** @type {Float32Array | null} */ notes) => serpent.step(1 / 60, { on: true, ready: true, aspect: 16 / 9, notes })
  for (let f = 0; f < 600; f++) assert.ok(step(song(-8, f / 60, n)))
  let rests = 0
  while (step(null)) assert.ok(++rests < 60 * 12, 'it ends')
  assert.ok(rests > 60 * 4, 'without hurry')
  const still = serpent.discs().map((d) => ({ ...d }))
  step(null)
  serpent.discs().forEach((d, k) => {
    assert.ok(Math.abs(d.y - serpent.floor) < 0.01, `${k} lies at ${d.y}`)
    assert.ok(d.mark >= d.y, 'no mark is on its disc')
    assert.ok(Math.abs(d.spin - still[k].spin) < 0.001 && Math.abs(d.y - still[k].y) < 0.0005, `${k} still moves`)
  })
  for (let f = 0; f < 30; f++) assert.ok(step(song(-8, f / 60, n)))
  assert.ok(Math.max(...serpent.discs().map((d) => d.level)) > 0.4)
})
