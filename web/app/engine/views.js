// The app's own views, and one more that only the entrance uses: the pile the signature ends as.
import { Vector3 } from 'three'
import { VIEWS as APP } from '../../../src/views/index.js'
import { phone } from './phone.js'
import { turn } from '../../../src/views/pose.js'

/** Case by case from the top down: how far it sticks out to the right, and its lean. The same S as the signature's. */
export const PILE = [
  { o: 0, x: 0.9, lean: 7 },
  { o: 1, x: -2.6, lean: 0 },
  { o: -1, x: 0, lean: 0 },
  { o: 2, x: 2.6, lean: 0 },
  { o: -2, x: -0.6, lean: 0 }
]
export const PILE_AT = -62
/** From one case to the next one down: its thickness and a hair. */
const PITCH = 1.34
export const pileY = (/** @type {number} */ level) => (2 - level) * PITCH + (level === 0 ? 0.95 : 0)

/** How far to the side the cases that are not in the pile wait, so that no window sees them: half of what it sees there, and a case more. */
const aside = () => (PILE_AT - 20) * -Math.tan((FOV * Math.PI) / 360) * Math.max(1, (globalThis.innerWidth ?? 1) / (globalThis.innerHeight ?? 1)) + 16
const FOV = 42.7

const FLAT = turn(0, 90, 0).premultiply(turn(0, 0, 90))

/** @param {number} o */
const place = (o) => {
  const at = Math.round(o)
  const level = PILE.findIndex((p) => p.o === at)
  // Those that are not in the pile wait out of the picture, on their own side.
  if (level < 0) return { position: new Vector3(Math.sign(o) * (aside() + 3 * Math.abs(o)), -8, PILE_AT - 20), quaternion: FLAT.clone() }
  const { x, lean } = PILE[level]
  return { position: new Vector3(x, pileY(level), PILE_AT), quaternion: FLAT.clone().premultiply(turn(0, 0, lean)) }
}

/** @type {import('../../../src/views/pose.js').View} */
const pile = { id: 'pile', fov: FOV, reach: [8, 8], pull: [0, 0], spines: true, place, arrive: (o) => place(o) }

/** A computer draws every case there is room for; a telephone, the fewer ones of light drawing. */
export const VIEWS = [...(phone ? APP : APP.map((view) => ({ ...view, short: undefined }))), pile]
