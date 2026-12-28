// SPDX-License-Identifier: GPL-3.0-or-later
// Bounds-checked read-only WebM/Matroska (EBML) audio container demuxer for
// Opus (A_OPUS) and Vorbis (A_VORBIS) streams (e.g. Spotube 6.3.0 /stream/{id}).
// Supports Cues binary-search seeking and forward/reverse scratching in Reel.

import { text, view, whole } from '../../../../src/sounds/bytes.js'

const OPUS_BEFORE = 3840 // 80 ms Opus decoder preroll at 48 kHz
const MAX_HEADER_BYTES = 16 << 20
const MAX_CLUSTER_BYTES = 16 << 20
const MAX_PACKET_BYTES = 16 << 20
const MAX_ELEMENTS = 16_384
const MAX_CUES = 65_536
const MAX_CLUSTERS = 65_536
const MAX_LACE_FRAMES = 256
const MAX_VINT_SAFE = Number.MAX_SAFE_INTEGER

// EBML / Matroska / WebM element IDs
const ID_EBML = 0x1a45dfa3
const ID_SEGMENT = 0x18538067
const ID_SEEK_HEAD = 0x114d9b74
const ID_SEEK = 0x4dbb
const ID_SEEK_ID = 0x53ab
const ID_SEEK_POS = 0x53ac
const ID_INFO = 0x1549a966
const ID_TIMESTAMP_SCALE = 0x2ad7b1
const ID_DURATION = 0x4489
const ID_TRACKS = 0x1654ae6b
const ID_TRACK_ENTRY = 0xae
const ID_TRACK_NUMBER = 0xd7
const ID_TRACK_TYPE = 0x83
const ID_CODEC_ID = 0x86
const ID_CODEC_PRIVATE = 0x63a2
const ID_CODEC_DELAY = 0x56aa
const ID_AUDIO = 0xe1
const ID_SAMPLING_FREQ = 0xb5
const ID_CHANNELS = 0x9f
const ID_CUES = 0x1c53bb6b
const ID_CUE_POINT = 0xbb
const ID_CUE_TIME = 0xb3
const ID_CUE_TRACK_POSITIONS = 0xb7
const ID_CUE_TRACK = 0xf7
const ID_CUE_CLUSTER_POS = 0xf1
const ID_CLUSTER = 0x1f43b675
const ID_CLUSTER_TIME = 0xe7
const ID_SIMPLE_BLOCK = 0xa3
const ID_BLOCK_GROUP = 0xa0
const ID_BLOCK = 0xa1

/** Read an EBML element ID (1..4 bytes, keeping marker bit). */
function readElementId(b, pos, end) {
  if (pos >= end) return null
  const first = b[pos]
  if (first === 0) return null
  let len = 1
  let mask = 0x80
  while (len <= 4 && (first & mask) === 0) {
    mask >>= 1
    len++
  }
  if (len > 4 || pos + len > end) return null
  let id = 0
  for (let i = 0; i < len; i++) id = id * 256 + b[pos + i]
  return { id, next: pos + len }
}

/** Read an EBML VINT size (1..8 bytes, stripping marker bit; detects unknown all-1s size). */
function readVintSize(b, pos, end) {
  if (pos >= end) return null
  const first = b[pos]
  if (first === 0) return null
  let len = 1
  let mask = 0x80
  while (len <= 8 && (first & mask) === 0) {
    mask >>= 1
    len++
  }
  if (len > 8 || pos + len > end) return null
  let val = BigInt(first & (mask - 1))
  let allOnes = val === BigInt(mask - 1)
  for (let i = 1; i < len; i++) {
    const byte = b[pos + i]
    if (byte !== 0xff) allOnes = false
    val = (val << 8n) | BigInt(byte)
  }
  if (allOnes) return { size: -1, unknown: true, next: pos + len }
  if (val > BigInt(MAX_VINT_SAFE)) return null
  return { size: Number(val), unknown: false, next: pos + len }
}

/** Read a big-endian unsigned integer element payload (0..8 bytes). */
function readUint(b, from, to) {
  const len = to - from
  if (len < 0 || len > 8 || to > b.length) throw new Error('unreadable')
  let val = 0n
  for (let i = from; i < to; i++) val = (val << 8n) | BigInt(b[i])
  if (val > BigInt(MAX_VINT_SAFE)) throw new Error('unreadable')
  return Number(val)
}

/** Read a big-endian IEEE 754 float (4 or 8 bytes). */
function readFloat(b, from, to) {
  const len = to - from
  if ((len !== 4 && len !== 8) || to > b.length) throw new Error('unreadable')
  const v = view(b)
  const out = len === 4 ? v.getFloat32(from) : v.getFloat64(from)
  if (!Number.isFinite(out) || out < 0) throw new Error('unreadable')
  return out
}

/** Parse bounded child elements inside an already-loaded buffer slice. */
function readElements(b, from, to, maxCount = MAX_ELEMENTS) {
  const out = []
  let p = from
  while (p < to && out.length < maxCount) {
    const idRes = readElementId(b, p, to)
    if (!idRes) break
    const szRes = readVintSize(b, idRes.next, to)
    if (!szRes) break
    const dataFrom = szRes.next
    const dataTo = szRes.unknown ? to : dataFrom + szRes.size
    if (dataTo < dataFrom || dataTo > to) break
    out.push({ id: idRes.id, from: dataFrom, to: dataTo })
    if (dataTo <= p) break
    p = dataTo
  }
  return out
}

/** Read one element header at an absolute byte offset in the file without loading its payload. */
async function readFileElementHeader(file, at) {
  if (at < 0 || at + 2 > file.total) return null
  const head = await whole(file, at, Math.min(16, file.total - at))
  if (head.length < 2) return null
  const idRes = readElementId(head, 0, head.length)
  if (!idRes) return null
  const szRes = readVintSize(head, idRes.next, head.length)
  if (!szRes) return null
  const dataAt = at + szRes.next
  const endAt = szRes.unknown ? file.total : dataAt + szRes.size
  if (!szRes.unknown && (szRes.size < 0 || endAt > file.total)) return null
  return {
    id: idRes.id,
    at,
    dataAt,
    size: szRes.unknown ? (file.total - dataAt) : szRes.size,
    unknown: szRes.unknown,
    endAt
  }
}

/** Parse a Matroska SimpleBlock or Block into individual laced audio frames. */
function parseBlock(b, from, to, wantTrack) {
  if (to - from < 4 || to > b.length) return null
  const trk = readVintSize(b, from, to)
  if (!trk || trk.unknown || trk.size !== wantTrack) return null
  let p = trk.next
  if (p + 3 > to) return null
  const relTime = view(b).getInt16(p)
  const flags = b[p + 2]
  p += 3
  const lacing = (flags >> 1) & 0x03

  if (lacing === 0) {
    const len = to - p
    if (len <= 0 || len > MAX_PACKET_BYTES) return null
    return { relTime, frames: [b.slice(p, to)] }
  }

  if (p >= to) return null
  const frameCount = b[p++] + 1
  if (frameCount < 1 || frameCount > MAX_LACE_FRAMES) throw new Error('unreadable')

  /** @type {number[]} */
  const sizes = []
  if (lacing === 1) {
    // Xiph lacing
    let sum = 0
    for (let i = 0; i < frameCount - 1; i++) {
      let sz = 0
      let byte = 255
      let guard = 0
      while (byte === 255) {
        if (p >= to || ++guard > 1024) throw new Error('unreadable')
        byte = b[p++]
        sz += byte
        if (sz > MAX_PACKET_BYTES) throw new Error('unreadable')
      }
      sizes.push(sz)
      sum += sz
    }
    const last = to - p - sum
    if (last < 0 || last > MAX_PACKET_BYTES) throw new Error('unreadable')
    sizes.push(last)
  } else if (lacing === 2) {
    // Fixed-size lacing
    const avail = to - p
    if (avail < 0 || avail % frameCount !== 0) throw new Error('unreadable')
    const each = avail / frameCount
    if (each > MAX_PACKET_BYTES) throw new Error('unreadable')
    for (let i = 0; i < frameCount; i++) sizes.push(each)
  } else {
    // EBML lacing
    const first = readVintSize(b, p, to)
    if (!first || first.unknown || first.size > MAX_PACKET_BYTES) throw new Error('unreadable')
    p = first.next
    let prev = first.size
    let sum = prev
    sizes.push(prev)
    for (let i = 1; i < frameCount - 1; i++) {
      const raw = readVintSize(b, p, to)
      if (!raw || raw.unknown) throw new Error('unreadable')
      const bitWidth = (raw.next - p) * 7
      const bias = Math.pow(2, bitWidth - 1) - 1
      const nextSize = prev + (raw.size - bias)
      p = raw.next
      if (!Number.isSafeInteger(nextSize) || nextSize < 0 || nextSize > MAX_PACKET_BYTES) throw new Error('unreadable')
      sizes.push(nextSize)
      prev = nextSize
      sum += nextSize
    }
    const last = to - p - sum
    if (last < 0 || last > MAX_PACKET_BYTES) throw new Error('unreadable')
    sizes.push(last)
  }

  const frames = []
  for (const sz of sizes) {
    if (p + sz > to) throw new Error('unreadable')
    if (sz > 0) frames.push(b.slice(p, p + sz))
    p += sz
  }
  return { relTime, frames }
}

function parseInfo(b) {
  let timestampScale = 1_000_000 // default: 1 ms per tick
  let durationTicks = 0
  for (const el of readElements(b, 0, b.length)) {
    if (el.id === ID_TIMESTAMP_SCALE) {
      const s = readUint(b, el.from, el.to)
      if (s > 0) timestampScale = s
    } else if (el.id === ID_DURATION) {
      durationTicks = readFloat(b, el.from, el.to)
    }
  }
  return { timestampScale, durationTicks }
}

function parseTracks(b) {
  for (const entry of readElements(b, 0, b.length)) {
    if (entry.id !== ID_TRACK_ENTRY) continue
    let trackNumber = 0
    let trackType = 0
    let codecId = ''
    /** @type {Uint8Array<ArrayBuffer> | null} */
    let codecPrivate = null
    let codecDelayNs = 0
    let sampleRate = 0
    let channels = 0

    for (const child of readElements(b, entry.from, entry.to)) {
      if (child.id === ID_TRACK_NUMBER) trackNumber = readUint(b, child.from, child.to)
      else if (child.id === ID_TRACK_TYPE) trackType = readUint(b, child.from, child.to)
      else if (child.id === ID_CODEC_ID) codecId = text(b, child.from, child.to)
      else if (child.id === ID_CODEC_PRIVATE) codecPrivate = b.slice(child.from, child.to)
      else if (child.id === ID_CODEC_DELAY) codecDelayNs = readUint(b, child.from, child.to)
      else if (child.id === ID_AUDIO) {
        for (const a of readElements(b, child.from, child.to)) {
          if (a.id === ID_SAMPLING_FREQ) sampleRate = Math.round(readFloat(b, a.from, a.to))
          else if (a.id === ID_CHANNELS) channels = readUint(b, a.from, a.to)
        }
      }
    }

    if (trackType !== 2 || !trackNumber) continue
    if (codecId === 'A_OPUS') {
      if (!codecPrivate || codecPrivate.length < 19 || text(codecPrivate, 0, 8) !== 'OpusHead') {
        throw new Error('unreadable')
      }
      const headChannels = codecPrivate[9]
      const preSkip = view(codecPrivate).getUint16(10, true)
      const resolvedChannels = headChannels || channels
      if (!(resolvedChannels >= 1 && resolvedChannels <= 8)) throw new Error('unreadable')
      const rate = 48000
      const delaySamples = codecDelayNs > 0 ? Math.round((codecDelayNs / 1e9) * rate) : preSkip
      return {
        trackNumber,
        codec: 'opus',
        rate,
        channels: resolvedChannels,
        before: Math.max(0, delaySamples),
        config: {
          codec: 'opus',
          sampleRate: rate,
          numberOfChannels: resolvedChannels,
          ...(resolvedChannels > 2 ? { description: codecPrivate } : {})
        }
      }
    }
    if (codecId === 'A_VORBIS') {
      if (!codecPrivate || codecPrivate.length < 32 || !(sampleRate >= 3000 && sampleRate <= 768000) || !(channels >= 1 && channels <= 8)) {
        throw new Error('unreadable')
      }
      return {
        trackNumber,
        codec: 'vorbis',
        rate: sampleRate,
        channels,
        before: 0,
        config: {
          codec: 'vorbis',
          sampleRate,
          numberOfChannels: channels,
          description: codecPrivate
        }
      }
    }
  }
  throw new Error('format')
}

function parseCues(b, segmentDataAt, trackNumber, fileTotal) {
  /** @type {Array<{ ticks: number, offset: number }>} */
  const cues = []
  for (const pt of readElements(b, 0, b.length, MAX_CUES)) {
    if (pt.id !== ID_CUE_POINT) continue
    let ticks = -1
    let clusterRel = -1
    for (const child of readElements(b, pt.from, pt.to)) {
      if (child.id === ID_CUE_TIME) {
        ticks = readUint(b, child.from, child.to)
      } else if (child.id === ID_CUE_TRACK_POSITIONS) {
        let cueTrack = 0
        let pos = -1
        for (const pEl of readElements(b, child.from, child.to)) {
          if (pEl.id === ID_CUE_TRACK) cueTrack = readUint(b, pEl.from, pEl.to)
          else if (pEl.id === ID_CUE_CLUSTER_POS) pos = readUint(b, pEl.from, pEl.to)
        }
        if (cueTrack === trackNumber && pos >= 0) clusterRel = pos
      }
    }
    if (ticks >= 0 && clusterRel >= 0) {
      const offset = segmentDataAt + clusterRel
      if (offset >= segmentDataAt && offset < fileTotal) {
        cues.push({ ticks, offset })
      }
    }
  }
  cues.sort((a, b2) => a.ticks - b2.ticks)
  return cues
}

function parseSeekHead(b, segmentDataAt, fileTotal) {
  /** @type {Map<number, number>} */
  const map = new Map()
  for (const seek of readElements(b, 0, b.length, 64)) {
    if (seek.id !== ID_SEEK) continue
    let targetId = 0
    let relPos = -1
    for (const child of readElements(b, seek.from, seek.to, 8)) {
      if (child.id === ID_SEEK_ID && child.to - child.from >= 1 && child.to - child.from <= 4) {
        targetId = readUint(b, child.from, child.to)
      } else if (child.id === ID_SEEK_POS) {
        relPos = readUint(b, child.from, child.to)
      }
    }
    if (targetId && relPos >= 0) {
      const abs = segmentDataAt + relPos
      if (abs >= segmentDataAt && abs < fileTotal && !map.has(targetId)) {
        map.set(targetId, abs)
      }
    }
  }
  return map
}

/**
 * Open a WebM/Matroska (EBML) audio container read-only for Opus/Vorbis decoding & scratching.
 * @param {import('../../../../src/sounds/bytes.js').Bytes} file
 * @returns {Promise<import('../../../../src/sounds/bytes.js').Sound>}
 */
export async function openWebm(file) {
  const ebml = await readFileElementHeader(file, 0)
  if (!ebml || ebml.id !== ID_EBML || ebml.unknown || ebml.size > MAX_HEADER_BYTES) {
    throw new Error('unreadable')
  }
  const seg = await readFileElementHeader(file, ebml.endAt)
  if (!seg || seg.id !== ID_SEGMENT) throw new Error('unreadable')
  const segmentDataAt = seg.dataAt
  const segmentEnd = seg.endAt

  let infoBytes = null
  let tracksBytes = null
  let cuesBytes = null
  let firstClusterAt = -1
  /** @type {Map<number, number>} */
  const seekOffsets = new Map()

  // Walk top-level Segment children until Info + Tracks + first Cluster are discovered.
  let at = segmentDataAt
  for (let i = 0; at + 2 <= segmentEnd && i < 64; i++) {
    const el = await readFileElementHeader(file, at)
    if (!el) break
    if (el.id === ID_SEEK_HEAD && !el.unknown && el.size <= MAX_HEADER_BYTES) {
      const bytes = await whole(file, el.dataAt, el.size)
      for (const [k, v] of parseSeekHead(bytes, segmentDataAt, segmentEnd)) {
        if (!seekOffsets.has(k)) seekOffsets.set(k, v)
      }
    } else if (el.id === ID_INFO && !el.unknown && el.size <= MAX_HEADER_BYTES) {
      infoBytes = await whole(file, el.dataAt, el.size)
    } else if (el.id === ID_TRACKS && !el.unknown && el.size <= MAX_HEADER_BYTES) {
      tracksBytes = await whole(file, el.dataAt, el.size)
    } else if (el.id === ID_CUES && !el.unknown && el.size <= MAX_HEADER_BYTES) {
      cuesBytes = await whole(file, el.dataAt, el.size)
    } else if (el.id === ID_CLUSTER) {
      firstClusterAt = el.at
      break
    }
    if (el.unknown || el.endAt <= at) break
    at = el.endAt
  }

  // Follow SeekHead pointers if Info, Tracks, or Cues sit after the first Cluster.
  if (!infoBytes && seekOffsets.has(ID_INFO)) {
    const el = await readFileElementHeader(file, seekOffsets.get(ID_INFO))
    if (el && el.id === ID_INFO && !el.unknown && el.size <= MAX_HEADER_BYTES) {
      infoBytes = await whole(file, el.dataAt, el.size)
    }
  }
  if (!tracksBytes && seekOffsets.has(ID_TRACKS)) {
    const el = await readFileElementHeader(file, seekOffsets.get(ID_TRACKS))
    if (el && el.id === ID_TRACKS && !el.unknown && el.size <= MAX_HEADER_BYTES) {
      tracksBytes = await whole(file, el.dataAt, el.size)
    }
  }
  if (!cuesBytes && seekOffsets.has(ID_CUES)) {
    const el = await readFileElementHeader(file, seekOffsets.get(ID_CUES))
    if (el && el.id === ID_CUES && !el.unknown && el.size <= MAX_HEADER_BYTES) {
      cuesBytes = await whole(file, el.dataAt, el.size)
    }
  }

  if (!tracksBytes) throw new Error('unreadable')
  const info = infoBytes ? parseInfo(infoBytes) : { timestampScale: 1_000_000, durationTicks: 0 }
  const track = parseTracks(tracksBytes)
  const ticksToSamples = (ticks) => Math.round(((ticks * info.timestampScale) / 1e9) * track.rate)

  let seekTable = cuesBytes ? parseCues(cuesBytes, segmentDataAt, track.trackNumber, segmentEnd) : []

  // Fallback when Cues are absent: build lightweight cluster timestamp index from headers only.
  if (seekTable.length === 0 && firstClusterAt >= 0) {
    let pos = firstClusterAt
    for (let n = 0; pos + 2 <= segmentEnd && n < MAX_CLUSTERS; n++) {
      const el = await readFileElementHeader(file, pos)
      if (!el) break
      if (el.id === ID_CLUSTER) {
        const peek = await whole(file, el.dataAt, Math.min(64, Math.max(0, el.endAt - el.dataAt)))
        const headEls = readElements(peek, 0, peek.length, 8)
        const tsEl = headEls.find((c) => c.id === ID_CLUSTER_TIME)
        const ticks = tsEl ? readUint(peek, tsEl.from, tsEl.to) : 0
        seekTable.push({ ticks, offset: el.at })
        if (el.unknown || el.endAt <= pos) break
      }
      if (el.unknown || el.endAt <= pos) break
      pos = el.endAt
    }
  }

  if (firstClusterAt < 0 && seekTable.length > 0) {
    firstClusterAt = seekTable[0].offset
  }
  if (firstClusterAt < 0) throw new Error('unreadable')

  let totalSamples = info.durationTicks > 0 ? Math.max(1, ticksToSamples(info.durationTicks) - track.before) : 0
  if (!totalSamples && seekTable.length > 0) {
    const lastTicks = seekTable[seekTable.length - 1].ticks
    totalSamples = Math.max(1, ticksToSamples(lastTicks) + track.rate)
  }
  if (!totalSamples) totalSamples = Infinity

  /** Parse all matching audio blocks from one loaded Cluster payload. */
  function extractClusterBlocks(clusterBytes) {
    let clusterTime = 0
    /** @type {Array<{ sample: number, frames: Uint8Array<ArrayBuffer>[] }>} */
    const blocks = []
    for (const el of readElements(clusterBytes, 0, clusterBytes.length)) {
      if (el.id === ID_CLUSTER_TIME) {
        clusterTime = readUint(clusterBytes, el.from, el.to)
      } else if (el.id === ID_SIMPLE_BLOCK) {
        const parsed = parseBlock(clusterBytes, el.from, el.to, track.trackNumber)
        if (parsed && parsed.frames.length) {
          blocks.push({ sample: Math.max(0, ticksToSamples(clusterTime + parsed.relTime)), frames: parsed.frames })
        }
      } else if (el.id === ID_BLOCK_GROUP) {
        for (const sub of readElements(clusterBytes, el.from, el.to, 16)) {
          if (sub.id === ID_BLOCK) {
            const parsed = parseBlock(clusterBytes, sub.from, sub.to, track.trackNumber)
            if (parsed && parsed.frames.length) {
              blocks.push({ sample: Math.max(0, ticksToSamples(clusterTime + parsed.relTime)), frames: parsed.frames })
            }
          }
        }
      }
    }
    return blocks
  }

  function findStartClusterOffset(targetSample) {
    if (seekTable.length === 0) return firstClusterAt
    let lo = 0
    let hi = seekTable.length - 1
    while (lo < hi) {
      const mid = (lo + hi + 1) >>> 1
      if (ticksToSamples(seekTable[mid].ticks) <= targetSample) lo = mid
      else hi = mid - 1
    }
    return seekTable[lo].offset
  }

  return {
    rate: track.rate,
    channels: track.channels,
    samples: totalSamples,
    config: track.config,
    async from(sample) {
      const wantRaw = Math.max(0, Math.round(sample) + track.before)
      const preroll = track.codec === 'opus' ? OPUS_BEFORE : 0
      const seekTarget = sample > 0 ? Math.max(0, wantRaw - preroll) : 0
      const startOffset = sample > 0 ? findStartClusterOffset(seekTarget) : firstClusterAt

      // Read first cluster eagerly so we know exact `early` sample offset before yielding.
      const firstEl = await readFileElementHeader(file, startOffset)
      if (!firstEl || firstEl.id !== ID_CLUSTER || firstEl.size > MAX_CLUSTER_BYTES) {
        throw new Error('unreadable')
      }
      const firstBytes = await whole(file, firstEl.dataAt, firstEl.size)
      const firstBlocks = extractClusterBlocks(firstBytes)

      let startIdx = 0
      if (sample > 0 && firstBlocks.length > 0) {
        for (let i = 0; i < firstBlocks.length; i++) {
          if (firstBlocks[i].sample <= seekTarget) startIdx = i
          else break
        }
      }
      const firstSample = firstBlocks[startIdx]?.sample ?? 0
      const early = Math.max(0, wantRaw - firstSample)
      const initialFrames = firstBlocks.slice(startIdx).flatMap((blk) => blk.frames)
      const nextClusterAt = firstEl.endAt

      async function* pieces() {
        if (initialFrames.length > 0) yield initialFrames
        let cursor = nextClusterAt
        for (let n = 0; cursor + 2 <= segmentEnd && n < MAX_CLUSTERS; n++) {
          const el = await readFileElementHeader(file, cursor)
          if (!el) break
          if (el.id === ID_CLUSTER) {
            if (el.size > MAX_CLUSTER_BYTES) throw new Error('unreadable')
            const cBytes = await whole(file, el.dataAt, el.size)
            const blocks = extractClusterBlocks(cBytes)
            const frames = blocks.flatMap((blk) => blk.frames)
            if (frames.length > 0) yield frames
          }
          if (el.unknown || el.endAt <= cursor) break
          cursor = el.endAt
        }
      }

      return { early, pieces: pieces() }
    }
  }
}
