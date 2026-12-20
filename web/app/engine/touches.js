// The app's sounds and touches, fed with the recordings the page already decoded behind the door.
import { createTouches as createAppTouches } from '../../../src/touches.js'

/** @typedef {Parameters<typeof createAppTouches>[0]} Options */
/** @typedef {Awaited<ReturnType<Options['open']>>} Ready */

/** @type {(ready: Ready) => void} */
let give = () => {}
const ready = new Promise((/** @type {(ready: Ready) => void} */ resolve) => (give = resolve))
/** @type {ReturnType<typeof createAppTouches> | null} */
let current = null

/** Hands over the audio and recordings once the entrance is over. @param {Ready} audio */
export async function handTouches(audio) {
  give(audio)
  current?.prepare()
  await ready
  await Promise.resolve()
}

/** @param {Parameters<ReturnType<typeof createAppTouches>['did']>[0]} name */
export const didTouch = (name) => current?.did(name)

/** @type {typeof createAppTouches} */
export function createTouches(options) {
  current = createAppTouches({ ...options, open: () => ready })
  return current
}
