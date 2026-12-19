import assert from 'node:assert/strict'
import test from 'node:test'
import { covered } from '../src/strip.js'

const edge = { agent: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/159.0.0.0 Safari/537.36 Edg/159.0.0.0', full: true, asked: false, inner: 1280, outer: 1280 }

test("Edge's bar covers the top with F11, whatever the page's zoom, and nowhere else", () => {
  assert.equal(covered(edge), 80)
  assert.equal(covered({ ...edge, inner: 853 }), 53)
  assert.equal(covered({ ...edge, full: false }), 0)
  assert.equal(covered({ ...edge, asked: true }), 0)
  assert.equal(covered({ ...edge, agent: edge.agent.replace(/ Edg.*/, '') }), 0)
})
