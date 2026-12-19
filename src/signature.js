// Shelfworn's signature when it opens: the collection loads behind it, and it leaves when that can be seen.

const MONTH = 30 * 24 * 60 * 60 * 1000
const PASS = 280 // milliseconds from the signature to the collection

/**
 * The whole one the first time and after a month away; the short one any other day.
 * @param {string | null} opened when the app was last opened, in milliseconds
 * @param {number} now
 * @returns {'stack' | 'short'}
 */
export function versionFor(opened, now) {
  const away = now - Number(opened || NaN)
  return away >= 0 && away < MONTH ? 'short' : 'stack'
}

const POINTER = ['pointerdown', 'pointerup', 'mousedown', 'mouseup', 'touchstart', 'touchend', 'click', 'auxclick', 'contextmenu']

/**
 * Keeps what the person presses from the app until `release`, and calls `skip` at each press. The press
 * that was on its way then is kept to its end: its click, its repeats and its key coming up are not the app's.
 * @param {EventTarget} target @param {() => void} skip
 */
export function hold(target, skip) {
  let held = true
  let press = false
  /** @type {Set<string>} */
  const keys = new Set()
  /** @param {Event} event */
  function ours(event) {
    const { type } = event
    if (type === 'wheel') return held
    if (type === 'keydown' || type === 'keyup') {
      const { code, repeat } = /** @type {KeyboardEvent} */ (event)
      if (type === 'keyup') return keys.delete(code) || held
      press = false
      if (held) keys.add(code)
      else if (!repeat) keys.delete(code)
      return keys.has(code)
    }
    if (type === 'pointerdown') press = held
    const answer = press || held
    if (type === 'click') press = false
    return answer
  }
  /** @param {Event} event */
  function take(event) {
    if (!ours(event)) return
    event.stopImmediatePropagation()
    const { ctrlKey, altKey, metaKey, key = '' } = /** @type {KeyboardEvent} */ (event)
    // Closing the window or starting the page again is asked of the browser, not of the app.
    if (event.cancelable && !ctrlKey && !altKey && !metaKey && !/^F\d/.test(key)) event.preventDefault()
    if (held && (event.type === 'pointerdown' || event.type === 'keydown')) skip()
  }
  for (const what of [...POINTER, 'wheel', 'keydown', 'keyup']) target.addEventListener(what, take, { capture: true, passive: false })
  return {
    release() {
      held = false
    }
  }
}

/** A browser that keeps nothing answers null. @param {() => string | null} ask */
function kept(ask) {
  try {
    return ask()
  } catch {
    return null
  }
}

/** Once for each time the window opens: not when the page starts again, nor for a window nobody sees. */
function wanted() {
  if (document.hidden || kept(() => sessionStorage.getItem('signed'))) return null
  const version = versionFor(kept(() => localStorage.getItem('opened')), Date.now())
  kept(() => (sessionStorage.setItem('signed', '1'), localStorage.setItem('opened', String(Date.now())), null))
  return version
}

function open() {
  const version = wanted()
  if (!version) return { ready() {}, over: Promise.resolve() }
  const cover = document.createElement('div')
  cover.id = 'signature'
  cover.style.cssText = 'position:fixed;inset:0;z-index:100;display:grid;place-items:center;background:#000'
  const place = cover.appendChild(document.createElement('div'))
  place.style.cssText = 'width:min(86vw,60rem);aspect-ratio:1400/420'
  document.body.append(cover)

  let skipped = false
  /** @type {{ play: () => Promise<void>, skip: () => void } | null} */
  let intro = null
  const skip = () => {
    skipped = true
    intro?.skip()
  }
  const { release } = hold(window, skip)
  document.addEventListener('visibilitychange', skip, { once: true }) // the picture would stop and the sound would not
  /** @type {() => void} */
  let ready = () => {}
  const loaded = new Promise((resolve) => {
    ready = () => resolve(null)
  })
  // Whatever the app has to say when it cannot start is under this.
  for (const what of ['error', 'unhandledrejection']) addEventListener(what, ready, { once: true })

  async function play() {
    const level = Number(kept(() => localStorage.getItem('volume')) ?? 0.8) || 0
    /** @type {AudioContext | null} */
    let context = null
    try {
      const { createIntro } = await import(/** @type {string} */ ('/brand/shelfworn-intro.js'))
      if (skipped) return
      context = level ? new AudioContext() : null
      intro = createIntro(place, { version, theme: 'dark', sound: Boolean(context), volume: 0.95 * Math.min(1, level), audioContext: context })
      await intro?.play()
    } catch (error) {
      console.warn('The signature did not play:', error)
    } finally {
      setTimeout(() => void context?.close(), 600) // the last sound dies away
    }
  }
  const over = Promise.all([play(), loaded]).then(() => {
    release()
    cover.style.pointerEvents = 'none'
    const still = matchMedia('(prefers-reduced-motion: reduce)').matches
    cover.animate({ opacity: [1, 0] }, still ? 0 : PASS).finished.finally(() => cover.remove())
  })
  return { ready, over }
}

/** `ready` says the collection can be seen; `over` is when the app is the person's. */
export const signature = typeof document === 'undefined' ? null : open()
