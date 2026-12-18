import assert from 'node:assert/strict'
import { test } from 'node:test'
import { listLayout, PRINT, rowAt } from '../src/tracklist.js'

test('every line has its own place on the lid, however many tracks there are', () => {
  for (let n = 1; n <= 99; n++) {
    const { rows, size } = listLayout(n)
    assert.equal(rows.length, n)
    for (const r of rows) {
      assert.ok(r.x >= 0 && r.y >= 0 && r.x + r.width <= PRINT.width && r.y + r.height <= PRINT.height + 1e-9, `${n} tracks: a line leaves the lid`)
      assert.ok(size < r.height, `${n} tracks: lines touch`)
    }
    for (const [i, a] of rows.entries()) for (const b of rows.slice(i + 1)) assert.ok(a.x + a.width <= b.x || b.x + b.width <= a.x || Math.abs(a.y - b.y) >= a.height - 1e-9, `${n} tracks: two lines share a place`)
  }
})

test('a touch finds the line under it, only as far as its words go', () => {
  const layout = listLayout(45)
  const lengths = layout.rows.map(() => 3)
  layout.rows.forEach((r, i) => assert.equal(rowAt(layout, lengths, { x: r.x + 1, y: r.y + r.height / 2 }), i))
  const first = layout.rows[0]
  assert.equal(rowAt(layout, lengths, { x: first.x + 4, y: first.y + 0.1 }), -1)
  assert.equal(rowAt(layout, lengths, { x: 1, y: 0 }), -1)
  assert.equal(rowAt(layout, lengths, null), -1)
})
