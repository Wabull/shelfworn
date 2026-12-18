// Where each case goes in the four views. Pure: no WebGL here, so node --test can check it.
//
// A case's place depends only on its offset from the one in focus: 0 is in focus, -1 the one before,
// and fractions are positions on the way while the person scrolls. The numbers were solved from the
// reference video: the corners of each case, measured on its frames, against a 14.2 x 12.4 cm box.
// Distances are centimetres; the camera stands at the origin and looks down -z.
import { Euler, MathUtils, Quaternion, Vector3 } from 'three'

/** @typedef {'skewed' | 'wave' | 'shelf' | 'arc'} View */
/** @typedef {{ position: Vector3, quaternion: Quaternion }} Pose */

/** @type {View[]} */
export const VIEWS = ['skewed', 'wave', 'shelf', 'arc']

/** Vertical field of view: the diagonal is shot with a long lens, nearly without perspective. */
export const FOV = { skewed: 11.2, wave: 42.7, shelf: 42.7, arc: 42.7, detail: 42.7 }

/** How many cases are drawn on each side of the one in focus; past these they are off screen. */
export const REACH = { skewed: [5, 8], wave: [6, 9], shelf: [8, 8], arc: [4, 3] }

const DEG = MathUtils.DEG2RAD
/** @type {(x: number, y: number, z: number, order?: import('three').EulerOrder) => Quaternion} */
const turn = (x, y, z, order = 'XYZ') => new Quaternion().setFromEuler(new Euler(x * DEG, y * DEG, z * DEG, order))

/** 1 at the case in focus, 0 one case away. */
const focus = (/** @type {number} */ o) => {
  const t = Math.max(0, 1 - Math.abs(o))
  return t * t * (3 - 2 * t)
}

/**
 * A smooth curve through numbers placed at consecutive offsets; past its ends it goes on straight.
 * @param {number[]} values @param {number} first the offset of values[0] @param {number} o
 */
export function along(values, first, o) {
  const at = (/** @type {number} */ i) => {
    const last = values.length - 1
    if (i < 0) return values[0] + (values[1] - values[0]) * i
    if (i > last) return values[last] + (values[last] - values[last - 1]) * (i - last)
    return values[i]
  }
  const x = o - first
  const i = Math.floor(x)
  const t = x - i
  const [a, b, c, d] = [at(i - 1), at(i), at(i + 1), at(i + 2)]
  return b + 0.5 * t * (c - a + t * (2 * a - 5 * b + 4 * c - d + t * (3 * (b - c) + d - a)))
}

const SKEW = turn(21.5, -24.6, -1.2)
const SKEW_OUT = new Vector3(5, 0, 0).applyQuaternion(SKEW)

// Wave: the pile turns about the discs' own axis while the axis itself barely moves.
const WAVE = {
  x: [-20.5, -11.4, -6.6, -2.5, 1.6, 3.9, 7.4, 10.4, 13.2],
  y: [20.5, 13.6, 8.7, 5.2, 1.9, -4.4, -6.9, -10.2, -13.6],
  z: [-41, -42, -42.2, -42.9, -45.3, -49, -54, -58, -62],
  pitch: [-40, -39, -38, -36, -39, -44, -42, -40, -40],
  yaw: [-36, -36, -36, -36, -40, -42, -40, -38, -38],
  spin: [-44, -28, -11, 5, 26, 46, 62, 76, 90]
}
const ARC = {
  x: [-53, -34.6, -17.5, -0.25, 16.2, 31],
  y: [-15, -9.4, -4.9, 0.4, 5.2, 11],
  z: [-64, -57, -47.8, -33, -32.5, -38],
  rx: [-20, -24, -28, -37, -29, -24],
  ry: [22, 9, -7, -30, -53, -72],
  rz: [2, 2, 1, -3, 0, 2]
}

/** @type {Record<View, (o: number) => Pose>} */
const PLACE = {
  skewed: (o) => ({
    position: new Vector3(-0.97 + 3.27 * o, -0.32 + 3.84 * o, -158.5 - 4.18 * o).addScaledVector(SKEW_OUT, focus(o)),
    quaternion: SKEW.clone()
  }),
  wave: (o) => ({
    position: new Vector3(along(WAVE.x, -4, o), along(WAVE.y, -4, o), along(WAVE.z, -4, o)),
    quaternion: turn(along(WAVE.pitch, -4, o), along(WAVE.yaw, -4, o), along(WAVE.spin, -4, o), 'YXZ')
  }),
  // Spines to the viewer; the one in focus stands a little closer.
  shelf: (o) => ({
    position: new Vector3(4.27 * o, 0, -36.9 - 0.04 * o * o + 3.6 * focus(o)),
    quaternion: turn(0, 90 - 0.7 * o, 0)
  }),
  arc: (o) => ({
    position: new Vector3(along(ARC.x, -3, o), along(ARC.y, -3, o), along(ARC.z, -3, o)),
    quaternion: turn(along(ARC.rx, -3, o), along(ARC.ry, -3, o), along(ARC.rz, -3, o))
  })
}

const easeOut = (/** @type {number} */ t) => 1 - Math.pow(1 - Math.min(1, Math.max(0, t)), 4)

/** Seconds a view takes to come in. */
export const ENTER = 1.15

/**
 * The pose of the case `o` places from the one in focus, `t` seconds after the view starts coming
 * in: each view arrives along its own path, the way the video does.
 * @param {View} view @param {number} o @param {number} [t]
 * @returns {Pose}
 */
export function poseAt(view, o, t = Infinity) {
  const late = 1 - easeOut(t / ENTER)
  if (late <= 0.0001) return PLACE[view](o)
  if (view === 'skewed') {
    // The pile slides in from the far end, upright at first.
    const pose = PLACE.skewed(o + 11 * late)
    pose.position.x -= 14 * late * Math.max(0, 1 - late * 0.4)
    return pose
  }
  if (view === 'wave') {
    // It climbs from the near end and the head unrolls last.
    const pose = PLACE.wave(o + 9 * late)
    const curl = late * Math.max(0, 2 - o) * 0.16
    pose.quaternion.multiply(turn(0, 0, 60 * curl))
    pose.position.x += 6 * curl
    pose.position.y -= 7 * curl
    return pose
  }
  if (view === 'shelf') {
    const pose = PLACE.shelf(o)
    pose.position.y -= late * (9 + 2.1 * Math.abs(o) ** 1.35)
    pose.position.z -= late * 16
    pose.quaternion.premultiply(turn(14 * late, 12 * late * Math.sign(o), 0))
    return pose
  }
  const pose = PLACE.arc(o)
  const wait = 1 - easeOut((t - 0.07 * Math.abs(o)) / ENTER)
  pose.position.y -= 30 * wait
  pose.position.x -= 3 * wait * o
  pose.quaternion.premultiply(turn(0, -42 * wait, 0))
  return pose
}

const halfTan = (/** @type {number} */ fov) => Math.tan((fov * DEG) / 2)
/** How far a lens stands from the cases for them to look the same size through it. */
export const standBack = (/** @type {number} */ fov) => 15.5 / halfTan(fov)

/** How much of each view there is in the picture: one of them 1 at rest, shared while it changes. @typedef {Record<View, number>} Mix */

/** @param {View} view @returns {Mix} */
export const only = (view) => ({ skewed: 0, wave: 0, shelf: 0, arc: 0, [view]: 1 })

/** The lens on the way between views. @param {Mix} mix */
export const lensAt = (mix) => (2 / DEG) * Math.atan(Math.exp(VIEWS.reduce((sum, v) => sum + mix[v] * Math.log(halfTan(FOV[v])), 0)))

/**
 * The pose of a case on its way between views. The lens changes too, so places are taken from the
 * plane the lens focuses on: the case keeps its size while the camera falls back.
 * @param {Mix} mix @param {number} o @param {number} t @param {number} fov the lens now
 * @returns {Pose}
 */
export function poseBetween(mix, o, t, fov) {
  const position = new Vector3(0, 0, -standBack(fov))
  const sum = { x: 0, y: 0, z: 0, w: 0 }
  let shared = 1
  for (const view of VIEWS) {
    const part = mix[view]
    if (part === 0) continue
    const pose = poseAt(view, o, t)
    pose.position.z += standBack(FOV[view])
    position.addScaledVector(pose.position, part)
    // No view turns a case past its back, so w > 0 always names the same one of the two quaternions.
    const q = pose.quaternion
    const k = q.w < 0 ? -part : part
    sum.x += q.x * k
    sum.y += q.y * k
    sum.z += q.z * k
    sum.w += q.w * k
    shared -= part * part
  }
  position.z -= 12 * Math.max(0, shared) // they give each other room on the way
  return { position, quaternion: new Quaternion(sum.x, sum.y, sum.z, sum.w).normalize() }
}

/** Where the chosen case rests: shut in the middle, and further back once its lid takes the left. */
export const REST = { shut: { x: 0.1, z: -33.4 }, open: { x: 6.6, z: -38.2 }, yaw: 6.2 * DEG, pitch: 0.5 * DEG }

/** The album a place on the endless shelf holds. @param {number} slot @param {number} n */
export const albumAt = (slot, n) => ((slot % n) + n) % n
