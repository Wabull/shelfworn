import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import { findFrame, frameCutter, openFlac, soundStart, streamInfo } from '../src/sounds/flac.js'

const file = new Uint8Array(readFileSync(new URL('tone.flac', import.meta.url))) // 0.7 s made for this test
const info = /** @type {NonNullable<ReturnType<typeof streamInfo>>} */ (streamInfo(file))
const start = await soundStart({ total: file.length, read: async (from, size = file.length) => file.slice(from, from + size) })
const sound = file.slice(start)

/** @param {Uint8Array} bytes @param {number} piece */
function cutBy(bytes, piece) {
  const cut = frameCutter()
  const frames = []
  for (let i = 0; i < bytes.length; i += piece) frames.push(...(cut(bytes.slice(i, i + piece), i + piece >= bytes.length) ?? []))
  return frames.map((f) => Buffer.from(f))
}

test('reads what the file says about itself, once enough of it is there', () => {
  assert.deepEqual([info.rate, info.channels, info.samples], [44100, 2, 30870])
  assert.equal(streamInfo(file.slice(0, 30)), null)
  assert.equal(streamInfo(file.slice(0, 42))?.rate, 44100)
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

/** A file that is read by pieces, and counts what was taken of it. @param {(from: number, b: Uint8Array) => void} fill @param {number} total */
function fileOf(fill, total) {
  const asked = { times: 0, bytes: 0 }
  return {
    asked, total,
    read: async (/** @type {number} */ from, size = 1 << 20) => {
      const b = new Uint8Array(Math.max(0, Math.min(size, total - from)))
      fill(from, b)
      asked.times++
      asked.bytes += b.length
      if (asked.bytes > 200 << 20) throw new Error('it goes on and on')
      return b
    }
  }
}
/** Puts some bytes where they go in a piece. @param {Uint8Array} b @param {number} from @param {Uint8Array} what @param {number} at */
const put = (b, from, what, at) => {
  for (let i = Math.max(0, from - at); i < what.length && at + i < from + b.length; i++) b[at + i - from] = what[i]
}

test('what comes before the sound is stepped over, not read, and has to end', async () => {
  // Four covers of 15 MB, and then this same sound.
  const cover = 15 << 20
  const heads = [0, 1, 2, 3].map((i) => ({ at: 42 + i * (4 + cover), b: Uint8Array.of(6 | (i === 3 ? 128 : 0), cover >> 16, (cover >> 8) & 255, cover & 255) }))
  const begins = 42 + 4 * (4 + cover)
  const front = file.slice(0, 42)
  front[4] &= 0x7f
  const large = fileOf((from, b) => {
    put(b, from, front, 0)
    for (const { at, b: head } of heads) put(b, from, head, at)
    put(b, from, sound, begins)
  }, begins + sound.length)
  const opened = await openFlac(large)
  assert.ok(large.asked.bytes < 4 << 20, `${large.asked.bytes >> 20} MB were read`)
  const frames = []
  for await (const some of (await opened.from(0)).pieces) frames.push(.../** @type {Uint8Array[]} */ (some))
  assert.deepEqual(Buffer.concat(frames), Buffer.from(sound))

  // Blocks of nothing, one after another, for four gigabytes.
  const endless = fileOf((from, b) => put(b, from, front, 0), 2 ** 32)
  await assert.rejects(openFlac(endless), { message: 'unreadable' })
  assert.ok(endless.asked.bytes < 8 << 20)
  await assert.rejects(openFlac(fileOf((from, b) => put(b, from, front, 0), 60)), { message: /^(empty_file|unreadable)$/ }, 'cut before it ends')
})

test('a frame that never ends is not waited for', async () => {
  const damaged = fileOf((from, b) => {
    b.fill(1)
    put(b, from, file.slice(0, start + 5000), 0)
  }, 2 ** 32)
  const { pieces } = await (await openFlac(damaged)).from(0)
  let largest = 0
  try {
    for await (const some of pieces) for (const frame of /** @type {Uint8Array[]} */ (some)) largest = Math.max(largest, frame.length)
  } catch (error) {
    assert.match(String(error), /damaged/)
  }
  assert.ok(damaged.asked.bytes < 16 << 20, `${damaged.asked.bytes >> 20} MB were read`)
  assert.ok(largest < 8 << 20)
})
