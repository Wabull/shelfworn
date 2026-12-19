import assert from 'node:assert/strict'
import test from 'node:test'
import { ACTIONS } from '../src/feedback.js'
import { createTouches, levelUnder } from '../src/touches.js'

/** An app with an audio that writes down what it is asked to sound. */
function app({ state = 'running', wakes = 0 } = {}) {
  let time = 0
  /** @type {{ loud: number, rate: number }[]} */
  const heard = []
  class Node {
    /** @param {unknown} _ @param {any} options */
    constructor(_, options) {
      Object.assign(this, options)
      this.options = options
      this.gain = { value: options.gain, setTargetAtTime() {} }
    }
    /** @param {Node} to */
    connect(to) {
      this.to = to
      return to
    }
    start() {
      heard.push({ loud: /** @type {any} */ (this.to).options.gain, rate: this.options.playbackRate })
    }
    stop() {}
  }
  Object.assign(globalThis, { AudioBufferSourceNode: Node, GainNode: Node })
  const context = {
    state, currentTime: 0, sampleRate: 48000, destination: { connect() {} },
    createBuffer: () => ({ copyToChannel() {} }),
    async resume() {
      await null
      time += wakes
      context.state = 'running'
    },
    suspend: async () => (context.state = 'suspended')
  }
  const files = Object.fromEntries(Object.values(ACTIONS).map(({ sound }) => [sound, { data: new Float32Array(8), gain: 1 }]))
  const sound = { level: 1, muted: false }
  const now = { playing: false }
  let on = true
  const touches = createTouches({ sound, now, on: () => on, rest: 50, clock: () => time, open: async () => /** @type {any} */ ({ context, files }) })
  const is = { id: /** @type {string | null} */ (null), opened: false, goal: 0, busy: false }
  return { heard, sound, now, context, touches, turn: (/** @type {boolean} */ to) => (on = to), see: (change = {}) => touches.look(Object.assign(is, change)) }
}
const soon = (ms = 0) => new Promise((resolve) => setTimeout(resolve, ms))

test('taking a case, opening it, closing it and coming to another are heard; a picture with nothing new is not', async () => {
  const { heard, touches, see } = app()
  see()
  touches.prepare()
  await soon()
  touches.wake()
  await soon()
  see({ id: 'a' })
  see({ opened: true })
  see({ opened: false })
  see({ id: null })
  see({ goal: 1 })
  see()
  assert.deepEqual(heard.map(({ rate }) => rate), [1, 1, 1, ACTIONS.next.rate])
})

test('quieter still while a disc sounds, and none when it is muted or turned off', async () => {
  const { heard, sound, now, touches, turn } = app()
  touches.prepare()
  await soon()
  touches.wake()
  await soon()
  touches.did('open')
  now.playing = true
  touches.did('open')
  assert.ok(heard[1].loud < heard[0].loud / 3 && heard[1].loud > 0, 'under the music')
  assert.ok(heard[0].loud < 1, 'and never at the whole volume')
  sound.muted = true
  touches.did('open')
  sound.muted = false
  turn(false)
  touches.did('open')
  assert.equal(heard.length, 2)
  assert.equal(levelUnder({ level: 0, muted: false }, false), 0)
})

test('until something is touched the audio sleeps, and bringing it sounds nothing', async () => {
  const { heard, context, touches } = app()
  touches.prepare()
  await soon()
  assert.deepEqual([context.state, heard.length], ['suspended', 0])
})

test('asleep, it wakes for the next touch, and what would be heard late is not heard', async () => {
  const quick = app({ state: 'suspended', wakes: 20 })
  quick.touches.prepare()
  await soon()
  quick.touches.did('open')
  await soon()
  assert.equal(quick.heard.length, 1)
  await soon(120)
  assert.equal(quick.context.state, 'suspended', 'nobody touches anything: it goes back to sleep')

  const slow = app({ state: 'suspended', wakes: 180 })
  slow.touches.prepare()
  await soon()
  slow.touches.did('open')
  await soon()
  assert.equal(slow.heard.length, 0)
})
