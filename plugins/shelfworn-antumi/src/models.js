// SPDX-License-Identifier: GPL-3.0-or-later
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js'
import models from 'shelfworn:models'

export function loadModel(path) {
  const name = path === '/models/case.glb' ? 'case' : path === '/models/double.glb' ? 'double' : null
  if (!name) throw new Error('Unknown case model')
  const { layout, values } = models[name]
  const json = new TextEncoder().encode(JSON.stringify(layout))
  const jsonLength = Math.ceil(json.length / 4) * 4
  const length = layout.buffers[0].byteLength
  const buffer = new ArrayBuffer(28 + jsonLength + length)
  const header = new DataView(buffer)
  for (const [offset, value] of [[0, 0x46546c67], [4, 2], [8, buffer.byteLength], [12, jsonLength],
    [16, 0x4e4f534a], [20 + jsonLength, length], [24 + jsonLength, 0x004e4942]]) {
    header.setUint32(offset, value, true)
  }
  const jsonChunk = new Uint8Array(buffer, 20, jsonLength)
  jsonChunk.fill(32)
  jsonChunk.set(json)
  for (const [index, accessor] of layout.accessors.entries()) {
    const offset = 28 + jsonLength + (layout.bufferViews[accessor.bufferView].byteOffset ?? 0)
    const floats = accessor.componentType === 5126
    const size = floats ? 4 : 2
    values[index].forEach((value, i) => {
      if (floats) header.setFloat32(offset + i * size, value, true)
      else header.setUint16(offset + i * size, value, true)
    })
  }
  return new GLTFLoader().parseAsync(buffer, '')
}
