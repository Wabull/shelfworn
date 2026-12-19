// What the picture frames at each moment: a whole view, one case, or a case that leaves room for a page's words.
import { restIn } from '../../src/layouts.js'
import { framing, NEEDS } from './engine/framing.js'

/** The two cases that are also pages. */
export const PAGES = /** @type {const} */ (['support', 'download'])
/** @typedef {typeof PAGES[number]} Page */
export const isPage = (/** @type {string | undefined} */ id) => PAGES.some((p) => p === id)

/**
 * An open case in a tall window, as the app leaves it, in heights of the window: how wide and how high it is, and
 * how far above the middle. In a window narrower than half its height it is as small as if that were its height.
 */
const STANDING = { wide: 0.417, high: 0.881, up: 0.028 }
const TOP = 55 // pixels the tabs take
const BOTTOM = 62 // and the buttons
/** With words on its lid, which goes on below the window. site.css puts the words there with these same numbers. */
const ON_LID = { across: 0.92, high: 0.46, top: 44 }
/** In a wide window the open case lies, its lid is the left half, and it comes near enough to fill the picture. */
const LYING = { wide: 0.9, needs: 0.97 }
const FILLS = { across: 0.86, high: 1.6, down: 0.02 }

/**
 * Where an open case stands in a tall window. The words of a page are read over its lid, so it goes up with them as
 * they are scrolled, and comes nearer, so that the lid still reaches the bottom of the window.
 * @param {number} w @param {number} h @param {boolean} page @param {number} [read] pixels of the words already gone up @returns {import('./engine/framing.js').Moved} */
export function standing(w, h, page, read = 0) {
  const own = Math.min(h, 2 * w)
  const near = page ? Math.min(ON_LID.across * w, ON_LID.high * h) / (STANDING.wide * own) : Math.min(1, (h - TOP - BOTTOM) / (STANDING.high * own))
  const lid = (STANDING.high * own * near) / 2
  const middle = page ? Math.max(0, ON_LID.top + lid - Math.max(0, read)) : (TOP + h - BOTTOM) / 2
  const z = page && read > 0 ? near * Math.max(1, (h + 12 - middle) / lid) : near
  return { x: 0, y: 1 - (2 * middle) / h - 2 * STANDING.up * (own / h) * z, z }
}

/** How near an open case comes in a wide window. @param {number} w @param {number} h @returns {import('./engine/framing.js').Moved} */
const lying = (w, h) => ({ x: 0, y: -FILLS.down, z: Math.min(FILLS.across * w, FILLS.high * h) / (LYING.wide * Math.min(h, w / LYING.needs)) })

/** @param {any} cds */
export function frameFor(cds) {
  const { state } = cds
  framing.needs = () => {
    if (state.chosen || cds.serpent.here()) return null
    const mix = cds.mixAt(Math.round(state.goal))
    return Object.entries(mix).reduce((sum, [view, part]) => sum + /** @type {number} */ (part) * NEEDS[view], 0)
  }
  framing.moved = () => {
    const c = state.chosen
    const page = isPage(c?.album.id)
    const tall = restIn(innerWidth / innerHeight).tall
    if (!c) return { x: 0, y: 0, z: 1 }
    const { y, z } = tall ? standing(innerWidth, innerHeight, page, page ? document.getElementById(`${c.album.id}-words`)?.scrollTop : 0) : lying(innerWidth, innerHeight)
    return { x: 0, y: y * c.open, z: 1 + (z - 1) * c.open }
  }
}
