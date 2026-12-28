// SPDX-License-Identifier: GPL-3.0-or-later
// Turns wheel events into whole steps. A mouse wheel sends one large step per notch, a
// touchpad dozens of small ones: counted by distance, both go equally far.

const NOTCH = 100 // pixels of a mouse's notch, on a screen at 100%
const JUMP = 30 // a movement that begins with at least so many is a mouse's, at up to 300%: fingers begin with a few
const LINE = 30 // pixels of a line, for the browsers that count in lines
const PAUSE = 250 // milliseconds without turning that end a movement

/**
 * @param {number} distance pixels of turning per step
 * @param {number} [most] steps one event may give
 */
export function createWheelSteps(distance, most = 1) {
  let rest = 0
  let last = -Infinity
  let notch = 0
  /** @param {{ deltaX?: number, deltaY?: number, deltaMode?: number, timeStamp?: number }} event @returns {number} */
  return (event) => {
    const x = event.deltaX || 0
    const y = event.deltaY || 0
    const pixels = (Math.abs(x) > Math.abs(y) ? x : y) * (event.deltaMode ? LINE : 1)
    const at = event.timeStamp ?? 0
    if (at - last > PAUSE) {
      rest = 0
      notch = Math.abs(pixels) >= JUMP ? Math.abs(pixels) : 0
    }
    last = at
    // On a screen at 200% a notch has only 50 pixels: a mouse is counted by its notches, and fingers by how far they go.
    const delta = notch ? (pixels / notch) * NOTCH : pixels
    if (delta * rest < 0) rest = 0
    rest += delta
    const steps = Math.trunc(rest / distance)
    if (Math.abs(steps) >= most) {
      rest = 0
      return Math.sign(steps) * most
    }
    rest -= steps * distance
    return steps || 0
  }
}
