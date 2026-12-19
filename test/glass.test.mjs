import assert from 'node:assert/strict'
import { test } from 'node:test'
import { under } from '../src/glass.js'

/** A flat case, its middle, its half side and how far it is turned. @param {number} x @param {number} y @param {number} half @param {number} turn */
const lying = (x, y, half, turn = 0) => [-1, 1].flatMap((v) => [-1, 1].map((u) => /** @type {[number, number]} */ ([x + half * (u * Math.cos(turn) - v * Math.sin(turn)), y + half * (u * Math.sin(turn) + v * Math.cos(turn))])))
const words = { x: 100, y: 100, w: 50, h: 10 }

test('a case is under the words when it shares some of the picture with them', () => {
  assert.ok(under(lying(100, 100, 200), words))
  assert.ok(under(lying(100, 100, 2), words))
  assert.ok(under(lying(180, 100, 31), words))
  assert.ok(!under(lying(180, 100, 29), words))
  assert.ok(!under(lying(100, 150, 39), words))
})

test('of a turned case only what it covers counts, not the straight box around it', () => {
  const turned = lying(185, 145, 40, Math.PI / 4)
  assert.ok(Math.min(...turned.map(([x]) => x)) < 150 && Math.min(...turned.map(([, y]) => y)) < 110)
  assert.ok(!under(turned, words))
  assert.ok(under(lying(170, 130, 40, Math.PI / 4), words))
})
