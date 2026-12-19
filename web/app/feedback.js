// What a thing done is heard as, and felt as on a telephone that can: always both together. It knows nothing of the
// page: it is given the recordings, who is silent and who asked for less movement, so the app can use it as it is.

/**
 * `loud`: how much of the recording's own loudness; `rate`: how many times faster, which makes it smaller; `first`:
 * seconds of it, when only its beginning is wanted; `feel`: milliseconds of vibration.
 * @typedef {{ sound: string, loud: number, rate?: number, first?: number, feel: number }} Action
 */
export const ACTIONS = /** @satisfies {Record<string, Action>} */ ({
  take: { sound: 'book-out', loud: 0.3, feel: 12 },
  next: { sound: 'cassette', loud: 0.22, rate: 1.5, first: 0.12, feel: 8 },
  open: { sound: 'game', loud: 1, feel: 15 },
  close: { sound: 'film', loud: 1, feel: 15 },
  button: { sound: 'game', loud: 0.16, rate: 1.9, first: 0.07, feel: 6 }
})
/** @typedef {keyof typeof ACTIONS} Name */

/** Milliseconds between one vibration and the next: closer, they are a buzz. */
const APART = 90

/**
 * @param {{ play: (action: Action) => boolean, vibrate?: ((ms: number) => unknown) | null, still?: () => boolean, now?: () => number }} how
 *   `play`: sounds it, and says whether it did: what is not heard is not felt; `still`: less movement was asked for
 * @returns {(name: Name) => void}
 */
export function createFeedback({ play, vibrate, still = () => false, now = () => performance.now() }) {
  let last = -Infinity
  return (name) => {
    const action = ACTIONS[name]
    if (!play(action) || !vibrate || still() || now() - last < APART) return
    last = now()
    vibrate(action.feel)
  }
}

/** Milliseconds without passing a disc, after which the next one counts again. */
const PAUSE = 250
/**
 * Tells when the row has come to another disc: once it is there and nobody holds it. Not for each one that goes by
 * under a finger, with a key held down or with a wheel that does not stop.
 * @param {() => number} [now] @returns {(goal: number, busy: boolean) => boolean}
 */
export function createSteps(now = () => performance.now()) {
  /** @type {number | null} */
  let at = null
  let passed = -Infinity
  return (goal, busy) => {
    if (busy || !Number.isInteger(goal)) return false
    const was = at
    at = goal
    if (was === null || was === goal) return false
    const close = now() - passed < PAUSE
    passed = now()
    return !close
  }
}

/**
 * Sounds the recordings in `context`. Never over the music, nor when the page is silent.
 * @param {AudioContext} context @param {Record<string, { data: Float32Array<ArrayBuffer>, gain: number }>} files
 * @param {{ playing: boolean }} music @param {{ muted: boolean, level: number }} volume @returns {(action: Action) => boolean}
 */
export const playIn = (context, files, music, volume) => ({ sound, loud, rate = 1, first }) => {
  const file = files[sound]
  if (!file || music.playing || volume.muted || !volume.level || context.state !== 'running') return false
  const buffer = context.createBuffer(1, file.data.length, context.sampleRate)
  buffer.copyToChannel(file.data, 0)
  const source = new AudioBufferSourceNode(context, { buffer, playbackRate: rate })
  const gain = new GainNode(context, { gain: loud * file.gain * volume.level ** 2 })
  source.connect(gain).connect(context.destination)
  source.start()
  if (first) {
    gain.gain.setTargetAtTime(0, context.currentTime + first * 0.6, first * 0.15)
    source.stop(context.currentTime + first * 1.6)
  }
  return true
}
