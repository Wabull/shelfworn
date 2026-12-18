// Where each track's line goes on the inside of the lid. In centimetres from the print's top left
// corner, so drawing it and touching it read the same numbers.

/** The printable part of the lid's inner face. */
export const PRINT = { width: 12.46, height: 12.1 }
/**
 * In a tall window the open case lies on its side, the disc above the lid, and the list is printed to
 * be read that way: where a point of the lid falls on the list. The lid is almost square, so both share their middle.
 * @param {{ x: number, y: number }} at
 */
export const onItsSide = ({ x, y }) => ({ x: (PRINT.width - PRINT.height) / 2 + y, y: (PRINT.height + PRINT.width) / 2 - x })
const SIDE = 0.75
const RIGHT = 0.5
const TOP = 0.55
const GAP = 0.4 // between columns

/**
 * @typedef {{ x: number, y: number, width: number, height: number }} Row
 * @typedef {{ rows: Row[], size: number }} Layout `size` is the height of the letters' box
 */

/** @param {number} count @returns {Layout} */
export function listLayout(count) {
  const columns = count <= 16 ? 1 : Math.max(2, Math.ceil(count / 24))
  const lines = Math.ceil(count / columns)
  // A single column has the lid to itself, and takes it.
  const [pitchMost, sizeMost] = columns > 1 ? [0.76, 0.42] : [0.88, 0.52]
  const pitch = Math.min(pitchMost, (PRINT.height - 2 * TOP) / lines)
  const width = (PRINT.width - SIDE - RIGHT - GAP * (columns - 1)) / columns
  const top = (PRINT.height - pitch * lines) / 2
  const rows = Array.from({ length: count }, (_, i) => ({
    x: SIDE + Math.floor(i / lines) * (width + GAP),
    y: top + (i % lines) * pitch,
    width,
    height: pitch
  }))
  return { rows, size: Math.min(sizeMost, pitch * 0.8) }
}

/**
 * The line at a point, or -1. Only as far as its words go: the bare plastic is still the lid.
 * @param {Layout} layout @param {number[]} lengths how far each line's words reach @param {{ x: number, y: number } | null} at
 */
export function rowAt({ rows }, lengths, at) {
  if (!at) return -1
  return rows.findIndex((r, i) => at.x > r.x - 0.3 && at.x < r.x + Math.min(r.width, lengths[i]) + 0.3 && at.y >= r.y && at.y < r.y + r.height)
}
