import assert from 'node:assert/strict'
import { test } from 'node:test'
import { createWaking } from '../src/waking.js'

/** Moves for some pictures at sixty a second. @param {ReturnType<typeof createWaking>} w @param {{ now: number }} clock @param {number} n @param {(step: number, i: number) => boolean} soon */
const move = (w, clock, n, soon) => Array.from({ length: n }, (_, i) => {
  const step = w.next((clock.now += 1000 / 60))
  w.done(step, soon(step, i))
  return step
})

test('a movement after a rest starts light, and is whole once the card answers soon', () => {
  const [w, clock] = [createWaking(), { now: 0 }]
  const asleep = (/** @type {number} */ _, /** @type {number} */ i) => i >= 24
  for (let round = 0; round < 3; round++) {
    const steps = move(w, clock, 60, asleep)
    assert.ok(steps.slice(0, 24).every((s) => s === 3))
    assert.ok(steps.slice(31).every((s) => s === 0), steps.join(' '))
    assert.deepEqual([...steps].sort((a, b) => b - a), steps, 'and never goes back')
    clock.now += 5000
  }
})

test('a card that is awake is whole after six pictures', () => {
  const [w, clock] = [createWaking(), { now: 0 }]
  assert.equal(move(w, clock, 60, () => true).filter(Boolean).length, 6)
  clock.now += 300
  assert.ok(move(w, clock, 10, () => false).every((s) => s === 0), 'a short pause is not a rest')
})

test('a card that is never soon gets whole pictures all the same', () => {
  const steps = move(createWaking(), { now: 0 }, 200, () => false)
  assert.equal(steps.at(-1), 0)
})
