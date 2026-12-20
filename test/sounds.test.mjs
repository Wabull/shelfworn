// What a damaged or made-up file can do to who plays it: nothing but say so.
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import { alacConfig, alacDecoder } from '../src/sounds/alac.js'
import { openSound } from '../src/sounds/open.js'

const letters = (/** @type {string} */ s) => [...s].map((c) => c.charCodeAt(0))
const two = (/** @type {number} */ n) => [n & 255, (n >> 8) & 255]
const four = (/** @type {number} */ n) => [...two(n & 0xffff), ...two(n >>> 16)]
/** A file that says it has `total` bytes and has these: what comes after is nothing, as when it was made shorter. @param {number[] | Uint8Array} bytes @param {number} [total] @param {Uint8Array} [again] what there is after them, over and over */
function fileOf(bytes, total = bytes.length, again) {
  const all = Uint8Array.from(bytes)
  let times = 0
  return {
    total,
    read: async (/** @type {number} */ from, size = 1 << 16) => {
      if (++times > 3000) throw new Error('it goes on and on')
      if (!again || from < all.length) return all.slice(from, from + size)
      return Uint8Array.from({ length: Math.min(size, total - from) }, (_, i) => again[(from + i - all.length) % again.length])
    }
  }
}
const wav = ({ rate = 44100, channels = 2, bits = 16, kind = 1 } = {}) => [...letters('RIFF'), ...four(0), ...letters('WAVE'), ...letters('fmt '), ...four(16), ...two(kind), ...two(channels), ...four(rate), ...four(0), ...two(4), ...two(bits), ...letters('data'), ...four(400), ...Array(400).fill(1)]
/** @param {import('../src/sounds/bytes.js').Sound} sound */
async function pieces(sound) {
  let n = 0
  for await (const some of (await sound.from(0)).pieces) n += some.length
  return n
}

test('a file that is made shorter while it plays comes to an end', async () => {
  const flac = readFileSync(new URL('tone.flac', import.meta.url))
  assert.ok((await pieces(await openSound(fileOf(flac.subarray(0, 20000), flac.length)))) > 0)
  const mp3 = Array.from({ length: 20 }, () => [0xff, 0xfb, 0x90, 0, ...Array(413).fill(0)]).flat()
  assert.ok((await pieces(await openSound(fileOf(mp3, 1 << 24)))) > 0)
  await assert.rejects(openSound(fileOf([...letters('OggS'), ...Array(40).fill(0)], 1 << 24)), { message: /^(empty_file|unreadable)$/ })
})

test('a rate, channels or bits that no sound has are refused, and the usual ones are not', async () => {
  for (const how of [{}, { rate: 192000, bits: 24 }, { channels: 1, bits: 8 }, { kind: 3, bits: 32 }, { kind: 3, bits: 64 }]) assert.ok((await openSound(fileOf(wav(how)))).samples > 0)
  for (const how of [{ rate: 0 }, { rate: 100 }, { rate: 2 ** 31 }, { channels: 0 }, { channels: 200 }, { bits: 0 }, { bits: 64 }, { kind: 3, bits: 1 }, { kind: 3, bits: 16 }]) await assert.rejects(openSound(fileOf(wav(how))), { message: 'format' }, JSON.stringify(how))
})

test('blocks of nothing before the sound are not gone through for ever', async () => {
  const names = Uint8Array.from([...letters('ID3'), 4, 0, 0, 0, 0, 0, 0])
  await assert.rejects(openSound(fileOf(names, 1 << 28, names)), { message: 'unreadable' })
  const chunk = Uint8Array.from([...letters('junk'), ...four(0)])
  await assert.rejects(openSound(fileOf(wav().slice(0, 12), 1 << 28, chunk)), { message: 'unreadable' })
})

test('an Ogg that stops after its first packet says so', async () => {
  const page = (/** @type {number[]} */ packet) => [...letters('OggS'), 0, 2, ...Array(8).fill(0), ...four(7), ...four(0), ...four(0), 1, packet.length, ...packet]
  for (const packet of [[1, ...letters('vorbis'), ...Array(23).fill(1)], [1, ...letters('vorbis')], letters('OpusHead')]) await assert.rejects(openSound(fileOf(page(packet))), { message: 'unreadable' })
})

test('Apple Lossless that would be read backwards is refused', () => {
  assert.throws(() => alacConfig(new Uint8Array(12)), { message: 'unreadable' })
  const cookie = { perPacket: 16, depth: 16, pb: 40, mb: 10, kb: 14, channels: 1, rate: 44100 }
  assert.throws(() => alacDecoder({ ...cookie, kb: 0 }), { message: 'unreadable' })
  // One channel, whose samples have more bits written as they are than bits.
  const bits = '000' + '0'.repeat(16) + '0' + '11' + '0'
  const packet = Uint8Array.from({ length: 200 }, (_, i) => parseInt(bits.padEnd(1600, '0').slice(i * 8, i * 8 + 8), 2))
  assert.throws(() => alacDecoder(cookie)(packet), { message: 'unreadable' })
})
