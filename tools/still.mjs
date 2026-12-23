// The picture's buffers are made again when the page learns how fast the card is, and then they are empty. When that is the
// last thing to happen it has to be drawn once more, or the shelf stays black: here it happens in the last pictures of a movement.
//
//   node tools/still.mjs
import assert from 'node:assert/strict'
import { openPage } from './browser.mjs'
import { pretendCollection } from './pretend.mjs'

const { page, close } = await openPage({ width: 240, height: 180, gpu: false, query: 'light', collection: /** @type {any} */ (pretendCollection(12)) })
try {
  await page.waitForFunction(() => /** @type {any} */ (window).cds?.ready(), { timeout: 60000 })
  const all = await page.evaluate(async () => {
    const { cds } = /** @type {any} */ (window)
    const { stage } = cds
    const { draw } = stage
    const canvas = /** @type {HTMLCanvasElement} */ (document.getElementById('stage'))
    let pictures = 0
    let since = 0
    let width = 0
    stage.draw = (/** @type {any[]} */ ...args) => {
      draw(...args)
      pictures++
      if (canvas.width !== width) since++
    }
    const still = async () => {
      for (let n = -1; n !== pictures;) {
        n = pictures
        await new Promise((resolve) => setTimeout(resolve, 500))
      }
    }
    cds.freeze(false)
    /** A short movement, in which picture number `at` says that the card can do more. @param {number} at */
    const go = async (at) => {
      let level = 2
      let asked = 0
      cds.hold(level)
      cds.quality.level = () => level
      cds.quality.frame = () => false
      cds.wake()
      await still()
      width = canvas.width
      since = 0
      cds.quality.frame = () => ++asked >= at && level === 2 && Boolean(level = 1)
      cds.state.scroll = cds.state.goal + 0.3
      cds.wake()
      await still()
      return { at, asked, before: width, after: canvas.width, since }
    }
    const { asked } = await go(Infinity)
    const all = []
    for (const at of [asked, asked - 1, asked - 2]) all.push(await go(at))
    return all
  })
  const changed = all.filter((one) => one.after > one.before)
  assert.ok(changed.length, `it never got more pixels: ${JSON.stringify(all)}`)
  for (const one of changed) assert.ok(one.since > 0, `the shelf is gone: ${JSON.stringify(one)}`)
  console.log(`ok  with more pixels at the very end of a movement, ${changed.length} times, the shelf is drawn again`)
} finally {
  await close()
}
process.exit()
