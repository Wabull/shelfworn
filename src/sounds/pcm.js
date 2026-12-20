// WAV and AIFF: the sound as it is, in numbers of one size or another.
import { text, view, whole } from './bytes.js'

const PIECE = 1 << 19
const CHUNKS = 1000 // gone through to find the sound

/** @param {import('./bytes.js').Bytes} file @returns {Promise<import('./bytes.js').Sound>} */
export async function openPcm(file) {
  const aiff = text(await whole(file, 0, 4), 0, 4) === 'FORM'
  /** @type {{ rate: number, channels: number, bits: number, float: boolean, big: boolean } | null} */
  let how = null
  /** @type {{ from: number, size: number } | null} */
  let data = null
  for (let at = 12, chunks = 0; at + 8 <= file.total && !(how && data); chunks++) {
    if (chunks === CHUNKS) throw new Error('unreadable')
    const head = await whole(file, at, 64)
    const v = view(head)
    const id = text(head, 0, 4)
    const size = v.getUint32(4, !aiff)
    if (id === 'fmt ') {
      const kind = v.getUint16(8, true) === 0xfffe ? v.getUint16(32, true) : v.getUint16(8, true)
      if (kind !== 1 && kind !== 3) throw new Error('format')
      how = { rate: v.getUint32(12, true), channels: v.getUint16(10, true), bits: v.getUint16(22, true), float: kind === 3, big: false }
    } else if (id === 'COMM') {
      const kind = size >= 22 ? text(head, 26, 30) : 'NONE'
      if (!/^(NONE|twos|sowt|in24|in32|fl32|FL32|fl64|FL64)$/.test(kind)) throw new Error('format')
      how = { rate: Math.round((v.getUint32(18) / 2 ** 31) * 2 ** ((v.getUint16(16) & 0x7fff) - 16383)), channels: v.getUint16(8), bits: v.getUint16(14), float: /^fl/i.test(kind), big: kind !== 'sowt' }
    } else if (id === 'data') data = { from: at + 8, size }
    else if (id === 'SSND') data = { from: at + 16 + v.getUint32(8), size: size - 8 }
    at += 8 + size + (size & 1)
  }
  if (!how || !data) throw new Error('empty_file')
  const { rate, channels, bits, float, big } = how
  if (!channels || (float ? bits !== 32 && bits !== 64 : bits < 1 || bits > 32)) throw new Error('format')
  const wide = Math.ceil(bits / 8)
  const step = wide * channels
  // A size of nothing, or beyond the end, is one that was never filled in, or that did not fit.
  const { from } = data
  const samples = Math.floor((data.size > 0 && from + data.size <= file.total ? data.size : file.total - from) / step)

  /** @type {(v: DataView, at: number) => number} */
  const sampleAt = float ? (wide === 8 ? (v, at) => v.getFloat64(at, !big) : (v, at) => v.getFloat32(at, !big))
    : wide === 1 ? (v, at) => (aiff ? v.getInt8(at) : v.getUint8(at) - 128) / 128
      : wide === 2 ? (v, at) => v.getInt16(at, !big) / 32768
        : wide === 3 ? (v, at) => ((big ? (v.getInt16(at) << 8) | v.getUint8(at + 2) : (v.getInt16(at + 1, true) << 8) | v.getUint8(at))) / 8388608
          : (v, at) => v.getInt32(at, !big) / 2147483648

  async function* pieces(/** @type {number} */ sample) {
    const most = Math.floor(PIECE / step)
    while (sample < samples) {
      const bytes = await whole(file, from + sample * step, Math.min(most, samples - sample) * step)
      const count = Math.floor(bytes.length / step)
      if (!count) return
      const v = view(bytes)
      yield [Array.from({ length: channels }, (_, c) => Float32Array.from({ length: count }, (_, i) => sampleAt(v, i * step + c * wide)))]
      sample += count
    }
  }
  return { rate, channels, samples, config: null, from: async (sample) => ({ early: 0, pieces: pieces(sample) }) }
}
