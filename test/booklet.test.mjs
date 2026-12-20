import assert from 'node:assert/strict'
import { test } from 'node:test'
import { balanced, bentAt, PAGE, pageOf, placesOn, printedOn, wrapped } from '../src/booklet.js'
import { createLyrics, lineAt } from '../src/lyrics.js'

/** Every letter half as wide as it is tall. @param {string} text @param {number} size */
const wide = (text, size) => text.length * size * 0.5
const words = (/** @type {{ text: string }[]} */ rows) => rows.map((r) => r.text).join(' ')

test('the line of a moment is the last that began', () => {
  const times = [2, 5, 5, 9]
  assert.deepEqual([0, 2, 4.9, 5, 8, 9, 1000].map((t) => lineAt(times, t)), [-1, 0, 0, 2, 2, 3, 3])
  assert.equal(lineAt([], 3), -1)
})

test('a text is cut between its words, and a word only when it is longer than the row', () => {
  const fits = (/** @type {string} */ t) => t.length <= 10
  assert.deepEqual(wrapped('one two three four', fits), ['one two', 'three four'])
  assert.deepEqual(wrapped('abcdefghijklmnopqrstuvwxyz', fits), ['abcdefghij', 'klmnopqrst', 'uvwxyz'])
  assert.deepEqual(wrapped('', fits), [])
  assert.deepEqual(balanced('one two three four five six', (t) => t.length, 23), ['one two three', 'four five six'])
})

test('all the words are on the pages, in their order and inside the paper', () => {
  const lines = Array.from({ length: 90 }, (_, i) => (i % 5 === 4 ? '' : `line ${i} with some words of its own${i % 7 ? '' : ', and many more that need another row'}`))
  const pages = printedOn('The title', lines, wide)
  assert.ok(pages.length > 3)
  assert.equal(words(pages.flat()), words([{ text: 'The title' }, ...lines.filter(Boolean).map((text) => ({ text }))]))
  for (const rows of pages) {
    assert.ok(rows.length)
    rows.forEach(({ y }, i) => assert.ok(y > (rows[i - 1]?.y ?? 0.8) && y < PAGE.height - 0.5, `${y}`))
  }
  const places = placesOn(pages)
  lines.forEach((text, i) => assert.equal(places.has(i), Boolean(text)))
  assert.equal(pageOf(places, -1), 0)
  assert.equal(pageOf(places, 4), pageOf(places, 3), 'at a rest the page stays')
  assert.equal(pageOf(places, 88), pages.length - 1)
})

test('a verse that fits on the next page is not cut, and nothing breaks with huge or empty words', () => {
  const verse = (/** @type {number} */ n) => Array(n).fill('some words')
  const pages = printedOn('', [...verse(8), '', ...verse(6)], wide)
  assert.deepEqual(pages.map((rows) => rows.length), [8, 6])
  assert.deepEqual(printedOn('', [], wide), [[]])
  assert.ok(printedOn('a'.repeat(5000), Array(2000).fill('b'.repeat(400)), wide).flat().length > 2000)
})

test('a page goes from closed to open without ever leaning back', () => {
  let last = -1
  for (let t = 0; t <= 1; t += 0.02) {
    const { lean } = bentAt(t)
    assert.ok(lean >= last && lean < Math.PI)
    last = lean
  }
})

test('the words are those of the last song asked for, also when an earlier one answers later', async () => {
  /** @type {Record<string, (words: any) => void>} */
  const answers = {}
  let seconds = 0
  let came = 0
  const lyrics = createLyrics({ ask: (track) => new Promise((resolve) => (answers[track] = resolve)), at: () => seconds, came: () => came++ })
  const one = lyrics.follow('one')
  const two = lyrics.follow('two')
  answers.two({ lines: ['a', 'b'], times: [1, 4] })
  await two
  answers.one({ lines: ['late'], times: null })
  await one
  assert.deepEqual(lyrics.now()?.lines, ['a', 'b'])
  assert.equal(lyrics.line(), -1)
  seconds = 4
  assert.deepEqual([lyrics.line(), lyrics.line(-1)], [1, 0])
  const none = lyrics.follow(null)
  assert.equal(lyrics.now(), null)
  await none
  assert.equal(came, 2)
})
