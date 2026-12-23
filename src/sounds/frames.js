// MP3 and bare AAC: a file that is just one frame after another. Each says how long it is; nothing
// says where a given one lies, so they are counted from the first.
import { join, text, view, whole } from './bytes.js'

/** @typedef {{ size: number, samples: number, rate: number, channels: number, more: number }} Frame `more`: what else two of the same file share */

const RATES = [0, 32, 40, 48, 56, 64, 80, 96, 112, 128, 160, 192, 224, 256, 320]
const SLOW_RATES = [0, 8, 16, 24, 32, 40, 48, 56, 64, 80, 96, 112, 128, 144, 160]
/** The header of an MP3 frame. @param {Uint8Array} b @param {number} i @returns {Frame | null} */
export function mp3Frame(b, i) {
  if (b[i] !== 0xff || (b[i + 1] & 0xe6) !== 0xe2 || (b[i + 2] & 12) === 12) return null
  const version = (b[i + 1] >> 3) & 3
  const bitrate = (version === 3 ? RATES : SLOW_RATES)[b[i + 2] >> 4]
  if (version === 1 || !bitrate) return null
  const rate = [44100, 48000, 32000][(b[i + 2] >> 2) & 3] >> (version === 3 ? 0 : version === 2 ? 1 : 2)
  const samples = version === 3 ? 1152 : 576
  return { size: Math.floor((samples * 125 * bitrate) / rate) + ((b[i + 2] >> 1) & 1), samples, rate, channels: b[i + 3] >> 6 === 3 ? 1 : 2, more: version }
}
const AAC_RATES = [96000, 88200, 64000, 48000, 44100, 32000, 24000, 22050, 16000, 12000, 11025, 8000, 7350]
/** The header of an AAC one. @param {Uint8Array} b @param {number} i @returns {Frame | null} */
export function aacFrame(b, i) {
  if (b[i] !== 0xff || (b[i + 1] & 0xf6) !== 0xf0) return null
  const rate = AAC_RATES[(b[i + 2] >> 2) & 15]
  const size = ((b[i + 3] & 3) << 11) | (b[i + 4] << 3) | (b[i + 5] >> 5)
  if (!rate || size < 8) return null
  return { size, samples: 1024 * ((b[i + 6] & 3) + 1), rate, channels: ((b[i + 2] & 1) << 2) | (b[i + 3] >> 6), more: b[i + 2] >> 6 }
}

const HEADER = 8
/** Cuts a file into frames, over whatever else is between them. @param {typeof mp3Frame} header @param {Frame} like @param {number} offset @param {(at: number) => void} found */
function cutter(header, like, offset, found) {
  let held = new Uint8Array(0)
  const ours = (/** @type {Uint8Array} */ b, /** @type {number} */ i) => {
    const h = header(b, i)
    return h && h.rate === like.rate && h.more === like.more ? h : null
  }
  /** @param {Uint8Array<ArrayBuffer>} bytes @param {boolean} last */
  return (bytes, last) => {
    const all = held.length ? join(held, bytes) : bytes
    /** @type {Uint8Array<ArrayBuffer>[]} */
    const frames = []
    let i = 0
    while (i + HEADER <= all.length) {
      const h = ours(all, i)
      if (!h) {
        i++
        continue
      }
      const end = i + h.size
      if (end > all.length || (!last && end + HEADER > all.length)) break
      // A look-alike is not followed by another; the last one is followed by the end, or by a tag.
      if (end + HEADER <= all.length && !ours(all, end) && !/^(TAG|APE|LYR|ID3)/.test(text(all, end, end + 3)) && (frames.length === 0 || all[end] === 0xff)) {
        i++
        continue
      }
      found(offset + i)
      frames.push(all.slice(i, end))
      i = end
    }
    held = all.slice(i)
    offset += i
    return frames
  }
}

/** The first frame: one followed by another like it. @param {Uint8Array} b @param {typeof mp3Frame} header */
function firstFrame(b, header) {
  for (let i = 0; i + HEADER < b.length; i++) {
    const h = header(b, i)
    const next = h && (i + h.size + HEADER > b.length ? h : header(b, i + h.size))
    if (h && next?.rate === h.rate && next.more === h.more) return { at: i, ...h }
  }
  return null
}

/** What LAME and those after it write in a frame of their own before the sound. @param {Uint8Array} b that frame @param {Frame} frame */
export function mp3Notes(b, { channels, samples, more }) {
  const at = 4 + (more === 3 ? (channels === 1 ? 17 : 32) : channels === 1 ? 9 : 17)
  if (!/^(Xing|Info)$/.test(text(b, at, at + 4))) return null
  const flags = b[at + 7]
  const frames = flags & 1 ? view(b).getUint32(at + 8) : 0
  const own = at + 8 + (flags & 1 ? 4 : 0) + (flags & 2 ? 4 : 0) + (flags & 4 ? 100 : 0) + (flags & 8 ? 4 : 0)
  if (!/^(LAME|Lav[cf])/.test(text(b, own, own + 4))) return { before: 0, samples: frames ? frames * samples : Infinity }
  const gaps = (b[own + 21] << 16) | (b[own + 22] << 8) | b[own + 23]
  const before = (gaps >> 12) + 529 // the decoder's own delay is never counted there
  return { before, samples: frames ? frames * samples - (gaps >> 12) - (gaps & 4095) : Infinity }
}

/** @param {import('./bytes.js').Bytes} file @param {number} start @param {'mp3' | 'aac'} kind @returns {Promise<import('./bytes.js').Sound>} */
export async function openFrames(file, start, kind) {
  const header = kind === 'mp3' ? mp3Frame : aacFrame
  const head = await whole(file, start, 1 << 16)
  const first = firstFrame(head, header)
  if (!first) throw new Error(head.length ? 'format' : 'empty_file')
  const notes = kind === 'mp3' ? mp3Notes(head.subarray(first.at, first.at + first.size), first) : null
  const sound = start + first.at + (notes ? first.size : 0)
  const before = notes?.before ?? 0
  let samples = notes?.samples ?? Infinity
  // The bit reservoir and synthesis filter both need priming. Index real byte
  // offsets as we read, since a VBR seek by average frame size loses samples.
  const back = kind === 'mp3' ? 24 : 2
  let stride = 128
  const offsets = [sound]
  async function* frames(/** @type {number} */ skip) {
    const point = Math.min(offsets.length - 1, Math.floor(skip / stride))
    let index = point * stride
    skip -= index
    const cut = cutter(header, first ?? /** @type {never} */ (null), offsets[point], (at) => {
      if (index % stride === 0) {
        // For very long recordings halve the resolution instead of growing the index.
        if (index === 8192 * stride) {
          for (let i = 0; i < 4096; i++) offsets[i] = offsets[2 * i]
          offsets.length = 4096
          stride *= 2
        }
        offsets[index / stride] = at
      }
      index++
    })
    for (let from = offsets[point]; from < file.total; ) {
      const bytes = await file.read(from)
      from += bytes.length
      const some = cut(bytes, !bytes.length || from >= file.total)
      if (skip < some.length) yield some.slice(skip)
      skip = Math.max(0, skip - some.length)
      if (!bytes.length) return // it is shorter than it was
    }
  }
  // Untagged streams have no end mark. Count packets once without decoding PCM.
  if (!Number.isFinite(samples)) {
    samples = -before
    for await (const some of frames(0)) for (const packet of some) samples += header(packet, 0)?.samples ?? 0
  }
  return {
    rate: first.rate, channels: first.channels, samples,
    config: { codec: kind === 'mp3' ? 'mp3' : `mp4a.40.${first.more + 1}`, sampleRate: first.rate, numberOfChannels: first.channels },
    async from(sample) {
      const skip = Math.max(0, Math.floor((sample + before) / first.samples) - back)
      return { early: sample + before - skip * first.samples, pieces: frames(skip) }
    }
  }
}
