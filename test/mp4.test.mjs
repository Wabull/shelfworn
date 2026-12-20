import assert from 'node:assert/strict'
import { test } from 'node:test'
import { openMp4 } from '../src/sounds/mp4.js'

const four = (/** @type {number} */ n) => [n >>> 24, (n >>> 16) & 255, (n >>> 8) & 255, n & 255]
const letters = (/** @type {string} */ s) => [...s].map((c) => c.charCodeAt(0))
/** @param {string} type @param {number[]} body @param {number} [size] what it says it takes */
const box = (type, body, size = body.length + 8) => [...four(size), ...letters(type), ...body]
/** @param {{ count?: number, same?: number, perPacket?: number, channels?: number, runs?: number, inRun?: number, size?: number, aac?: boolean }} [how] */
function film({ count = 2, same = 10, perPacket = 4096, channels = 2, runs = 1, inRun = 2, size, aac = false } = {}) {
  const alac = box('alac', [0, 0, 0, 0, ...four(perPacket), 0, 16, 40, 10, 14, channels, 0, 255, ...four(0), ...four(0), ...four(44100)])
  const esds = box('esds', [...four(0), 3, 22, 0, 0, 0, 4, 17, 0x40, ...Array(12).fill(0), 5, 2, 0x12, 0x10])
  const entry = [...Array(8).fill(0), ...Array(8).fill(0), 0, 2, 0, 16, 0, 0, 0, 0, ...four(44100 * 65536), ...(aac ? esds : alac)]
  const stbl = box('stbl', [
    ...box('stsd', [...four(0), ...four(1), ...box(aac ? 'mp4a' : 'alac', entry)]), ...box('stts', [...four(0), ...four(1), ...four(2), ...four(4096)]),
    ...box('stsz', [...four(0), ...four(same), ...four(count)]), ...box('stsc', [...four(0), ...four(runs), ...four(1), ...four(inRun), ...four(1)]), ...box('stco', [...four(0), ...four(1), ...four(0)])
  ])
  const moov = box('moov', box('trak', box('mdia', box('minf', stbl))))
  return size ? [...four(size), ...moov.slice(4)] : moov
}
/** A file that is `total` long and says `start`, and then nothing. @param {number[]} start @param {number} [total] */
function fileOf(start, total = start.length) {
  const asked = { times: 0, bytes: 0 }
  return {
    asked, total,
    read: async (/** @type {number} */ from, size = 1 << 20) => {
      const b = new Uint8Array(Math.max(0, Math.min(size, 1 << 24, total - from)))
      b.set(start.slice(from, from + b.length))
      asked.times++
      asked.bytes += b.length
      if (asked.times > 5000 || asked.bytes > 2 ** 28) throw new Error('it goes on and on')
      return b
    }
  }
}

test('a small film says what it holds', async () => {
  const sound = await openMp4(fileOf(film()))
  assert.deepEqual([sound.rate, sound.channels, sound.samples], [44100, 2, 8192])
})

test('what a film says of its own size is not believed', async () => {
  for (const [what, file] of /** @type {[string, ReturnType<typeof fileOf>][]} */ ([
    ['more packets than bytes', fileOf(film({ count: 0xffffffff, same: 1, inRun: 0xffffffff }))],
    ['more packets than days of music have', fileOf(film({ count: (1 << 24) + 1, same: 1, inRun: 0xffffffff }), 2 ** 32)],
    ['more packets than its list has', fileOf(film({ count: 1 << 26, same: 0 }))],
    ['packets larger than any', fileOf(film({ same: 1 << 30 }), 2 ** 32)],
    ['a list as long as a film', fileOf(film({ size: 2 ** 31 }), 2 ** 32)],
    ['thousands of empty boxes', fileOf(Array.from({ length: 20000 }, () => box('free', [])).flat())],
    ['a packet with millions of samples', fileOf(film({ perPacket: 1 << 28 }))],
    ['two hundred channels', fileOf(film({ channels: 200 }))]
  ])) await assert.rejects(openMp4(file), { message: /^(unreadable|format)$/ }, what)
})

test('packets of nothing come a few at a time, and none is lost', async () => {
  const sound = await openMp4(fileOf(film({ aac: true, count: 1 << 20, same: 1, inRun: 1 << 20 }), 1 << 22))
  let all = 0
  for await (const some of (await sound.from(0)).pieces) {
    assert.ok(some.length <= 4096, `${some.length} at once`)
    all += some.length
  }
  assert.equal(all, 1 << 20)
})
