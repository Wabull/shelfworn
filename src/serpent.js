// Serpent: the whole row turns into a snake that dances to the music. It is one more view, not in the
// selector, so the way there and back is the one between views, and can be changed half way.
// Pure: no WebGL nor sound here, so node --test can check it.
import { Vector3 } from 'three'
import { turn } from './views/pose.js'

/** The most discs that dance, whatever the size of the collection: the head is the one that sounds, and these follow it in the row. */
export const MOST = 60

const PRESSES = 6
const APART = 0.6 // seconds between one press and the next, at most
/** Going back and forth between the first two views, quickly and several times, wakes it. */
export function createGesture() {
  let [last, at, times] = ['', -Infinity, 0]
  /** @param {string} key @param {number} now seconds @returns {boolean} whether this press completes it */
  return (key, now) => {
    const one = key === '1' || key === '2'
    times = !one ? 0 : key !== last && now - at < APART ? times + 1 : 1
    ;[last, at] = [key, now]
    if (times < PRESSES) return false
    times = 0
    return true
  }
}

/** @typedef {{ bass: number, energy: number }} Heard how strong the lowest notes are, and all of it: 0 to 1, more or less */
/** @typedef {{ at: number, phase: number, beat: number, energy: number }} Moment */
/** What a case needs to know to dance: its place in the snake, how many there are, and how the music was when it passed by the head. @typedef {{ k: number, n: number, now: Moment, then: Moment }} Dance */

const STILL = { at: 0, phase: 0, beat: 0, energy: 0 }
const DOWN = 0.022 // seconds the music takes to go from one case to the next

/** Follows the music: a beat is the bass coming up over what it was, and the energy moves slowly. */
export function createDance() {
  let usual = 0
  /** @type {Moment[]} */
  let past = [STILL]
  return {
    /** @param {Heard} heard @param {number} dt */
    step({ bass, energy }, dt) {
      const last = past[past.length - 1]
      const rise = Math.min(1, Math.max(0, bass - usual * 1.15) * 3.2)
      usual += (bass - usual) * (1 - Math.exp(-dt / 0.35))
      const slow = last.energy + (Math.min(1, energy) - last.energy) * (1 - Math.exp(-dt * 2.5))
      past.push({ at: last.at + dt, phase: last.phase + dt * (1.5 + 3.2 * slow), beat: Math.max(rise, last.beat * Math.exp(-5.5 * dt)), energy: slow })
      while (past.length > 2 && past[1].at < last.at - DOWN * MOST - 0.1) past.shift()
    },
    /** @param {number} k @param {number} n @returns {Dance} */
    of(k, n) {
      const now = past[past.length - 1]
      const at = now.at - k * DOWN
      let i = past.length - 1
      while (i > 0 && past[i].at > at) i--
      const [a, b] = [past[i], past[Math.min(past.length - 1, i + 1)]]
      const t = b.at > a.at ? Math.min(1, Math.max(0, (at - a.at) / (b.at - a.at))) : 0
      const mix = (/** @type {keyof Moment} */ key) => a[key] + (b[key] - a[key]) * t
      return { k, n, now, then: { at, phase: mix('phase'), beat: mix('beat'), energy: mix('energy') } }
    },
    forget() {
      usual = 0
      past = [STILL]
    }
  }
}

const EACH = 5.4 // centimetres of body for each case
const LANE = 88 // and from one bend to the next
const RISE = 18 // how much higher the next lane is
const BACK = 26 // and how much further

/** @type {Map<number, Vector3[]>} */
const bodies = new Map()
/** The snake at rest, from head to tail: lanes that bend into each other, the first the nearest. @param {number} n */
function body(n) {
  const known = bodies.get(n)
  if (known) return known
  const lanes = Math.max(1, (n * EACH) / LANE)
  const at = (/** @type {number} */ u) => new Vector3(
    // Each lane is as wide as the picture is at its distance.
    -34 * (1 + 0.27 * u) * Math.cos(Math.PI * u) * Math.min(1, lanes),
    RISE * u - Math.min(15, 8 * lanes),
    -BACK * u
  )
  // Walked in small steps, so the cases are evenly apart also where it bends.
  /** @type {Vector3[]} */
  const fine = Array.from({ length: 2001 }, (_, i) => at((i / 2000) * lanes))
  const long = [0]
  for (let i = 1; i < fine.length; i++) long.push(long[i - 1] + fine[i].distanceTo(fine[i - 1]))
  let i = 0
  const out = Array.from({ length: n + 1 }, (_, k) => {
    const want = (long[2000] * k) / n
    while (i < 1999 && long[i + 1] < want) i++
    return fine[i].clone().lerp(fine[i + 1], (want - long[i]) / (long[i + 1] - long[i] || 1))
  })
  bodies.set(n, out)
  return out
}

/** @param {number} o @param {import('./views/pose.js').Which} which */
const place = (o, { dance = { k: Math.abs(o), n: MOST, now: STILL, then: STILL } }) => {
  const { n, now, then } = dance
  const k = Math.min(n - 1, Math.max(0, dance.k))
  const path = body(n)
  const along = path[Math.floor(k) + 1].clone().sub(path[Math.floor(k)]).normalize()
  const position = path[Math.floor(k)].clone()
  // The wave goes down the body; the louder the music, the wider. The head moves least.
  const wave = now.phase - k * 0.42
  const wide = (1.2 + 7.5 * then.energy) * Math.min(1, 0.35 + k / 8)
  const aside = new Vector3(-along.y, along.x, 0).normalize()
  position.addScaledVector(aside, wide * Math.sin(wave))
  position.z += 9 * then.beat + wide * 0.5 * Math.cos(wave)
  position.add(new Vector3(0, 2 * Math.sin(now.phase * 0.23), -86))
  if (k < 1) position.z += 12 * (1 - k)
  const lean = Math.cos(wave) * wide
  return { position, quaternion: turn(-10 + 5 * then.beat, -24 * along.x + lean * 1.6, Math.atan2(along.y, Math.abs(along.x) + 0.6) * 22 + lean * 1.8) }
}

/** @type {import('./views/pose.js').View} */
export const serpent = { id: 'serpent', fov: 42.7, reach: [MOST, MOST], pull: [0, 0], place, arrive: (o, _late, _t, which) => place(o, which) }
