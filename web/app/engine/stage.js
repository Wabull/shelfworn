// The app's stage, framed by the page, and with one case whose tray is empty.
import { createStage as createAppStage, maskTexture, skinTexture } from '../../../src/stage.js'
import { isPage } from '../frame.js'
import { framing } from './framing.js'
import { phone } from './phone.js'
import { making } from './quality.js'

export { maskTexture, skinTexture }
/** The disc that has not been made. */
const EMPTY = 'download'

/** Told when there is no stage: the app then stays on its own page and says so, and this one goes on flat. @type {{ lost: (error: unknown) => void }} */
export const without = { lost() {} }

/** @type {typeof createAppStage} */
export async function createStage(canvas, how) {
  const stage = await createAppStage(canvas, { ...how, light: () => phone }).catch((error) => {
    without.lost(error)
    throw error
  })
  const { draw, resize, renderer } = stage
  let ready = false

  /** The prints of the cases that hold no disc. @type {WeakSet<object>} */
  const none = new WeakSet()
  const paint = renderer.render.bind(renderer)
  renderer.render = (scene, camera) => {
    // Everything solid in a case is one scene, and its first three pieces are the disc's.
    const pieces = /** @type {import('three').Mesh<any, import('three').ShaderMaterial>[]} */ (scene.children)
    if (pieces.length === 7) {
      const there = !none.has(pieces[0].material.uniforms.uPrint?.value ?? pieces)
      for (const piece of pieces.slice(0, 3)) piece.visible = there
    }
    paint(scene, camera)
  }

  return Object.assign(stage, {
    /** @type {typeof resize} */
    resize(level) {
      ready = true
      making.level = level
      return resize(level)
    },
    /** @type {typeof draw} */
    draw(cases, view, turned) {
      if (!ready) return // asked for before there is anything to draw on
      framing.before(cases)
      for (const c of /** @type {((typeof cases)[number] & { album?: string })[]} */ (cases)) if (c.album === EMPTY) none.add(c.skin.print)
      // On the lid of a page's case are the page's own words.
      for (const c of /** @type {((typeof cases)[number] & { album?: string })[]} */ (cases)) if (isPage(c.album)) c.list = null
      const wide = framing.needs() ?? view.wide
      const { x, y, z } = framing.moved()
      const { zoom } = view
      draw(cases, { ...view, wide, zoom: { z: zoom.z * z, x: zoom.x + x * zoom.z, y: zoom.y + y * zoom.z } }, turned)
    }
  })
}
