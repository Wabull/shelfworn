// The page: which view, which case is in focus, what the person's hand does, and playing the album.
import { Euler, Quaternion, Vector3 } from 'three'
import { albumAt, ENTER, FOV, lensAt, only, poseBetween, REACH, REST, VIEWS } from './layouts.js'
import { createPlayer } from './players/player.js'
import { createStage, maskTexture, skinTexture } from './stage.js'
import { listLayout, rowAt } from './tracklist.js'

/** @typedef {import('./art.js').Album} Album */
/** @typedef {import('./layouts.js').View} View */
/** @typedef {import('./stage.js').Placed} Placed */
/** @typedef {import('./stage.js').Skin} Skin */

const query = new URLSearchParams(location.search)
const $ = (/** @type {string} */ id) => /** @type {HTMLElement} */ (document.getElementById(id))
const canvas = /** @type {HTMLCanvasElement} */ ($('stage'))
const LIST_PRINT = 768
const KEEP = 72 // skins kept on the graphics card; the ones not seen for longest go first

/** @type {Album[]} */
const albums = await (await fetch(`/api/albums?n=${query.get('n') ?? 20}`)).json()
const stage = await createStage(canvas, { sharpness: Number(query.get('sharp')) || 1.25 })

// --- Skins: each album's textures, made when its case comes near -----------------------------------

/** @type {Map<string, { skin: Skin | null, used: number }>} */
const skins = new Map()
/** @type {Album[]} */
let wanted = []
let making = 0

const painter = new Worker('/src/painter.js', { type: 'module' })
/** @type {Map<number, (done: any) => void>} */
const jobs = new Map()
let lastJob = 0
painter.addEventListener('message', ({ data }) => {
  jobs.get(data.job)?.(data)
  jobs.delete(data.job)
})
const order = (/** @type {Album} */ album, /** @type {object} */ how) =>
  new Promise((resolve) => {
    jobs.set(++lastJob, resolve)
    painter.postMessage({ job: lastJob, album, ...how })
  })
/** @type {(album: Album, how: { least: number, most: number, label: boolean }) => Promise<{ print: ImageBitmap, spine: ImageBitmap | null }>} */
const paint = order
/** @type {(album: Album, titles: string[]) => Promise<{ ink: ImageBitmap, lengths: number[], vivid: [number, number, number] }>} */
const paintList = (album, titles) => order(album, { least: 48, most: 48, label: false, titles })

/** The next album to paint: one on screen, or else one that soon could be, while there is room. */
function nextToPaint() {
  const seen = wanted.find((a) => !skins.has(a.id))
  if (seen || skins.size >= Math.min(KEEP, albums.length)) return seen
  const centre = Math.round(state.goal)
  for (let k = 0; k <= albums.length; k++) {
    for (const slot of [centre + k, centre - k]) {
      const album = albums[albumAt(slot, albums.length)]
      if (!skins.has(album.id)) return album
    }
  }
}

async function makeNext() {
  if (making >= 2) return
  const album = nextToPaint()
  if (!album) return
  making++
  const entry = { skin: /** @type {Skin | null} */ (null), used: performance.now() }
  skins.set(album.id, entry)
  const { print, spine } = await paint(album, { least: LIST_PRINT, most: LIST_PRINT, label: true })
  const skin = { print: skinTexture(print, stage.anisotropy), label: skinTexture(/** @type {ImageBitmap} */ (spine), stage.anisotropy) }
  stage.renderer.initTexture(skin.print)
  stage.renderer.initTexture(skin.label)
  entry.skin = skin
  making--
  for (const [id, old] of [...skins].sort((a, b) => a[1].used - b[1].used)) {
    if (skins.size <= KEEP) break
    if (!old.skin || wanted.some((a) => a.id === id)) continue
    old.skin.print.dispose()
    old.skin.label.dispose()
    skins.delete(id)
  }
  if (wanted.includes(album)) wake()
  void makeNext()
}

const skinOf = (/** @type {Album} */ album) => {
  const entry = skins.get(album.id)
  if (entry) entry.used = performance.now()
  return entry?.skin ?? null
}

// --- What is on screen ------------------------------------------------------------------------------

const asked = /** @type {View} */ (query.get('view'))
/**
 * The track list inside the lid. `lit`: the line that sounds, the one that did, the one under the hand.
 * @typedef {{ tracks: { id: string, title: string }[], layout: import('./tracklist.js').Layout, lengths: number[], ink: import('three').Texture,
 *   vivid: [number, number, number], lit: { row: number, rect: import('./tracklist.js').Row | null, amount: number }[], over: number }} List
 * @typedef {{ album: Album, print: import('three').Texture | null, list: List | null, yaw: number, pitch: number, dyaw: number, dpitch: number,
 *   open: number, opening: boolean }} Chosen
 */
const state = {
  view: VIEWS.includes(asked) ? asked : /** @type {View} */ ('skewed'),
  /** Seconds since the view, or the chosen case, started coming in. */
  since: 0,
  scroll: 0,
  goal: 0,
  /** @type {Chosen | null} */
  chosen: null,
  fade: 1,
  /** What to do once the picture has gone dark. @type {(() => void) | null} */
  then: null
}
/** @type {(Placed & { album: string })[]} */
let placed = []
/** The place on the shelf of each one in `placed`. @type {number[]} */
let slots = []
const now = { playing: false, albumId: /** @type {string | null} */ (null), trackId: /** @type {string | null} */ (null) }
const hand = { down: false, x: 0, y: 0, far: 0, at: 0 }

const EXIT = 0.16 // seconds to go dark between one thing and the next
const toward = (/** @type {number} */ a, /** @type {number} */ b, /** @type {number} */ rate, /** @type {number} */ dt) =>
  Math.abs(b - a) < 0.0004 ? b : b + (a - b) * Math.exp(-rate * dt)
const easeOut = (/** @type {number} */ t) => 1 - Math.pow(1 - Math.min(1, t), 4)

// Changing views: each view's share is a spring, so a change of mind half way bends the path
// instead of starting it again. Cases further from the focus live a little in the past.
const PULL_RATE = 6.2
const LAG = 0.03 // seconds per place
let mix = only(state.view)
let mixSpeed = { skewed: 0, wave: 0, shelf: 0, arc: 0 }
let clock = 0
/** @type {{ at: number, mix: import('./layouts.js').Mix }[]} */
let trail = []

function settleView() {
  mix = only(state.view)
  mixSpeed = { skewed: 0, wave: 0, shelf: 0, arc: 0 }
  trail = []
}

/** Returns whether any case is still on its way to the view. */
function travel(/** @type {number} */ dt) {
  clock += dt
  const goal = only(state.view)
  let far = 0
  const next = { ...mix }
  for (const v of VIEWS) {
    // A critically damped spring, solved exactly, so it does not depend on the frame rate.
    const d = mix[v] - goal[v]
    const b = mixSpeed[v] + PULL_RATE * d
    const decay = Math.exp(-PULL_RATE * dt)
    next[v] = goal[v] + (d + b * dt) * decay
    mixSpeed[v] = (mixSpeed[v] - PULL_RATE * b * dt) * decay
    far = Math.max(far, Math.abs(next[v] - goal[v]), Math.abs(mixSpeed[v]))
  }
  if (far < 0.0006) {
    mix = goal
    mixSpeed = { skewed: 0, wave: 0, shelf: 0, arc: 0 }
  } else mix = next
  if (far < 0.0006 && !trail.length) return false
  trail.push({ at: clock, mix })
  while (trail.length && clock - trail[0].at > 0.5) trail.shift()
  if (trail.every((s) => s.mix[state.view] === 1)) trail = []
  return true
}

function mixFor(/** @type {number} */ o) {
  const at = clock - LAG * Math.min(12, Math.abs(o))
  let i = trail.length - 1
  while (i > 0 && trail[i].at > at) i--
  const a = trail[i]
  const b = trail[i + 1]
  if (!a) return mix
  if (!b || a.at >= at) return a.mix
  const k = (at - a.at) / (b.at - a.at)
  return /** @type {import('./layouts.js').Mix} */ (Object.fromEntries(VIEWS.map((v) => [v, a.mix[v] + (b.mix[v] - a.mix[v]) * k])))
}

/** Lights the line that sounds and the one under the hand, and lets go of the others. @param {List} list @param {string} albumId @param {number} dt */
function lightList(list, albumId, dt) {
  const sounds = now.albumId === albumId ? list.tracks.findIndex((t) => t.id === now.trackId) : -1
  const { lit } = list
  const line = (/** @type {number} */ row) => ({ row, rect: list.layout.rows[row] ?? null, amount: 0 })
  if (lit[0].row !== sounds) [lit[1], lit[0]] = [lit[0], lit[1].row === sounds ? lit[1] : line(sounds)]
  if (lit[2].row !== list.over && list.over >= 0) lit[2] = line(list.over)
  const goals = [sounds >= 0 ? 1 : 0, 0, list.over >= 0 ? 1 : 0]
  let moving = false
  lit.forEach((l, i) => {
    moving ||= l.amount !== goals[i]
    l.amount = toward(l.amount, goals[i], i === 2 ? 14 : 5, dt)
  })
  return moving
}

const WHIRL = 1.25 // radians a second: a turn every five, slow enough to read the art
const PEEK = 0.9 // centimetres the case that sounds stands out of the shelf, where its disc is seen edge on
/** The discs that turn or have turned: an album's disc keeps its place from one view to the next. @type {Map<string, { spin: number, whirl: number }>} */
const discs = new Map()
const discOf = (/** @type {string} */ id) => discs.get(id) ?? { spin: 0, whirl: 0 }

/**
 * The disc that sounds turns, and takes its time to start and to stop.
 * @param {number} dt @returns {'still' | 'steady' | 'changing'}
 */
function turnDiscs(dt) {
  if (now.playing && now.albumId && !discs.has(now.albumId)) discs.set(now.albumId, { spin: 0, whirl: 0 })
  /** @type {'still' | 'steady' | 'changing'} */
  let how = 'still'
  for (const [id, disc] of discs) {
    const goal = now.playing && now.albumId === id ? WHIRL : 0
    if (!placed.some((p) => p.seen && p.album === id)) {
      disc.whirl = goal // nobody sees it
      continue
    }
    if (disc.whirl !== goal) how = 'changing'
    disc.whirl = toward(disc.whirl, goal, goal ? 1.5 : 1.1, dt)
    disc.spin = (disc.spin + disc.whirl * dt) % (Math.PI * 2)
    if (disc.whirl && how === 'still') how = 'steady'
  }
  return how
}

/** Moves everything but the discs on by dt seconds. Returns whether anything is still moving. */
function step(/** @type {number} */ dt) {
  state.since += dt
  let moving = hand.down || state.then !== null || state.since < ENTER + 0.8 || state.scroll !== state.goal
  if (state.then) {
    state.fade = Math.max(0, state.fade - dt / EXIT)
    if (state.fade === 0) {
      state.then()
      state.then = null
      state.since = 0
      state.fade = 1
    }
  }
  state.scroll = toward(state.scroll, state.goal, 9, dt)
  if (travel(dt)) moving = true
  const c = state.chosen
  if (!c) return moving
  const goal = c.opening ? 1 : 0
  moving ||= c.open !== goal
  c.open = toward(c.open, goal, 7.5, dt)
  if (!hand.down && Math.abs(c.dyaw) + Math.abs(c.dpitch) > 0.002) {
    c.yaw += c.dyaw * dt
    c.pitch += c.dpitch * dt
    c.dyaw *= Math.exp(-3.2 * dt)
    c.dpitch *= Math.exp(-3.2 * dt)
    moving = true
  }
  c.pitch = Math.max(-1.35, Math.min(1.35, c.pitch))
  if (c.list && lightList(c.list, c.album.id, dt)) moving = true
  return moving
}

function arrange() {
  placed = []
  slots = []
  const c = state.chosen
  if (c) {
    const skin = skinOf(c.album)
    if (!skin) return
    const come = easeOut(state.since / 0.85)
    const o = c.open
    placed.push({
      position: new Vector3(REST.shut.x, 0, REST.shut.z + (REST.open.z - REST.shut.z) * o - 9 * (1 - come)),
      quaternion: new Quaternion().setFromEuler(new Euler(c.pitch + REST.pitch, c.yaw + REST.yaw * (1 - o * 0.55) - 0.16 * (1 - come), 0)),
      skin: { print: c.print ?? skin.print, label: skin.label },
      open: o,
      spin: discOf(c.album.id).spin,
      album: c.album.id,
      list: c.list,
      pivot: REST.open.x * o
    })
    slots.push(0)
    return
  }
  const seen = VIEWS.filter((v) => v === state.view || mix[v] !== 0 || trail.some((s) => s.mix[v] !== 0))
  const before = Math.max(...seen.map((v) => REACH[v][0]))
  const after = Math.max(...seen.map((v) => REACH[v][1]))
  const fov = lensAt(mix)
  const first = Math.ceil(state.scroll - before)
  const last = Math.floor(state.scroll + after)
  // The ones nearest the focus are made first.
  const inReach = Array.from({ length: last - first + 1 }, (_, i) => first + i)
  const nearest = [...inReach].sort((a, b) => Math.abs(a - state.scroll) - Math.abs(b - state.scroll))
  wanted = [...new Set(nearest.map((slot) => albums[albumAt(slot, albums.length)]))]
  void makeNext()
  for (const slot of inReach) {
    const { id } = albums[albumAt(slot, albums.length)]
    const skin = skinOf(albums[albumAt(slot, albums.length)])
    if (!skin) continue
    const share = mixFor(slot - state.scroll)
    const pose = poseBetween(share, slot - state.scroll, state.since, fov)
    const { spin, whirl } = discOf(id)
    pose.position.y += PEEK * share.shelf * (whirl / WHIRL)
    placed.push({ ...pose, skin, open: 0, spin, album: id })
    slots.push(slot)
  }
}

/** @param {boolean} [onlyDiscs] when nothing else moved since the last picture */
function render(onlyDiscs = false) {
  arrange()
  stage.draw(placed, { fov: state.chosen ? FOV.detail : lensAt(mix), fade: state.fade, close: state.chosen ? 1 : 0 }, onlyDiscs ? placed.filter((p) => discOf(p.album).whirl) : undefined)
}

let before = 0
let running = false
let frozen = false
/** Pictures since anything but a steady disc moved. */
let calm = 0
/** The last intervals between frames, in milliseconds. @type {number[]} */
const frames = []

function frame(/** @type {number} */ t) {
  if (before) frames.push(t - before)
  if (frames.length > 2000) frames.shift()
  const dt = before ? Math.min(0.05, (t - before) / 1000) : 1 / 60
  const moving = step(dt)
  const discs = turnDiscs(dt)
  before = t
  calm = moving || discs === 'changing' ? 0 : calm + 1
  render(calm > 2)
  if ((moving || discs !== 'still') && !document.hidden && !frozen) requestAnimationFrame(frame)
  else {
    running = false
    before = 0
  }
}
/** Nothing is drawn while nothing moves: a still shelf costs the graphics card nothing. */
function wake() {
  calm = 0
  if (running || frozen) return
  running = true
  requestAnimationFrame(frame)
}

// --- Going places -----------------------------------------------------------------------------------

function cut(/** @type {() => void} */ then) {
  state.then = then
  wake()
}

function controls() {
  const c = state.chosen
  $('views').hidden = Boolean(c)
  $('close-up').hidden = !c
  $('play').hidden = !c?.opening
  for (const b of $('views').querySelectorAll('button')) b.setAttribute('aria-pressed', String(b.dataset.view === state.view))
  const mine = now.playing && now.albumId === c?.album.id
  $('play').querySelector('span')?.replaceChildren(mine ? 'Pausar' : 'Reproducir')
  $('play').querySelector('path')?.setAttribute('d', mine ? 'M2 1h3v10H2zM7 1h3v10H7z' : 'M2.5 1.2v9.6L10.5 6z')
  document.title = c ? `${c.album.title} · ${c.album.artist}` : 'CDs'
}

function show(/** @type {View} */ view) {
  if (state.chosen || state.then) return
  state.view = view
  state.goal = Math.round(state.goal)
  controls()
  wake()
}

/** Brings one album's case close. @param {Album} album @param {Partial<Chosen>} [pose] */
function bringClose(album, pose) {
  putBack()
  /** @type {Chosen} */
  const c = { album, print: null, list: null, yaw: 0, pitch: 0, dyaw: 0, dpitch: 0, open: 0, opening: false, ...pose }
  state.chosen = c
  controls()
  // Close up, the print deserves every pixel the cover has.
  const print = paint(album, { least: LIST_PRINT, most: 1400, label: false }).then(({ print }) => {
    if (state.chosen !== c) return print.close()
    c.print = skinTexture(print, stage.anisotropy)
    wake()
  })
  return Promise.all([print, printList(c)])
}

async function printList(/** @type {Chosen} */ c) {
  const res = await fetch(`/api/tracks/${c.album.id}`)
  /** @type {List['tracks']} */
  const tracks = res.ok ? await res.json() : []
  if (!tracks.length) return
  const { ink, lengths, vivid } = await paintList(c.album, tracks.map((t) => t.title))
  if (state.chosen !== c) return ink.close()
  const none = () => ({ row: -1, rect: null, amount: 0 })
  c.list = { tracks, layout: listLayout(tracks.length), lengths, ink: maskTexture(ink, stage.anisotropy), vivid, lit: [none(), none(), none()], over: -1 }
  stage.renderer.initTexture(c.list.ink)
  wake()
}

function putBack() {
  state.chosen?.print?.dispose()
  state.chosen?.list?.ink.dispose()
  state.chosen = null
}

function choose(/** @type {number} */ slot) {
  cut(() => {
    state.goal = state.scroll = slot
    void bringClose(albums[albumAt(slot, albums.length)])
  })
}

/** Goes to the album that sounds, wherever it is. */
function goToSounding() {
  const at = albums.findIndex((a) => a.id === now.albumId)
  if (at < 0 || state.then || state.chosen?.album.id === now.albumId) return
  const from = Math.round(state.goal)
  const ahead = albumAt(at - from, albums.length)
  const slot = from + (ahead > albums.length / 2 ? ahead - albums.length : ahead)
  if (state.chosen) choose(slot)
  else state.goal = slot
}

function leave() {
  if (!state.chosen) return
  cut(() => {
    putBack()
    controls()
  })
}

function toggleLid() {
  const c = state.chosen
  if (!c) return
  c.opening = !c.opening
  controls()
  wake()
}

// --- Playing --------------------------------------------------------------------------

let noteTimer = 0
function say(/** @type {string} */ text) {
  $('note').textContent = text
  $('note').classList.add('on')
  clearTimeout(noteTimer)
  noteTimer = window.setTimeout(() => $('note').classList.remove('on'), 4200)
}

const { output } = await (await fetch('/api/config')).json()
const player = createPlayer(output, {
  trouble: say,
  changed({ playing, albumId, trackId }) {
    if (now.playing === playing && now.albumId === albumId && now.trackId === trackId) return
    Object.assign(now, { playing, albumId, trackId })
    controls()
    wake()
  }
})

/** With a case close up, its album; anywhere else, whatever was sounding. */
function playOrPause() {
  const albumId = state.chosen?.album.id ?? now.albumId
  if (!albumId) return
  if (albumId !== now.albumId) void player.play(albumId)
  else void (now.playing ? player.pause() : player.resume())
}

// --- Nothing on screen but the discs ------------------------------------------------------------------

let quiet = 0
/** The buttons and the pointer show while the hand moves, and leave with it. */
function stir() {
  document.body.classList.remove('quiet')
  clearTimeout(quiet)
  quiet = window.setTimeout(() => {
    if (document.querySelector('nav:hover, #close-up:hover, button:focus-visible')) return
    document.body.classList.add('quiet')
    reachFor(-1)
  }, 2200)
}
addEventListener('pointermove', stir)
addEventListener('pointerdown', stir)
addEventListener('focusin', stir)
stir()

// --- The hand ------------------------------------------------------------------------------------------

/** Places moved per pixel of drag, across and down, in each view. @type {Record<View, [number, number]>} */
const PULL = { skewed: [-0.0042, 0.0042], wave: [-0.003, -0.004], shelf: [-0.0048, 0], arc: [-0.0028, 0] }
let settle = 0

function scrollBy(/** @type {number} */ amount) {
  state.goal += amount
  clearTimeout(settle)
  settle = window.setTimeout(() => {
    state.goal = Math.round(state.goal)
    wake()
  }, 180)
  wake()
}

/** The track under a point of the page, or -1. @param {number} x @param {number} y */
function trackUnder(x, y) {
  const c = state.chosen
  return c?.list && c.opening && c.open > 0.9 && !state.then ? rowAt(c.list.layout, c.list.lengths, stage.onList(placed[0], x, y)) : -1
}
function reachFor(/** @type {number} */ row) {
  const list = state.chosen?.list
  if (!list || list.over === row) return
  list.over = row
  wake()
}

canvas.addEventListener('pointerdown', (e) => {
  canvas.setPointerCapture(e.pointerId)
  Object.assign(hand, { down: true, x: e.clientX, y: e.clientY, far: 0, at: performance.now() })
  if (state.chosen) state.chosen.dyaw = state.chosen.dpitch = 0
})
canvas.addEventListener('pointermove', (e) => {
  if (!hand.down) {
    canvas.classList.toggle('over', !state.then && stage.pick(placed, e.clientX, e.clientY) >= 0)
    reachFor(trackUnder(e.clientX, e.clientY))
    return
  }
  const dx = e.clientX - hand.x
  const dy = e.clientY - hand.y
  const dt = Math.max(0.004, (performance.now() - hand.at) / 1000)
  Object.assign(hand, { x: e.clientX, y: e.clientY, at: performance.now(), far: hand.far + Math.hypot(dx, dy) })
  if (hand.far < 5) return
  canvas.classList.add('dragging')
  reachFor(-1)
  const c = state.chosen
  if (c) {
    const k = 3.4 / canvas.clientHeight
    c.yaw += dx * k
    c.pitch += dy * k
    c.dyaw = c.dyaw * 0.6 + ((dx * k) / dt) * 0.4
    c.dpitch = c.dpitch * 0.6 + ((dy * k) / dt) * 0.4
  } else scrollBy(dx * PULL[state.view][0] + dy * PULL[state.view][1])
  wake()
})
canvas.addEventListener('pointerup', (e) => {
  const clicked = hand.down && hand.far < 5
  hand.down = false
  canvas.classList.remove('dragging')
  // A hand that stopped before letting go does not throw the case.
  if (state.chosen && performance.now() - hand.at > 90) state.chosen.dyaw = state.chosen.dpitch = 0
  wake()
  if (!clicked || state.then) return
  const i = stage.pick(placed, e.clientX, e.clientY)
  if (i < 0) return
  const c = state.chosen
  const track = c?.list?.tracks[trackUnder(e.clientX, e.clientY)]
  if (c && track) void player.play(c.album.id, track.id)
  else if (c?.opening && stage.onDisc(placed[0], e.clientX, e.clientY)) playOrPause()
  else if (c) toggleLid()
  else choose(slots[i])
})
canvas.addEventListener('pointercancel', () => {
  hand.down = false
})
canvas.addEventListener('wheel', (e) => {
  e.preventDefault()
  const d = (Math.abs(e.deltaY) > Math.abs(e.deltaX) ? e.deltaY : e.deltaX) * (e.deltaMode ? 30 : 1)
  if (!state.chosen) return scrollBy(Math.max(-3, Math.min(3, d * 0.0085)))
  state.chosen.yaw += d * 0.002
  wake()
}, { passive: false })

/** What a key does, or undefined when it is not ours. @param {string} key @returns {(() => void) | undefined} */
function keyAction(key) {
  const c = state.chosen
  if (key === 'MediaPlayPause' || (key === ' ' && (!c || c.opening))) return playOrPause
  if (key === 'MediaTrackNext' || key === 'n') return () => void player.skip(1)
  if (key === 'MediaTrackPrevious' || key === 'p') return () => void player.skip(-1)
  if (key === 's') return goToSounding
  if (key === 'f') {
    return () => void (document.fullscreenElement ? document.exitFullscreen() : document.documentElement.requestFullscreen())
  }
  if (c) {
    /** @type {Record<string, () => void>} */
    const keys = {
      Escape: leave,
      Enter: toggleLid,
      ArrowLeft: () => (c.dyaw = -2.2),
      ArrowRight: () => (c.dyaw = 2.2),
      ArrowUp: () => (c.dpitch = -1.6),
      ArrowDown: () => (c.dpitch = 1.6)
    }
    return keys[key]
  }
  if (key === 'Enter') return () => choose(Math.round(state.goal))
  if (key === 'ArrowRight' || key === 'ArrowUp') return () => (state.goal = Math.round(state.goal) + 1)
  if (key === 'ArrowLeft' || key === 'ArrowDown') return () => (state.goal = Math.round(state.goal) - 1)
  const view = VIEWS[Number(key) - 1]
  return view && (() => show(view))
}
addEventListener('keydown', (e) => {
  if (e.ctrlKey || e.altKey || e.metaKey) return
  if (e.target instanceof HTMLButtonElement && (e.key === 'Enter' || e.key === ' ')) return
  const act = keyAction(e.key)
  if (!act) return
  e.preventDefault()
  act()
  wake()
})

$('views').addEventListener('click', (e) => {
  const view = e.target instanceof HTMLElement ? e.target.dataset.view : undefined
  if (view) show(/** @type {View} */ (view))
})
$('back').addEventListener('click', leave)
$('play').addEventListener('click', playOrPause)
addEventListener('resize', () => {
  stage.resize()
  wake()
})
document.addEventListener('visibilitychange', wake)
new EventSource('/api/alive') // the server stops by itself when the last window closes

// For tools/: put the page in a state, stop the clock, draw one picture.
Object.assign(window, {
  cds: {
    state, albums, frames, stage, skins, show, choose, leave, toggleLid, wake, bringClose,
    freeze(/** @type {boolean} */ on) {
      frozen = on
      if (!on) wake()
    },
    still(/** @type {Partial<typeof state>} */ change) {
      if (change.view) putBack()
      Object.assign(state, change)
      if (change.view) settleView()
      controls()
      render()
    },
    /** Moves the stopped clock by hand. */
    advance(/** @type {number} */ dt) {
      step(dt)
      turnDiscs(dt)
      render()
    },
    placed: () => placed, render, step, turn: turnDiscs, discOf, now, player,
    ready: () => making === 0 && wanted.length > 0 && wanted.every((a) => skins.get(a.id)?.skin)
  }
})

controls()
wake()
