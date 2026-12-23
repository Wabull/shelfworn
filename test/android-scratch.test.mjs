import assert from 'node:assert/strict'
import { test } from 'node:test'

test('the page turns the disc on a telephone as it does on the PC', async () => {
  /** @type {any[]} */
  const asked = []
  /** @type {any} */
  const android = { postMessage: (/** @type {string} */ text) => void asked.push(JSON.parse(text)) }
  Object.assign(globalThis, { android })
  const { createScratch } = await import('../android/web/scratch.js')
  const says = async (/** @type {object} */ what) => {
    android.onmessage({ data: JSON.stringify(what) })
    await new Promise((resolve) => setTimeout(resolve))
  }
  let playing = false
  const disc = createScratch(() => playing, () => 7)
  assert.equal(disc.grab(), false)
  playing = true
  disc.turn(1, 1)
  disc.release()
  assert.equal(asked.length, 0, 'nobody holds it')

  assert.equal(disc.grab(), true)
  assert.equal(disc.grab(), false, 'it is held already')
  assert.deepEqual(disc.place(), { at: 7, tapeAt: NaN, rate: 0, scratching: true, session: 0 })
  disc.turn(-0.02, 1234.5)
  disc.turn(NaN, 1240)
  await says({ event: 'scratch', trackId: 'a', at: 6.5, tape: 106.5, rate: -2, held: true, on: true })
  const place = disc.place()
  assert.ok(place && place.rate === -2 && place.at <= 6.5 && place.at > 6.2)
  disc.release(true)
  assert.equal(asked.at(-1).still, true, 'the app is told that nobody threw it')
  assert.ok(disc.place(), 'the disc is still on its way back')
  assert.equal(disc.grab(), true, 'and can be taken again')
  disc.release()
  await says({ event: 'scratch', trackId: 'a', at: 6.7, tape: null, rate: 1, held: false, on: false })
  assert.deepEqual(disc.place(), { session: 0 })
  disc.turn(1, 1)
  assert.deepEqual(asked.map((what) => [what.do, what.by, what.at]), [['grab', undefined, undefined], ['turn', -0.02, 1234.5], ['release', undefined, undefined], ['grab', undefined, undefined], ['release', undefined, undefined]])

  // The app may say no: the music had just stopped.
  assert.equal(disc.grab(), true)
  await says({ id: asked[asked.length - 1].id, error: 'failed' })
  assert.deepEqual(disc.place(), { session: 1 }, 'the hand has lost it')
  // A call takes the disc out of the hand.
  disc.grab()
  await says({ event: 'scratch', trackId: 'a', at: 3, tape: null, rate: 1, held: false, on: false })
  const before = asked.length
  disc.turn(1, 1)
  disc.release()
  assert.equal(asked.length, before)
})
