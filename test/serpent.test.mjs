import assert from 'node:assert/strict'
import { test } from 'node:test'
import { createDance, createGesture, MOST, serpent } from '../src/serpent.js'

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

/** A drum of so many beats a minute, as the ear tells it. */
const drum = (/** @type {number} */ bpm, /** @type {number} */ strength) => (/** @type {number} */ t) => ({ bass: 0.1 + strength * Math.exp(-((t * bpm) / 60 % 1) * 9), energy: strength })

test('the beats of the music are the beats it dances to, and a calm track moves it less', () => {
  const dance = createDance()
  const heard = drum(120, 0.7)
  let beats = 0
  let up = false
  for (let f = 0; f < 600; f++) {
    dance.step(heard(f / 60), 1 / 60)
    const { beat } = dance.of(0, MOST).now
    if (beat > 0.6 && !up && f > 120) beats++
    up = beat > 0.45
  }
  assert.ok(Math.abs(beats - 16) <= 1, `${beats} beats in eight seconds at 120`)
  const calm = createDance()
  for (let f = 0; f < 600; f++) calm.step({ bass: 0.12, energy: 0.08 }, 1 / 60)
  assert.ok(calm.of(0, MOST).now.beat < 0.05 && calm.of(0, MOST).now.energy < dance.of(0, MOST).now.energy / 4)
})

test('it fits in the picture, moves without jumps, and is the same snake from any collection', () => {
  const half = Math.tan((serpent.fov * Math.PI) / 360)
  for (const n of [1, 2, 20, 55, MOST]) {
    const dance = createDance()
    /** @type {import('three').Vector3[]} */
    let last = []
    for (let f = 0; f < 900; f++) {
      dance.step(drum(128, 0.9)(f / 60), 1 / 60)
      const all = Array.from({ length: n }, (_, k) => serpent.place(k, { chance: [0.5, 0.5, 0.5], slot: k, side: 0, dance: dance.of(k, n) }))
      for (const [k, { position: p }] of all.entries()) {
        assert.ok(p.z < -20, `${k} of ${n} comes too close: ${p.z}`)
        assert.ok(Math.abs(p.x / -p.z / half) < 16 / 9 && Math.abs(p.y / -p.z / half) < 1, `${k} of ${n} leaves the picture: ${p.toArray()}`)
        if (last[k] && f > 2) assert.ok(p.distanceTo(last[k]) < 9, `${k} of ${n} jumps ${p.distanceTo(last[k])}`)
      }
      last = all.map((a) => a.position)
    }
  }
})
