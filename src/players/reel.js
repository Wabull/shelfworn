// One continuous tape on the audio thread. Positions are absolute sample numbers, even
// after the ring wraps. Track marks only limit the hand, never ordinary gapless playback.
import { scratchFrame } from './scratch-sample.js'
import { MAX_RATE, CATCH_LOW_RATE, CATCH_HIGH_RATE, TAU_COAST, TAU_UP } from '../dj-feel.js'

const HISTORY = 20
const FOLLOW = 1 - Math.exp(-1 / (0.003 * sampleRate))
const FADE = 1 / (0.003 * sampleRate)
const COAST = 1 - Math.exp(-1 / (TAU_COAST * sampleRate))
const CATCH = 1 - Math.exp(-1 / (TAU_UP * sampleRate))

export class Reel extends AudioWorkletProcessor {
  /** @type {Float32Array[]} */
  ring = []
  /** A decoder burst can exceed the feeder's lookahead. Never overwrite unheard music.
   * @type {Float32Array[][]} */
  pending = []
  offset = 0
  written = 0
  played = 0
  /** @type {number[]} */
  marks = []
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
  low = 0
  high = Infinity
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
        const size = (HISTORY + (data.ahead ?? 12) + 1) * sampleRate
        if (this.ring[0]?.length !== size) this.ring = [new Float32Array(size), new Float32Array(size)]
        this.session = data.start
        this.pending.length = this.marks.length = 0
        this.offset = this.written = this.played = this.glide = this.tail = 0
        this.gain = this.rate = 1
        this.held = this.ending = false
      } else if (data.session !== this.session) return
      else if (data.track !== undefined) {
        this.marks.push(data.track)
        if (this.held && data.track > this.played) this.high = Math.min(this.high, data.track - 1)
      } else if (data.end) this.ending = true
      else if (data.sound) {
        this.pending.push(data.sound)
        this.fill()
      } else if (data.grab && this.played < this.written) {
        this.held = true
        this.glide = this.tail = this.speed = 0
        this.last = NaN
        this.low = Math.max(this.oldest, this.marks.findLast((at) => at <= this.played) ?? 0)
        this.high = (this.marks.find((at) => at > this.played) ?? Infinity) - 1
        this.target = this.cursor = this.played
      } else if (this.held && data.deltaSeconds !== undefined) this.turn(data.deltaSeconds, data.atMilliseconds)
      else if (this.held && data.release) {
        this.held = false
        // The final pointer move and lift can arrive in the same render quantum.
        // Finish at most one event before letting the motor take over.
        this.tail = this.cursor === this.target ? 0 : Math.round(0.024 * sampleRate)
        this.glide = -1
      }
    }
    this.port.onmessage = hear
  }

  get oldest() {
    return Math.max(0, this.written - this.ring[0].length)
  }

  fill() {
    const size = this.ring[0].length
    const limit = Math.floor(this.played) + size - HISTORY * sampleRate
    while (this.pending.length && this.written < limit) {
      const sound = this.pending[0]
      const at = this.written % size
      const n = Math.min(sound[0].length - this.offset, size - at, limit - this.written)
      for (let c = 0; c < 2; c++) this.ring[c].set((sound[c] ?? sound[0]).subarray(this.offset, this.offset + n), at)
      this.written += n
      if ((this.held || this.tail) && this.low < this.oldest) {
        this.low = this.oldest
        this.target = Math.max(this.target, this.low)
        this.cursor = Math.max(this.cursor, this.low)
      }
      this.offset += n
      if (this.offset === sound[0].length) {
        this.pending.shift()
        this.offset = 0
      }
    }
  }

  /** @param {number} seconds @param {number} stamp */
  turn(seconds, stamp) {
    // Spread an event over its own interval. Keep the distance still owed if the next
    // event comes early. Bound catch-up after a long pause or a stalled page.
    const ms = Number.isNaN(this.last) ? 8 : Math.min(24, Math.max(4, stamp - this.last))
    this.last = stamp
    this.target = Math.min(this.high, this.written - 1, Math.max(this.low, this.target + seconds * sampleRate))
    this.speed = Math.min(MAX_RATE, Math.abs(this.target - this.cursor) * 1000 / (ms * sampleRate))
  }

  /** @param {Float32Array[]} out @param {number} i */
  scratch(out, i) {
    if (this.gain) {
      const low = this.held ? this.low : this.oldest
      const high = this.held ? Math.min(this.high, this.written - 1) : this.written - 1
      scratchFrame(this.ring, low, high, this.played, this.rate, this.gain, out, i)
    }
    if (this.held || this.tail) {
      const step = Math.max(-this.speed, Math.min(this.speed, this.target - this.cursor))
      this.cursor += step
      if (this.tail) this.tail = this.cursor === this.target ? 0 : this.tail - 1
      // A 3 ms one-pole on position smooths speed too, without accumulating drift.
      this.rate = FOLLOW * (this.cursor - this.played)
      if (Math.abs(this.rate) < 1e-6 && !step) this.rate = 0
    } else if (this.glide < 0) {
      // The motion module's motor, evaluated at audio rate without per-sample objects.
      const coast = this.rate < CATCH_LOW_RATE || this.rate > CATCH_HIGH_RATE
      this.rate += (1 - this.rate) * (coast ? COAST : CATCH)
      if (this.played + this.rate < Math.max(this.low, this.oldest)) this.rate = 0
      if (Math.abs(1 - this.rate) < 0.0005) this.glide = Math.round(sampleRate * 0.001)
    } else {
      // Land on a whole sample. Distribute the sub-sample correction over the last
      // millisecond so the next block can go straight back to exact copies.
      this.rate = 1 + (Math.round(this.played) - this.played) / this.glide
      this.glide--
    }
    const stopping = Math.abs(this.rate) < 0.02 || (this.rate > 0 && this.written - this.played <= this.rate / FADE)
    this.gain = Math.max(0, Math.min(1, this.gain + (stopping ? -FADE : FADE)))
    this.played = Math.max(this.held ? this.low : this.oldest, Math.min(this.written, this.played + this.rate))
    if (!this.held && !this.glide) {
      this.played = Math.round(this.played)
      this.rate = 1
    }
  }

  /** @param {Float32Array[][]} _ @param {Float32Array[][]} outputs */
  process(_, [out]) {
    if (this.pending.length) this.fill()
    const returning = this.glide !== 0
    let filled = 0
    const length = out[0].length
    while (filled < length && this.played < this.written) {
      if (this.held || this.glide) this.scratch(out, filled++)
      else {
        const size = this.ring[0].length
        const at = this.played % size
        const n = Math.min(length - filled, size - at, this.written - this.played)
        for (let c = 0; c < 2; c++) out[c].set(this.ring[c].subarray(at, at + n), filled)
        this.played += n
        filled += n
      }
    }
    const done = this.ending && this.played >= this.written && !this.pending.length && !this.held
    const scratching = this.held || this.glide !== 0
    const regular = ++this.blocks % 16 === 0
    if (done || regular || (scratching ? this.blocks % 2 === 0 : returning)) {
      const told = { session: this.session, played: this.played, rate: this.rate, scratching, starved: filled < length && !done, done }
      this.port.postMessage(told)
      if (regular || done) this.feeder?.postMessage(told)
    }
    if (done) this.ending = false
    return true
  }
}
registerProcessor('reel', Reel)
