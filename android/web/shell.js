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
  } else if (!pageNow()?.stepBack()) leave()
}
listen((told) => told.event === 'back' && back())

/** @returns {{ stepBack: () => boolean, state: { goal: number, chosen: object | null } } | undefined} what the page lets be seen of it, once it is made */
const pageNow = () => /** @type {any} */ (window).cds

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

// A shelf thrown by a finger goes on by itself, and comes to rest at a disc as the page always does.
const [LEAST, MOST, SLOWS, PER_DISC] = [1.5, 40, 1.7, 0.0085] // discs a second, twice; how soon it slows down; discs for each of the wheel's points
/** Where the shelf was in the last moments under the finger. @type {{ t: number, goal: number }[]} */
let trail = []
let flight = 0
addEventListener('pointerdown', () => {
  cancelAnimationFrame(flight)
  trail = []
}, true)
canvas.addEventListener('pointermove', (e) => {
  const page = pageNow()
  if (!page || e.pointerType !== 'touch' || page.state.chosen) return
  trail.push({ t: e.timeStamp, goal: page.state.goal })
  while (trail.length > 2 && e.timeStamp - trail[0].t > 100) trail.shift()
})
canvas.addEventListener('pointerup', (e) => {
  const page = pageNow()
  const [first, last] = [trail[0], trail.at(-1)]
  trail = []
  if (!page || !first || !last || last.t === first.t) return
  // A finger that stopped before it left throws nothing. A slow phone tells of each move late, and of the end too.
  if (e.timeStamp - last.t > Math.max(100, 2 * (last.t - first.t))) return
  let speed = Math.max(-MOST, Math.min(MOST, ((last.goal - first.goal) * 1000) / (last.t - first.t)))
  let before = performance.now()
  const go = (/** @type {number} */ now) => {
    const dt = Math.min(0.15, Math.max(0, now - before) / 1000)
    before = now
    speed *= Math.exp(-SLOWS * dt)
    if (Math.abs(speed) < LEAST || page.state.chosen || document.querySelector('dialog[open]')) return
    wheel({ clientX: innerWidth / 2, clientY: innerHeight / 2, deltaY: (speed * dt) / PER_DISC })
    flight = requestAnimationFrame(go)
  }
  flight = requestAnimationFrame(go)
})
