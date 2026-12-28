// A text of the page standing on a case: turned, leaned and in perspective as the case is. Pure: node --test checks it.

/** @typedef {import('three').Vector3} Vector3 */
/** How the page sees a plane: x, y and what both are divided by, for its first point and each of its ways. @typedef {{ from: Vector3, right: Vector3, up: Vector3 }} Plane */
/** @typedef {{ x: number, y: number }} Point */

/** Centimetres, as if it were printed; and never fewer pixels than these. */
const TALL = 0.78
const LEAST = 13
/** Past this slope, or flatter than this, nobody reads it. */
const STEEP = 50
const FLAT = 0.3

/** What lays a box of the page on a plane, its corner on the plane's first point. @param {Plane} plane @param {number} cm of the plane, for each of the box's pixels */
export function laidOn({ from, right, up }, cm) {
  const [a, b, c] = [right.clone().multiplyScalar(cm), up.clone().multiplyScalar(-cm), from.clone()].map((v) => v.divideScalar(from.z))
  return `matrix3d(${[a.x, a.y, 0, a.z, b.x, b.y, 0, b.z, 0, 0, 1, 0, c.x, c.y, 0, 1].map((n) => Number(n.toPrecision(7))).join()})`
}

/**
 * @param {Plane} plane
 * @param {{ width: number, height: number, font: number, pad: number }} box the text's box in the page, the size of its letters and the room around them, in pixels
 * @param {number} left how much of it stays before the plane's first point, 0 to 1
 * @returns {{ transform: string, at: (right: number, down: number) => Point } | null} `at`: a point of its box, from 0 to 1, on the page. Null where it would be unreadable
 */
export function stand({ from, right, up }, { width, height, font, pad }, left) {
  const point = (/** @type {number} */ u, /** @type {number} */ v) => {
    const w = from.z + right.z * u + up.z * v
    return { x: (from.x + right.x * u + up.x * v) / w, y: (from.y + right.y * u + up.y * v) / w }
  }
  const [o, r, u] = [point(0, 0), point(1, 0), point(0, 1)]
  const [rx, ry, ux, uy] = [r.x - o.x, o.y - r.y, u.x - o.x, o.y - u.y]
  const [along, tall] = [Math.hypot(rx, ry), Math.hypot(ux, uy)]
  // Its line goes to the right, its letters stand up, and it is neither mirrored nor edge on.
  if (rx <= 0 || uy <= 0 || Math.abs(ry) > rx * Math.tan((STEEP * Math.PI) / 180)) return null
  if (rx * uy - ry * ux < FLAT * along * tall || Math.min(along, tall) < FLAT * Math.max(along, tall)) return null

  const cm = Math.max(TALL, LEAST / Math.min(along, tall)) / font
  // The letters rest on the line; under it goes only the room around them.
  const [x0, y0] = [pad + (width - 2 * pad) * left, height - pad - 0.14 * font]
  const start = from.clone().addScaledVector(right, -x0 * cm).addScaledVector(up, y0 * cm)
  if (start.z <= 0) return null
  return {
    transform: laidOn({ from: start, right, up }, cm),
    at: (right, down) => point((right * width - x0) * cm, (y0 - down * height) * cm)
  }
}

/** Whether two four-sided shapes touch. @param {Point[]} a @param {Point[]} b */
export const touch = (a, b) => [a, b].every((shape) => shape.every((p, i) => {
  const q = shape[(i + 1) % shape.length]
  const across = (/** @type {Point} */ t) => (t.x - p.x) * (p.y - q.y) + (t.y - p.y) * (q.x - p.x)
  const [min, max] = [Math.min(...a.map(across)), Math.max(...a.map(across))]
  return max > Math.min(...b.map(across)) && min < Math.max(...b.map(across))
}))
