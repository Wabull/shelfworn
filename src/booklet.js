// The booklet of a case: where the words of a song go on its pages, and how a page bends as it turns. Pure: node --test checks it.

/** A page, in centimetres. */
export const PAGE = { width: 12, height: 12 }
export const MARGIN = { left: 0.95, right: 0.6, top: 1.1, bottom: 0.9 }
/** The letters, their lines, a line that goes on in another row, the room between two verses, and the title on the first page. */
export const TYPE = { size: 0.52, line: 0.84, on: 0.64, gap: 0.5, title: 0.68, under: 1.45 }
/** A verse does not break if it fits whole on the next page, and this much of this one is full. */
const FULL = 0.5

/** `line`: which of the song's, -1 the title; `y`: where its letters rest, from the top of the page. @typedef {{ line: number, text: string, y: number }} Printed */

/** Cuts a text where it does not fit, between words if it can. @param {string} text @param {(text: string) => boolean} fits */
export function wrapped(text, fits) {
  /** @type {string[]} */
  const rows = []
  let row = ''
  for (const word of text.split(/\s+/)) {
    const longer = row ? `${row} ${word}` : word
    if (fits(longer)) {
      row = longer
      continue
    }
    if (row) rows.push(row)
    row = ''
    for (const letter of word) {
      if (row && !fits(row + letter)) {
        rows.push(row)
        row = ''
      }
      row += letter
    }
  }
  return row ? [...rows, row] : rows
}

/** In no more rows than it needs, and none of them much shorter than the others. @param {string} text @param {(text: string) => number} wide @param {number} room */
export function balanced(text, wide, room) {
  const rows = wrapped(text, (t) => wide(t) <= room)
  if (rows.length < 2) return rows
  let [less, most] = [room / 2, room]
  for (let i = 0; i < 6; i++) {
    const middle = (less + most) / 2
    if (wrapped(text, (t) => wide(t) <= middle).length > rows.length) less = middle
    else most = middle
  }
  return wrapped(text, (t) => wide(t) <= most)
}

/**
 * @param {string} title @param {string[]} lines an empty one is a rest @param {(text: string, size: number) => number} wide centimetres of a text
 * @returns {Printed[][]} by page
 */
export function printedOn(title, lines, wide) {
  const room = PAGE.width - MARGIN.left - MARGIN.right
  const end = PAGE.height - MARGIN.bottom
  const cut = (/** @type {string} */ text, /** @type {number} */ size) => balanced(text, (t) => wide(t, size), room)
  /** @type {Printed[][]} */
  const pages = [[]]
  let y = MARGIN.top + TYPE.title * 0.8
  const heading = cut(title, TYPE.title).slice(0, 2)
  for (const text of heading) {
    pages[0].push({ line: -1, text, y })
    y += TYPE.title * 1.3
  }
  y += heading.length ? TYPE.under - TYPE.title * 1.3 : 0
  const turn = () => {
    pages.push([])
    y = MARGIN.top + TYPE.size * 0.8
  }
  /** @type {{ line: number, text: string }[][]} */
  const verses = [[]]
  lines.forEach((text, line) => {
    if (text) verses[verses.length - 1].push(...cut(text, TYPE.size).map((row) => ({ line, text: row })))
    else if (verses[verses.length - 1].length) verses.push([])
  })
  const first = y
  for (const verse of verses) {
    if (!verse.length) continue
    const down = (/** @type {number} */ i) => (verse[i - 1]?.line === verse[i].line ? TYPE.on : TYPE.line)
    const tall = verse.reduce((sum, _, i) => sum + (i ? down(i) : 0), 0)
    const top = pages.length > 1 ? MARGIN.top + TYPE.size * 0.8 : first
    if (y + tall > end && MARGIN.top + tall <= end && y - top > FULL * (end - top)) turn()
    verse.forEach((row, i) => {
      if (i) y += down(i)
      if (y > end) turn()
      pages[pages.length - 1].push({ ...row, y })
    })
    y += TYPE.line + TYPE.gap
  }
  return pages
}

/** Where each line of the song is: its page, and from where to where on it. @param {Printed[][]} pages @returns {Map<number, { page: number, top: number, bottom: number }>} */
export function placesOn(pages) {
  const places = new Map()
  pages.forEach((rows, page) => {
    for (const { line, y } of rows) {
      const [top, bottom] = [y - TYPE.on * 0.8, y + TYPE.on * 0.32]
      const had = places.get(line)
      // A line cut by the end of a page is lit where it begins.
      if (!had) places.set(line, { page, top, bottom })
      else if (had.page === page) had.bottom = bottom
    }
  })
  return places
}

/** The page a line is on; before the first, or at a rest, the one of the line before. @param {ReturnType<typeof placesOn>} places @param {number} line */
export function pageOf(places, line) {
  for (let i = line; i >= 0; i--) {
    const place = places.get(i)
    if (place) return place.page
  }
  return 0
}

/**
 * A page that turns about its left edge: how it leans there, and how it bends from there to its free edge, in radians.
 * It starts by its free edge, and the rest follows: so does a hand with it. @param {number} turned from 0, closed, to 1
 */
export function bentAt(turned) {
  const t = turned * turned * (3 - 2 * turned)
  const most = Math.PI * 0.965
  return { lean: 0.012 + (most - 0.012) * t, curl: 0.05 + 1.35 * Math.sin(Math.PI * Math.min(1, t * 1.12)) * (1 - t * 1.1) }
}
