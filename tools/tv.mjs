// From the laptop's 1080p to a 4K television and back, with the app open: whatever is free on the
// card, it never asks for more, comes down by itself, does not stop, and leaves nothing behind.
// The window is hidden and the size of the television; the whole card is watched, and past 4.5 GB it ends.
//
//   node tools/tv.mjs [--n 20]     needs the card
import assert from 'node:assert/strict'
import { parseArgs } from 'node:util'
import { openPage } from './browser.mjs'
import { browserMemory, driverErrors, watchCard } from './card.mjs'

const { values } = parseArgs({ options: { n: { type: 'string', default: '20' } } })
const began = new Date()
const laptop = { width: 1536, height: 864, deviceScaleFactor: 1.25 }
const tv = { width: 3840, height: 2160, deviceScaleFactor: 1 } // as large as its own pixels: the most a television can ask
/** What the page is told that is free. @type {number | null} */
let free = 3000
const { page, close, pid } = await openPage({ ...laptop, scale: laptop.deviceScaleFactor, gpu: true, query: `n=${values.n}`, card: async () => free })
const watch = watchCard(pid)
const wait = (/** @type {number} */ ms) => new Promise((resolve) => setTimeout(resolve, ms))
const look = () => page.evaluate(() => {
  const { cds } = /** @type {any} */ (window)
  return { longest: Math.round(Math.max(0, ...cds.frames)), level: cds.quality.level(), drawn: cds.stage.size.x * cds.stage.size.y }
})
/** In movement, as when it hung. @param {typeof tv} screen */
async function go(screen) {
  await page.evaluate(() => (/** @type {any} */ (window).cds.frames.length = 0))
  watch.again()
  await page.setViewport(screen)
  for (let i = 0; i < 12; i++) {
    await page.evaluate(() => {
      const { cds } = /** @type {any} */ (window)
      cds.state.goal += 0.3
      cds.wake()
    })
    await wait(90)
  }
  return { ...(await look()), most: watch.seen.most }
}
try {
  await page.evaluate(() => {
    const { cds } = /** @type {any} */ (window)
    cds.freeze(false)
    cds.show('floor')
  })
  await page.waitForFunction(() => /** @type {any} */ (window).cds.ready(), { timeout: 60000 })
  await wait(1200)
  const start = browserMemory(pid)
  /** @type {Record<string, number[]>} */
  const levels = {}
  for (const room of [3000, 1000, 700, 100, null, 3000]) {
    for (let round = 0; round < 2; round++) {
      free = room
      const there = await go(tv)
      const took = browserMemory(pid) - start
      assert.ok(there.longest < 250, `a stall of ${there.longest} ms`)
      // With next to nothing free it still has to show something: the least it can.
      if (room !== null && there.level < 4) assert.ok(took < room, `${took} MB more with ${room} free`)
      ;(levels[String(room)] ??= []).push(there.level)
      free = 3000
      const back = await go(laptop)
      assert.ok(back.longest < 250, `a stall of ${back.longest} ms`)
      assert.equal(back.level, 0, 'at its best again on the laptop')
      if (!round) console.log(`    ${room ?? 'unknown'} MB free: quality ${there.level}, ${took} MB more, the whole card at ${there.most} MB at most; longest frame ${there.longest} ms, and ${back.longest} ms back`)
    }
  }
  // On a television the two finest come out the same, and count as the second.
  assert.deepEqual([levels['3000'][0], levels['100'][0]], [1, 4])
  // It takes less there than the laptop's window at its best, so not knowing what is free changes nothing.
  assert.ok(levels['1000'][0] <= levels['700'][0] && levels['null'][0] === 1, JSON.stringify(levels))
  assert.ok(browserMemory(pid) - start < 120, 'memory is left behind')
  console.log('ok  twelve times to 4K and back: never more than there is free, never stopped, nothing left behind')
  assert.ok(!watch.seen.over)
  assert.equal(driverErrors(began), 0, 'the card’s driver wrote down errors')
  console.log('ok  the card’s driver has no complaint')
} finally {
  watch.stop()
  await close()
}
process.exit()
