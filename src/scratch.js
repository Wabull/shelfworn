// Only claim a pointer that lands on the face of the sounding disc. The shelf's existing
// handlers keep the ring, other discs, the case, modifier drags and two-finger gestures.
import { createTurntable, HAPTIC_REVERSE_MS, HUB_RADIUS, NOMINAL_SPEED, secondsToRadians, TURN } from './dj-feel.js'

/**
 * @param {HTMLCanvasElement} canvas
 * @param {import('./players/player.js').Player} player
 * @param {import('./players/player.js').Now} now
 * @param {{
 *   open: () => (import('./stage.js').Placed & { album: string }) | null,
 *   project: Awaited<ReturnType<typeof import('./stage.js').createStage>>['roundDisc'],
 *   wake: () => void, stop: () => void, restful: () => boolean,
 *   fingers: ReturnType<typeof import('./touch-gestures.js').createTouchGestures>
 * }} hooks
 */
export function bindScratch(canvas, player, now, hooks) {
  const table = createTurntable({ deck: { turn: player.turn, release: player.release } })
  /** @type {PointerEvent | null} */
  let held = null
  let track = now.trackId
  let start = 0
  let moved = false
  let previous = NaN
  let reached = false

  function sounding() {
    const c = hooks.open()
    return player.grab && now.playing && c?.album === now.albumId ? c : null
  }

  /** @param {PointerEvent} e */
  function point(e) {
    const c = sounding()
    const hit = c && hooks.project(c, e.clientX, e.clientY, c.playing)
    return hit && { angle: TURN * hit.turn, radius: hit.radius, atMs: e.timeStamp }
  }

  function drop() {
    if (!held) return
    held = null
    table.release(performance.now())
    canvas.classList.remove('dragging')
    hooks.wake()
  }

  if (player.grab) {
    canvas.addEventListener('pointerdown', (e) => {
      if (held && held.pointerType === 'touch' && e.pointerType === 'touch') {
        // Seed the ordinary pinch handler with the first finger at its latest place.
        hooks.fingers.down({ id: held.pointerId, x: held.clientX, y: held.clientY, time: e.timeStamp })
        return drop()
      }
      if (held || !e.isPrimary || e.button !== 0 || e.ctrlKey || hooks.fingers.active()) return
      const hit = point(e)
      if (!hit || hit.radius < HUB_RADIUS || hit.radius >= 1 || !player.grab?.()) return
      e.stopImmediatePropagation()
      canvas.setPointerCapture(e.pointerId)
      canvas.classList.add('dragging')
      hooks.stop()
      track = now.trackId
      held = e
      start = e.timeStamp
      moved = false
      table.grab(hit)
      hooks.wake()
    }, true)

    canvas.addEventListener('pointermove', (e) => {
      if (e.pointerId !== held?.pointerId) {
        if (!held && !e.buttons && e.pointerType !== 'touch') {
          const hit = point(e)
          canvas.style.cursor = hit && hit.radius >= HUB_RADIUS && hit.radius < 1 ? 'grab' : ''
        }
        return
      }
      e.stopImmediatePropagation()
      held = e
      canvas.style.cursor = ''
      const hit = point(e)
      if (hit) {
        const { deltaSeconds, haptic } = table.move(hit)
        if (deltaSeconds) moved = true
        // A finger feels where it turned back, as a record catches under it.
        if (haptic && e.pointerType === 'touch' && !hooks.restful()) navigator.vibrate?.(HAPTIC_REVERSE_MS)
      }
      hooks.wake()
    }, true)

    for (const event of /** @type {const} */ (['pointerup', 'pointercancel', 'lostpointercapture'])) {
      canvas.addEventListener(event, (e) => {
        if (e.pointerId !== held?.pointerId) return
        e.stopImmediatePropagation()
        drop()
        if (event === 'pointerup' && !moved && e.timeStamp - start < 160 && now.trackId === track) void player.pause()
      }, true)
    }
    window.addEventListener('blur', drop)
    document.addEventListener('visibilitychange', () => { if (document.hidden) drop() })
  }

  return {
    /** Whether the disc that plays lies in an open case. What makes the sound may want the music around it at hand by then. @param {boolean} reach */
    look(reach) {
      if (reach !== reached) player.ready?.(reached = reach)
    },
    // During contact and the glide, use the reel's travelled distance. A frame dropped
    // by the renderer cannot change the angle, nor can the hand push past a track edge.
    /** @param {{ spin: number, whirl: number }} disc @param {number} dt */
    follow(disc, dt) {
      const place = player.position()
      // Where the disc goes from song to song, it is only taken from the hand by what makes the sound.
      const through = place?.travel !== undefined
      if (!sounding() || (held && (through ? !place?.scratching : track !== now.trackId))) {
        drop()
        previous = NaN
        return false
      }
      if (!place) return false
      const live = place.scratching && (through || track === now.trackId)
      const where = place.travel ?? place.at
      const distance = live ? where - previous || 0 : held ? 0 : dt // nothing yet the first time
      previous = live ? where : NaN
      disc.spin = (disc.spin + secondsToRadians(distance) % TURN + TURN) % TURN
      disc.whirl = NOMINAL_SPEED * (live ? place.rate ?? 1 : held ? 0 : 1)
      return true
    }
  }
}
