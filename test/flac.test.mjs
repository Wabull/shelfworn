import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import { findFrame, frameCutter, streamInfo } from '../src/sounds/flac.js'

const file = new Uint8Array(readFileSync(new URL('tone.flac', import.meta.url))) // 0.7 s made for this test
const info = /** @type {NonNullable<ReturnType<typeof streamInfo>>} */ (streamInfo(file))
const sound = file.slice(info.start)

/** @param {Uint8Array} bytes @param {number} piece */
function cutBy(bytes, piece) {
  const cut = frameCutter()
  const frames = []
  for (let i = 0; i < bytes.length; i += piece) frames.push(...cut(bytes.slice(i, i + piece), i + piece >= bytes.length))
  return frames.map((f) => Buffer.from(f))
}

test('reads what the file says about itself, once enough of it is there', () => {
  assert.deepEqual([info.rate, info.channels, info.samples], [44100, 2, 30870])
  assert.equal(streamInfo(file.slice(0, 30)), null)
  assert.equal(streamInfo(file.slice(0, 42))?.rate ?? null, info.start <= 46 ? 44100 : null)
  assert.throws(() => streamInfo(new Uint8Array(50)), /FLAC/)
})

test('frames are whole and lose no byte, however the file arrives', () => {
  const whole = cutBy(sound, sound.length)
  assert.equal(whole.length, Math.ceil(30870 / 1024))
  assert.deepEqual(Buffer.concat(whole), Buffer.from(sound))
  for (const piece of [1, 7, 100, 4096]) assert.deepEqual(cutBy(sound, piece), whole, `pieces of ${piece}`)
})

test('finds a frame from any point of the sound, and knows its first sample', () => {
  const whole = cutBy(sound, sound.length)
  const starts = whole.reduce((/** @type {number[]} */ all, f) => [...all, all[all.length - 1] + f.length], [0])
  for (let from = 0; from < starts[whole.length - 2]; from += 97) {
    const found = findFrame(sound.slice(from), info.block)
    const next = starts.findIndex((s) => s >= from)
    assert.deepEqual(found && { at: found.at + from, sample: found.sample }, { at: starts[next], sample: next * 1024 }, `from ${from}`)
  }
  assert.equal(findFrame(sound.slice(5, 60), info.block), null)
})

test('a tag after the sound is left out', () => {
  const tagged = new Uint8Array(sound.length + 128).fill(65)
  tagged.set(sound)
  assert.deepEqual(Buffer.concat(cutBy(tagged, 1000)), Buffer.from(sound))
})

test('a file that does not start with a frame is refused', () => {
  assert.throws(() => cutBy(sound.slice(5), 4096), /damaged/)
})
