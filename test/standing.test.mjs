import assert from 'node:assert/strict'
import { test } from 'node:test'
import { Matrix4, PerspectiveCamera, Vector3, Vector4 } from 'three'
import { poseAt, viewOf } from '../src/layouts.js'
import { stand, touch } from '../src/standing.js'
import { VIEWS } from '../src/views/index.js'
import { GUIDE, spot, turn } from '../src/views/pose.js'

const [W, H] = [1302, 882]
const box = { width: 120, height: 56, font: 35, pad: 10.5 }
/** As the stage does it. @param {import('../src/layouts.js').Pose} pose @param {number} fov @param {import('../src/views/pose.js').Spot} at */
function planeOf(pose, fov, { at, right, up }) {
  const camera = new PerspectiveCamera(fov, W / H, 1, 500)
  const m = new Matrix4().compose(pose.position, pose.quaternion, new Vector3(1, 1, 1)).premultiply(camera.projectionMatrix)
  const seen = (/** @type {[number, number, number]} */ v, /** @type {number} */ w) => {
    const p = new Vector4(...v, w).applyMatrix4(m)
    return new Vector3(((p.x + p.w) / 2) * W, ((p.w - p.y) / 2) * H, p.w)
  }
  return { from: seen(at, 1), right: seen(right, 0), up: seen(up, 0) }
}
const ahead = (/** @type {import('three').Quaternion} */ quaternion) => ({ position: new Vector3(0, 0, -40), quaternion })
const on = (/** @type {import('three').Quaternion} */ q, at = spot(-6.9, 6.5)) => stand(planeOf(ahead(q), 42.7, at), box, at.left)

test('a text stands on its line, and what the page is told is where it is', () => {
  for (const q of [turn(0, 0, 0), turn(21, -25, -1), turn(-30, 20, 12)]) {
    const it = on(q)
    assert.ok(it)
    const m = it.transform.slice(9, -1).split(',').map(Number)
    for (const [right, down] of [[0, 0], [1, 0], [0.5, 0.5], [1, 1]]) {
      const [x, y] = [right * box.width, down * box.height]
      const w = m[3] * x + m[7] * y + m[15]
      assert.ok(Math.hypot((m[0] * x + m[4] * y + m[12]) / w - it.at(right, down).x, (m[1] * x + m[5] * y + m[13]) / w - it.at(right, down).y) < 0.05)
    }
  }
})

test('never mirrored, head down, too steep nor edge on', () => {
  assert.ok(on(turn(0, 0, 0)))
  for (const q of [turn(0, 180, 0), turn(180, 0, 0), turn(0, 0, 180), turn(0, 0, 60), turn(0, 88, 0), turn(85, 0, 0)]) assert.equal(on(q), null)
})

test('in every view there is a place where it is read, at the case in focus and next to it', () => {
  for (const { id, fov, guide = GUIDE } of VIEWS) {
    for (const o of [0, 1]) {
      const pose = poseAt(viewOf(id), o, Infinity, { chance: [0.3, 0.8, 0.6], slot: 12, side: 0 })
      assert.ok(guide.some((at) => stand(planeOf(pose, fov, at), box, at.left)), `${id} ${o}`)
    }
  }
})

test('shapes touch or not, however they are turned', () => {
  const square = (/** @type {number} */ x, /** @type {number} */ y) => [[0, -10], [10, 0], [0, 10], [-10, 0]].map(([a, b]) => ({ x: x + a, y: y + b }))
  assert.ok(touch(square(0, 0), square(9, 9)))
  assert.ok(!touch(square(0, 0), square(11, 11))) // though their upright boxes do
})
