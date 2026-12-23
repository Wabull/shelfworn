// One continuous interval of decoded album frames. Zero is the beginning of the song
// selected at start or seek. Earlier songs have negative positions.
import { scratchFrame } from './scratch-sample.js'
import { MAX_RATE, CATCH_LOW_RATE, CATCH_HIGH_RATE, TAU_COAST, TAU_UP } from '../dj-feel.js'
import { capacity } from './window.js'

const FOLLOW = 1 - Math.exp(-1 / (0.003 * sampleRate))
const FADE = 1 / (0.003 * sampleRate)
const COAST = 1 - Math.exp(-1 / (TAU_COAST * sampleRate))
const CATCH = 1 - Math.exp(-1 / (TAU_UP * sampleRate))

export class Reel extends AudioWorkletProcessor {
  /** @type {Float32Array[]} */
  ring = []
  oldest = 0
  written = 0
  played = 0
  session = 0
  ending = false
  blocks = 0
  /** @type {MessagePort | null} */
  feeder = null

  held = false
  // Negative while the motor catches up, then the number of frames to align to PCM.
  glide = 0
  tail = 0
  rate = 1
  gain = 1
  target = 0
  cursor = 0
  speed = 0
  last = NaN

  constructor() {
    super()
    const hear = (/** @type {MessageEvent} */ { data }) => {
      if (data.feeder) {
        this.feeder = /** @type {MessagePort} */ (data.feeder)
        this.feeder.onmessage = hear
      } else if (data.start !== undefined) {
        const size = capacity(data.ahead, sampleRate)
        if (this.ring[0]?.length !== size) this.ring = [new Float32Array(size), new Float32Array(size)]
        this.session = data.start
        this.oldest = this.written = this.played = data.at ?? 0
        this.glide = this.tail = 0
        this.gain = this.rate = 1
        this.held = this.ending = false
      } else if (data.session !== this.session) return
      else if (data.end) this.ending = true
      else if (data.sound) this.store(data.at, data.sound)
      else if (data.grab && this.played < this.written) {
        this.held = true
        this.glide = this.tail = this.speed = 0
        this.last = NaN
        this.target = this.cursor = this.played
      } else if (this.held && data.deltaSeconds !== undefined) this.turn(data.deltaSeconds, data.atMilliseconds)
      else if (data.settle) {
        // Nobody hears it by now: whatever the hand was doing is over, and what comes next is plain music.
        this.held = false
        this.glide = this.tail = 0
        this.rate = this.gain = 1
        this.played = Math.round(this.played)
      } else if (this.held && data.release) {
        this.held = false
        // The final pointer move and lift can arrive in the same render quantum.
        // Finish at most one event before letting the motor take over.
        this.tail = this.cursor === this.target ? 0 : Math.round(0.024 * sampleRate)
        this.glide = -1
        if (data.still) {
          // It stays under the hand, where it is, until it has stopped.
          this.target = this.cursor
          this.tail = -Math.round(0.018 * sampleRate)
        }
      }
    }
    this.port.onmessage = hear
  }

  // A refill arrives in forward sample order, abutting either end of the live interval.
  // The feeder leaves room on the far side for a direction change while a read is in flight.
  /** @param {number} at @param {Float32Array[]} sound */
  store(at, sound) {
    const size = this.ring[0].length
    const end = at + sound[0].length
    if (at === this.written) {
      this.written = end
      this.oldest = Math.max(this.oldest, end - size)
    } else if (end === this.oldest) {
      this.oldest = at
      if (this.written > at + size) {
        this.written = at + size
        this.ending = false
      }
    } else return
    const start = (at % size + size) % size
    const n = Math.min(size - start, end - at)
    for (let c = 0; c < 2; c++) {
      const plane = sound[c] ?? sound[0]
      this.ring[c].set(plane.subarray(0, n), start)
      if (n < plane.length) this.ring[c].set(plane.subarray(n))
    }
    if (this.held || this.tail) {
      this.target = this.clamp(this.target)
      this.cursor = this.clamp(this.cursor)
    }
  }

  /** @param {number} at */
  clamp(at) {
    return Math.max(this.oldest, Math.min(this.written - 1, at))
  }

  /** @param {number} seconds @param {number} stamp */
  turn(seconds, stamp) {
    // Spread an event over its own interval. Keep the distance still owed if the next
    // event comes early. Bound catch-up after a long pause or a stalled page.
    const ms = Number.isNaN(this.last) ? 8 : Math.min(24, Math.max(4, stamp - this.last))
    this.last = stamp
    this.target = this.clamp(this.target + seconds * sampleRate)
    this.speed = Math.min(MAX_RATE, Math.abs(this.target - this.cursor) * 1000 / (ms * sampleRate))
  }

  /** @param {Float32Array[]} out @param {number} i */
  scratch(out, i) {
    if (this.gain) scratchFrame(this.ring, this.oldest, this.written - 1, this.played, this.rate, this.gain, out, i)
    if (this.held || this.tail) {
      const step = Math.max(-this.speed, Math.min(this.speed, this.target - this.cursor))
      this.cursor += step
      if (this.tail < 0) this.tail++
      else if (this.tail) this.tail = this.cursor === this.target ? 0 : this.tail - 1
      // A 3 ms one-pole on position smooths speed too, without accumulating drift.
      this.rate = FOLLOW * (this.cursor - this.played)
      if (Math.abs(this.rate) < 1e-6 && !step) {
        this.rate = 0
        this.played = this.cursor
      }
    } else if (this.glide < 0) {
      // The motion module's motor, evaluated at audio rate without per-sample objects.
      const coast = this.rate < CATCH_LOW_RATE || this.rate > CATCH_HIGH_RATE
      this.rate += (1 - this.rate) * (coast ? COAST : CATCH)
      if (this.rate < 0) this.rate = Math.max(this.rate, (this.oldest - this.played) * FOLLOW)
      if (Math.abs(1 - this.rate) < 0.0005) this.glide = Math.round(sampleRate * 0.001)
    } else {
      // Land on a whole sample. Distribute the sub-sample correction over the last
      // millisecond so the next block can go straight back to exact copies.
      this.rate = 1 + (Math.round(this.played) - this.played) / this.glide
      this.glide--
    }
    const room = this.rate < 0 ? this.played - this.oldest : this.written - this.played
    const stopping = Math.abs(this.rate) < 0.02 || room <= Math.abs(this.rate) / FADE
    this.gain = Math.max(0, Math.min(1, this.gain + (stopping ? -FADE : FADE)))
    this.played = Math.max(this.oldest, Math.min(this.written, this.played + this.rate))
    if (!this.held && !this.glide) {
      this.played = Math.round(this.played)
      this.rate = 1
    }
  }

  /** @param {Float32Array[][]} _ @param {Float32Array[][]} outputs */
  process(_, [out]) {
    const returning = this.glide !== 0
    let filled = 0
    const length = out[0].length
    while (filled < length && this.played < this.written) {
      if (this.held || this.glide) this.scratch(out, filled++)
      else {
        const size = this.ring[0].length
        const at = (this.played % size + size) % size
        const n = Math.min(length - filled, size - at, this.written - this.played)
        for (let c = 0; c < 2; c++) out[c].set(this.ring[c].subarray(at, at + n), filled)
        this.played += n
        filled += n
      }
    }
    // Thrown to where there is nothing more yet: it does not go on flying when there is.
    if (this.glide < 0 && filled < length) this.rate = Math.min(1, this.rate)
    const done = this.ending && this.played >= this.written && !this.held
    const scratching = this.held || this.glide !== 0
    const regular = ++this.blocks % 16 === 0
    if (done || regular || (scratching ? this.blocks % 2 === 0 : returning)) {
      const told = { session: this.session, played: this.played, oldest: this.oldest, written: this.written, capacity: this.ring[0]?.length, rate: this.rate, scratching, starved: filled < length && !done, done }
      this.port.postMessage(told)
      if (regular || done) this.feeder?.postMessage(told)
    }
    if (done) this.ending = false
    return true
  }
}
registerProcessor('reel', Reel)
