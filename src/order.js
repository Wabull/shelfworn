// The orders the collection can be in, and the groups each one makes. Pure: node --test can check it.

/** @typedef {{ id: string, title: string, artist: string, year: number | null }} Named */

const { compare } = new Intl.Collator('en', { sensitivity: 'base', numeric: true, ignorePunctuation: true })
const ARTICLE = /^(?:(?:the|an?|el|l[ao]s?|un[ao]?s?|les?)\s+|l['’])(?=\S)/i

/** A name as it is looked for: without accents, nor what comes before its first letter, nor the article. @param {string} name */
export function sought(name) {
  const plain = name.normalize('NFD').replace(/\p{M}/gu, '').trim()
  const start = plain.replace(/^[^\p{L}\p{N}]+/u, '') || plain
  return start.replace(ARTICLE, '')
}

const byArtist = (/** @type {Named} */ a, /** @type {Named} */ b) => compare(sought(a.artist), sought(b.artist))
const byTitle = (/** @type {Named} */ a, /** @type {Named} */ b) => compare(sought(a.title), sought(b.title))
const byYear = (/** @type {Named} */ a, /** @type {Named} */ b) => (a.year ?? Infinity) === (b.year ?? Infinity) ? 0 : (a.year ?? Infinity) - (b.year ?? Infinity)
// Two discs alike in everything keep always the same order.
const byId = (/** @type {Named} */ a, /** @type {Named} */ b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0)

const RULES = {
  artist: [byArtist, byYear, byTitle, byId],
  album: [byTitle, byArtist, byYear, byId],
  year: [byYear, byArtist, byTitle, byId]
}
/** @typedef {keyof typeof RULES} Order */
export const ORDERS = /** @type {Order[]} */ (Object.keys(RULES))
/** @param {string | null} name @returns {Order} */
export const orderFor = (name) => ORDERS.find((o) => o === name) ?? ORDERS[0]

/** @template {Named} T @param {T[]} albums @param {Order} by @returns {T[]} */
export const ordered = (albums, by) =>
  [...albums].sort((a, b) => {
    for (const rule of RULES[by]) {
      const d = rule(a, b)
      if (d) return d
    }
    return 0
  })

const letter = (/** @type {string} */ name) => {
  const first = sought(name).charAt(0).toUpperCase()
  return /[A-Z]/.test(first) ? first : '#'
}

/**
 * What the first disc of each group says, by its place in the row; null for the others. A letter, or
 * a year, or its decade when there are many years.
 * @param {Named[]} row in that order @param {Order} by
 * @returns {({ letter: string } | { year: number | null, decade: boolean } | null)[]}
 */
export function groups(row, by) {
  const decade = new Set(row.map((a) => a.year)).size > 12
  const says = row.map((a) => {
    if (by !== 'year') return { letter: letter(by === 'artist' ? a.artist : a.title) }
    return { year: a.year && decade ? Math.floor(a.year / 10) * 10 : a.year, decade }
  })
  const keys = says.map((s) => JSON.stringify(s))
  // The row has no ends: before the first one comes the last.
  return says.map((s, i) => (keys[i] !== keys.at(i - 1) || (i === 0 && new Set(keys).size === 1) ? s : null))
}
