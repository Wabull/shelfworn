import { test } from 'node:test'
import { strict as assert } from 'node:assert'
import { scratchSample } from '../src/players/scratch-sample.js'

test('band-limited sampler follows forward and reverse positions', () => {
  const read = (i) => Math.sin(2 * Math.PI * i / 64)
  for (const rate of [1, 0.5, -1]) {
    for (let n = 0; n < 100; n++) {
      const pos = 128 + n * rate
      assert.ok(Math.abs(scratchSample(read, pos, 0, rate) - Math.sin(2 * Math.PI * pos / 64)) < 0.002)
    }
  }
})

test('fast playback attenuates frequencies above its new Nyquist limit', () => {
  const read = (i) => Math.sin(2 * Math.PI * 0.4 * i)
  let power = 0
  for (let n = 0; n < 256; n++) power += scratchSample(read, 100 + n * 2, 0, 2) ** 2
  assert.ok(power / 256 < 0.001)
})
