// Exercise the actual worklet with deterministic 128-frame callbacks, no sound device.
import assert from 'node:assert/strict'
import test from 'node:test'
import { freeSpinStep, TAU_UP, TAU_COAST } from '../src/dj-feel.js'

const hz = 48000
const block = 128
const period = 240 // 200 Hz. Quadrature on the right distinguishes forward from reverse.
Object.assign(globalThis, {
  sampleRate: hz,
  registerProcessor() {},
  AudioWorkletProcessor: class {
    port = { postMessage() {} }
  }
})
const { Reel } = await import('../src/players/reel.js')

function player() {
  const reel = new Reel()
  const send = (/** @type {object} */ data) => reel.port.onmessage?.(new MessageEvent('message', { data: { session: 1, ...data } }))
  send({ start: 1, ahead: 2 })
  const out = [new Float32Array(block), new Float32Array(block)]
  function render(n = 1) {
    for (let i = 0; i < n; i++) {
      out[0].fill(0)
      out[1].fill(0)
      reel.process([], [out])
    }
    return out
  }
  let stamp = 0
  function move(/** @type {number} */ rate) {
    stamp += 8
    send({ deltaSeconds: rate * 0.008, atMilliseconds: stamp })
    return render(3)
  }
  return { reel, send, move, render }
}

function tone() {
  const p = player()
  p.send({ sound: [0, 1].map((c) => Float32Array.from({ length: hz * 3 }, (_, i) => Math.sin(i * 2 * Math.PI / period + c * Math.PI / 2))) })
  p.render(hz / block)
  return p
}

test('untouched PCM is bit-exact across track marks, decoder bursts and ring wrap', () => {
  const { reel, send, render } = player()
  const all = Float32Array.from({ length: hz * 25 }, (_, i) => Math.sin(i * 314.159))
  for (const [a, b] of [[0, 137], [137, hz * 23 + 31], [hz * 23 + 31, all.length]]) {
    send({ track: a })
    send({ sound: [all.subarray(a, b)] })
  }
  send({ end: true })
  for (let i = 0; i < all.length; i += block) {
    for (const side of render()) assert.deepEqual(side, all.subarray(i, i + block))
  }
  assert.equal(reel.played, all.length)
  assert.equal(reel.ending, false)
  assert.ok(reel.oldest > 0)
  send({ start: 2 })
  send({ sound: [all] }) // stale session
  assert.equal(reel.written, 0)
  assert.ok(render()[0].every((v) => v === 0))
})

test('pitch, direction and hand travel follow signed event time, including silence', () => {
  const { reel, send, move, render } = tone()
  send({ grab: true })
  let position = reel.played
  for (const rate of [1, 2, 0.5, 0, -1]) {
    for (let i = 0; i < 30; i++) move(rate)
    const [l, r] = move(rate)
    position += 31 * 0.008 * hz * rate
    if (!rate) {
      assert.ok(l.every((v) => v === 0) && r.every((v) => v === 0))
    } else {
      const end = block - 1
      const phase = Math.atan2(l[end] * r[0] - r[end] * l[0], l[end] * l[0] + r[end] * r[0])
      const expected = end * rate * 2 * Math.PI / period
      assert.ok(Math.abs(Math.sin(phase - expected)) < 0.001 && Math.cos(phase - expected) > 0)
    }
    assert.ok(Math.abs(reel.rate - rate) < 0.001)
    render(24)
    assert.ok(Math.abs(reel.played - position) < 0.01)
  }
})

test('grab, reversal and release are continuous and resume at the new position', () => {
  const { reel, send, render } = tone()
  let previous = Math.sin((reel.played - 1) * 2 * Math.PI / period)
  let peak = 0
  function run(/** @type {number} */ n) {
    for (let k = 0; k < n; k++) for (const v of render()[0]) {
      peak = Math.max(peak, Math.abs(v - previous))
      previous = v
    }
  }
  send({ grab: true })
  run(12)
  let stamp = 0
  for (const rate of [2, -1]) for (let n = 0; n < 30; n++) {
    send({ deltaSeconds: rate * 0.008, atMilliseconds: stamp += 8 })
    run(3)
  }
  const at = reel.played
  send({ release: true })
  run(375)
  const expected = freeSpinStep(-1, 1, 1, { tauUp: TAU_UP, tauCoast: TAU_COAST, nominalSpeed: 1 })
  assert.ok(Math.abs(reel.played - at - expected.delta * hz) < 4)
  assert.equal(reel.rate, 1)
  assert.ok(peak < 0.06, `200 Hz at 2x, maximum sample step ${peak}`)
  const first = reel.played
  assert.equal(render()[0][0], Math.fround(Math.sin(first * 2 * Math.PI / period)))
})

test('a held hand stops at both track edges and can back away from either', () => {
  const { reel, send, move, render } = player()
  send({ sound: [new Float32Array(hz * 3).fill(0.5)] })
  send({ track: hz })
  send({ track: hz * 2 })
  render(500)
  send({ grab: true })
  for (const speed of [-4, 4, -4]) {
    for (let n = 0; n < 50; n++) move(speed)
    assert.ok(render(24)[0].every((v) => v === 0))
    assert.ok(Math.abs(reel.played - (speed < 0 ? hz : hz * 2 - 1)) < 0.01)
  }
})

test('a final move and a lift in the same callback still impart momentum', () => {
  const { reel, send, render } = tone()
  send({ grab: true })
  render(16)
  send({ deltaSeconds: -0.02, atMilliseconds: 150 })
  send({ release: true })
  render(10)
  assert.ok(reel.played < hz - 0.02 * hz && reel.rate < -1)
})

test('a wrapped reel stops on retained audio, then resumes without stale samples', () => {
  const { reel, send, render, move } = player()
  const music = new Float32Array(hz * 25).fill(0.4)
  music.fill(-0.9, 0, hz * 2)
  send({ sound: [music] })
  send({ end: true })
  render(22 * hz / block)
  send({ grab: true })
  send({ deltaSeconds: -30, atMilliseconds: 0 })
  render(3 * hz / block)
  assert.ok(Math.abs(reel.played - reel.oldest) < 0.01)
  assert.ok(render()[0].every((v) => v === 0))
  move(1)
  assert.ok(move(1)[0].every((v) => v > 0.39 && v < 0.41))
  send({ deltaSeconds: 30, atMilliseconds: 12 })
  render(4 * hz / block)
  assert.ok(Math.abs(reel.played - (music.length - 1)) < 0.01)
  assert.ok(render()[0].every((v) => v === 0))
  assert.equal(reel.ending, true)
  send({ release: true })
  render(10)
  assert.equal(reel.ending, false)
})

test('worklet CPU benchmark at 48 kHz stereo', (t) => {
  const { move, send, render } = tone()
  send({ grab: true })
  for (let n = 0; n < 100; n++) move(n % 100 < 50 ? 2 : -2)
  const start = process.cpuUsage()
  for (let n = 0; n < 500; n++) move(n % 100 < 50 ? 2 : -2)
  const cpu = process.cpuUsage(start)
  t.diagnostic(`4 s scratching took ${(cpu.user + cpu.system) / 1000} ms CPU, ${((cpu.user + cpu.system) / 40000).toFixed(2)}% of one core`)
  send({ release: true })
  render(375)
  const normal = performance.now()
  render(hz / block)
  t.diagnostic(`1 s ordinary playback took ${(performance.now() - normal).toFixed(2)} ms wall time`)
})
