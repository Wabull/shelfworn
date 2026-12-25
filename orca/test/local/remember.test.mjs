// SPDX-License-Identifier: GPL-3.0-or-later
// How the shelf was left, kept for the next start (orca/panel/src/local/remember.js).

import assert from 'node:assert/strict'
import { test } from 'node:test'
import { recall, remember, REMEMBER_KEY } from '../../panel/src/local/remember.js'

test('remember: only valid choices come back, and a page without storage just forgets', (t) => {
  const had = Object.getOwnPropertyDescriptor(globalThis, 'localStorage')
  t.after(() => (had ? Object.defineProperty(globalThis, 'localStorage', had) : delete (/** @type {any} */ (globalThis)).localStorage))
  const use = (/** @type {any} */ value) => Object.defineProperty(globalThis, 'localStorage', { configurable: true, value })
  const kept = new Map()
  use({ getItem: (/** @type {string} */ k) => kept.get(k) ?? null, setItem: (/** @type {string} */ k, /** @type {string} */ v) => kept.set(k, v) })
  assert.deepEqual(recall(), {})
  const state = { view: 'wave', order: 'year', skin: 'classic', volume: 0.35, muted: true }
  remember(state)
  assert.deepEqual(recall(), state)
  for (const bad of ['{', '7', 'null', JSON.stringify({ view: 'nope', order: 1, skin: 'gold', volume: 7, muted: 'yes' })]) {
    kept.set(REMEMBER_KEY, bad)
    assert.deepEqual(recall(), {})
  }
  use({ getItem() { throw new Error('denied') }, setItem() { throw new Error('denied') } })
  assert.deepEqual(recall(), {})
  assert.doesNotThrow(() => remember(state))
})
