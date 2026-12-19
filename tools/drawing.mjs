// Whether the page chooses its drawing by what draws it: the light one on the processor's own graphics, which a
// browser opened without the shortcut often gets, and the whole one on the card.
//
//   node tools/drawing.mjs [--card integrated|fast]     needs both, one after the other
import { parseArgs } from 'node:util'
import { openPage } from './browser.mjs'

const { values } = parseArgs({ options: { card: { type: 'string' } } })
const WANTED = { integrated: 'light', fast: 'full' }
let failed = false
for (const card of /** @type {(keyof typeof WANTED)[]} */ (['integrated', 'fast']).filter((c) => !values.card || c === values.card)) {
  const { page, close } = await openPage({ width: 960, height: 540, gpu: card === 'fast' ? true : 'integrated', query: 'auto' })
  try {
    const { name, drawing } = await page.evaluate(async () => {
      const { stage } = /** @type {any} */ (window).cds
      const gl = stage.renderer.getContext()
      const name = String(gl.getParameter(gl.getExtension('WEBGL_debug_renderer_info').UNMASKED_RENDERER_WEBGL))
      // Asked for its buffers again, the page says which level it is at.
      const { resize } = stage
      const drawing = await new Promise((resolve) => {
        stage.resize = (/** @type {import('../src/quality.js').Level} */ level) => {
          resolve(level.clear ? 'light' : 'full')
          return resize(level)
        }
        setTimeout(resolve, 5000, 'unknown')
        window.dispatchEvent(new Event('resize'))
      })
      return { name, drawing }
    })
    const right = drawing === WANTED[card]
    failed ||= !right
    console.log(`${right ? 'ok ' : 'BAD'} ${name}: ${drawing} drawing${right ? '' : `, and it has to be ${WANTED[card]}`}`)
  } finally {
    await close()
  }
}
process.exitCode = failed ? 1 : 0
