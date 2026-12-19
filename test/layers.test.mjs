import assert from 'node:assert/strict'
import { test } from 'node:test'
import { seeded } from '../src/art.js'
import { around, inLayers, touch } from '../src/layers.js'

/** @typedef {import('../src/layers.js').Rect} Rect */
/** @param {number} n @param {() => number} random @param {number} wide */
const thrown = (n, random, wide) => Array.from({ length: n }, (_, i) => {
  /** @type {Rect} */
  const own = [Math.floor(random() * 1000), Math.floor(random() * 600), 20 + Math.floor(random() * wide), 20 + Math.floor(random() * wide)]
  return { i, own, rect: /** @type {Rect} */ ([own[0] - 15, own[1] - 15, own[2] + 30, own[3] + 30]) }
})
const meet = (/** @type {{ own: Rect, rect: Rect }} */ a, /** @type {{ own: Rect, rect: Rect }} */ b) => touch(a.own, b.rect) || touch(a.rect, b.own)

test('cases that touch are drawn in their order, one after the other, and none is lost', () => {
  const random = seeded('layers')
  for (let round = 0; round < 60; round++) {
    const cases = thrown(1 + round, random, 40 + round * 4)
    const layers = inLayers(cases)
    assert.deepEqual(layers.flat().map((c) => c.i).sort((a, b) => a - b), cases.map((c) => c.i))
    const layer = new Map(layers.flatMap((cs, k) => cs.map((c) => /** @type {const} */ ([c.i, k]))))
    for (const a of cases) for (const b of cases) {
      if (a.i < b.i && meet(a, b)) assert.ok(Number(layer.get(a.i)) < Number(layer.get(b.i)))
    }
  }
})

test('cases apart share a layer, and one that has to be alone is', () => {
  const row = [0, 1, 2, 3].map((i) => ({ own: /** @type {Rect} */ ([i * 100, 0, 60, 60]), rect: /** @type {Rect} */ ([i * 100 - 10, -10, 80, 80]) }))
  assert.deepEqual(inLayers(row).map((l) => l.length), [4])
  assert.deepEqual(inLayers([row[0], { ...row[1], alone: true }, row[2], row[3]]).map((l) => l.length), [1, 1, 2])
  assert.deepEqual(around(row.map((c) => c.rect)), [-10, -10, 380, 80])
})
