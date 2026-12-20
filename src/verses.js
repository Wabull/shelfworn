// The words of a song alone, beside its case and in the case's own plane: what is sung is bright, and goes by the middle.
// They come from the person's files, and those from anywhere: they are only ever text.
import { laidOn } from './standing.js'

/** Where they are on the plane, in centimetres from the middle of the case, and how tall their letters are. */
export const ROOM = { left: -27.6, top: 9.1, width: 18.4, height: 17.4, letters: 0.98 }
const MIDDLE = 0.44 // of its height, where the line that is sung goes
const START = 0.2 // and where the first one is, when the person moves them

/** @param {HTMLElement} box */
export function createVerses(box) {
  const roll = box.appendChild(document.createElement('div'))
  /** @type {import('./lyrics.js').Lyrics | null} */
  let shown = null
  let lit = -2
  /** Pixels of a centimetre. */
  let scale = 0
  /** How far the person moved them, in their own letters. */
  let moved = 0

  const rows = () => /** @type {HTMLCollectionOf<HTMLElement>} */ (roll.children)
  function settle() {
    if (!shown || !scale) return
    if (shown.times) {
      const row = rows()[Math.max(0, lit)]
      if (row) roll.style.translate = `0 ${Math.round(ROOM.height * scale * MIDDLE - row.offsetTop - row.offsetHeight / 2)}px`
      return
    }
    const letters = ROOM.letters * scale
    const most = Math.max(0, roll.offsetHeight - ROOM.height * scale * (1 - 2 * START)) / letters
    moved = Math.min(most, Math.max(0, moved))
    roll.style.translate = `0 ${Math.round(ROOM.height * scale * START - moved * letters)}px`
  }
  return {
    /** @param {import('./lyrics.js').Lyrics} lyrics */
    bring(lyrics) {
      if (lyrics === shown) return
      Object.assign(roll, { className: lyrics.times ? 'timed' : '' }).replaceChildren(...lyrics.lines.map((text) => Object.assign(document.createElement('p'), { textContent: text })))
      ;[shown, lit, moved] = [lyrics, -2, 0]
      settle()
    },
    /** @param {number} line */
    light(line) {
      if (line === lit) return
      rows()[lit]?.classList.remove('on')
      rows()[line]?.classList.add('on')
      lit = line
      settle()
    },
    /** The person moves them. @param {number} by in lines */
    move(by) {
      moved += by * 1.5
      settle()
    },
    /** How tall a line is, in pixels. */
    tall: () => ROOM.letters * scale * 1.5,
    show: (/** @type {boolean} */ on) => void box.classList.toggle('on', on),
    /** @param {import('./standing.js').Plane} plane its first point the corner they begin at, its ways a centimetre each */
    place(plane) {
      const now = Math.round((Math.hypot(plane.up.x, plane.up.y) / plane.from.z) * 4) / 4
      if (now !== scale) {
        scale = now
        Object.assign(box.style, { width: `${ROOM.width * scale}px`, height: `${ROOM.height * scale}px`, fontSize: `${ROOM.letters * scale}px` })
        settle()
      }
      box.style.transform = laidOn(plane, 1 / scale)
    }
  }
}
