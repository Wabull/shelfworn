import assert from 'node:assert/strict'
import { test } from 'node:test'
import { createQuality, finest, fineness, isModest, LEVELS, needs, LIGHT } from '../src/quality.js'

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

const [laptop, tv] = [needs(1536, 864, 1.25), needs(3840, 2160, 1)]
test('it never asks for more of the card than there is', () => {
  for (let free = 0; free < 2500; free += 25) {
    const level = finest(tv, laptop[0], free)
    if (tv[level] > laptop[0]) assert.ok(level === LEVELS.length - 1 || tv[level] < free, `${free}: ${level}`)
  }
  assert.equal(finest(tv, laptop[0], 3000), 1, 'the first two levels are the same there')
  assert.equal(finest(tv, laptop[0], 200), LEVELS.length - 1)
  // Already there, another program takes what was left: it gives some back, and does not take it again at once.
  const down = finest(tv, tv[0], 300)
  assert.ok(down > 0)
  assert.equal(finest(tv, tv[down], 300 + tv[0] - tv[down]), down)
})

test('when nobody can tell how much is free, a window as always is at its best, and a larger one takes no more than it', () => {
  assert.equal(finest(laptop, 0, null), 0)
  assert.ok(tv[finest(tv, laptop[0], null)] <= laptop[0])
  assert.equal(finest(tv.map((mb) => mb * 4), laptop[0], null), 4, 'one that would is drawn coarse')
})

test('what the memory took away comes back with it, and what was too slow does not', () => {
  const q = createQuality()
  assert.ok(q.limit(3))
  assert.equal(q.level(), 3)
  for (let i = 0; i < 2000; i++) q.frame(16.7, i * 16.7)
  assert.equal(q.level(), 3, 'good frames do not make room')
  assert.ok(q.limit(0))
  assert.equal(q.level(), 0)
  q.worse(0)
  assert.ok(!q.limit(0))
  assert.equal(q.level(), 1)
})

test('a larger screen than 1080p is drawn with the pixels of one, and no more', () => {
  for (const [w, h] of [[2560, 1440], [3840, 2160], [5120, 2880]]) {
    for (const { sharp } of LEVELS) assert.ok(w * h * fineness((w * h) / 1e6, sharp) ** 2 <= 1920 * 1080 * 1.01)
  }
  assert.equal(fineness((1920 * 1080) / 1e6, 1.25), 1.25)
})

test('a telephone starts low, goes up with good pictures and down with slow ones', () => {
  const q = createQuality(LIGHT.length, 2)
  assert.equal(q.level(), 2)
  for (let i = 0; i < 1200; i++) q.frame(16.7, i * 16.7)
  assert.ok(q.level() < 2)
  const slow = createQuality(LIGHT.length, 2)
  for (let i = 0; i < 60; i++) slow.frame(slow.level() === 2 ? 40 : 18, i * 40)
  assert.equal(slow.level(), LIGHT.length - 1)
})

test('a laptop with no card of its own is told from one that has it', () => {
  const name = (/** @type {string} */ who, /** @type {string} */ what) => `ANGLE (${who}, ${what} (0x00001234) Direct3D11 vs_5_0 ps_5_0, D3D11)`
  for (const [who, what] of [
    ['Intel', 'Intel(R) UHD Graphics'], ['Intel', 'Intel(R) HD Graphics 520'], ['Intel', 'Intel(R) Iris(R) Xe Graphics'], ['Intel', 'Intel(R) Arc(TM) Graphics'], ['Intel', 'Intel(R) Arc(TM) 140V GPU (16GB)'],
    ['AMD', 'AMD Radeon(TM) Graphics'], ['AMD', 'AMD Radeon(TM) Vega 8 Graphics'], ['AMD', 'AMD Radeon(TM) RX Vega 10 Graphics'], ['AMD', 'AMD Radeon 780M Graphics'], ['AMD', 'AMD Radeon(TM) 890M'],
    ['Qualcomm', 'Qualcomm(R) Adreno(TM) X1-85 GPU'], ['Microsoft', 'Microsoft Basic Render Driver'], ['Google', 'Vulkan 1.3.0 (SwiftShader Device (Subzero))']
  ]) assert.ok(isModest(name(who, what)), what)
  for (const [who, what] of [
    ['NVIDIA', 'NVIDIA GeForce RTX 3060 Laptop GPU'], ['NVIDIA', 'NVIDIA GeForce GTX 1650'], ['NVIDIA', 'NVIDIA T500'], ['AMD', 'AMD Radeon RX 6600M'], ['AMD', 'AMD Radeon RX 7700S'], ['AMD', 'AMD Radeon Pro 5500M'], ['Intel', 'Intel(R) Arc(TM) A370M Graphics'], ['Intel', 'Intel(R) Arc(TM) B580 Graphics']
  ]) assert.ok(!isModest(name(who, what)), what)
})

test('when coarser is no faster it does not go finer than it was', () => {
  // The light drawing starts low. Something that is not the drawing takes most of each picture.
  const [q, clock] = [createQuality(4, 1), start()]
  play(q, 120, (level) => [60, 45, 43, 42][level], clock)
  assert.equal(q.level(), 1)
})
