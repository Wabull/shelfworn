// node tools/rewind.mjs [--quick] — generated VBR MP3 and FLAC, real muted Chrome.
// Compare every raw refill sample with uninterrupted decoding before exercising
// the real worker, MessageChannel, worklet, metadata and release clock.
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { mkdtemp, rm, stat } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { openPage } from './browser.mjs'

const dir = await mkdtemp(join(tmpdir(), 'shelfworn-rewind-'))
const hz = 48000
const lengths = [16 * hz + 113, 13 * hz + 491, 15 * hz + 701, 17 * hz + 17]
const kinds = ['mp3', 'flac']
const albums = kinds.map((id) => ({ id, artist: 'Test', title: id, tracks: lengths.length, year: null, hasCover: false }))
const tracks = (/** @type {string} */ kind) => lengths.map((n, i) => ({ id: i + '.' + kind, title: kind + i, seconds: n / hz }))
const collection = {
  albums, tracks,
  cover: async () => null,
  audio: async (/** @type {string} */ id) => {
    const path = join(dir, id)
    return { path, size: (await stat(path)).size, missing: null }
  }
}

try {
  for (const kind of kinds) for (const [i, n] of lengths.entries()) {
    const source = `aevalsrc=0.4*sin(2*PI*(${170 + 35 * i}+30*t)*t)|0.3*sin(2*PI*317*t)+0.07*random(1):s=${hz}:d=18`
    const codec = kind === 'mp3' ? ['-c:a', 'libmp3lame', '-q:a', '2'] : ['-sample_fmt', 's16']
    execFileSync('ffmpeg', ['-v', 'error', '-f', 'lavfi', '-i', source, '-af', 'atrim=end_sample=' + n, ...codec, join(dir, i + '.' + kind)], { windowsHide: true })
  }
  const { page, close } = await openPage({ width: 480, height: 320, gpu: false, query: 'light', collection })
  try {
    for (const kind of kinds) {
      const joins = await page.evaluate(async (kind, lengths) => {
        const load = (/** @type {string} */ path) => import(path)
        const { openSound } = await load('/src/sounds/open.js')
        const { blocks } = await load('/src/players/decode.js')
        let different = 0
        let frames = 0
        let worst = 0
        for (const [i, expected] of lengths.entries()) {
          const file = new Uint8Array(await (await fetch('/api/audio/' + i + '.' + kind)).arrayBuffer())
          const sound = await openSound({ total: file.length, read: (/** @type {number} */ from, size = 131072) => file.slice(from, from + size) })
          if (sound.samples !== expected) throw Error('Length ' + sound.samples + ' expected ' + expected)
          const reference = [new Float32Array(expected), new Float32Array(expected)]
          let written = 0
          for await (const part of blocks(sound, 0, expected, () => true)) {
            for (let c = 0; c < 2; c++) reference[c].set(part[c], written)
            written += part[0].length
          }
          if (written !== expected) throw Error('Short sequential decode')
          for (let end = expected; end > 0;) {
            const start = Math.max(0, end - 2 * sound.rate)
            let at = start
            for await (const part of blocks(sound, start, end, () => true)) {
              for (let c = 0; c < 2; c++) for (let k = 0; k < part[c].length; k++) {
                const delta = Math.abs(part[c][k] - reference[c][at + k])
                if (delta !== 0) different++
                worst = Math.max(worst, delta)
              }
              at += part[0].length
              frames += part[0].length
            }
            if (at !== end) throw Error('Short reverse decode')
            end = start
          }
        }
        return { kind, frames, different, worst }
      }, kind, lengths)
      console.log(joins)
      assert.equal(joins.different, 0)
    }

    const worker = page.workers().find((w) => w.url().endsWith('/src/players/feeder.js'))
    assert.ok(worker)
    const heap = async () => {
      const { usedSize, backingStorageSize } = await worker.client.send('Runtime.getHeapUsage')
      return (usedSize + (backingStorageSize ?? 0)) / 2 ** 20
    }
    for (const kind of kinds) for (const speed of process.argv.includes('--quick') ? [8] : [1, 4, 8]) {
      let peak = 0
      const timer = setInterval(async () => { peak = Math.max(peak, await heap()) }, 250)
      const result = await page.evaluate(async (kind, speed, before) => {
        const { player, now } = /** @type {any} */ (window).cds
        const pause = (/** @type {number} */ ms) => new Promise((resolve) => setTimeout(resolve, ms))
        await player.play(kind, '3.' + kind)
        const timeout = performance.now() + 10000
        while (!now.playing || now.trackId !== '3.' + kind || !(player.position()?.at > 0)) {
          if (performance.now() > timeout) throw Error('No sound')
          await pause(10)
        }
        const { node, context } = player.output()
        const hz = context.sampleRate
        let capacity = 0
        let largest = 0
        let stalls = 0
        let history = Infinity
        let past = true
        const seen = new Set()
        function hear(/** @type {MessageEvent} */ { data }) {
          const { oldest, written, played, starved } = data
          capacity = Math.max(capacity, data.capacity)
          largest = Math.max(largest, written - oldest)
          if (starved) stalls++
          if (past && played < -5 * hz) history = Math.min(history, played - oldest)
          seen.add(now.trackId)
        }
        node.port.addEventListener('message', hear)
        if (!player.grab()) throw Error('Grab failed')
        await pause(250)
        const origin = player.position().tapeAt
        async function stroke(/** @type {number} */ rate, length = 42) {
          const start = performance.now()
          let distance = 0
          while (distance < length) {
            await pause(10)
            const time = performance.now()
            const next = Math.min(length, (time - start) * Math.abs(rate) / 1000)
            player.turn(Math.sign(rate) * (next - distance), time)
            distance = next
          }
          const live = player.position().tapeAt
          await pause(700)
          return live
        }
        const live = origin - await stroke(-speed)
        const travel = origin - player.position().tapeAt
        const title = navigator.mediaSession.metadata?.title
        past = false
        await stroke(-speed, before + origin - 42 + 0.25)
        const atStart = player.position().at
        await stroke(8, before + origin)
        const drift = player.position().tapeAt - origin
        player.release()
        await pause(1000)
        const resumed = player.position()
        node.port.removeEventListener('message', hear)
        await player.pause()
        return { kind, speed, live, travel, atStart, total: origin + before - atStart, drift, stalls, seen: [...seen], title, rate: resumed.rate, history: history / hz, capacityMiB: capacity * 8 / 2 ** 20, usedMiB: largest * 8 / 2 ** 20 }
      }, kind, speed, (lengths[0] + lengths[1] + lengths[2]) / hz).finally(() => clearInterval(timer))
      await worker.client.send('HeapProfiler.collectGarbage')
      console.log({ ...result, peakWorkerMiB: peak, retainedWorkerMiB: await heap() })
      assert.ok(result.atStart < 0.001)
      assert.ok(Math.abs(result.travel - 42) < 0.001 && Math.abs(result.drift) < 0.001)
      assert.equal(result.stalls, 0)
      assert.equal(result.title, kind + '0')
      assert.equal(result.rate, 1)
      assert.equal(result.seen.length, 4)
      assert.ok(result.usedMiB <= result.capacityMiB && result.capacityMiB < 14)
    }
  } finally {
    await close()
  }
} finally {
  await rm(dir, { recursive: true, force: true })
}
