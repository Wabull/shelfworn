// What the page needs from whatever makes the sound. Two do it: the page itself, and AIMP.
import { aimpPlayer } from './aimp.js'
import { directPlayer } from './direct.js'

/**
 * @typedef {{ playing: boolean, albumId: string | null, trackId: string | null }} Now the truth, not the wish: `playing` is sound coming out
 * @typedef {{ changed: (now: Now) => void, trouble: (text: string) => void }} Listener
 * @typedef {{
 *   play: (albumId: string, trackId?: string) => Promise<void>,
 *   pause: () => Promise<void>,
 *   resume: () => Promise<void>,
 *   skip: (by: 1 | -1) => Promise<void>,
 * }} Player `play` goes through the album in order, from the track named to the end
 */

/** @type {Record<string, (listener: Listener) => Player>} */
const KINDS = { direct: directPlayer, aimp: aimpPlayer }

/** @param {string} kind @param {Listener} listener */
export const createPlayer = (kind, listener) => (KINDS[kind] ?? directPlayer)(listener)
