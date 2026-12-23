// What a telephone does and a PC does not: the Back button, two fingers, and pages outside, which go to the browser.
import './hello.js'
import { listen, tell } from './native.js'

const leave = () => void tell('leave').catch(() => {})
function back() {
  const dialog = [.../** @type {NodeListOf<HTMLDialogElement>} */ (document.querySelectorAll('dialog[open]'))].at(-1)
  if (dialog) {
    // With no disc to go back to, the panel of the folders does not let itself be closed.
    if (dialog.dispatchEvent(new Event('cancel', { cancelable: true }))) dialog.close()
    else leave()
  } else if (!(/** @type {{ cds?: { stepBack: () => boolean } }} */ (window).cds?.stepBack())) leave()
}
listen((told) => told.event === 'back' && back())

const outside = (/** @type {string} */ url) => void tell('open', { url }).catch(() => {})
window.open = (url) => {
  if (url) outside(String(url))
  return null
}
addEventListener('click', (e) => {
  const link = e.target instanceof Element ? e.target.closest('a') : null
  if (link?.protocol !== 'https:' || link.origin === location.origin) return
  e.preventDefault()
  outside(link.href)
})

// Two fingers are, for the page, what they are on a touchpad: Ctrl and the wheel, and the wheel alone to move the picture.
const canvas = /** @type {HTMLCanvasElement} */ (document.getElementById('stage'))
/** @type {Map<number, { x: number, y: number }>} */
const fingers = new Map()
/** From the second finger until the last one leaves: what one does alone is not for the page. @type {{ x: number, y: number, wide: number } | null} */
let pinch = null
function between() {
  const [a, b] = [...fingers.values()]
  return { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2, wide: Math.max(1, Math.hypot(a.x - b.x, a.y - b.y)) }
}
const wheel = (/** @type {WheelEventInit} */ how) => canvas.dispatchEvent(new WheelEvent('wheel', { bubbles: true, cancelable: true, ...how }))

addEventListener('pointerdown', (e) => {
  if (e.pointerType !== 'touch' || e.target !== canvas) return
  fingers.set(e.pointerId, { x: e.clientX, y: e.clientY })
  if (fingers.size < 2) return
  e.stopImmediatePropagation()
  if (!pinch) canvas.dispatchEvent(new PointerEvent('pointercancel', { isPrimary: true, pointerType: 'touch' }))
  pinch = between()
}, true)
addEventListener('pointermove', (e) => {
  const finger = fingers.get(e.pointerId)
  if (!finger || !pinch) return
  e.stopImmediatePropagation()
  Object.assign(finger, { x: e.clientX, y: e.clientY })
  if (fingers.size < 2) return
  const now = between()
  const at = { clientX: now.x, clientY: now.y }
  wheel({ ...at, ctrlKey: true, deltaY: Math.max(-39, Math.min(39, -100 * Math.log(now.wide / pinch.wide))) })
  // Never straight up or down: that is a wheel's.
  wheel({ ...at, deltaX: pinch.x - now.x || 0.01, deltaY: pinch.y - now.y })
  pinch = now
}, true)
for (const what of /** @type {const} */ (['pointerup', 'pointercancel'])) {
  addEventListener(what, (e) => {
    if (!e.isTrusted || !fingers.delete(e.pointerId) || !pinch) return
    e.stopImmediatePropagation()
    pinch = fingers.size > 1 ? between() : fingers.size ? pinch : null
  }, true)
}
