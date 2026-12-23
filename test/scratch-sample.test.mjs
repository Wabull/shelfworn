import { test } from 'node:test'
import { strict as assert } from 'node:assert'
import { scratchFrame } from '../src/players/scratch-sample.js'

/** @param {number} cycles */
function tone(cycles) {
  const pcm = Float32Array.from({ length: 1024 }, (_, i) => Math.sin(2 * Math.PI * cycles * i))
  const out = [new Float32Array(1), new Float32Array(1)]
  return (/** @type {number} */ pos, /** @type {number} */ rate) => {
    scratchFrame([pcm, pcm], 0, pcm.length - 1, pos, rate, 1, out, 0)
    return out[0][0]
  }
}

test('band-limited sampler follows forward and reverse positions', () => {
  const sample = tone(1 / 64)
  for (const rate of [1, 0.5, -1]) {
    for (let n = 0; n < 100; n++) {
      const pos = 128 + n * rate
      assert.ok(Math.abs(sample(pos, rate) - Math.sin(2 * Math.PI * pos / 64)) < 0.002)
    }
  }
})

test('fast playback attenuates frequencies above its new Nyquist limit', () => {
  const sample = tone(0.4)
  let power = 0
  for (let n = 0; n < 256; n++) power += sample(100 + n * 2, 2) ** 2
  assert.ok(power / 256 < 0.001)
})
