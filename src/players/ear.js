// Listens to what sounds without touching it: a branch off the sound that ends here.
import { delays, SILENT } from './bank.js'

const SEEN = 0.018 // seconds a picture takes from being asked for to being seen

/** Keeps what was heard until it is time for it. @param {number} n bands */
export function createWait(n) {
  const late = delays(n)
  /** @type {{ at: number, notes: Float32Array }[]} */
  const kept = []
  const out = new Float32Array(n).fill(SILENT)
  return {
    /** @param {number} at the moment its last sample has @param {Float32Array} notes */
    put(at, notes) {
      kept.push({ at, notes })
      while (kept.length > 2 && kept[0].at < at - 2) kept.shift()
    },
    /** What each band was at a moment, in decibels: the low ones are told later than they sound, so they are looked for later. @param {number} at */
    tell(at) {
      for (let i = 0, k = kept.length - 1; i < n; i++) {
        k = kept.length - 1
        while (k > 0 && kept[k].at > at + late[i]) k--
        if (k >= 0) out[i] = kept[k].at > at + late[i] ? SILENT : kept[k].notes[i]
      }
      return out
    }
  }
}

/** @param {AudioContext} context @param {AudioNode} node what to listen to @param {number} n bands */
export function createEar(context, node, n) {
  const wait = createWait(n)
  /** @type {AudioWorkletNode | null} */
  let tap = null
  let stopped = false
  context.audioWorklet.addModule('/src/players/listen.js').then(() => {
    if (stopped) return
    tap = new AudioWorkletNode(context, 'listen', { processorOptions: { n } })
    tap.port.onmessage = ({ data }) => wait.put(data.at, data.notes)
    node.connect(tap)
  }, (error) => stopped || console.error(error)) // without it the discs rest, and the music goes on
  return {
    n,
    /** Whether the output it listened to is gone: music of another rate needs another. */
    over: () => context.state === 'closed',
    /** What sounds now for whoever is in front of the speakers: the sound is on its way to them for a while. */
    hear: () => wait.tell(context.currentTime - (context.outputLatency || 0) + SEEN),
    stop() {
      stopped = true
      if (!tap) return
      node.disconnect(tap)
      tap.port.postMessage('stop')
    }
  }
}
