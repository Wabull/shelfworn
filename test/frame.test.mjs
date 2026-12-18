import assert from 'node:assert/strict'
import { test } from 'node:test'
import { drawing } from '../src/frame.js'

const SIDE = 400
/** An invented cover. @param {(x: number, y: number) => number[]} colour by the place, from 0 to 1 */
function cover(colour) {
  const data = new Uint8ClampedArray(SIDE * SIDE * 4)
  for (let y = 0; y < SIDE; y++) for (let x = 0; x < SIDE; x++) data.set([...colour((x + 0.5) / SIDE, (y + 0.5) / SIDE), 255], (y * SIDE + x) * 4)
  return { data, width: SIDE, height: SIDE }
}
const BLACK = [4, 3, 6]
/** Colours that change all over, as a photograph's. @param {number} x @param {number} y */
const photo = (x, y) => [128 + 90 * Math.sin(x * 23 + y * 5), 150 + 80 * Math.sin(y * 31 - x * 7), 120 + 100 * Math.cos(x * 11 * y)]
const whole = { left: 0, top: 0, right: 1, bottom: 1 }

test('a narrow frame, a little crooked as a scan leaves it, is not part of the drawing', () => {
  const leans = 0.012
  const framed = cover((x, y) => {
    const [u, v] = [x - leans * (y - 0.5), y + leans * (x - 0.5)]
    return u > 0.03 && u < 0.965 && v > 0.02 && v < 0.97 ? photo(u, v) : BLACK
  })
  const part = drawing(framed)
  const { data } = framed
  // On a disc the circle that fits in what is left is seen: there is no frame in it, and little drawing is lost.
  const side = Math.min(part.right - part.left, part.bottom - part.top) / 2
  const [cx, cy] = [(part.left + part.right) / 2, (part.top + part.bottom) / 2]
  for (let a = 0; a < 720; a++) {
    const [x, y] = [cx + side * 0.998 * Math.cos(a), cy + side * 0.998 * Math.sin(a)].map((v) => Math.min(SIDE - 1, Math.floor(v * SIDE)))
    const i = (y * SIDE + x) * 4
    assert.ok(data[i] + data[i + 1] + data[i + 2] > 60, `the frame is seen at ${x}, ${y}`)
  }
  assert.ok(part.left < 0.055 && part.top < 0.045 && part.right > 0.945 && part.bottom > 0.945, JSON.stringify(part))
})

test('a strip on one side only, as the spine in a scan, goes too', () => {
  const part = drawing(cover((x, y) => (x > 0.972 ? [215, 20, 70] : Math.hypot(x - 0.5, y - 0.5) < 0.3 ? [140, 100, 92] : [136, 198, 186])))
  assert.ok(part.right > 0.96 && part.right <= 0.973, JSON.stringify(part))
  assert.deepEqual({ ...part, right: 1 }, whole)
})

test('a margin that is part of the design stays, though it is narrow at the sides', () => {
  assert.deepEqual(drawing(cover((x, y) => (x > 0.0625 && x < 0.9375 && y > 0.125 && y < 0.875 ? photo(x, y) : BLACK))), whole)
  const named = (/** @type {number} */ x, /** @type {number} */ y) => Math.abs(x - 0.5) < 0.13 && (Math.abs(y - 0.05) < 0.02 || Math.abs(y - 0.95) < 0.02)
  assert.deepEqual(drawing(cover((x, y) => (named(x, y) ? [235, 235, 240] : x > 0.035 && x < 0.965 && y > 0.11 && y < 0.89 ? photo(x, y) : BLACK))), whole, 'with words on it')
})

test('a drawing with no frame stays whole', () => {
  for (const [name, colour] of /** @type {[string, (x: number, y: number) => number[]][]} */ ([
    ['a photograph', photo],
    ['one colour', () => BLACK],
    ['a small sign on one colour', (x, y) => (Math.abs(x - 0.5) < 0.2 && Math.abs(y - 0.5) < 0.05 ? [240, 240, 240] : BLACK)],
    ['something round that comes close to the sides', (x, y) => (Math.hypot(x - 0.5, y - 0.5) < 0.47 ? photo(x, y) : BLACK)],
    ['a sky that clears towards the ground', (x, y) => [y * 120, 60 + y * 160, 250]],
    ['colours that go into one another', (x, y) => [x * 250, y * 250, 90]]
  ])) assert.deepEqual(drawing(cover(colour)), whole, name)
})
