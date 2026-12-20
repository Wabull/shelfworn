// Vorbis and Opus in Ogg: pages that say which sample they reach, and packets that can go over from
// one page to the next.
import { join, text, view, whole } from './bytes.js'

const LOOK = 1 << 17 // a page takes 64 KB at most
// A file can say any size of itself.
const PAGE = 1 << 16 // bytes: a page is always smaller
const PACKET = 32 << 20 // the names, with a cover among them
const OPUS_BEFORE = 3840 // the samples Opus needs to find its feet

/** @typedef {{ at: number, end: number, reaches: number, serial: number, goesOn: boolean, parts: { from: number, to: number, ends: boolean }[] }} Page `reaches`: the sample its last whole packet ends at, or -1 */
/** The page at a place, when all of it is there. @param {Uint8Array} b @param {number} at @returns {Page | null} */
function pageAt(b, at) {
  if (at + 27 > b.length || text(b, at, at + 4) !== 'OggS' || b[at + 4] !== 0) return null
  const v = view(b)
  const count = b[at + 26]
  const parts = []
  let p = at + 27 + count
  let from = p
  if (p > b.length) return null
  for (let i = 0; i < count; i++) {
    const n = b[at + 27 + i]
    p += n
    if (n === 255 && i < count - 1) continue
    parts.push({ from, to: p, ends: n < 255 })
    from = p
  }
  return p > b.length ? null : { at, end: p, reaches: Number(v.getBigInt64(at + 6, true)), serial: v.getUint32(at + 14, true), goesOn: (b[at + 5] & 1) === 1, parts }
}

/** @param {import('./bytes.js').Bytes} file @returns {Promise<import('./bytes.js').Sound>} */
export async function openOgg(file) {
  /** The pages from a place on, with the bytes each is in. @param {number} from @param {number} [serial] @returns {AsyncGenerator<{ page: Page, bytes: Uint8Array<ArrayBuffer>, next: number }[]>} */
  async function* pages(from, serial) {
    let held = new Uint8Array(0)
    while (from < file.total) {
      const more = await file.read(from)
      if (!more.length) return // it is shorter than it was
      const bytes = held.length ? join(held, more) : more
      const base = from - held.length
      from += more.length
      const some = []
      let at = 0
      for (let page; (page = pageAt(bytes, at)); at = page.end) if (serial === undefined || page.serial === serial) some.push({ page, bytes, next: base + page.end })
      held = bytes.slice(at)
      yield some
      if (held.length > PAGE) return // what is there is no page, nor will be
    }
  }
  /** Puts packets together from the pages. `held`: the start of one, from the page before. */
  const packer = (/** @type {Uint8Array<ArrayBuffer>} */ held) => (/** @type {Page} */ page, /** @type {Uint8Array<ArrayBuffer>} */ bytes) => {
    /** @type {Uint8Array<ArrayBuffer>[]} */
    const out = []
    page.parts.forEach(({ from, to, ends }, i) => {
      const part = bytes.slice(from, to)
      const packet = i === 0 && page.goesOn ? join(held, part) : part
      if (ends) out.push(packet)
      held = ends ? new Uint8Array(0) : packet
      if (held.length > PACKET) throw new Error('unreadable')
    })
    return out
  }

  // The first packets say what comes after; the sound starts in a page of its own.
  /** @type {Uint8Array<ArrayBuffer>[]} */
  const heads = []
  let [start, serial, wanted] = [0, 0, 1]
  const pack = packer(new Uint8Array(0))
  for await (const some of pages(0)) {
    for (const { page, bytes, next } of some) {
      if (heads.length >= wanted) break
      if (!heads.length) serial = page.serial
      else if (page.serial !== serial) continue
      heads.push(...pack(page, bytes))
      if (heads.length) wanted = text(heads[0], 0, 8) === 'OpusHead' ? 2 : 3
      start = next
    }
    if (heads.length >= wanted) break
  }
  if (!heads.length) throw new Error('empty_file')
  const [id] = heads
  const opus = text(id, 0, 8) === 'OpusHead'
  if (!opus && text(id, 1, 7) !== 'vorbis') throw new Error('format')
  if (heads.length < wanted || id.length < (opus ? 19 : 30)) throw new Error('unreadable')
  const rate = opus ? 48000 : view(id).getUint32(12, true)
  const channels = opus ? id[9] : id[11]
  const before = opus ? view(id).getUint16(10, true) : 0
  const lace = (/** @type {number} */ n) => [...Array(Math.floor(n / 255)).fill(255), n % 255]
  const description = opus ? (channels > 2 ? id : undefined) : join(new Uint8Array([2, ...lace(heads[0].length), ...lace(heads[1].length)]), heads.reduce(join))

  /** The last page of these bytes that reaches a sample. @param {Uint8Array} b */
  const lastIn = (b) => {
    for (let at = b.length - 27; at >= 0; at--) {
      const page = b[at] === 0x4f ? pageAt(b, at) : null
      if (page && page.serial === serial && page.reaches >= 0) return page
    }
    return null
  }
  const end = lastIn(await whole(file, Math.max(start, file.total - LOOK), LOOK))
  const samples = end ? Math.max(1, end.reaches - before) : Infinity

  /** The page that ends nearest before a sample, with a packet all its own. @param {number} sample @returns {Promise<{ byte: number, reaches: number } | null>} */
  async function locate(sample) {
    /** @type {{ byte: number, reaches: number } | null} */
    let best = null
    let [low, high] = [start, file.total]
    for (let tries = 0; tries < 24 && high - low > LOOK / 4; tries++) {
      const middle = Math.floor((low + high) / 2)
      const b = await whole(file, middle, LOOK)
      /** @type {Page | null} */
      let found = null
      for (let at = 0; at < b.length - 27 && !found; at++) {
        const page = b[at] === 0x4f ? pageAt(b, at) : null
        if (page && page.serial === serial && page.reaches >= 0 && page.parts.some((p, i) => p.ends && !(i === 0 && page.goesOn))) found = page
      }
      if (!found || middle + found.at >= high || found.reaches > sample) high = middle
      else {
        best = { byte: middle + found.at, reaches: found.reaches }
        low = middle + found.end
      }
    }
    return best
  }

  async function* packets(/** @type {number} */ from, /** @type {boolean} */ middle) {
    const pack = packer(new Uint8Array(0))
    let first = middle
    for await (const some of pages(from, serial)) {
      yield some.flatMap(({ page, bytes }) => {
        const got = pack(page, bytes)
        if (!first) return got
        first = false
        // Of the page before the sound wanted, only what goes over to the next; and for Vorbis its last
        // packet, which gives no sound by itself and the next one needs.
        return opus ? [] : got.slice(-1)
      })
    }
  }
  return {
    rate, channels, samples,
    config: { codec: opus ? 'opus' : 'vorbis', sampleRate: rate, numberOfChannels: channels, ...(description ? { description } : {}) },
    async from(sample) {
      const raw = sample + before
      const place = sample ? await locate(raw - (opus ? OPUS_BEFORE : 0)) : null
      return place ? { early: raw - place.reaches, pieces: packets(place.byte, true) } : { early: raw, pieces: packets(start, false) }
    }
  }
}
