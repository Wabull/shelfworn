// The booklet in the hand: which page it is open at, the one that turns, and the line that is lit. What it is drawn with is the stage's.
import { pageOf, placesOn } from './booklet.js'

/** @typedef {import('three').Texture} Texture */
/** @typedef {import('./booklet.js').Printed} Printed */
/** @typedef {import('./art.js').Booklet} Look */
/** A page of some song, -1 the cover. `art`: null until it is painted. @typedef {{ song: object, page: number, art: Texture | null }} Sheet */
/** @typedef {{ top: number, bottom: number, amount: number, page: number }} Lit in parts of a page */
/**
 * As the stage wants it. `leaf` turns over `under`; `before`: there are pages turned already; `faint`: how much the lines that are not lit hold back.
 * @typedef {{ leaf: Texture | null, under: Texture | null, turned: number, before: boolean, paper: Look['paper'], ink: Look['ink'], lit: Lit[], faint: number }} Book
 */

const TURNS = 0.95 // seconds a page takes
const TALL = 12

/**
 * @param {{
 *   lay: (title: string, lines: string[]) => Promise<{ pages: Printed[][] } & Look>,
 *   print: (page: { rows: Printed[], look: Look } | null) => Promise<Texture>, wake: () => void
 * }} how `lay`: what goes on each page; `print`: a page, or the cover
 */
export function createBook({ lay, print, wake }) {
  /** The song it is printed for. @type {{ lyrics: object, pages: Printed[][], places: ReturnType<typeof placesOn>, timed: boolean } | null} */
  let song = null
  /** @type {Look} */
  let look = { paper: [0, 0, 0], ink: [0, 0, 0], vivid: [0, 0, 0] }
  /** @type {Sheet[]} */
  let sheets = []
  /** @type {Sheet | null} */
  let low = null
  /** @type {Sheet | null} */
  let high = null
  let turned = 0
  let goal = 0
  let wanted = -1
  let gone = false
  const COVER = {}
  /** @type {Lit[]} */
  const lit = [{ top: 0, bottom: 0, amount: 0, page: 0 }, { top: 0, bottom: 0, amount: 0, page: 0 }]
  let line = -1

  const open = () => (turned >= 1 ? high : low)
  const ownerOf = (/** @type {number} */ page) => (page < 0 ? COVER : song ?? COVER)
  function sheetFor(/** @type {number} */ page) {
    const owner = ownerOf(page)
    const had = sheets.find((s) => s.song === owner && s.page === page)
    if (had) return had
    /** @type {Sheet} */
    const sheet = { song: owner, page, art: null }
    sheets.push(sheet)
    void print(page < 0 ? null : { rows: song?.pages[page] ?? [], look }).then((art) => {
      if (gone || !sheets.includes(sheet)) return art.dispose()
      sheet.art = art
      wake()
    })
    return sheet
  }
  /** The pages nobody will see soon are let go. */
  function tidy() {
    const now = open()
    sheets = sheets.filter((s) => {
      const near = s.page < 0 || s === low || s === high || (s.song === song && Math.abs(s.page - (now?.page ?? 0)) < 2)
      if (!near) s.art?.dispose()
      return near
    })
    if (song && now && now.song === song && now.page + 1 < song.pages.length) sheetFor(now.page + 1)
  }

  low = sheetFor(-1)
  return {
    /** The words it has to have. @param {import('./lyrics.js').Lyrics} lyrics @param {string} title */
    async bring(lyrics, title) {
      if (song?.lyrics === lyrics) return
      const mine = { lyrics, pages: /** @type {Printed[][]} */ ([]), places: placesOn([]), timed: Boolean(lyrics.times) }
      song = mine
      const { pages, paper, ink, vivid } = await lay(title, lyrics.lines)
      if (song !== mine || gone) return
      look = { paper, ink, vivid }
      Object.assign(mine, { pages, places: placesOn(pages) })
      for (const l of lit) Object.assign(l, { amount: 0, page: -1 })
      line = -1
      sheetFor(0)
      wake()
    },
    ready: () => Boolean(song?.pages.length && low?.art && sheetFor(0).art),
    /** Open at the page with a line of the song. @param {number} at */
    openAt(at) {
      if (song?.pages.length) wanted = pageOf(song.places, at)
    },
    /** @param {1 | -1} by @returns {boolean} whether there was a page */
    leaf(by) {
      const to = Math.max(0, wanted) + by
      if (!song || to < 0 || to >= song.pages.length) return false
      wanted = to
      return true
    },
    shut: () => void (wanted = -1),
    closed: () => goal === 0 && turned === 0 && (open()?.page ?? -1) < 0,
    /** Lights a line, or none. @param {number} at */
    light(at) {
      if (at === line) return
      line = at
      const place = song?.places.get(at)
      ;[lit[0], lit[1]] = [{ top: (place?.top ?? 0) / TALL, bottom: (place?.bottom ?? 0) / TALL, page: place?.page ?? -1, amount: 0 }, lit[0]]
    },
    /** @param {number} dt @returns {boolean} whether anything moves */
    step(dt) {
      let moving = false
      const to = lit[0].page >= 0 ? 1 : 0
      if (lit[0].amount !== to) [lit[0].amount, moving] = [Math.min(1, lit[0].amount + dt / 0.22), true]
      if (lit[1].amount > 0) [lit[1].amount, moving] = [Math.max(0, lit[1].amount - dt / 0.4), true]
      if (turned !== goal) {
        const by = dt / TURNS
        turned = goal > turned ? Math.min(goal, turned + by) : Math.max(goal, turned - by)
        if (turned === goal) tidy()
        return true
      }
      const now = open()
      if (!now || (song && !song.pages.length && wanted >= 0)) return moving
      if (now.page === wanted && now.song === ownerOf(wanted)) return moving
      const next = sheetFor(wanted)
      if (!next.art) return moving
      // Of another song: always on, and never back.
      const back = next.page < now.page && (now.song === next.song || next.page < 0)
      ;[low, high, turned, goal] = back ? [next, now, 1, 0] : [now, next, 0, 1]
      return true
    },
    /** @returns {Book} */
    now: () => ({
      ...look, turned, leaf: low?.art ?? null, under: high?.art ?? null,
      before: (low?.page ?? -1) >= 0,
      lit: lit.map((l) => ({ ...l, amount: song && open()?.song === song && l.page === open()?.page ? l.amount : 0 })),
      faint: song?.timed ? (look.ink[0] < look.paper[0] ? 0.3 : 0.6) : 0 // dark ink on light paper is lost sooner
    }),
    dispose() {
      gone = true
      for (const { art } of sheets) art?.dispose()
      sheets = []
    }
  }
}
