import assert from 'node:assert/strict'
import { test } from 'node:test'
import { createQuality, LEVELS } from '../src/quality.js'

/**
 * Plays `seconds` of movement. @param {ReturnType<typeof createQuality>} q @param {number} seconds
 * @param {(level: number) => number} cost milliseconds a picture takes at a level @param {{ now: number, changes: number }} clock
 */
function play(q, seconds, cost, clock) {
  for (const end = clock.now + seconds * 1000; clock.now < end; ) {
    const ms = cost(q.level())
    clock.now += ms
    if (q.frame(ms, clock.now)) clock.changes++
  }
}
const start = () => ({ now: 0, changes: 0 })

test('a card that keeps up is left alone, whatever the screen’s own pace', () => {
  for (const pace of [1000 / 144, 1000 / 60, 1000 / 30]) {
    const [q, clock] = [createQuality(), start()]
    q.screen(pace)
    play(q, 60, () => pace, clock)
    assert.deepEqual([q.level(), clock.changes], [0, 0], `${pace}`)
  }
})

test('a screen of thirty frames a second is not taken for a slow card', () => {
  const [q, clock] = [createQuality(), start()]
  play(q, 60, () => 1000 / 30, clock)
  assert.equal(q.level(), 0)
})

test('a few slow frames among good ones change nothing', () => {
  const [q, clock] = [createQuality(), start()]
  let i = 0
  play(q, 30, () => (++i % 9 === 0 ? 90 : 16.7), clock)
  assert.equal(clock.changes, 0)
})

test('when the card gives less, it comes down until it keeps up, and goes back when the card is free', () => {
  const [q, clock] = [createQuality(), start()]
  play(q, 10, (level) => Math.max(16.7, 60 / 1.6 ** level), clock)
  assert.equal(q.level(), 3)
  assert.ok(clock.now < 12000)
  play(q, 60, () => 16.7, clock)
  assert.equal(q.level(), 0)
})

test('it does not swing back and forth at the limit', () => {
  const [q, clock] = [createQuality(), start()]
  play(q, 600, (level) => (level === 0 ? 30 : 16.7), clock)
  assert.ok(clock.changes < 16, `${clock.changes} changes in ten minutes`)
})

test('a stall is answered in three frames', () => {
  const [q, clock] = [createQuality(), start()]
  for (let i = 0; i < 3; i++) if (q.frame(700, (clock.now += 700))) clock.changes++
  assert.equal(q.level(), 2)
  for (let i = 0; i < 9; i++) q.worse((clock.now += 1000))
  assert.equal(q.level(), LEVELS.length - 1)
})
