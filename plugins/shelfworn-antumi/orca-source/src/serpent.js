// Serpent: the discs come in as a snake, flat and seen from the front, swim a little, and settle as the
// sound itself: the lowest notes at the left, the highest at the right, each disc as high as its notes are
// loud. Places are in half heights of the picture, from its middle. Pure: no WebGL nor sound here, so
// node --test can check it.
//
// The discs are a chain, and that is why none is ever over another, whatever the music does: one that is
// higher or lower than the one before may come nearer to it from side to side, but no nearer than a disc is
// wide; and never past its half, so the next but one is out of reach too.
import { middles } from './players/bank.js'
import { pull } from './spring.js'

const PRESSES = 4
const APART = 0.8 // seconds between one press and the next, at most
/** Going to the first view and the second, and to both again, quickly, wakes it. */
export function createGesture() {
  let [last, at, times] = ['', -Infinity, 0]
  /** @param {string} key @param {number} now seconds @returns {boolean} whether this press completes it */
  return (key, now) => {
    const one = key === '1' || key === '2'
    times = !one ? 0 : key !== last && now - at <= APART ? times + 1 : 1
    ;[last, at] = [key, now]
    if (times < PRESSES) return false
    times = 0
    return true
  }
}

const smooth = (/** @type {number} */ t) => {
  const x = Math.min(1, Math.max(0, t))
  return x * x * (3 - 2 * x)
}
const near = (/** @type {number} */ seconds, /** @type {number} */ dt) => 1 - Math.exp(-dt / seconds)
const within = (/** @type {number} */ v, /** @type {number} */ from, /** @type {number} */ to) => Math.min(to, Math.max(from, v))

/**
 * How many there are in a window and how large: as many as fit with their covers still known.
 * `disc`: how wide one is; `pitch`: from one to the next once they are the sound; `side`: from the middle to the picture's side.
 * @param {number} aspect the window's width over its height
 */
export function roomFor(aspect) {
  const n = within(Math.round(aspect * 10.6), 9, 24)
  const pitch = (2 * aspect * 0.93) / n
  return { n, pitch, disc: pitch / 1.05, side: aspect }
}

// --- How high each is ------------------------------------------------------------------------------------

/** Music has less and less in its high notes, about so many decibels in each octave from here up: they are given back. */
const [BRIGHT_FROM, BRIGHT] = [700, 3.2]
const RANGE = 32 // decibels from the floor to the top
/** Where the top is: it follows the music, up quickly and down slowly, so a quiet song moves as much and a loud one is not stuck. */
const TOP = { first: -8, least: -46, most: 15, over: 2.5, up: 0.5, down: 1.6 }
const [RISE, FALL] = [0.022, 0.26] // seconds
/** The mark over each: how long it stays, and how fast it falls faster. */
const MARK = { stays: 0.5, falls: 1.5 }

/** The music as heights from 0 to 1, with a fast rise and a slow fall. @param {number} n bands */
export function createLevels(n) {
  const lift = middles(n).map((f) => Math.max(0, Math.log2(f / BRIGHT_FROM)) * BRIGHT)
  const level = new Float64Array(n)
  const mark = new Float64Array(n)
  const held = new Float64Array(n)
  const falls = new Float64Array(n)
  let top = TOP.first
  let [usual, beat, energy] = [0, 0, 0]
  const lows = Math.max(2, Math.round(n * 0.25))
  return {
    level, mark,
    /** How much there is of it all, slowly; and the beat: the lowest notes coming up over what they were. */
    energy: () => energy, beat: () => beat,
    /** @param {ArrayLike<number> | null} notes each band in decibels, or null in silence @param {number} dt */
    step(notes, dt) {
      const loud = notes ? lift.map((more, i) => notes[i] + more) : []
      if (notes) {
        const most = Math.max(...loud) + TOP.over
        // Silence between two songs does not turn it up.
        if (most > top) top += (most - top) * near(TOP.up, dt)
        else if (most > TOP.least) top -= Math.min(top - most, TOP.down * dt)
        top = within(top, TOP.least, TOP.most)
      }
      let [all, low] = [0, 0]
      for (let i = 0; i < n; i++) {
        const to = notes ? within(1 + (loud[i] - top) / RANGE, 0, 1) ** 1.45 : 0
        level[i] += (to - level[i]) * near(to > level[i] ? RISE : FALL, dt)
        if (held[i] > 0) held[i] -= dt
        else {
          falls[i] += MARK.falls * dt
          mark[i] -= falls[i] * dt
        }
        if (level[i] >= mark[i]) [mark[i], held[i], falls[i]] = [level[i], MARK.stays, 0]
        all += level[i] / n
        if (i < lows) low += level[i] / lows
      }
      beat = Math.max(Math.min(1, Math.max(0, low - usual - 0.05) * 4), beat * Math.exp(-6 * dt))
      usual += (low - usual) * near(0.3, dt)
      energy += (all - energy) * near(0.5, dt)
    }
  }
}

// --- Where each is ---------------------------------------------------------------------------------------

/** Between two that touch, as a part of a disc: the chain's link, and the least from side to side. */
const [LINK, LEAST] = [1.02, 0.51]
/** The middles of the discs at the floor and at the top. */
const [FLOOR, CEILING] = [-0.6, 0.78]

/**
 * The chain's places from side to side, about its middle, given its heights. However they are, no disc is over another.
 * @param {ArrayLike<number>} heights @param {{ disc: number, pitch: number }} room @param {(k: number) => number} settled how much each one is in its own column, 0 to 1
 */
export function chain(heights, { disc, pitch }, settled) {
  const x = new Float64Array(heights.length)
  for (let k = 1; k < x.length; k++) {
    const up = heights[k] - heights[k - 1]
    const link = Math.max(LEAST * disc, Math.sqrt(Math.max(0, (LINK * disc) ** 2 - up * up)))
    x[k] = x[k - 1] + link + (pitch - link) * settled(k)
  }
  const middle = x[x.length - 1] / 2
  return x.map((v) => v - middle)
}

/** How many discs there are in a wave for each one there is, and the waves the snake swims before it settles, the way in among them. */
const [WAVE, SWIMS] = [0.68, 3.3]
/** Discs it goes forward in a second, where it swims. */
const SWIM = 6.5
/** Seconds the view takes to leave, each disc to settle after the one before, and all of it to let go. */
const [AWAY, EACH, SETTLE, LET_GO] = [0.3, 0.028, 1.15, 0.5]
/** Seconds of silence until it is all still. */
const RESTS = 9

/**
 * @typedef {{ x: number, y: number, spin: number, lean: number, level: number, mark: number, glow: number, there: number }} Disc
 *   `spin` and `lean`: how far it has turned, and how much its top leans to the viewer, in radians; `mark`: how high its mark is; `glow`: its light, which never changes fast; `there`: how much it is in its own column
 */
export function createSerpent() {
  let room = roomFor(16 / 9)
  let levels = createLevels(room.n)
  /** Of the view it took the place of: how much has gone, and to which side. */
  const view = { gone: 0, side: -1 }
  const snake = { here: false, at: 0, speed: 0, swum: 0, settled: 0, quiet: 0, clock: 0 }
  /** @type {{ at: number, strong: number }[]} */
  let beats = []
  let beating = false
  /** @type {Disc[]} */
  let discs = []
  const speeds = () => discs.map(() => 0)
  let turning = speeds()
  /** Whether it has been here since the view left. */
  let passed = false

  /** @param {number} aspect */
  function fit(aspect) {
    const next = roomFor(aspect)
    if (next.n !== room.n || !discs.length) {
      levels = createLevels(next.n)
      discs = Array.from({ length: next.n }, () => ({ x: 0, y: 0, spin: 0, lean: 0, level: 0, mark: 0, glow: 0.4, there: 0 }))
      turning = speeds()
    }
    room = next
  }

  function place(/** @type {number} */ dt) {
    const { n, disc } = room
    const wave = n * WAVE
    const turn = (2 * Math.PI) / wave
    const energy = levels.energy()
    // The path a snake leaves: its way bends to each side as a sine, and every disc goes where the head went.
    const path = (/** @type {number} */ u) => ((LINK * disc * 2) / turn) * (0.452 * Math.cos(turn * u) + 0.0065 * Math.cos(3 * turn * u))
    const all = SETTLE + EACH * n
    const settled = (/** @type {number} */ k) => smooth((snake.settled * all - EACH * k) / SETTLE)
    const breath = 0.035 * Math.exp(-snake.quiet / (RESTS / 3)) * smooth(snake.quiet)
    const heights = discs.map((d, k) => {
      const there = settled(k)
      let up = levels.level[k] * (CEILING - FLOOR)
      for (const b of beats) {
        const since = (snake.clock - b.at - k * 0.022) / 0.3
        if (since > 0 && since < 1) up += 0.05 * b.strong * Math.sin(Math.PI * since) ** 2 * (1 - (0.6 * k) / n)
      }
      up += breath * (1 + Math.sin(snake.clock * 1.5 - k * 0.45))
      return path(snake.swum - k) * (1 - there) + Math.min(CEILING + 0.05, FLOOR + up) * there
    })
    const x = chain(heights, room, settled)
    discs.forEach((d, k) => {
      const lean = within(dt > 0 ? (heights[k] - d.y) / dt : 0, -3, 3) * 0.075 * settled(k)
      d.x = x[k] + snake.at
      d.lean += (lean - d.lean) * near(0.07, dt)
      d.y = heights[k]
      d.there = settled(k)
      d.level = levels.level[k] * settled(k)
      d.mark = Math.max(d.y, FLOOR + levels.mark[k] * (CEILING - FLOOR))
      // The high notes turn theirs faster, and all of them the more there is.
      const goal = Math.exp(-snake.quiet * 1.2) * (0.5 + (0.7 + (0.9 * k) / n) * (4.5 * d.level + 1.6 * energy))
      turning[k] += (goal - turning[k]) * near(0.3, dt)
      d.spin = (d.spin + turning[k] * dt) % (2 * Math.PI)
      // Never a flash: from dark to bright and back takes it a second, whatever the drums do.
      const shine = 0.3 + 0.7 * d.level
      d.glow += within(shine - d.glow, -0.35 * dt, 0.35 * dt)
    })
  }

  return {
    /**
     * @param {number} dt @param {{ on: boolean, ready: boolean, aspect: number, notes: ArrayLike<number> | null }} now `on`: it is asked for; `ready`: its covers are; `notes`: what sounds, or null when nothing does
     * @returns {boolean} whether anything of it moves
     */
    step(dt, { on, ready, aspect, notes }) {
      if (!on && !snake.here && view.gone === 0) return false
      fit(aspect)
      if (!snake.here) {
        // The view stays until its covers are there: nobody waits in the dark.
        if (on && !ready) {
          view.gone = Math.max(0, view.gone - dt / AWAY)
          return true
        }
        if (view.gone < 1 || !on) {
          // Back, the view comes in behind the snake; unless it had not finished leaving.
          if (!on && view.gone === 1 && passed) view.side = 1
          passed = false
          view.gone = within(view.gone + (on ? dt / AWAY : -dt / (AWAY * 1.5)), 0, 1)
          if (view.gone === 0) view.side = -1
          return true
        }
        Object.assign(snake, { here: true, at: 0, speed: 0, swum: 0, settled: 0, quiet: 0 })
        for (const d of discs) d.glow = 0.4
        place(0)
        // Its head is at the side of the picture as the last of the view goes.
        snake.at = room.side - room.disc / 2 - discs[0].x
        snake.speed = -3.4 * snake.at
        passed = true
      }
      snake.clock += dt
      snake.quiet = notes ? 0 : snake.quiet + dt
      levels.step(notes, dt)
      const beat = levels.beat()
      if (beat > 0.5 && !beating) beats.push({ at: snake.clock, strong: beat })
      beating = beat > (beating ? 0.3 : 0.5)
      beats = beats.filter((b) => snake.clock - b.at < 2)
      const was = snake.at
      if (on) {
        ;[snake.at, snake.speed] = pull(snake.at, snake.speed, 0, dt * 0.42)
        if (Math.abs(snake.at) < 0.0005) snake.at = snake.speed = 0
      } else {
        snake.speed = Math.min(0, snake.speed) - 22 * dt
        snake.at += snake.speed * dt * 0.42
      }
      const wave = room.n * WAVE
      const swims = snake.settled < 1
      if (swims) snake.swum += (was - snake.at) / (0.8 * LINK * room.disc) + SWIM * dt
      const done = SETTLE + EACH * room.n
      if (on && snake.swum > SWIMS * wave && Math.abs(snake.at) < 0.01) snake.settled = Math.min(1, snake.settled + dt / done)
      else if (!on) snake.settled = Math.max(0, snake.settled - dt / LET_GO)
      place(dt)
      if (!on && Math.max(...discs.map((d) => d.x)) < -room.side - room.disc / 2) snake.here = false
      // At rest, with the last of it gone by, nothing is left to draw.
      return !(on && snake.settled === 1 && snake.at === 0 && snake.quiet > RESTS)
    },
    here: () => snake.here,
    /** Of the view: how much of it is gone, how bright what is left still is, and how far it has moved, in half pictures. */
    view: () => ({ gone: view.gone, light: 1 - view.gone ** 4, moved: view.side * 0.9 * view.gone ** 2 }),
    discs: () => discs, room: () => room, levels: () => levels,
    /** How much of it is the sound already, 0 to 1. */
    settled: () => snake.settled,
    floor: FLOOR
  }
}

// --- As the stage wants them ------------------------------------------------------------------------------

/** A disc of the model, in centimetres: how wide it is, and where it lies in its case. */
export const DISC = { wide: 11.3, x: 0.73, z: 0.16 }
/** Centimetres to the plane they are in. */
export const FAR = 185
/** Centimetres in half a height of the picture. @param {{ disc: number }} room */
export const unit = (room) => DISC.wide / room.disc
/** The lens that sees that plane whole. @param {{ disc: number }} room */
export const lens = (room) => (360 / Math.PI) * Math.atan(unit(room) / FAR)
