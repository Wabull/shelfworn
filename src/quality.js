// How finely to draw, decided by how the frames come out. The graphics card is shared with other
// programs, so what was easy a minute ago can be too much now. Pure: node --test can check it.

/**
 * From the finest down. `sharp`: samples per screen pixel, each way; `samples`: of each of those, for
 * the bevels; `most`: millions of pixels it never goes past.
 */
export const LEVELS = [
  { sharp: 1.25, samples: 4, most: 6.2 },
  { sharp: 1, samples: 4, most: 4.2 },
  { sharp: 1, samples: 2, most: 3 },
  { sharp: 0.8, samples: 2, most: 2 },
  { sharp: 0.62, samples: 2, most: 1.2 }
]

/** Megabytes of the card left for the others, and for the covers still to come. */
const SPARE = 500
/** What is taken without asking when nobody can tell how much is free: as a 1080p window at its best. */
const MODEST = 270

/** About how many megabytes of the card each level takes in a window, measured. @param {number} width @param {number} height its own pixels @param {number} ratio the canvas's for each of them */
export const needs = (width, height, ratio) => LEVELS.map(({ sharp, samples, most }) => {
  const own = (width * height * ratio * ratio) / 1e6
  return Math.min(own * sharp * sharp, most) * (samples * 12 + 16) + own * 26
})

/**
 * The finest level there is memory for. What grows has to fit beside what there is, which goes only later.
 * @param {number[]} need each level's @param {number} has what is taken now @param {number | null} free on the card
 */
export function finest(need, has, free) {
  const fits = (/** @type {number} */ mb) => (free === null ? mb <= Math.max(has, MODEST) : (mb > has ? mb : mb - has) <= free - SPARE)
  const first = need.findIndex(fits)
  return first < 0 ? need.length - 1 : first
}

const LOOK = 20 // frames looked at before deciding
const PATIENCE = 8000 // milliseconds of good frames before trying a finer level
const MOST_PATIENCE = 240000

const middle = (/** @type {number[]} */ list) => [...list].sort((a, b) => a - b)[list.length >> 1]

export function createQuality(levels = LEVELS.length) {
  let level = 0
  /** @type {number[]} */
  let recent = []
  let pace = 1000 / 60 // what the screen itself takes
  let patience = PATIENCE
  let changed = -Infinity
  let rose = -Infinity
  let skip = 0
  /** The finest there is memory for, and the level it would be at with no such limit. */
  let most = 0
  let wished = 0
  /** The levels come down from since the last good frames, and how slow each was. @type {{ level: number, usual: number }[]} */
  let down = []

  const move = (/** @type {number} */ to, /** @type {number} */ now) => {
    const next = Math.max(0, Math.min(levels - 1, to))
    if (next === level) return false
    if (next < level) rose = now
    // A finer level that did not last is not tried again so soon.
    else if (now - rose < 12000) patience = Math.min(MOST_PATIENCE, patience * 2)
    level = wished = next
    changed = now
    recent = []
    skip = 3 // making the new buffers is not the new level's pace
    return true
  }

  return {
    level: () => level,
    /** Tells how long a whole picture took. @param {number} ms @param {number} now @returns {boolean} whether the level changed */
    frame(ms, now) {
      if (skip > 0) {
        skip--
        return false
      }
      recent.push(ms)
      // So slow that waiting for a verdict is itself a stall.
      const last = recent.slice(-3)
      if (last.length === 3 && last.every((v) => v > 120)) return move(level + 2, now)
      if (recent.length < LOOK) return false
      const usual = middle(recent)
      if (usual > Math.max(22, pace * 1.4)) {
        // Twice coarser and no faster: it is the screen that is slow, not the card.
        if (down.length > 1 && usual > down[0].usual * 0.92) {
          pace = usual
          const { level: first } = down[0]
          down = []
          return move(first, now)
        }
        down.push({ level, usual })
        return move(level + 1, now)
      }
      down = []
      if (recent.length > LOOK * 3) recent.shift()
      if (rose === changed && now - changed > 60000) patience = PATIENCE // the finer level held
      return recent.length > LOOK * 2 && now - changed > patience && level > most && usual < pace * 1.15 && move(level - 1, now)
    },
    /** The card could not do it: too little memory, or it was taken away. @param {number} now */
    worse: (now) => move(level + 1, now),
    /** The memory there is now. @param {number} to the finest level that fits @returns {boolean} whether the level changed */
    limit(to) {
      most = to
      const was = level
      level = Math.max(to, wished)
      if (level === was) return false
      recent = []
      down = []
      skip = 3
      return true
    },
    /** Another screen. @param {number} ms what one of its frames takes */
    screen(ms) {
      pace = Math.max(4, Math.min(50, ms))
      recent = []
    }
  }
}
