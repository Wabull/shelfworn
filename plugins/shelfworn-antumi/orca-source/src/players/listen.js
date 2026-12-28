// Runs inside the browser's audio thread: tells the page how strong each band of what sounds is. Nothing
// comes out of it.
import { createBank } from './bank.js'

const EVERY = 4 // pieces of 128 samples

class Listen extends AudioWorkletProcessor {
  turn = 0
  over = false
  nothing = new Float32Array(128)

  /** @param {{ processorOptions: { n: number } }} how */
  constructor({ processorOptions: { n } }) {
    super()
    this.bank = createBank(sampleRate, n)
    this.port.onmessage = () => (this.over = true)
  }

  /** @param {Float32Array[][]} inputs */
  process([[left = this.nothing, right = left]]) {
    this.bank.take(left, right)
    if (++this.turn % EVERY === 0) {
      const notes = this.bank.tell()
      this.port.postMessage({ at: currentTime + left.length / sampleRate, notes }, [notes.buffer])
    }
    return !this.over
  }
}
registerProcessor('listen', Listen)
