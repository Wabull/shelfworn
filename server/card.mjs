// How much of the graphics card is free. A page cannot know, and other programs use it too: asked
// for more than there is, the whole PC stops.
import { execFile } from 'node:child_process'
import { PROGRAMS } from './programs.mjs'

/** @type {Promise<number | null> | null} */
let asking = null
/**
 * Megabytes free, or null when nobody can tell: no NVIDIA card, or its tool does not answer. A card that
 * was asleep takes two seconds to say it; whoever asks meanwhile gets the same answer.
 */
export const freeOnCard = () => (asking ??= /** @type {Promise<number | null>} */ (new Promise((resolve) => {
  if (!PROGRAMS.nvidia) return resolve(null)
  execFile(PROGRAMS.nvidia, ['--query-gpu=memory.free', '--format=csv,noheader,nounits'], { windowsHide: true, timeout: 8000 }, (error, out) => {
    const free = String(out).trim().split(/\s+/).map(Number)
    asking = null
    resolve(!error && free.every((v) => v > 0) ? Math.min(...free) : null)
  })
})))
