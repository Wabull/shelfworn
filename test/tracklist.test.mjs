import assert from 'node:assert/strict'
import { test } from 'node:test'
import { listLayout, onItsSide, PRINT, rowAt, rowAtTouch } from '../src/tracklist.js'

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

test('touch hit-testing covers the full column width and snaps slight vertical misses to the nearest track', () => {
  const layout = listLayout(14)
  const last = layout.rows[13]
  // Touching the empty space far to the right of a short title still selects that row.
  assert.equal(rowAtTouch(layout, { x: last.x + last.width - 0.1, y: last.y + last.height / 2 }), 13)
  // Touching slightly below the last track snaps to track 13 instead of returning -1.
  assert.equal(rowAtTouch(layout, { x: last.x + 2, y: last.y + last.height + last.height * 0.4 }), 13)
  // Far outside the list returns -1.
  assert.equal(rowAtTouch(layout, { x: 0.1, y: 0.1 }), -1)
  assert.equal(rowAtTouch(layout, null), -1)
})

test('on its side the list is read a quarter turn round, and all of it is on the lid', () => {
  const middle = { x: PRINT.width / 2, y: PRINT.height / 2 }
  const there = onItsSide(middle)
  assert.ok(Math.hypot(there.x - middle.x, there.y - middle.y) < 1e-9, 'round its middle')
  // Lying down, the lid's right is above, and its top on the left.
  assert.ok(onItsSide({ x: 12, y: 6 }).y < onItsSide({ x: 0, y: 6 }).y)
  assert.ok(onItsSide({ x: 6, y: 0 }).x < onItsSide({ x: 6, y: 12 }).x)
  const [from, to] = [onItsSide({ x: PRINT.width, y: 0 }), onItsSide({ x: 0, y: PRINT.height })]
  for (let n = 1; n <= 99; n++) for (const r of listLayout(n).rows) assert.ok(r.x > from.x && r.y > from.y && r.x + r.width < to.x + 0.35 && r.y + r.height < to.y, `${n} tracks`)
})
