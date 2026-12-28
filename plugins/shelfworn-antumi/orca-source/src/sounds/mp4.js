// AAC or Apple Lossless inside an MP4 (.m4a): its tables say where each packet is.
import { alacConfig, alacDecoder } from './alac.js'
import { text, view, whole } from './bytes.js'

const PIECE = 1 << 20
// A file can say any size of itself. These are far more than any music has.
const TABLES = 128 << 20 // bytes of the whole `moov`, with its cover
const PACKET = 16 << 20 // bytes of a packet
const SAMPLES = 1 << 16 // in a packet
const PACKETS = 1 << 24 // in a file: more than four days of music
const TOGETHER = 4096 // packets handed over at once
const BOXES = 8192 // one beside another
const HOPS = 64 // boxes before the `moov`
/** @typedef {{ type: string, from: number, to: number }} Box */
/** The boxes between two places. @param {Uint8Array} b @param {number} from @param {number} to @returns {Box[]} */
function boxes(b, from, to) {
  const v = view(b)
  const out = []
  for (let p = from; p + 8 <= to && out.length < BOXES; ) {
    const long = v.getUint32(p) === 1
    if (long && p + 16 > to) break
    const size = long ? Number(v.getBigUint64(p + 8)) : v.getUint32(p) || to - p
    if (size < (long ? 16 : 8) || p + size > to) break
    out.push({ type: text(b, p + 4, p + 8), from: p + (long ? 16 : 8), to: p + size })
    p += size
  }
  return out
}
/** @param {Uint8Array} b @param {Box | undefined} box @param {string} path */
const inside = (b, box, path) => path.split('/').reduce((/** @type {Box | undefined} */ at, type) => at && boxes(b, at.from, at.to).find((x) => x.type === type), box)

const RATES = [96000, 88200, 64000, 48000, 44100, 32000, 24000, 22050, 16000, 12000, 11025, 8000, 7350]
/** The decoder's own description, and what it says. @param {Uint8Array<ArrayBuffer>} b an `esds` */
function aacConfig(b) {
  let p = 4
  const tag = () => {
    const id = b[p++]
    let size = 0
    for (let more = 128; more; ) {
      more = b[p] & 128
      size = size * 128 + (b[p++] & 127)
    }
    return { id, size }
  }
  tag()
  const flags = b[p + 2]
  p += 3 + (flags & 128 ? 2 : 0) + (flags & 64 ? 1 + b[p + 3] : 0) + (flags & 32 ? 2 : 0)
  tag()
  if (b[p] !== 0x40 && b[p] !== 0x67) throw new Error('format') // an MP3 in there, or who knows
  p += 13
  const { size } = tag()
  const description = b.slice(p, p + size)
  let at = 0
  const bits = (/** @type {number} */ n) => {
    let out = 0
    for (; n; n--, at++) out = out * 2 + ((description[at >> 3] >> (7 - (at & 7))) & 1)
    return out
  }
  const rateOf = () => {
    const i = bits(4)
    return i === 15 ? bits(24) : RATES[i]
  }
  const object = bits(5)
  const rate = rateOf()
  const channels = bits(4)
  // With its upper half made up again (HE), it comes out at twice the rate.
  const out = object === 5 || object === 29 ? rateOf() : rate
  return { description, object, rate: out, times: out / rate, channels: object === 29 ? 2 : channels === 7 ? 8 : channels }
}

/** Reads the whole `moov`. @param {import('./bytes.js').Bytes} file */
async function movie(file) {
  for (let at = 0, n = 0; at + 8 <= file.total && n < HOPS; n++) {
    const head = await whole(file, at, 16)
    const size = view(head).getUint32(0) === 1 ? Number(view(head).getBigUint64(8)) : view(head).getUint32(0) || file.total - at
    if (size < 8) break
    if (text(head, 4, 8) === 'moov') {
      if (size > TABLES) break
      return whole(file, at, size)
    }
    at += size
  }
  throw new Error('unreadable')
}

/** @param {import('./bytes.js').Bytes} file @returns {Promise<import('./bytes.js').Sound>} */
export async function openMp4(file) {
  const b = await movie(file)
  const v = view(b)
  const [moov] = boxes(b, 0, b.length)
  if (!moov) throw new Error('unreadable') // cut short
  for (const trak of boxes(b, moov.from, moov.to).filter((x) => x.type === 'trak')) {
    const stbl = inside(b, trak, 'mdia/minf/stbl')
    const table = (/** @type {string} */ type) => inside(b, stbl, type)
    const stsd = table('stsd')
    const kind = stsd ? text(b, stsd.from + 12, stsd.from + 16) : ''
    if (!stsd || (kind !== 'mp4a' && kind !== 'alac')) continue
    const entry = stsd.from + 8
    // QuickTime's version 1 has more fields before its boxes, and the description deeper.
    const more = v.getUint16(entry + 16) === 1 ? 16 : 0
    const own = boxes(b, entry + 36 + more, entry + v.getUint32(entry))
    const describes = kind === 'alac' ? 'alac' : 'esds'
    const said = own.find((x) => x.type === describes) ?? inside(b, own.find((x) => x.type === 'wave'), describes)
    const [stsz, stsc, stco, co64, stts] = ['stsz', 'stsc', 'stco', 'co64', 'stts'].map(table)
    const chunks = stco ?? co64
    if (!said || !stsz || !stsc || !chunks || !stts) throw new Error('unreadable')
    const cookie = kind === 'alac' ? alacConfig(b.subarray(said.from, said.to)) : null
    if (cookie && !(cookie.perPacket > 0 && cookie.perPacket <= SAMPLES && cookie.channels > 0 && cookie.channels <= 8)) throw new Error('unreadable')
    const decode = cookie && alacDecoder(cookie)
    const { description, object, rate, times, channels } = cookie ? { ...cookie, description: undefined, object: 0, times: 1 } : aacConfig(b.slice(said.from, said.to))

    const count = v.getUint32(stsz.from + 8)
    const same = v.getUint32(stsz.from + 4)
    // Each packet has its size in the list, or they all have one and fit in the file.
    if (count > PACKETS || count > (same ? file.total / same : (stsz.to - stsz.from - 12) / 4)) throw new Error('unreadable')
    const sizeOf = (/** @type {number} */ i) => same || v.getUint32(stsz.from + 12 + i * 4)
    /** Where each packet is, and one more: where the last one ends. */
    const places = new Float64Array(count)
    const runs = v.getUint32(stsc.from + 4)
    const chunkCount = v.getUint32(chunks.from + 4)
    if (runs > (stsc.to - stsc.from - 8) / 12 || chunkCount > (chunks.to - chunks.from - 8) / (stco ? 4 : 8) || v.getUint32(stts.from + 4) > (stts.to - stts.from - 8) / 8) throw new Error('unreadable')
    for (let chunk = 1, run = 0, i = 0; chunk <= chunkCount && i < count; chunk++) {
      if (run + 1 < runs && v.getUint32(stsc.from + 8 + (run + 1) * 12) === chunk) run++
      let at = stco ? v.getUint32(stco.from + 8 + (chunk - 1) * 4) : Number(v.getBigUint64(chunks.from + 8 + (chunk - 1) * 8))
      for (let k = v.getUint32(stsc.from + 12 + run * 12); k > 0 && i < count; k--, i++) {
        places[i] = at
        if (sizeOf(i) > PACKET) throw new Error('unreadable')
        at += sizeOf(i)
      }
    }
    let all = 0
    for (let i = 0; i < v.getUint32(stts.from + 4); i++) all += v.getUint32(stts.from + 8 + i * 8) * v.getUint32(stts.from + 12 + i * 8)
    const long = v.getUint32(stts.from + 12) * times // samples in a packet
    if (!runs || !long) throw new Error('unreadable')

    // What the encoder added before and after: iTunes writes it in a note, the others in the list of edits.
    let [before, samples] = [0, all * times]
    const elst = inside(b, trak, 'edts/elst')
    if (elst && v.getUint32(elst.from + 4) === 1) {
      before = Math.max(0, b[elst.from] === 1 ? Number(v.getBigInt64(elst.from + 16)) : v.getInt32(elst.from + 12)) * times
      samples -= before
      // How long it lasts, in the film's own measure: near enough, and what is after it is silence.
      const mvhd = boxes(b, moov.from, moov.to).find((x) => x.type === 'mvhd')
      const lasts = b[elst.from] === 1 ? Number(v.getBigUint64(elst.from + 8)) : v.getUint32(elst.from + 8)
      if (mvhd && lasts) samples = Math.min(samples, Math.round((lasts * rate) / v.getUint32(mvhd.from + (b[mvhd.from] === 1 ? 20 : 12))))
    }
    const note = new TextDecoder('latin1').decode(b)
    const added = /iTunSMPB.{0,32}? [0-9A-F]{8} ([0-9A-F]{8}) ([0-9A-F]{8}) ([0-9A-F]{16})/s.exec(note)
    if (added && parseInt(added[3], 16)) [before, samples] = [parseInt(added[1], 16), parseInt(added[3], 16)]

    const packets = async function* (/** @type {number} */ i) {
      while (i < count) {
        // As many as lie together, at once.
        let end = i + 1
        while (end < count && end - i < TOGETHER && places[end] === places[end - 1] + sizeOf(end - 1) && places[end] + sizeOf(end) - places[i] <= PIECE) end++
        const from = places[i]
        const bytes = await whole(file, from, places[end - 1] + sizeOf(end - 1) - from)
        const some = []
        for (; i < end; i++) some.push(bytes.slice(places[i] - from, places[i] - from + sizeOf(i)))
        const full = some.filter((packet) => packet.length)
        // Sound worked out here is large: a few packets at a time.
        if (decode) for (let k = 0; k < full.length; k += 8) yield full.slice(k, k + 8).map(decode)
        else yield full
      }
    }
    return {
      rate, channels, samples,
      config: decode ? null : { codec: `mp4a.40.${object}`, sampleRate: rate, numberOfChannels: channels, description },
      async from(sample) {
        const first = Math.max(0, Math.floor((sample + before) / long) - (decode ? 0 : 2))
        return { early: sample + before - first * long, pieces: packets(first) }
      }
    }
  }
  throw new Error('format')
}
