// A pile seen on the diagonal, through a long lens, nearly without perspective. The numbers were solved from the
// reference video: the corners of each case, measured on its frames, against a 14.2 x 12.4 cm box.
import { Vector3 } from 'three'
import { focus, turn } from './pose.js'

const SKEW = turn(21.5, -24.6, -1.2)
const OUT = new Vector3(5, 0, 0).applyQuaternion(SKEW)
const place = (/** @type {number} */ o) => ({
  position: new Vector3(-0.97 + 3.27 * o, -0.32 + 3.84 * o, -158.5 - 4.18 * o).addScaledVector(OUT, focus(o)),
  quaternion: SKEW.clone()
})

/** @type {import('./pose.js').View} */
export const skewed = {
  id: 'skewed',
  fov: 11.2,
  reach: [5, 8],
  pull: [-0.0042, 0.0042],
  place,
  arrive(o, late) {
    // The pile slides in from the far end, upright at first.
    const pose = place(o + 11 * late)
    pose.position.x -= 14 * late * Math.max(0, 1 - late * 0.4)
    return pose
  }
}
