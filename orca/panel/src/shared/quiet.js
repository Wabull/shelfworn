// SPDX-License-Identifier: GPL-3.0-or-later
// Nothing on screen but the discs, as in Shelfworn: the controls come with the mouse, a tap or
// a key and leave by themselves (src/hud.js), and what is used less waits in one small menu.

import { createHud, FIRST, LONGER, TOUCH_STAY } from '../../../../src/hud.js'

const COMING = 350 // milliseconds in which the touch that brings the controls cannot press them
const MODIFIERS = ['Shift', 'Control', 'Alt', 'AltGraph', 'Meta']

/**
 * @param {{
 *   root: HTMLElement, controls: HTMLElement[], menu: HTMLElement, button: HTMLElement,
 *   home: HTMLElement, busy?: () => boolean, first?: boolean
 * }} parts
 *   `controls` come and go; `home` has the focus back when the menu shuts; `busy`: a hand is on something
 */
export function createQuiet({ root, controls, menu, button, home, busy = () => false, first = false }) {
  const ending = new AbortController()
  const { signal } = ending
  const timers = new Set()
  const later = (/** @type {() => void} */ act, /** @type {number} */ ms) => {
    const timer = setTimeout(() => { timers.delete(timer); act() }, ms)
    timers.add(timer)
    return timer
  }
  const forget = (/** @type {any} */ timer) => { clearTimeout(timer); timers.delete(timer) }
  let touch = false
  let inside = false
  let open = false
  let swallow = false

  /** Whether something that has to be answered first is over the panel, such as the holiday card. */
  const covered = () => Boolean(root.querySelector?.('[aria-modal="true"]'))
  const within = (/** @type {HTMLElement} */ node, /** @type {EventTarget | null} */ target) => Boolean(target && node.contains?.(/** @type {Node} */ (target)))
  const onControls = (/** @type {EventTarget | null} */ target) => controls.some((node) => within(node, target))
  const hud = createHud({
    later,
    forget,
    doc: {
      get hidden() { return document.hidden },
      addEventListener(type, listener, capture) {
        if (!listener) return
        document.addEventListener(type, listener, Boolean(capture))
        signal.addEventListener('abort', () => document.removeEventListener(type, listener, Boolean(capture)))
      }
    },
    held: () => open || busy() || (inside && !touch) || controls.some((node) => node.querySelector?.(':focus-visible')),
    changed(shown) {
      root.dataset.quiet = String(!shown)
      root.dataset.coming = String(shown && touch)
      if (shown && touch) later(() => { root.dataset.coming = 'false' }, COMING)
    }
  })
  root.dataset.quiet = 'true'

  /** @param {boolean} next @param {{ focus?: boolean }} [options] */
  function setMenu(next, { focus = true } = {}) {
    if (open === next) return
    open = next
    menu.hidden = !open
    button.setAttribute('aria-expanded', String(open))
    hud.come(touch ? TOUCH_STAY : undefined)
    if (!focus) return
    if (open) /** @type {HTMLElement | null | undefined} */ (menu.querySelector?.('button:not(:disabled):not([hidden]), select:not(:disabled), input:not(:disabled)'))?.focus()
    else home.focus?.()
  }

  /** @param {EventTarget} target @param {string} type @param {(event: any) => void} listener @param {AddEventListenerOptions} [options] */
  const on = (target, type, listener, options = {}) => target.addEventListener(type, listener, { ...options, signal })
  menu.hidden = true
  button.setAttribute('aria-expanded', 'false')
  button.setAttribute('aria-haspopup', 'dialog')
  on(button, 'click', () => setMenu(!open))
  // What is touched outside the menu only shuts it, and is not also for the disc below; a control does its own too.
  on(root, 'pointerdown', (event) => {
    touch = event.pointerType === 'touch'
    swallow = false
    if (open && onControls(event.target) && !within(button, event.target)) setMenu(false, { focus: false })
    else if (open && !within(menu, event.target) && !within(button, event.target)) {
      event.stopPropagation()
      event.preventDefault()
      swallow = true
      setMenu(false)
    } else if (!touch || onControls(event.target)) hud.come(touch ? TOUCH_STAY : undefined)
  }, { capture: true })
  on(root, 'click', (event) => {
    if (swallow) event.stopPropagation()
    swallow = false
  }, { capture: true })
  on(root, 'pointermove', (event) => {
    if (event.pointerType === 'touch') return
    touch = false
    inside = onControls(event.target)
    hud.moved(event.clientX, event.clientY)
  })
  on(root, 'pointerleave', (event) => {
    if (event.pointerType === 'touch') return
    inside = false
    hud.left()
  })
  on(root, 'focusin', () => hud.come())
  // On the document: before anything has the focus, keys do not pass through the panel's root.
  on(document, 'keydown', (event) => {
    if (MODIFIERS.includes(event.key) || covered()) return
    hud.come()
    if (event.defaultPrevented || event.ctrlKey || event.altKey || event.metaKey) return
    if (event.key === 'Escape' && open) {
      event.preventDefault()
      setMenu(false)
    } else if (event.key.toLowerCase() === 'o' && event.target?.tagName !== 'INPUT') {
      event.preventDefault()
      setMenu(!open)
    }
  })
  hud.come(first ? FIRST : undefined)

  return {
    /** A click on nothing brings them for longer; a tap brings them or sends them away. */
    tapped: () => (touch ? hud.tapped(TOUCH_STAY) : hud.come(LONGER)),
    shown: hud.shown,
    covered,
    menuOpen: () => open,
    closeMenu: (/** @type {{ focus?: boolean }} */ options = {}) => setMenu(false, options),
    dispose() {
      ending.abort()
      for (const timer of timers) clearTimeout(timer)
      timers.clear()
    }
  }
}
