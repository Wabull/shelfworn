// The glass of the controls: whether white letters are read on it over the lightest and the darkest
// picture there can be, that hidden it costs nothing, and how long the card takes with all of it shown.
//
//   node tools/glass.mjs [--gpu] [--scale 3] [--query light] [--rounds 3]
//
// The times are of the fast card, on a 4K television unless --scale says less.
import assert from 'node:assert/strict'
import { parseArgs } from 'node:util'
import sharp from 'sharp'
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

  /** What is behind each thing that is read, over a picture of one tone, as it comes out on the page. @param {number} tone */
  async function behind(tone) {
    const read = await page.evaluate(async (tone) => {
      const { cds } = /** @type {any} */ (window)
      const gl = cds.stage.renderer.getContext()
      const boxes = [...document.querySelectorAll('#views button, #menu button:not([disabled]), #menu .sounds, #menu .time')].flatMap((e) => {
        const walker = document.createTreeWalker(e, NodeFilter.SHOW_TEXT)
        const range = document.createRange()
        const letters = []
        while (walker.nextNode()) {
          range.selectNodeContents(walker.currentNode)
          letters.push(...range.getClientRects())
        }
        return letters.filter((r) => r.width > 2).map(({ x, y, width, height }) => ({ says: e.textContent?.trim() ?? '', x, y: y + height * 0.15, width, height: height * 0.7, marked: e.getAttribute('aria-pressed') === 'true' }))
      })
      document.head.append(Object.assign(document.createElement('style'), { id: 'blank', textContent: 'nav *, dialog * { color: transparent !important } svg { opacity: 0 !important }' }))
      await new Promise((resolve) => setTimeout(resolve, 400))
      await new Promise((resolve) => requestAnimationFrame(() => {
        gl.clearColor(tone, tone, tone, 1)
        gl.clear(gl.COLOR_BUFFER_BIT)
        cds.glass.draw()
        requestAnimationFrame(resolve)
      }))
      return { boxes, colour: getComputedStyle(document.documentElement).getPropertyValue('--cream').trim() }
    }, tone)
    const { data, info } = await sharp(await page.screenshot()).removeAlpha().raw().toBuffer({ resolveWithObject: true })
    await page.evaluate(() => document.getElementById('blank')?.remove())
    const k = info.width / 1280
    const light = (/** @type {ArrayLike<number>} */ rgb) => [0.2126, 0.7152, 0.0722].reduce((sum, w, c) => sum + w * linear(rgb[c] / 255), 0)
    const letters = light([1, 3, 5].map((at) => parseInt(read.colour.slice(at, at + 2), 16)))
    return read.boxes.map((b) => {
      const all = []
      for (let y = Math.round(b.y * k); y < (b.y + b.height) * k; y++) for (let x = Math.round(b.x * k); x < (b.x + b.width) * k; x++) all.push(light(data.subarray((y * info.width + x) * 3, (y * info.width + x) * 3 + 3)))
      all.sort((a, c) => a - c)
      return { says: b.says, marked: b.marked, contrast: (letters + 0.05) / (all[Math.floor(all.length * 0.98)] + 0.05) }
    })
  }
  const linear = (/** @type {number} */ v) => (v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4)
  for (const tone of [1, 0.5, 0]) {
    const all = (await behind(tone)).sort((a, b) => a.contrast - b.contrast)
    assert.ok(all.length > 15)
    assert.ok(all[0].contrast >= 4.5, `"${all[0].says}" has ${all[0].contrast.toFixed(2)} over ${tone}`)
    const marked = all.find((b) => b.marked)
    step(`over ${tone === 1 ? 'white' : tone ? 'grey' : 'black'} the letters have a contrast of ${all[0].contrast.toFixed(1)} to 1 at the least, and ${marked?.contrast.toFixed(1)} on what is marked`)
  }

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
