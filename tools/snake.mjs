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
  let quick = { speed: 0, view: '' }
  for (const view of ids) {
    const out = await page.evaluate((view) => {
      const { cds } = /** @type {any} */ (window)
      cds.still({ view, since: 99, scroll: 0, goal: 0 })
      /** @type {Map<string, number[][]>} */
      let last = new Map()
      let [speed, held] = [0, true]
      /** The ones that came in where they can be seen. @type {string[]} */
      const news = []
      const look = () => {
        cds.step(1 / 60)
        cds.arrange()
        /** @type {typeof last} */
        const next = new Map()
        for (const p of cds.placed()) {
          const { x, y, z } = p.position
          const near = Math.tan((cds.lens() * Math.PI) / 360) * -z
          const at = [x / near, y / near]
          next.set(p.album, [...(next.get(p.album) ?? []), at])
        }
        for (const [album, places] of next) {
          // The same disc can be in the row twice: each is the nearest of those there were, and one more has just come in.
          const was = last.get(album) ?? []
          const went = places.map((at) => ({ at, far: Math.min(9, ...was.map((w) => Math.hypot(w[0] - at[0], w[1] - at[1]))) })).sort((a, b) => a.far - b.far)
          went.forEach(({ at, far }, i) => {
            if (Math.abs(at[0]) > 1.78 || Math.abs(at[1]) > 1) return
            if (i < was.length) speed = Math.max(speed, far)
            else if (last.size && Math.abs(at[0]) < 1.5 && Math.abs(at[1]) < 0.85) news.push([cds.state.view, ...at.map((v) => Number(v.toFixed(2)))].join(' '))
          })
        }
        last = next
      }
      look()
      for (let turn = 0; turn < 15; turn++) {
        const front = cds.rows.album(Math.round(cds.state.goal)).id
        cds.nextOrder()
        held &&= cds.rows.album(Math.round(cds.state.goal)).id === front
        for (let f = 0; f < 4 + ((turn * 11) % 23); f++) look()
        if (turn % 4 === 3) cds.state.goal += 2
        if (turn % 5 === 4) cds.show(view === 'wave' ? 'shelf' : 'wave')
      }
      for (let f = 0; f < 200; f++) look()
      return { speed, held, news, layers: cds.rows.changing() }
    }, view)
    assert.ok(out.held, `${view}: the disc in front changes with the order`)
    assert.equal(out.layers, false, `${view}: nothing is left of the old orders`)
    // Changing view and order in the same breath can let one in from between the two.
    assert.ok(out.news.length <= 3, `${view}: discs appear in sight: ${out.news.join('; ')}`)
    if (out.speed > quick.speed) quick = { speed: out.speed, view }
  }
  assert.ok(quick.speed < 0.45, `a disc jumps when the order changes: ${JSON.stringify(quick)}`)
  console.log(`ok  the order changed 15 times in each view, also half way: at most ${quick.speed.toFixed(3)} half pictures in a frame (${quick.view}), and the disc in front stays`)
  console.log(`ok  ${pairs.length} pairs of views, changed 24 times each: at most ${worst.speed.toFixed(3)} half pictures in a frame (${worst.pair}); the row swings up to ${widest.toFixed(2)}`)
} finally {
  await close()
}
process.exit()
