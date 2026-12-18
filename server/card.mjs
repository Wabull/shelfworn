// How much of the graphics card is free. A page cannot know, and other programs use it too: asked
// for more than there is, the whole PC stops.
import { execFile } from 'node:child_process'

/** Megabytes free, or null when nobody can tell: no NVIDIA card, or its tool does not answer. @returns {Promise<number | null>} */
export const freeOnCard = () => new Promise((resolve) => {
  execFile('nvidia-smi', ['--query-gpu=memory.free', '--format=csv,noheader,nounits'], { windowsHide: true, timeout: 2000 }, (error, out) => {
    const free = String(out).trim().split(/\s+/).map(Number)
    resolve(!error && free.every((v) => v > 0) ? Math.min(...free) : null)
  })
})
