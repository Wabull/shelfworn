import assert from 'node:assert/strict'
import { readFile, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { orca, scratch } from './host.mjs'

const dimensions = { SCALAR: 1, VEC2: 2, VEC3: 3 }
const models = {}
for (const name of ['case', 'double']) {
  const glb = await readFile(join(orca, 'public/models', name + '.glb'))
  assert.equal(glb.readUInt32LE(0), 0x46546c67)
  assert.equal(glb.readUInt32LE(4), 2)
  assert.equal(glb.readUInt32LE(8), glb.length)
  assert.equal(glb.toString('ascii', 16, 20), 'JSON')
  const jsonEnd = 20 + glb.readUInt32LE(12)
  assert.equal(glb.readUInt32LE(jsonEnd + 4), 0x004e4942)
  const layout = JSON.parse(glb.subarray(20, jsonEnd))
  const bytes = glb.subarray(jsonEnd + 8)
  assert.equal(layout.buffers.length, 1)
  assert.equal(bytes.length, layout.buffers[0].byteLength)
  assert.equal(layout.accessors.length, layout.bufferViews.length)
  assert.ok(!layout.images && !layout.extensionsRequired)

  const reconstructed = Buffer.alloc(bytes.length)
  const values = layout.accessors.map(accessor => {
    const view = layout.bufferViews[accessor.bufferView]
    const offset = view.byteOffset ?? 0
    const floats = accessor.componentType === 5126
    assert.ok(floats || accessor.componentType === 5123)
    assert.ok(!accessor.sparse && !accessor.byteOffset && !view.byteStride && view.buffer === 0)
    const count = accessor.count * dimensions[accessor.type]
    const size = floats ? 4 : 2
    assert.equal(count * size, view.byteLength)
    return Array.from({ length: count }, (_, index) => {
      const at = offset + index * size
      const value = floats ? bytes.readFloatLE(at) : bytes.readUInt16LE(at)
      assert.ok(Number.isFinite(value))
      if (floats) reconstructed.writeFloatLE(value, at)
      else reconstructed.writeUInt16LE(value, at)
      return Object.is(value, -0) ? '-0' : value.toString()
    })
  })
  assert.ok(reconstructed.equals(bytes), 'All vertex and index bytes must round-trip')
  models[name] = '{layout:' + JSON.stringify(layout) +
    ',values:[' + values.map(value => '[' + value.join(',') + ']').join(',') + ']}'
}
await writeFile(join(scratch, 'models.mjs'),
  'export default {case:' + models.case + ',double:' + models.double + '}\n')
