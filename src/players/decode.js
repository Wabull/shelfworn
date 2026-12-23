// Even when the needle moves backwards the codec always runs forwards. Decode
// from the format's seek point, discard its preroll, keep exactly [from, to).
import { scratchFrame } from './scratch-sample.js'
import { CHUNK } from './window.js'

/** @typedef {import('../sounds/bytes.js').Sound} Sound
 * @typedef {Float32Array<ArrayBuffer>[]} PCM */

/** Two channels out of any number: what is in the middle or behind is heard on both sides. @param {Float32Array<ArrayBuffer>[]} planes */
function toStereo(planes) {
  if (planes.length < 3) return planes
  const [left, right, ...more] = planes
  // As they come: left, right, middle, lowest, and those behind. With four there is no middle.
  const four = planes.length === 4
  const sides = more.filter((_, i) => four || (i !== 0 && (i !== 1 || planes.length === 5)))
  const middle = four ? null : more[0]
  const loud = 1 / (1 + (middle ? Math.SQRT1_2 : 0) + (sides.length ? Math.SQRT1_2 : 0))
  return [left, right].map((own, side) => own.map((v, i) => {
    const behind = sides.reduce((sum, plane, k) => sum + (k % 2 === side ? plane[i] : 0), 0)
    return (v + (middle ? middle[i] : 0) * Math.SQRT1_2 + behind * Math.SQRT1_2) * loud
  }))
}

/** @param {Sound} sound @param {number} from @param {number} to @param {() => boolean} active */
async function* planes(sound, from, to, active) {
  let { early, pieces } = await sound.from(from)
  const { config } = sound
  let left = to - from
  /** @type {PCM[]} */
  const ready = []
  /** @type {unknown} */
  let broken = null
  /** @type {() => void} */
  let wake = () => {}
  /** @param {number} n @param {(skip: number, count: number) => PCM} take */
  const give = (n, take) => {
    const skip = Math.min(early, n)
    early -= skip
    const count = Math.min(n - skip, left)
    if (count > 0) {
      ready.push(toStereo(take(skip, count)))
      left -= count
    }
  }
  const decoder = config && new AudioDecoder({
    error(error) {
      broken = error
      wake()
    },
    output(data) {
      try {
        if (data.sampleRate !== sound.rate) broken = new Error('format')
        else give(data.numberOfFrames, (skip, count) => Array.from({ length: data.numberOfChannels }, (_, planeIndex) => {
          const plane = new Float32Array(count)
          data.copyTo(plane, { planeIndex, format: 'f32-planar', frameOffset: skip, frameCount: count })
          return plane
        }))
      } finally {
        data.close()
      }
    }
  })
  try {
    if (decoder && config) {
      if (!(await AudioDecoder.isConfigSupported(config)).supported) throw new Error('format')
      decoder.configure(config)
      decoder.ondequeue = () => wake()
    }
    let time = 0
    for await (const some of pieces) {
      for (const piece of some) {
        if (!active()) return
        if (piece instanceof Uint8Array && decoder) {
          decoder.decode(new EncodedAudioChunk({ type: 'key', timestamp: time++, data: piece }))
          while (!broken && decoder.decodeQueueSize > 16) await new Promise((resolve) => { wake = () => resolve(null) })
        } else if (!(piece instanceof Uint8Array)) {
          give(piece[0].length, (skip, count) => piece.map((plane) => plane.subarray(skip, skip + count)))
        }
        if (broken) throw broken
        while (ready.length) yield /** @type {PCM} */ (ready.shift())
        if (!left) return
      }
    }
    await decoder?.flush()
    if (broken) throw broken
    yield* ready
  } finally {
    if (decoder && decoder.state !== 'closed') decoder.close()
  }
}

/** Count a stream without a declared length when we need to locate its last sample. @param {Sound} sound @param {() => boolean} active */
export async function lengthOf(sound, active) {
  if (Number.isFinite(sound.samples)) return sound.samples
  let n = 0
  for await (const block of planes(sound, 0, Infinity, active)) n += block[0].length
  sound.samples = n
  return n
}

/** Keep the forward decoder alive between blocks. Reverse reads request a single
 * block, with the exact same sample endpoints as forward playback.
 * @param {Sound} sound @param {number} from @param {number} to @param {() => boolean} active */
export async function* blocks(sound, from, to, active) {
  const size = CHUNK * sound.rate
  let next = from
  let out = [new Float32Array(Math.min(size, to - from)), new Float32Array(Math.min(size, to - from))]
  let used = 0
  for await (const part of planes(sound, from, to, active)) {
    let pos = 0
    while (pos < part[0].length) {
      const n = Math.min(out[0].length - used, part[0].length - pos)
      for (let c = 0; c < 2; c++) out[c].set((part[c] ?? part[0]).subarray(pos, pos + n), used)
      pos += n
      used += n
      if (used === out[0].length) {
        next += used
        yield out
        if (next === to || !active()) return
        out = [new Float32Array(Math.min(size, to - next)), new Float32Array(Math.min(size, to - next))]
        used = 0
      }
    }
  }
  if (used) yield out.map((p) => p.slice(0, used))
}

/** For a different-rate neighbour reached during scratching, keep the same output
 * clock. Anchor each conversion to the song start, with kernel overlap at both ends.
 * @param {Sound} sound @param {number} first @param {number} last @param {number} from @param {number} to @param {number} hz @param {() => boolean} active */
export async function convert(sound, first, last, from, to, hz, active) {
  const ratio = sound.rate / hz
  const start = Math.max(first, first + Math.floor(from * ratio) - 12)
  const end = Math.min(last, first + Math.ceil(to * ratio) + 12)
  const pcm = [new Float32Array(end - start), new Float32Array(end - start)]
  let n = 0
  for await (const block of blocks(sound, start, end, active)) {
    for (let c = 0; c < 2; c++) pcm[c].set(block[c], n)
    n += block[0].length
  }
  if (n !== end - start) throw new Error('unreadable')
  const out = [new Float32Array(to - from), new Float32Array(to - from)]
  for (let i = from; i < to; i++) scratchFrame(pcm, 0, n - 1, first - start + i * ratio, ratio, 1, out, i - from)
  return out
}
