// The small sounds of what the hand does in the app, each with its touch on a telephone that can. What each thing is
// heard as, and when coming to a disc counts, is in feedback.js, which the page of Shelfworn uses too.
import { createFeedback, createSteps, playIn } from './feedback.js'

/** How much of the volume they have: under what the page gives them, and far under a disc that sounds. */
const SOFT = 0.6
const UNDER = 0.3
/** Milliseconds a sound may wait for the audio to wake. After that it would be heard as another thing. */
const LATE = 120

/** The volume they are heard at. @param {{ level: number, muted: boolean }} sound @param {boolean} playing */
export const levelUnder = ({ level, muted }, playing) => (muted ? 0 : level * (playing ? UNDER : SOFT))

/**
 * @param {{
 *   sound: { level: number, muted: boolean }, now: { playing: boolean }, on: () => boolean,
 *   open: () => Promise<{ context: AudioContext, files: Parameters<typeof playIn>[1] }>,
 *   vibrate?: ((ms: number) => unknown) | null, still?: () => boolean, rest?: number, clock?: () => number
 * }} app `open`: the audio and the recordings; `rest`: milliseconds without one after which the audio sleeps
 */
export function createTouches({ sound, now, on, open, vibrate, still, rest = 15000, clock = () => performance.now() }) {
  /** @type {{ context: AudioContext, feel: ReturnType<typeof createFeedback> } | null} */
  let ears = null
  /** @type {Promise<void> | null} */
  let opening = null
  let sleep = /** @type {ReturnType<typeof setTimeout> | undefined} */ (undefined)
  const steps = createSteps()
  /** @type {{ id: string | null, opened: boolean }} */
  const was = { id: null, opened: false }

  /** Brings the audio and leaves it asleep. It stops the page for some 40 ms, so it is for when nothing moves. */
  function prepare() {
    if (!on()) return
    opening ??= open().then(({ context, files }) => {
      const play = playIn(context, files, { playing: false }, { muted: false, get level() { return levelUnder(sound, now.playing) } })
      ears = { context, feel: createFeedback({ play, vibrate, still }) }
      void context.suspend()
    }).catch((error) => console.warn('No sounds for what the hand does:', error))
  }
  /** Ready for what the hand is about to do: no browser gives audio before it touches something. */
  function wake() {
    if (!on() || !ears) return
    if (ears.context.state !== 'running') void ears.context.resume()
    clearTimeout(sleep)
    sleep = setTimeout(() => void ears?.context.suspend(), rest)
  }

  /** @param {Parameters<ReturnType<typeof createFeedback>>[0]} name */
  function did(name) {
    if (!on()) return
    wake()
    if (!ears) return
    const { context, feel } = ears
    if (context.state === 'running') return feel(name)
    const asked = clock()
    void context.resume().then(() => clock() - asked < LATE && feel(name))
  }

  return {
    prepare, wake, did,
    /** Called before each picture: says what changed in it. @param {{ id: string | null, opened: boolean, goal: number, busy: boolean }} is */
    look({ id, opened, goal, busy }) {
      if (id !== was.id) {
        if (id && !busy) did('take')
      } else if (opened !== was.opened) did(opened ? 'open' : 'close')
      if (steps(goal, busy) && !id) did('next')
      Object.assign(was, { id, opened })
    }
  }
}
