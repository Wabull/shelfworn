import assert from 'node:assert/strict'
import test from 'node:test'
import { hold, versionFor } from '../src/signature.js'

const DAY = 24 * 60 * 60 * 1000
const NOW = Date.UTC(2027, 0, 31)

test('the first time, the whole signature', () => {
  assert.equal(versionFor(null, NOW), 'stack')
  assert.equal(versionFor('', NOW), 'stack')
  assert.equal(versionFor('not a date', NOW), 'stack')
})

test('any other day, the short one', () => {
  assert.equal(versionFor(String(NOW), NOW), 'short')
  assert.equal(versionFor(String(NOW - 29.9 * DAY), NOW), 'short')
})

test('after thirty days without opening it, the whole one again', () => {
  assert.equal(versionFor(String(NOW - 30 * DAY), NOW), 'stack')
  assert.equal(versionFor(String(NOW - 400 * DAY), NOW), 'stack')
  assert.equal(versionFor(String(NOW + DAY), NOW), 'stack', 'a clock that went back says nothing')
})

/** A window with an app listening in it, and what reached the app. */
function page() {
  const target = new EventTarget()
  let skips = 0
  const { release } = hold(target, () => skips++)
  /** @type {string[]} */
  const reached = []
  for (const type of ['pointerdown', 'pointerup', 'click', 'wheel', 'keydown', 'keyup']) target.addEventListener(type, () => reached.push(type))
  const send = (/** @type {string} */ type, more = {}) => {
    const event = Object.assign(new Event(type, { cancelable: true }), more)
    target.dispatchEvent(event)
    return event
  }
  return { send, reached, release, skips: () => skips }
}

test('a click skips it and does nothing else, also when it ends after the signature', () => {
  const { send, reached, release, skips } = page()
  assert.equal(send('pointerdown').defaultPrevented, true)
  assert.equal(skips(), 1)
  release()
  send('pointerup')
  send('click')
  assert.deepEqual(reached, [])
  for (const type of ['pointerdown', 'pointerup', 'click']) send(type)
  assert.deepEqual(reached, ['pointerdown', 'pointerup', 'click'], 'the next one is the app’s')
  assert.equal(skips(), 1)
})

test('a key skips it and does nothing else, however long it is held', () => {
  const { send, reached, release, skips } = page()
  send('keydown', { code: 'ArrowRight', key: 'ArrowRight' })
  assert.equal(skips(), 1)
  release()
  send('keydown', { code: 'ArrowRight', key: 'ArrowRight', repeat: true })
  send('keyup', { code: 'ArrowRight', key: 'ArrowRight' })
  assert.deepEqual(reached, [])
  send('keydown', { code: 'ArrowRight', key: 'ArrowRight' })
  send('keyup', { code: 'ArrowRight', key: 'ArrowRight' })
  assert.deepEqual(reached, ['keydown', 'keyup'])
})

test('the wheel waits without skipping, and the window’s own keys keep working', () => {
  const { send, reached, release, skips } = page()
  send('wheel')
  assert.equal(skips(), 0)
  assert.equal(send('keydown', { code: 'F5', key: 'F5' }).defaultPrevented, false)
  release()
  send('wheel')
  assert.deepEqual(reached, ['wheel'])
})
