// The glass of the controls: that hidden it costs nothing, and how long the card takes with all of it
// shown. Whether it is read over any cover is tools/legible.mjs.
//
//   node tools/glass.mjs [--gpu] [--scale 3] [--query light] [--rounds 3]
//
// The times are of the fast card, on a 4K television unless --scale says less.
import assert from 'node:assert/strict'
import { parseArgs } from 'node:util'
import { openPage } from './browser.mjs'
import { pretendCollection } from './pretend.mjs'

const { values } = parseArgs({ options: { gpu: { type: 'boolean' }, scale: { type: 'string' }, query: { type: 'string', default: '' }, rounds: { type: 'string', default: '3' } } })
const step = (/** @type {string} */ text) => console.log(`ok  ${text}`)
const { page, close } = await openPage({ query: values.query, width: 1280, height: 720, scale: Number(values.scale ?? (values.gpu ? 3 : 1)), gpu: values.gpu ? true : 'integrated', collection: pretendCollection(30), more: ['--enable-webgl-developer-extensions', '--enable-privileged-webgl-extension'] })
const wait = (/** @type {number} */ ms) => new Promise((resolve) => setTimeout(resolve, ms))
try {
  await page.evaluate(() => /** @type {any} */ (window).cds.freeze(false))
  await page.waitForFunction(() => /** @type {any} */ (window).cds.ready(), { timeout: 60000 })
  await page.evaluate(() => {
    const { cds } = /** @type {any} */ (window)
    cds.player.position = () => ({ at: 61, of: 200 })
    Object.assign(cds.now, { albumId: cds.albums[12].id, playing: true })
    cds.hud.come(600000)
  })
  await wait(600)
  await page.click('#more')
  await wait(800)
  await page.evaluate(() => /** @type {any} */ (window).cds.freeze(true))
  await wait(300)

  for (let round = 0; round < Number(values.rounds); round++) {
    const took = await page.evaluate(async () => {
      const { cds } = /** @type {any} */ (window)
      const gl = cds.stage.renderer.getContext()
      const timer = gl.getExtension('EXT_disjoint_timer_query_webgl2')
      const [card, processor] = [/** @type {number[]} */ ([]), /** @type {number[]} */ ([])]
      for (let i = 0; i < 60; i++) {
        cds.render()
        const query = gl.createQuery()
        gl.beginQuery(timer.TIME_ELAPSED_EXT, query)
        const at = performance.now()
        cds.glass.draw()
        processor.push(performance.now() - at)
        gl.endQuery(timer.TIME_ELAPSED_EXT)
        while (!gl.getQueryParameter(query, gl.QUERY_RESULT_AVAILABLE)) await new Promise((resolve) => setTimeout(resolve, 2))
        card.push(gl.getQueryParameter(query, gl.QUERY_RESULT) / 1e6)
      }
      const middle = (/** @type {number[]} */ list) => [...list].sort((a, b) => a - b)[list.length >> 1]
      return { card: middle(card), processor: middle(processor), size: `${gl.drawingBufferWidth}x${gl.drawingBufferHeight}`, pieces: cds.glass.draw() }
    })
    console.log(`    ${took.pieces} pieces on ${took.size}: card ${took.card.toFixed(3)} ms, processor ${took.processor.toFixed(3)} ms`)
    if (values.gpu) assert.ok(took.card <= 0.5, 'more than half a millisecond')
  }

  await page.evaluate(() => /** @type {any} */ (window).cds.freeze(false))
  await page.mouse.click(30, 300)
  await page.evaluate(() => document.documentElement.dispatchEvent(new PointerEvent('pointerleave', { pointerType: 'mouse' })))
  await page.evaluate(() => /** @type {any} */ (window).cds.hud.left())
  await wait(5500)
  const hidden = await page.evaluate(() => {
    const { cds } = /** @type {any} */ (window)
    const gl = cds.stage.renderer.getContext()
    const was = gl.blitFramebuffer
    let used = 0
    gl.blitFramebuffer = () => used++
    const pieces = cds.glass.draw()
    gl.blitFramebuffer = was
    return { shown: cds.hud.shown(), pieces, used }
  })
  assert.deepEqual(hidden, { shown: false, pieces: 0, used: 0 })
  step('hidden it asks nothing of the card')
} finally {
  await close()
}
process.exit()
