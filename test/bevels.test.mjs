import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { test } from 'node:test'
import { bevelsOf } from '../src/bevels.js'

/** The parts of the case's model. @returns {Promise<Map<string, { position: Float32Array, normal: Float32Array, index: Uint16Array | Uint32Array }>>} */
async function model() {
  const file = await readFile(new URL('../public/models/case.glb', import.meta.url))
  const long = file.readUInt32LE(12)
  const json = JSON.parse(file.subarray(20, 20 + long).toString())
  const data = file.subarray(28 + long)
  const read = (/** @type {number} */ i) => {
    const { bufferView, byteOffset = 0, count, componentType, type } = json.accessors[i]
    const view = json.bufferViews[bufferView]
    const from = (view.byteOffset ?? 0) + byteOffset
    const Kind = /** @type {any} */ ({ 5126: Float32Array, 5125: Uint32Array, 5123: Uint16Array })[componentType]
    const many = count * (type === 'VEC3' ? 3 : 1)
    return new Kind(new Uint8Array(data.subarray(from, from + many * Kind.BYTES_PER_ELEMENT)).buffer)
  }
  return new Map(json.nodes.filter((/** @type {any} */ n) => n.mesh !== undefined).map((/** @type {any} */ n) => {
    const { attributes, indices } = json.meshes[n.mesh].primitives[0]
    return [n.name, { position: read(attributes.POSITION), normal: read(attributes.NORMAL), index: read(indices) }]
  }))
}

test('the edges of the case’s model are found, and go round it', async () => {
  const parts = await model()
  for (const name of ['base', 'lid']) {
    const { position, normal, index } = /** @type {any} */ (parts.get(name))
    const made = bevelsOf(position, normal, index)
    const points = made.reach.length
    assert.ok(made.index.length >= 6 * 40, name)
    assert.ok(Math.max(...made.index) < points)
    assert.ok(made.reach.every((r) => Math.abs(r) > 0.03 && Math.abs(r) < 0.15), 'as round as the model has them')
    // Each line goes on: no end without another line, but for the ones that stop at a corner.
    const uses = new Map()
    for (let i = 0; i < made.index.length; i += 6) for (const end of [made.index[i] >> 1, made.index[i + 2] >> 1]) uses.set(end, (uses.get(end) ?? 0) + 1)
    let length = 0
    for (let i = 0; i < made.index.length; i += 6) length += Math.hypot(...[0, 1, 2].map((k) => made.position[made.index[i] * 3 + k] - made.position[made.index[i + 2] * 3 + k]))
    assert.ok(length > 45, `${name}: about twice round a case, ${length.toFixed(1)} cm`)
    for (let i = 0; i < points; i++) {
      const [n, a] = [made.normal, made.along].map((l) => l.subarray(i * 3, i * 3 + 3))
      assert.ok(Math.abs(Math.hypot(...a) - 1) < 1e-5 && Math.abs(n[0] * a[0] + n[1] * a[1] + n[2] * a[2]) < 0.05, 'along the edge, not across it')
    }
  }
})

test('what is flat, or of a wide curve, has no edges', () => {
  // A flat square, and a quarter of a wide pipe.
  const square = bevelsOf([0, 0, 0, 1, 0, 0, 1, 1, 0, 0, 1, 0], [0, 0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1], [0, 1, 2, 0, 2, 3])
  assert.equal(square.index.length, 0)
  const rows = [0, 0.25, 0.5, 0.75, 1].map((t) => (t * Math.PI) / 2)
  const pipe = (/** @type {number} */ r) => bevelsOf(
    rows.flatMap((a) => [0, r * Math.sin(a), r * Math.cos(a), 9, r * Math.sin(a), r * Math.cos(a)]),
    rows.flatMap((a) => [0, Math.sin(a), Math.cos(a), 0, Math.sin(a), Math.cos(a)]),
    [0, 2, 4, 6].flatMap((i) => [i, i + 1, i + 2, i + 1, i + 3, i + 2]))
  assert.equal(pipe(1).index.length, 0)
  const thin = pipe(0.09)
  assert.equal(thin.index.length, 6)
  assert.ok(thin.reach.every((r) => Math.abs(Math.abs(r) - 0.09) < 1e-3))
})
