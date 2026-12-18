// Changing one's mind over and over, half way between views: the cases swing like a snake. It comes
// from every change bending the path of the one before, and it has to stay: no case ever jumps,
// nothing breaks, nothing is left behind. Time is moved by hand, so it is the same on any computer.
//
//   node tools/snake.mjs [--gpu]
import assert from 'node:assert/strict'
import { parseArgs } from 'node:util'
import { openPage } from './browser.mjs'

const { values } = parseArgs({ options: { gpu: { type: 'boolean' } } })
const { page, close } = await openPage({ width: 320, height: 180, gpu: Boolean(values.gpu), query: 'n=20&sharp=0.5' })
try {
  await page.waitForFunction(() => /** @type {any} */ (window).cds.ready(), { timeout: 60000 })
  const ids = await page.$$eval('#views button', (all) => all.map((b) => /** @type {HTMLElement} */ (b).dataset.view ?? ''))
  const pairs = ids.flatMap((a, i) => ids.slice(i + 1).map((b) => [a, b]))
  let worst = { speed: 0, jolt: 0, pair: '' }
  let widest = 0
  for (const pair of pairs) {
    const out = await page.evaluate(([a, b]) => {
      const { cds } = /** @type {any} */ (window)
      cds.still({ view: a, since: 99, scroll: 0, goal: 0 })
      const dt = 1 / 60
      /** @type {Map<string, { at: number[], v: number[] }>} */
      let last = new Map()
      let [speed, jolt, swing] = [0, 0, 0]
      const look = () => {
        cds.step(dt)
        cds.arrange()
        /** @type {typeof last} */
        const next = new Map()
        for (const [i, p] of cds.placed().entries()) {
          const key = String(cds.slots()[i])
          const { x, y, z } = p.position
          const was = last.get(key)
          // As the eye sees it: across the picture, whatever the lens.
          const near = Math.tan((cds.lens() * Math.PI) / 360) * -z
          const at = [x / near, y / near]
          const v = was ? [at[0] - was.at[0], at[1] - was.at[1]] : [0, 0]
          if (was && Math.abs(Number(key)) < 5) {
            speed = Math.max(speed, Math.hypot(v[0], v[1]))
            jolt = Math.max(jolt, Math.hypot(v[0] - was.v[0], v[1] - was.v[1]))
          }
          next.set(key, { at, v })
        }
        // A snake and not a board: the row is bent while it changes, each case a little later than the one before.
        const parts = cds.placed().map((/** @type {any} */ _, /** @type {number} */ i) => cds.mixAt(cds.slots()[i])[b])
        swing = Math.max(swing, Math.max(...parts) - Math.min(...parts))
        last = next
      }
      for (let turn = 0; turn < 24; turn++) {
        cds.show(turn % 2 ? a : b)
        for (let f = 0; f < 5 + ((turn * 7) % 13); f++) look()
      }
      for (let f = 0; f < 200; f++) look()
      const rest = cds.mixAt(0)[a]
      return { speed, jolt, swing, rest, textures: cds.stage.renderer.info.memory.textures, geometries: cds.stage.renderer.info.memory.geometries }
    }, pair)
    assert.equal(out.rest, 1, `${pair}: it ends in the last view asked for`)
    if (out.speed > worst.speed) worst = { speed: out.speed, jolt: out.jolt, pair: pair.join(' and ') }
    widest = Math.max(widest, out.swing)
    assert.ok(out.speed < 0.3 && out.jolt < 0.1, `${pair}: a case jumps: ${JSON.stringify(out)}`)
    assert.ok(out.swing > 0.2, `${pair}: the row does not swing: ${out.swing}`)
  }
  console.log(`ok  ${pairs.length} pairs of views, changed 24 times each: at most ${worst.speed.toFixed(3)} half pictures in a frame (${worst.pair}); the row swings up to ${widest.toFixed(2)}`)
} finally {
  await close()
}
process.exit()
