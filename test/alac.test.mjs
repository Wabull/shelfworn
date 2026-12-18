import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { mkdtemp, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { openSound } from '../src/sounds/open.js'

const ffmpeg = (/** @type {string[]} */ ...args) => execFileSync('ffmpeg', ['-v', 'error', '-y', ...args], { windowsHide: true, maxBuffer: 1 << 28 })
const has = (() => {
  try {
    return Boolean(ffmpeg('-version'))
  } catch {
    return false
  }
})()

/** All of a file's sound from a sample on, a channel after another. @param {string} path @param {number} first */
async function hear(path, first = 0) {
  const all = new Uint8Array(await readFile(path))
  const sound = await openSound({ total: all.length, read: async (from, size = 1 << 20) => all.slice(from, from + size) })
  const { early, pieces } = await sound.from(first)
  /** @type {Float32Array[][]} */
  const got = []
  for await (const some of pieces) got.push(.../** @type {Float32Array[][]} */ (some))
  return { sound, early, planes: Array.from({ length: sound.channels }, (_, c) => Float32Array.from(got.flatMap((p) => [...p[c]])).subarray(early, early + sound.samples - first)) }
}

test('Apple Lossless comes out sample for sample as ffmpeg has it', { skip: !has && 'needs ffmpeg' }, async () => {
  const dir = await mkdtemp(join(tmpdir(), 'shelfworn-alac-'))
  try {
    for (const [name, rate, format, channels, sound] of /** @type {[string, number, string, number, string][]} */ ([
      ['music-like', 44100, 's16p', 2, 'aevalsrc=0.4*sin(2*PI*(200+90*t)*t)+0.1*random(0)|0.3*sin(2*PI*317*t)+0.05*random(1):d=1.3'],
      ['loud noise, which cannot be made smaller', 44100, 's16p', 2, 'aevalsrc=2*random(0)-1|2*random(1)-1:d=0.6'],
      ['silence and a click', 44100, 's16p', 2, 'aevalsrc=if(eq(n\\,9000)\\,0.9\\,0)|0:d=0.9'],
      ['24 bits', 96000, 's32p', 2, 'aevalsrc=0.6*sin(2*PI*440*t)+0.01*random(0)|0.5*sin(2*PI*441*t):d=0.8'],
      ['24 bits, 192 kHz', 192000, 's32p', 2, 'aevalsrc=0.6*sin(2*PI*440*t)+0.2*random(0)|0.5*random(1):d=0.4'],
      ['one channel', 48000, 's16p', 1, 'aevalsrc=0.5*sin(2*PI*330*t)+0.02*random(0):d=0.7'],
      ['six channels', 48000, 's16p', 6, 'aevalsrc=0.1*sin(2*PI*300*t)|0.2*sin(2*PI*400*t)|0.3*sin(2*PI*500*t)|0.4*sin(2*PI*60*t)|0.5*sin(2*PI*700*t)|0.6*sin(2*PI*800*t):c=5.1:d=0.5']
    ])) {
      const path = join(dir, 'a.m4a')
      ffmpeg('-f', 'lavfi', '-i', `${sound}:s=${rate}`, '-c:a', 'alac', '-sample_fmt', format, path)
      const raw = ffmpeg('-i', path, '-f', 'f32le', '-')
      const right = new Float32Array(raw.buffer.slice(raw.byteOffset, raw.byteOffset + raw.length))
      for (const first of [0, 5000]) {
        const { sound: s, planes } = await hear(path, first)
        assert.deepEqual([s.rate, s.channels, s.samples, s.config], [rate, channels, right.length / channels, null], name)
        for (const [c, plane] of planes.entries()) {
          assert.equal(plane.length, right.length / channels - first, name)
          assert.ok(plane.every((v, i) => v === right[(first + i) * channels + c]), `${name}: channel ${c} from ${first}`)
        }
      }
    }
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
})

test('a packet cut short says so instead of going on for ever', async () => {
  const { alacDecoder } = await import('../src/sounds/alac.js')
  const decode = alacDecoder({ perPacket: 4096, depth: 16, pb: 40, mb: 10, kb: 14, channels: 2, rate: 44100 })
  for (const packet of [new Uint8Array(0), new Uint8Array(9), new Uint8Array(40).fill(0x20), Uint8Array.from({ length: 300 }, (_, i) => (i * 73) & 255)]) assert.throws(() => decode(packet), /unreadable/)
})
