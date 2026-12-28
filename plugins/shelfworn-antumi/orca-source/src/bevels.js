// The rounded edges of the plastic, as lines. Seen from where the shelf is they are thinner than a pixel, and what
// is thinner than a pixel is drawn where it happens to touch one: a row of dots, that crawls when it moves. So the
// middle of each is taken from the model, and the stage draws along it a ribbon never thinner than a pixel, as much
// dimmer as it is wider. Pure: node --test can check it.

/** @typedef {[number, number, number]} V3 */
const dot = (/** @type {V3} */ a, /** @type {V3} */ b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2]
const less = (/** @type {V3} */ a, /** @type {V3} */ b) => /** @type {V3} */ (a.map((v, k) => v - b[k]))
const unit = (/** @type {V3} */ a) => /** @type {V3} */ (a.map((v) => v / (Math.hypot(...a) || 1)))

/** Halfway round between two of a case's flat sides: between its front and an edge, or between two edges. @param {V3} n @param {V3} along */
const halfway = (n, along) => {
  const [x, y, z] = n.map(Math.abs)
  return (z > 0.6 && z < 0.8) || (z < 0.05 && Math.abs(along[2]) > 0.99 && x > 0.6 && x < 0.8 && y > 0.6)
}

/** Wider than this, in the model's centimetres, it is a curve and not an edge. */
const WIDEST = 0.15

/** For each vertex, 1 if it is on a rounded edge and 0 if it is on something flat or wider. @param {ArrayLike<number>} position @param {ArrayLike<number>} normal @param {ArrayLike<number>} index */
export function onEdges(position, normal, index) {
  const at = (/** @type {ArrayLike<number>} */ from, /** @type {number} */ i) => /** @type {V3} */ ([from[i * 3], from[i * 3 + 1], from[i * 3 + 2]])
  const on = new Float32Array(position.length / 3)
  for (let i = 0; i < index.length; i += 3) {
    for (let k = 0; k < 3; k++) {
      const [u, v] = [index[i + k], index[i + ((k + 1) % 3)]]
      const turns = Math.acos(Math.min(1, dot(at(normal, u), at(normal, v))))
      const far = Math.hypot(...less(at(position, v), at(position, u)))
      if (turns > 0.05 && far / (2 * Math.sin(turns / 2)) < WIDEST) on[u] = on[v] = 1
    }
  }
  return on
}

/**
 * @param {ArrayLike<number>} position @param {ArrayLike<number>} normal three numbers for each vertex @param {ArrayLike<number>} index
 * @returns {{ position: Float32Array, normal: Float32Array, along: Float32Array, reach: Float32Array, index: number[] }} `along`: the way the line goes at each point; `reach`: the radius of the edge, with the side of the line it is for as its sign
 */
export function bevelsOf(position, normal, index) {
  const at = (/** @type {ArrayLike<number>} */ from, /** @type {number} */ i) => /** @type {V3} */ ([from[i * 3], from[i * 3 + 1], from[i * 3 + 2]])
  const name = (/** @type {number} */ i) => [...at(position, i), ...at(normal, i)].map((v) => Math.round(v * 500)).join()
  /** @type {Map<string, { p: V3, n: V3, r: number, along: V3 }>} */
  const points = new Map()
  /** @type {Map<string, [string, string]>} */
  const lines = new Map()
  for (let i = 0; i < index.length; i += 3) {
    for (let k = 0; k < 3; k++) {
      const [u, v, w] = [index[i + k], index[i + ((k + 1) % 3)], index[i + ((k + 2) % 3)]]
      const [pu, nu, nv] = [at(position, u), at(normal, u), at(normal, v)]
      const way = less(at(position, v), pu)
      const along = unit(way)
      if (!halfway(nu, along) || !halfway(nv, along) || dot(nu, nv) < 0.8) continue
      // How far it is to the next row of the edge's own curve, and how much the surface turns on the way there.
      const side = less(at(position, w), pu)
      const far = Math.hypot(...less(side, /** @type {V3} */ (along.map((a) => a * dot(side, along)))))
      const turns = Math.acos(Math.min(1, Math.max(dot(nu, at(normal, w)), dot(nv, at(normal, w)))))
      const r = far / (2 * Math.sin(turns / 2))
      // Those of the inside run a hair away from those of the outside, and two ribbons in three pixels are a smudge.
      const inside = pu[0] * nu[0] + pu[1] * nu[1] < 0 || (Math.abs(nu[2]) > 0.1 && pu[2] * nu[2] < 0)
      if (!(r < WIDEST) || inside) continue
      const [a, b] = [name(u), name(v)]
      if (a === b) continue
      const line = a < b ? `${a} ${b}` : `${b} ${a}`
      if (lines.has(line)) continue
      lines.set(line, [a, b])
      for (const [key, j] of /** @type {const} */ ([[a, u], [b, v]])) {
        const point = points.get(key) ?? { p: at(position, j), n: at(normal, j), r, along: /** @type {V3} */ ([0, 0, 0]) }
        const same = dot(point.along, along) < 0 ? -1 : 1
        point.along = /** @type {V3} */ (point.along.map((x, q) => x + along[q] * same))
        points.set(key, point)
      }
    }
  }
  const made = { position: new Float32Array(points.size * 6), normal: new Float32Array(points.size * 6), along: new Float32Array(points.size * 6), reach: new Float32Array(points.size * 2), index: /** @type {number[]} */ ([]) }
  const places = new Map([...points.keys()].map((key, i) => [key, i * 2]))
  let j = 0
  for (const { p, n, r, along } of points.values()) {
    for (const side of [1, -1]) {
      made.position.set(p, j * 3)
      made.normal.set(n, j * 3)
      made.along.set(unit(along), j * 3)
      made.reach[j++] = r * side
    }
  }
  for (const [a, b] of lines.values()) {
    const [i, k] = [/** @type {number} */ (places.get(a)), /** @type {number} */ (places.get(b))]
    // The two ends may have been told to go opposite ways: then their sides are the other way round.
    const turned = dot(/** @type {any} */ (made.along.subarray(i * 3, i * 3 + 3)), /** @type {any} */ (made.along.subarray(k * 3, k * 3 + 3))) < 0 ? 1 : 0
    made.index.push(i, i + 1, k + turned, k + turned, i + 1, k + 1 - turned)
  }
  return made
}
