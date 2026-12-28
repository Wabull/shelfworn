// Spines to the viewer; the one in focus stands a little closer. The numbers were solved from the
// reference video: the corners of each case, measured on its frames, against a 14.2 x 12.4 cm box.
import { Vector3 } from 'three'
import { focus, turn } from './pose.js'

const place = (/** @type {number} */ o) => ({
  position: new Vector3(4.27 * o, 0, -36.9 - 0.04 * o * o + 3.6 * focus(o)),
  quaternion: turn(0, 90 - 0.7 * o, 0)
})

/** @type {import('./pose.js').View} */
export const shelf = {
  id: 'shelf',
  fov: 42.7,
  reach: [8, 8],
  pull: [-0.0048, 0],
  out: [0, 0.9, 0],
  spines: true,
  guide: [{ at: [-7.1, 6.6, 0], right: [0, 0, 1], up: [0, 1, 0], left: 0.5 }],
  place,
  arrive(o, late) {
    const pose = place(o)
    pose.position.y -= late * (9 + 2.1 * Math.abs(o) ** 1.35)
    pose.position.z -= late * 16
    pose.quaternion.premultiply(turn(14 * late, 12 * late * Math.sign(o), 0))
    return pose
  }
}
