// How finely the page draws. The app draws the same for everybody away from the PC, and lightly. Here a telephone
// gets that, and a computer gets the plastic that bends what is behind it, down to the light one if it is slow.
import { phone } from './phone.js'
import { createQuality as createAppQuality, fineness, LEVELS, LIGHT as APP_LIGHT, shownOf as appShownOf } from '../../../src/quality.js'

/** @typedef {import('../../../src/quality.js').Level} Level */

export * from '../../../src/quality.js'
/** As many as the app's, which counts on them. From the third on, light at all its pixels looks better than bent at fewer, and takes less. */
export const LIGHT = phone ? APP_LIGHT : [LEVELS[0], LEVELS[2], ...APP_LIGHT.slice(0, 3)]
/** It starts where a telephone does, and not where the app would on a PC with no card. @param {number} levels */
export const createQuality = (levels) => createAppQuality(levels, phone ? 2 : 0)

/** The level the picture is being made for. @type {{ level: Level | null }} */
export const making = { level: null }
/** On a 4K screen the app stretches its picture itself, finely. That alone is too much for a weak card: there the browser does it. @param {number} own */
export const shownOf = (own) => (making.level?.clear ? fineness(own, making.level.sharp) : appShownOf(own))

/** Milliseconds a whole picture can take and still leave room for the browser's own work, sixty times a second. */
const ENOUGH = 14.5
/** How long a card may take to wake up before its slowness is believed. */
const WAKING = 250
/**
 * Finds the finest level this card can keep, before anybody sees a picture. Found out while the discs come, each level
 * down stops them for a tenth of a second. @param {any} cds
 */
export async function findLevel(cds) {
  const gl = /** @type {WebGL2RenderingContext} */ (cds.stage.renderer.getContext())
  const last = LIGHT.length - 1
  for (let level = 0; ;) {
    cds.quality.limit(level)
    cds.fit()
    let best = Infinity
    for (const from = performance.now(); best > ENOUGH && performance.now() - from < WAKING;) {
      await new Promise(requestAnimationFrame)
      const asked = performance.now()
      cds.render()
      gl.readPixels(0, 0, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, new Uint8Array(4)) // waits until it is drawn
      best = Math.min(best, performance.now() - asked)
    }
    if (best <= ENOUGH || level === last) return
    level = best > ENOUGH * 8 ? last : Math.min(last, level + (best > ENOUGH * 2.5 ? 2 : 1))
  }
}
