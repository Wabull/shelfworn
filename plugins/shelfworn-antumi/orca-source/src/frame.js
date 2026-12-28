// What of a cover goes on the disc. Some files are a scan with the edge of the sleeve, or of the page
// it was on, round the drawing: on a square case that is a thin frame, but on a disc it bites the
// circle. Pure, so node --test can check it.

/** A part of a picture, from 0 to 1 of its width and height. @typedef {{ left: number, top: number, right: number, bottom: number }} Part */
/** @typedef {{ data: ArrayLike<number>, width: number, height: number }} Picture */

const WIDEST = 0.08 // of the picture's side: a wider margin is there on purpose
const NARROWEST = 0.004
const APART = 34 // how different two colours are for there to be an edge, of 255
const ALIKE = 0.9 // of a side's lines, the ones that have to agree
const WIDE = 0.6 // and of the lines of a margin that goes on past the widest: there can be words on it
const LEANS = 0.04 // the most a frame is crooked: how much deeper it is at one end than at the other

/** How a side is read: `at(line, depth)`, a colour's place in the data. @typedef {{ lines: number, deep: number, at: (line: number, depth: number) => number }} Side */
/** @param {Picture} picture @returns {Record<keyof Part, Side>} */
const sidesOf = ({ width: w, height: h }) => ({
  left: { lines: h, deep: w, at: (i, d) => (i * w + d) * 4 },
  top: { lines: w, deep: h, at: (i, d) => (d * w + i) * 4 },
  right: { lines: h, deep: w, at: (i, d) => (i * w + w - 1 - d) * 4 },
  bottom: { lines: w, deep: h, at: (i, d) => ((h - 1 - d) * w + i) * 4 }
})

const middle = (/** @type {number[]} */ values) => values.sort((a, b) => a - b)[values.length >> 1]

/** One side's margin: its colour, and how deep it goes if it ends in a straight edge, or 0. @param {Picture['data']} data @param {Side} side */
function marginOf(data, { lines, deep, at }) {
  const widest = Math.round(deep * WIDEST)
  // The ends of a side belong to the margins of the other two.
  const read = Array.from({ length: Math.round(lines * (1 - 2 * WIDEST)) }, (_, i) => i + Math.round(lines * WIDEST))
  const colour = [0, 1, 2].map((c) => middle(read.map((i) => data[at(i, 1) + c])))
  const off = (/** @type {number} */ i, /** @type {number} */ d) => Math.max(...colour.map((v, c) => Math.abs(data[at(i, d) + c] - v)))
  const ends = read.map((i) => {
    let d = 0
    while (d <= widest && off(i, d) < APART) d++
    // An edge, and not colours that go into one another.
    return d > widest || d < 2 || off(i, d - 2) < APART / 2 ? d : 0
  })
  const wide = ends.filter((d) => d > widest).length > WIDE * read.length
  const near = Math.max(1.5, deep * 0.005)
  for (const lean of Array.from({ length: 33 }, (_, i) => ((i - 16) / 16) * LEANS * deep)) {
    const straight = ends.map((d, i) => d - lean * (i / read.length - 0.5))
    const depth = middle(ends.flatMap((d, i) => (d > 0 && d <= widest ? [straight[i]] : [])))
    const agree = ends.filter((d, i) => d > 0 && d <= widest && Math.abs(straight[i] - depth) <= near)
    if (agree.length >= ALIKE * read.length) return { colour, wide, depth: Math.max(...agree) + 1 }
  }
  return { colour, wide, depth: 0 }
}

/**
 * The part of a cover that is its drawing: without the narrow, even margin some files have round it.
 * @param {Picture} picture
 * @returns {Part}
 */
export function drawing(picture) {
  const sides = Object.entries(sidesOf(picture)).map(([name, side]) => ({ name, deep: side.deep, ...marginOf(picture.data, side) }))
  /** @type {Part} */
  const part = { left: 0, top: 0, right: 1, bottom: 1 }
  for (const { name, deep, colour, depth } of sides) {
    if (depth < NARROWEST * deep) continue
    // With the same colour wide at another side, it is one design.
    if (sides.some((s) => s.wide && s.colour.every((v, c) => Math.abs(v - colour[c]) < APART))) continue
    const cut = depth / deep
    part[/** @type {keyof Part} */ (name)] = name === 'left' || name === 'top' ? cut : 1 - cut
  }
  return part
}
