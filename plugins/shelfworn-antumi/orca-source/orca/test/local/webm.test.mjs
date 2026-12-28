// SPDX-License-Identifier: GPL-3.0-or-later
// Automated tests for the read-only WebM/Matroska (EBML) Opus/Vorbis demuxer
// (orca/panel/src/local/webm.js + orca/panel/src/local/open.js):
// - Valid synthetic WebM/Opus with SeekHead + Cues (forward, seek, reverse-scratch seek)
// - Valid synthetic WebM/Opus without Cues (cluster header-scan fallback)
// - Xiph, Fixed-size, and EBML laced blocks
// - Malformed / truncated / adversarial EBML fail-closed without RangeError or hangs

import assert from 'node:assert/strict'
import { test } from 'node:test'
import { openSound } from '../../panel/src/local/open.js'
import { openWebm } from '../../panel/src/local/webm.js'

function encodeId(id) {
  const bytes = []
  let v = id
  while (v > 0) {
    bytes.unshift(v & 0xff)
    v = Math.floor(v / 256)
  }
  return Buffer.from(bytes)
}

function encodeVintSize(size) {
  if (size < 0x7f) return Buffer.from([0x80 | size])
  if (size < 0x3fff) return Buffer.from([0x40 | (size >> 8), size & 0xff])
  if (size < 0x1fffff) return Buffer.from([0x20 | (size >> 16), (size >> 8) & 0xff, size & 0xff])
  return Buffer.from([0x10 | (size >> 24), (size >> 16) & 0xff, (size >> 8) & 0xff, size & 0xff])
}

function el(id, ...parts) {
  const body = Buffer.concat(parts)
  return Buffer.concat([encodeId(id), encodeVintSize(body.length), body])
}

function uintBytes(val) {
  if (val === 0) return Buffer.from([0])
  const out = []
  let v = BigInt(val)
  while (v > 0n) {
    out.unshift(Number(v & 0xffn))
    v >>= 8n
  }
  return Buffer.from(out)
}

function float64Bytes(val) {
  const b = Buffer.alloc(8)
  b.writeDoubleBE(val, 0)
  return b
}

function makeOpusHead(channels = 2, preSkip = 312) {
  const b = Buffer.alloc(19)
  b.write('OpusHead', 0, 'ascii')
  b[8] = 1
  b[9] = channels
  b.writeUInt16LE(preSkip, 10)
  b.writeUInt32LE(48000, 12)
  b.writeInt16LE(0, 16)
  b[18] = 0
  return b
}

function makeSimpleBlock(trackNumber, relTimeMs, payload, flags = 0x80) {
  const head = Buffer.alloc(4)
  head[0] = 0x80 | trackNumber
  head.writeInt16BE(relTimeMs, 1)
  head[3] = flags
  return el(0xa3, head, payload)
}

/**
 * Build a deterministic synthetic WebM/Opus file with multiple clusters (20 ms Opus frames).
 */
function buildSyntheticWebmOpus({ clusterCount = 4, framesPerCluster = 25, includeCues = true, lacing = 'none' } = {}) {
  const ebml = el(0x1a45dfa3,
    el(0x4286, Buffer.from([1])),
    el(0x4282, Buffer.from('webm', 'ascii'))
  )

  const durationMs = clusterCount * framesPerCluster * 20
  const info = el(0x1549a966,
    el(0x2ad7b1, uintBytes(1_000_000)),
    el(0x4489, float64Bytes(durationMs))
  )

  const tracks = el(0x1654ae6b,
    el(0xae,
      el(0xd7, uintBytes(1)), // TrackNumber = 1
      el(0x83, uintBytes(2)), // TrackType = audio
      el(0x86, Buffer.from('A_OPUS', 'ascii')),
      el(0x63a2, makeOpusHead(2, 312)),
      el(0x56aa, uintBytes(6_500_000)), // CodecDelay = 6.5 ms = 312 samples @ 48 kHz
      el(0xe1,
        el(0xb5, float64Bytes(48000)),
        el(0x9f, uintBytes(2))
      )
    )
  )

  const clusters = []
  const clusterMeta = []
  let frameSeq = 0

  for (let c = 0; c < clusterCount; c++) {
    const clusterTimeMs = c * framesPerCluster * 20
    const blocks = []
    if (lacing === 'xiph') {
      // Pack 2 frames per Xiph-laced SimpleBlock
      const f1 = Buffer.from([0xfc, c & 0xff, frameSeq++ & 0xff, 0xaa, 0xbb])
      const f2 = Buffer.from([0xfc, c & 0xff, frameSeq++ & 0xff, 0xcc, 0xdd, 0xee])
      const laced = Buffer.concat([Buffer.from([1, f1.length]), f1, f2])
      blocks.push(makeSimpleBlock(1, 0, laced, 0x82)) // lacing = 01 (Xiph)
    } else if (lacing === 'fixed') {
      const f1 = Buffer.from([0xfc, c & 0xff, 1, 0x11])
      const f2 = Buffer.from([0xfc, c & 0xff, 2, 0x22])
      const laced = Buffer.concat([Buffer.from([1]), f1, f2])
      blocks.push(makeSimpleBlock(1, 0, laced, 0x84)) // lacing = 10 (Fixed)
    } else if (lacing === 'ebml') {
      const f1 = Buffer.from([0xfc, c & 0xff, 1, 0x11, 0x12]) // len 5
      const f2 = Buffer.from([0xfc, c & 0xff, 2, 0x21, 0x22, 0x23]) // len 6 (delta +1)
      const f3 = Buffer.from([0xfc, c & 0xff, 3, 0x31, 0x32]) // len 5
      // EBML lacing: count-1=2, first=5 (0x85), delta=+1 -> bias(7-bit)=63 -> 64 (0xc0)
      const laced = Buffer.concat([Buffer.from([2, 0x85, 0x80 | 64]), f1, f2, f3])
      blocks.push(makeSimpleBlock(1, 0, laced, 0x86)) // lacing = 11 (EBML)
    } else {
      for (let f = 0; f < framesPerCluster; f++) {
        const payload = Buffer.from([0xfc, c & 0xff, f & 0xff, (frameSeq++ & 0xff), 0x42, 0x99])
        blocks.push(makeSimpleBlock(1, f * 20, payload))
      }
    }
    const cluster = el(0x1f43b675, el(0xe7, uintBytes(clusterTimeMs)), ...blocks)
    clusterMeta.push({ timeMs: clusterTimeMs, buf: cluster })
    clusters.push(cluster)
  }

  // Compute exact segment-relative offsets for SeekHead + Cues
  const infoPosPlaceholder = (seekLen) => {
    const infoOff = seekLen
    const tracksOff = infoOff + info.length
    let cursor = tracksOff + tracks.length
    const cuePoints = clusterMeta.map((cm) => {
      const pt = el(0xbb,
        el(0xb3, uintBytes(cm.timeMs)),
        el(0xb7,
          el(0xf7, uintBytes(1)),
          el(0xf1, uintBytes(cursor))
        )
      )
      cursor += cm.buf.length
      return pt
    })
    const cues = includeCues ? el(0x1c53bb6b, ...cuePoints) : Buffer.alloc(0)
    const cuesOff = cursor
    const seekEntries = [
      el(0x4dbb, el(0x53ab, encodeId(0x1549a966)), el(0x53ac, uintBytes(infoOff))),
      el(0x4dbb, el(0x53ab, encodeId(0x1654ae6b)), el(0x53ac, uintBytes(tracksOff)))
    ]
    if (includeCues) {
      seekEntries.push(el(0x4dbb, el(0x53ab, encodeId(0x1c53bb6b)), el(0x53ac, uintBytes(cuesOff))))
    }
    const seekHead = el(0x114d9b74, ...seekEntries)
    return { seekHead, cues }
  }

  // Stabilize SeekHead length (2 passes)
  let { seekHead, cues } = infoPosPlaceholder(0)
  ;({ seekHead, cues } = infoPosPlaceholder(seekHead.length))
  if (seekHead.length !== infoPosPlaceholder(seekHead.length).seekHead.length) {
    ;({ seekHead, cues } = infoPosPlaceholder(seekHead.length))
  }

  const segBody = Buffer.concat([seekHead, info, tracks, ...clusters, cues])
  const segment = el(0x18538067, segBody)
  return Buffer.concat([ebml, segment])
}

const readerOf = (buf) => ({
  total: buf.length,
  read: async (from, size = 1 << 17) => new Uint8Array(buf.subarray(from, Math.min(buf.length, from + size)))
})

test('WebM/Opus demuxer parses SeekHead+Cues, streams packets, seeks forward & backward, and works via openSound', async () => {
  const buf = buildSyntheticWebmOpus({ clusterCount: 4, framesPerCluster: 25, includeCues: true })
  const sound = await openSound(readerOf(buf))
  assert.equal(sound.rate, 48000)
  assert.equal(sound.channels, 2)
  assert.equal(sound.config.codec, 'opus')
  assert.equal(sound.config.sampleRate, 48000)
  assert.equal(sound.config.numberOfChannels, 2)
  // 4 clusters * 25 frames * 20ms = 2.0s = 96000 samples - 312 pre-skip = 95688
  assert.equal(sound.samples, 96000 - 312)

  // Stream from start -> all 100 packets across 4 clusters
  const fromStart = await sound.from(0)
  assert.equal(fromStart.early, 312)
  const startPackets = []
  for await (const batch of fromStart.pieces) startPackets.push(...batch)
  assert.equal(startPackets.length, 100)
  assert.equal(startPackets[0][1], 0)
  assert.equal(startPackets[99][1], 3)

  // Seek to 1.2s (sample 57600, inside cluster 2 @ 1000ms) -> respects OPUS_BEFORE preroll
  const seeked = await sound.from(57600)
  assert.ok(seeked.early >= 3840 && seeked.early < 57600, `expected Opus preroll early samples, got ${seeked.early}`)
  const firstBatch = (await seeked.pieces.next()).value
  assert.ok(Array.isArray(firstBatch) && firstBatch.length > 0)
  assert.equal(firstBatch[0][1], 2, 'seeked straight into cluster 2 via Cues')

  // Reverse seek back to 0.6s (sample 28800, cluster 1 @ 500ms)
  const rev = await sound.from(28800)
  const revBatch = (await rev.pieces.next()).value
  assert.equal(revBatch[0][1], 1, 'reverse seek landed in cluster 1')
})

test('WebM/Opus demuxer falls back cleanly when Cues are absent and handles Xiph, Fixed, and EBML lacing', async () => {
  const noCues = buildSyntheticWebmOpus({ clusterCount: 3, framesPerCluster: 10, includeCues: false })
  const sound = await openWebm(readerOf(noCues))
  assert.equal(sound.rate, 48000)
  const fromMid = await sound.from(12000)
  const batch = (await fromMid.pieces.next()).value
  assert.ok(batch.length > 0)

  for (const [lacing, expectedPerCluster] of [['xiph', 2], ['fixed', 2], ['ebml', 3]]) {
    const buf = buildSyntheticWebmOpus({ clusterCount: 2, framesPerCluster: 5, includeCues: true, lacing })
    const s = await openWebm(readerOf(buf))
    const stream = await s.from(0)
    const got = []
    for await (const b of stream.pieces) got.push(...b)
    assert.equal(got.length, 2 * expectedPerCluster, `${lacing} lacing decoded all frames`)
  }
})

test('WebM/Opus demuxer fails closed cleanly on malformed, truncated, or adversarial EBML without RangeError', async () => {
  const badCases = [
    Buffer.from([0x1a, 0x45, 0xdf, 0xa3]), // truncated EBML header
    Buffer.from([0x1a, 0x45, 0xdf, 0xa3, 0x00, 0x00, 0x00, 0x00]), // zero VINT size byte
    Buffer.from([0x1a, 0x45, 0xdf, 0xa3, 0x81, 0x00, 0x18, 0x53, 0x80, 0x67, 0x80]), // empty segment (no Tracks)
    // Truncated OpusHead (< 19 bytes)
    Buffer.concat([
      el(0x1a45dfa3, el(0x4282, Buffer.from('webm', 'ascii'))),
      el(0x18538067,
        el(0x1654ae6b, el(0xae, el(0xd7, uintBytes(1)), el(0x83, uintBytes(2)), el(0x86, Buffer.from('A_OPUS', 'ascii')), el(0x63a2, Buffer.from('OpusHead12', 'ascii')))),
        el(0x1f43b675, el(0xe7, uintBytes(0)))
      )
    ]),
    // Invalid channel count (0 channels) in OpusHead
    Buffer.concat([
      el(0x1a45dfa3, el(0x4282, Buffer.from('webm', 'ascii'))),
      el(0x18538067,
        el(0x1654ae6b, el(0xae, el(0xd7, uintBytes(1)), el(0x83, uintBytes(2)), el(0x86, Buffer.from('A_OPUS', 'ascii')), el(0x63a2, makeOpusHead(0, 0)))),
        el(0x1f43b675, el(0xe7, uintBytes(0)))
      )
    ])
  ]

  for (const buf of badCases) {
    await assert.rejects(
      () => openWebm(readerOf(buf)),
      (err) => err instanceof Error && !(err instanceof RangeError) && (err.message === 'unreadable' || err.message === 'format')
    )
  }

  // Adversarial truncated Xiph lacing inside SimpleBlock -> throws Error('unreadable'), never RangeError
  const badLaceCluster = el(0x1f43b675,
    el(0xe7, uintBytes(0)),
    makeSimpleBlock(1, 0, Buffer.from([5, 250, 250, 250]), 0x82)
  )
  const badLaceFile = Buffer.concat([
    el(0x1a45dfa3, el(0x4282, Buffer.from('webm', 'ascii'))),
    el(0x18538067,
      el(0x1654ae6b, el(0xae, el(0xd7, uintBytes(1)), el(0x83, uintBytes(2)), el(0x86, Buffer.from('A_OPUS', 'ascii')), el(0x63a2, makeOpusHead(2, 312)))),
      badLaceCluster
    )
  ])
  const s = await openWebm(readerOf(badLaceFile))
  await assert.rejects(
    () => s.from(0),
    (err) => err instanceof Error && !(err instanceof RangeError) && err.message === 'unreadable'
  )
})
