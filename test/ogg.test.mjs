import assert from 'node:assert/strict'
import { test } from 'node:test'
import { openOgg } from '../src/sounds/ogg.js'

/** A page of 64 KB whose only packet goes on in the next one. */
const PAGE = new Uint8Array(27 + 255 + 255 * 255)
PAGE.set([...'OggS'].map((c) => c.charCodeAt(0)))
PAGE[5] = 1
PAGE[26] = 255
PAGE.fill(255, 27, 27 + 255)

/** Gigabytes of the same. @param {Uint8Array} what again and again @param {Uint8Array} [first] */
function fileOf(what, first = new Uint8Array(0), total = 2 ** 32) {
  const asked = { bytes: 0 }
  return {
    asked, total,
    read: async (/** @type {number} */ from, size = 1 << 20) => {
      asked.bytes += size
      if (asked.bytes > 100 << 20) throw new Error('it goes on and on')
      const b = new Uint8Array(size)
      for (let at = -(from % what.length); at < size; at += what.length) b.set(what.subarray(Math.max(0, -at), size - at), Math.max(0, at))
      if (from < first.length) b.set(first.subarray(from))
      return b
    }
  }
}

test('a packet that never ends is not waited for', async () => {
  await assert.rejects(openOgg(fileOf(PAGE)), { message: 'unreadable' })
})

test('what is not a page is not kept in the hope that it becomes one', async () => {
  const file = fileOf(new Uint8Array(1000).fill(7), PAGE.slice(0, 4))
  await assert.rejects(openOgg(file), { message: /^(empty_file|unreadable)$/ })
  assert.ok(file.asked.bytes < 8 << 20)
})
