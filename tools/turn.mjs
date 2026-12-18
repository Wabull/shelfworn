// Which way the disc turns, read from the pictures: to the right seen from its label, as in a
// real player, and so to the left seen from its back.
//
//   node tools/turn.mjs [--gpu]
import assert from 'node:assert/strict'
import { parseArgs } from 'node:util'
import { openPage } from './browser.mjs'

const { values } = parseArgs({ options: { gpu: { type: 'boolean' } } })
const { page, close } = await openPage({ width: 900, height: 700, gpu: Boolean(values.gpu), query: 'n=20' })
try {
  await page.waitForFunction(() => /** @type {any} */ (window).cds.ready(), { timeout: 60000 })
  for (const side of ['label', 'back']) {
    const turned = await page.evaluate(async (side) => {
      const { cds } = /** @type {any} */ (window)
      const album = cds.albums[0]
      await cds.bringClose(album, { yaw: (side === 'back' ? Math.PI : 0) - 0.048, open: 1, opening: true })
      cds.state.since = 99
      Object.assign(cds.now, { playing: true, albumId: album.id })
      cds.render()
      // The disc's middle and size on the page, by touching it all over.
      let [x0, x1, y0, y1] = [Infinity, 0, Infinity, 0]
      const matches = (/** @type {number} */ x, /** @type {number} */ y) => cds.stage.onDisc(cds.placed()[0], x, y)
      for (let y = 0; y < innerHeight; y += 2) for (let x = 0; x < innerWidth; x += 2) if (matches(x, y)) [x0, x1, y0, y1] = [Math.min(x0, x), Math.max(x1, x), Math.min(y0, y), Math.max(y1, y)]
      const gl = cds.stage.renderer.getContext()
      const r = ((x1 - x0) / 2) * (side === 'back' ? 0.312 : 0.7) // the back only has marks near the middle
      const STEPS = 1440
      const ring = () => {
        cds.render()
        return Array.from({ length: STEPS }, (_, i) => {
          const a = (i / STEPS) * 2 * Math.PI // to the right, from three o'clock
          const px = new Uint8Array(4)
          gl.readPixels(Math.round((x0 + x1) / 2 + r * Math.cos(a)), Math.round(gl.drawingBufferHeight - ((y0 + y1) / 2 + r * Math.sin(a))), 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, px)
          return px[0] + px[1] + px[2]
        })
      }
      for (let k = 0; k < 120; k++) cds.turn(0.05)
      const a = ring()
      cds.turn(0.16) // 0.2 of a radian, 11.5 degrees
      const b = ring()
      let best = { off: Infinity, shift: 0 }
      for (let shift = -80; shift <= 80; shift++) {
        const off = a.reduce((sum, v, i) => sum + Math.abs(v - b[(i + shift + STEPS) % STEPS]), 0)
        if (off < best.off) best = { off, shift }
      }
      return (best.shift / STEPS) * 360
    }, side)
    console.log(`${side}: ${Math.abs(turned).toFixed(1)} degrees to the ${turned > 0 ? 'right' : 'left'}`)
    assert.ok(Math.abs(turned - (side === 'back' ? -11.5 : 11.5)) < 1.5, `${side}: turns the wrong way`)
  }
} finally {
  await close()
}
process.exit()
