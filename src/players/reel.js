// Runs inside the browser's audio thread: plays the sound it is handed as one continuous tape.
// Albums whose tracks run into each other stay whole, because a track's end is not an event here.

class Reel extends AudioWorkletProcessor {
  /** @type {Float32Array[][]} */
  queue = []
  at = 0
  played = 0
  turn = 0
  session = 0
  ending = false
  /** Straight from the worker that decodes. @type {MessagePort | null} */
  feeder = null

  constructor() {
    super()
    const hear = (/** @type {MessageEvent} */ { data }) => {
      if (data.feeder) {
        const feeder = /** @type {MessagePort} */ (data.feeder)
        feeder.onmessage = hear
        this.feeder = feeder
      } else if (data.start !== undefined) Object.assign(this, { queue: [], at: 0, played: 0, ending: false, session: data.start })
      else if (data.session !== this.session) return
      else if (data.end) this.ending = true
      else this.queue.push(data.sound)
    }
    this.port.onmessage = hear
  }

  /** @param {Float32Array[][]} _ @param {Float32Array[][]} outputs */
  process(_, [out]) {
    let filled = 0
    while (filled < out[0].length && this.queue.length) {
      const sound = this.queue[0]
      const n = Math.min(out[0].length - filled, sound[0].length - this.at)
      out.forEach((channel, c) => channel.set((sound[c] ?? sound[0]).subarray(this.at, this.at + n), filled))
      filled += n
      this.at += n
      if (this.at === sound[0].length) {
        this.queue.shift()
        this.at = 0
      }
    }
    this.played += filled
    const done = this.ending && !this.queue.length
    if (done || ++this.turn % 16 === 0) {
      const told = { session: this.session, played: this.played, starved: filled < out[0].length && !done, done }
      this.port.postMessage(told)
      this.feeder?.postMessage(told)
    }
    if (done) this.ending = false
    return true
  }
}
registerProcessor('reel', Reel)
