// How fluid it is, in numbers: pictures a second, the slowest one in a hundred, and the card's
// memory, on a 1080p screen and on a 4K television. Fails when any falls below its limit.
//
//   node tools/perf.mjs [--only 1080p|4K] [--n 20] [--fixed]
import { parseArgs } from 'node:util'
import { openPage } from './browser.mjs'
import { browserMemory, cardMemory, driverErrors } from './card.mjs'

const { values } = parseArgs({ options: { only: { type: 'string' }, n: { type: 'string', default: '20' }, fixed: { type: 'boolean' } } })
const SCREENS = {
  '1080p': { view: { width: 1536, height: 864, scale: 1.25 }, mean: 60, slow: 40, memory: 900 },
  '4K': { view: { width: 1280, height: 720, scale: 3 }, mean: 50, slow: 30, memory: 1100 }
}
const began = new Date()
/** @type {string[]} */
const bad = []
console.log(`card in use before: ${cardMemory()} MB`)
for (const [name, { view, ...limit }] of Object.entries(SCREENS)) {
  if (values.only && values.only !== name) continue
  // As fast as the card can: the screen's own pace would hide how much is left.
  const { page, close, pid } = await openPage({ ...view, gpu: true, query: `n=${values.n}${values.fixed ? '&sharp=1.25' : ''}`, more: ['--disable-gpu-vsync', '--disable-frame-rate-limit'] })
  try {
    await page.evaluate(() => /** @type {any} */ (window).cds.freeze(false))
    await page.waitForFunction(() => /** @type {any} */ (window).cds.ready(), { timeout: 60000 })
    const views = await page.$$eval('#views button', (all) => all.map((b) => /** @type {HTMLElement} */ (b).dataset.view ?? ''))
    for (const scene of [...views, 'open', 'changing']) {
      const f = await page.evaluate(async (scene, views) => {
        const { cds } = /** @type {any} */ (window)
        const wait = (/** @type {number} */ ms) => new Promise((resolve) => setTimeout(resolve, ms))
        const from = performance.now()
        if (scene === 'open') {
          await cds.bringClose(cds.albums[0], { open: 1, opening: true })
          cds.wake()
          await wait(900)
        } else if (scene !== 'changing') {
          cds.still({ view: scene, since: 99, scroll: 0, goal: 0 })
          cds.wake()
          await wait(400)
        }
        cds.frames.length = 0
        const end = performance.now() + 2500
        for (let i = 0; performance.now() < end; i++) {
          if (scene === 'open') cds.state.chosen.dyaw = 0.8
          else if (scene === 'changing') cds.show(views[(i >> 2) % views.length])
          else cds.state.goal += 0.12
          cds.wake()
          await wait(80)
        }
        const all = [...cds.frames]
        if (scene === 'open') cds.leave()
        await wait(500)
        return { all, level: cds.quality.level(), took: performance.now() - from }
      }, scene, views)
      const sorted = [...f.all].sort((a, b) => b - a)
      const worst = sorted.slice(0, Math.max(1, Math.round(sorted.length / 100)))
      const per = (/** @type {number[]} */ list) => 1000 / (list.reduce((a, b) => a + b, 0) / list.length)
      const [mean, slow, memory] = [per(f.all), per(worst), browserMemory(pid)]
      const good = mean >= limit.mean && slow >= limit.slow && memory <= limit.memory
      if (!good) bad.push(`${name} ${scene}`)
      console.log(`${good ? 'ok ' : 'BAD'} ${name.padEnd(5)} ${scene.padEnd(9)} ${mean.toFixed(0).padStart(4)} fps, worst 1% ${slow.toFixed(0).padStart(4)}, longest ${sorted[0].toFixed(0).padStart(4)} ms, quality ${f.level}, ${memory} MB`)
    }
  } finally {
    await close()
  }
}
const errors = driverErrors(began)
if (errors) bad.push(`${errors} errors written down by the card's driver`)
console.log(bad.length ? `BELOW THE LIMIT: ${bad.join('; ')}` : 'all within the limits, and the driver has no complaint')
process.exit(bad.length ? 1 : 0)
