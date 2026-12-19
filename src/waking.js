// How much to draw while the card wakes. A still picture costs nothing, so the card goes to sleep, at a
// tenth of its pace; and the first whole pictures of the next movement take it two or three turns of the
// screen each. So they are drawn light, which it can do asleep and which wakes it, until it answers soon.
// Pure: node --test can check it.

/** Milliseconds without a whole picture after which the card may be asleep. */
const REST = 700
/** A picture done within these many milliseconds of being asked for leaves room for more. */
export const SOON = 7
/** Pictures done soon before the next step. */
const SURE = 2
/** The most pictures at each step: a slow card is never soon, and one half awake does a whole picture just in time. */
const MOST = [Infinity, 60, 15, 60]

/**
 * 3: light; 2: light, with some work for nothing, as a card with time to spare does not wake further by itself;
 * 1: whole, but stretched simply; 0: whole. @typedef {0 | 1 | 2 | 3} Step
 */
export function createWaking() {
  /** @type {Step} */
  let step = 3
  let last = -Infinity
  let [soon, drawn] = [0, 0]
  return {
    /** The step a picture of something moving is drawn at. @param {number} now @returns {Step} */
    next(now) {
      if (now - last > REST) [step, soon, drawn] = [3, 0, 0]
      last = now
      if (++drawn > MOST[step]) [step, soon, drawn] = [step === 2 ? 1 : 0, 0, 1]
      return step
    },
    /** Whether a picture drawn at a step was done soon. @param {Step} at @param {boolean} inTime */
    done(at, inTime) {
      if (!step || at !== step) return
      soon = inTime ? soon + 1 : 0
      if (soon >= SURE) [step, soon, drawn] = [/** @type {Step} */ (step - 1), 0, 0]
    }
  }
}
