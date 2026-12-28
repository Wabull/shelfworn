// Shelfworn Unified Sidebar Panel for Orca
// SPDX-License-Identifier: GPL-3.0-or-later
//
// ONE unified Shelfworn 3D jewel-case shelf experience:
// - Clean single-disc Now Playing (Windows SMTC) when no Nuclear queue or user folder is active
// - Nuclear live Queue (in exact playOrder) & Playlists merged seamlessly with real artwork
// - Optional read-only Local / Spotube downloads folder merged into the same shelf (zero fake sample discs)
// - Deduplicated current disc, optional filter chips (All / Queue / Playlists / Local)
// - Honest scratch boundary: AudioWorklet DJ scratching activates ONLY on local/downloaded tracks

import { Euler, Quaternion, Vector3 } from 'three'
import { seeded } from '../../../../src/art.js'
import { albumAt, lensFor, only, poseBetween, REST, restIn, viewOf } from '../../../../src/layouts.js'
import { createSkin, DEFAULT_SKIN } from '../../../../src/skin.js'
import { pull } from '../../../../src/spring.js'
import { VIEWS } from '../../../../src/views/index.js'
import { languageFor, WORDS } from '../../../../src/words.js'
import {
  decodeCover,
  listMaskPixels,
  renderLocalList as defaultRenderLocalList,
  renderLocalTextures as defaultRenderLocalTextures
} from '../local/artwork.js'
import { createLocalBridge } from '../local/bridge.js'
import { decodeBase64, isAudioMime, MAX_TRANSFER_BYTES, responseLike } from '../local/protocol.js'
import { mountHolidayCard } from '../local/holiday-card.js'
import { createLocalPlayer as defaultCreateLocalPlayer } from '../local/player.js'
import { bindLocalScratch } from '../local/scratch.js'
import {
  createLocalStage as defaultCreateLocalStage,
  createMaskTexture as defaultCreateMaskTexture,
  createSkinTexture as defaultCreateSkinTexture,
  neighborRange,
  sidebarShelfFrame
} from '../local/stage-wrapper.js'
import { clearedState, formatTimeMs, projectPosition } from '../now-playing/state-model.js'
import { createPanelTransport } from '../now-playing/transport.js'
import { mapFolderError, mapMediaTrouble } from '../shared/media-errors.js'
import { canScratchCase, composeUnifiedShelf } from './unified-shelf.js'
import { listLayout, rowAt, rowAtTouch } from '../../../../src/tracklist.js'

const MAX_COVER_CACHE = 64
const MAX_SHELF_SKINS = 24
const DRAG_THRESHOLD_PX = 6
const NUCLEAR_POLL_MS = 4_000
const SVG_NS = 'http://www.w3.org/2000/svg'

const toward = (value, goal, rate, dt) =>
  Math.abs(goal - value) < 0.0004 ? goal : goal + (value - goal) * Math.exp(-rate * dt)

const ICONS = {
  prev: [
    ['rect', { x: '3', y: '3', width: '1.6', height: '10', rx: '0.8', fill: 'currentColor' }],
    ['path', { d: 'M12.6 3.5a.7.7 0 0 1 1.05.61v7.78a.7.7 0 0 1-1.05.61L5.85 8.61a.7.7 0 0 1 0-1.22L12.6 3.5Z', fill: 'currentColor' }]
  ],
  next: [
    ['path', { d: 'M3.4 3.5a.7.7 0 0 0-1.05.61v7.78a.7.7 0 0 0 1.05.61l6.75-3.89a.7.7 0 0 0 0-1.22L3.4 3.5Z', fill: 'currentColor' }],
    ['rect', { x: '11.4', y: '3', width: '1.6', height: '10', rx: '0.8', fill: 'currentColor' }]
  ],
  play: [
    ['path', { d: 'M5.2 3.1a.75.75 0 0 1 1.13-.65l7.2 4.4a.75.75 0 0 1 0 1.3l-7.2 4.4a.75.75 0 0 1-1.13-.65V3.1Z', fill: 'currentColor' }]
  ],
  pause: [
    ['rect', { x: '4', y: '3', width: '2.7', height: '10', rx: '0.9', fill: 'currentColor' }],
    ['rect', { x: '9.3', y: '3', width: '2.7', height: '10', rx: '0.9', fill: 'currentColor' }]
  ],
  volume: [
    ['path', { d: 'M2.5 6.2h2.4l3.3-2.7a.5.5 0 0 1 .8.4v8.2a.5.5 0 0 1-.8.4L4.9 9.8H2.5a.8.8 0 0 1-.8-.8V7a.8.8 0 0 1 .8-.8Z', fill: 'currentColor' }],
    ['path', { d: 'M11.2 5.7a3.2 3.2 0 0 1 0 4.6', fill: 'none', stroke: 'currentColor', 'stroke-width': '1.35', 'stroke-linecap': 'round' }],
    ['path', { d: 'M13 4a5.6 5.6 0 0 1 0 8', fill: 'none', stroke: 'currentColor', 'stroke-width': '1.35', 'stroke-linecap': 'round' }]
  ],
  muted: [
    ['path', { d: 'M2.5 6.2h2.4l3.3-2.7a.5.5 0 0 1 .8.4v8.2a.5.5 0 0 1-.8.4L4.9 9.8H2.5a.8.8 0 0 1-.8-.8V7a.8.8 0 0 1 .8-.8Z', fill: 'currentColor' }],
    ['path', { d: 'M11.1 6.1l3.2 3.8M14.3 6.1l-3.2 3.8', fill: 'none', stroke: 'currentColor', 'stroke-width': '1.4', 'stroke-linecap': 'round' }]
  ],
  chevronLeft: [
    ['path', { d: 'M10 3.5 5.5 8 10 12.5', fill: 'none', stroke: 'currentColor', 'stroke-width': '1.5', 'stroke-linecap': 'round', 'stroke-linejoin': 'round' }]
  ],
  chevronRight: [
    ['path', { d: 'M6 3.5 10.5 8 6 12.5', fill: 'none', stroke: 'currentColor', 'stroke-width': '1.5', 'stroke-linecap': 'round', 'stroke-linejoin': 'round' }]
  ]
}

function createSvgNode(tag) {
  return typeof document.createElementNS === 'function'
    ? document.createElementNS(SVG_NS, tag)
    : document.createElement(tag)
}

function makeIcon(name) {
  const svg = createSvgNode('svg')
  svg.setAttribute('viewBox', '0 0 16 16')
  svg.setAttribute('aria-hidden', 'true')
  svg.setAttribute('focusable', 'false')
  for (const [tag, attrs] of ICONS[name] ?? []) {
    const child = createSvgNode(tag)
    for (const [k, v] of Object.entries(attrs)) child.setAttribute(k, v)
    svg.append(child)
  }
  return svg
}

function setButtonIcon(button, iconName) {
  if (button.dataset?.icon === iconName) return
  button.textContent = ''
  if (Array.isArray(button.children)) button.children.length = 0
  button.append(makeIcon(iconName))
  if (button.dataset) button.dataset.icon = iconName
}

function element(tag, className, text) {
  const node = document.createElement(tag)
  if (className) node.className = className
  if (text !== undefined) node.textContent = text
  return node
}

function chanceOf(id) {
  const random = seeded(`${id} place`)
  return [random(), random(), random()]
}

function disposeSkinObject(skin) {
  if (!skin) return
  for (const key of ['print', 'print2', 'front', 'label']) {
    skin[key]?.dispose?.()
  }
}

function openFrame(aspect, open) {
  const rest = restIn(aspect, false)
  const wide = rest.tall ? Math.max(rest.wide, 1.15 * aspect) : rest.wide
  const position = new Vector3(REST.shut.x, 0, REST.shut.z + (REST.open.z - REST.shut.z) * open)
  const quaternion = new Quaternion()
    .setFromEuler(new Euler(REST.pitch, REST.yaw * (1 - open * 0.55), 0))
    .multiply(new Quaternion().setFromAxisAngle(new Vector3(0, 0, 1), rest.roll * open))
  return {
    position,
    quaternion,
    pivot: REST.open.x * open,
    open,
    tall: rest.tall,
    fov: lensFor(rest.lens, aspect, wide),
    wide,
    lens: rest.lens
  }
}

/**
 * Mount the unified Shelfworn sidebar panel inside `rootEl`.
 * @param {HTMLElement} rootEl
 * @param {{
 *   request?: ((name: string, input: unknown, opts?: { signal?: AbortSignal, timeoutMs?: number }) => Promise<any>) | null,
 *   createLocalStage?: typeof defaultCreateLocalStage,
 *   createLocalPlayer?: typeof defaultCreateLocalPlayer,
 *   renderLocalTextures?: typeof defaultRenderLocalTextures,
 *   renderLocalList?: typeof defaultRenderLocalList,
 *   createSkinTexture?: typeof defaultCreateSkinTexture,
 *   createMaskTexture?: typeof defaultCreateMaskTexture,
 *   decodeCover?: typeof decodeCover,
 *   nuclearPollMs?: number
 * }} [deps]
 */
export async function mountShelfwornPanel(rootEl, {
  request: injectedRequest,
  createLocalStage = defaultCreateLocalStage,
  createLocalPlayer = defaultCreateLocalPlayer,
  renderLocalTextures = defaultRenderLocalTextures,
  renderLocalList = defaultRenderLocalList,
  createSkinTexture = defaultCreateSkinTexture,
  createMaskTexture = defaultCreateMaskTexture,
  decodeCover: decodeCoverImg = decodeCover,
  nuclearPollMs = NUCLEAR_POLL_MS
} = {}) {
  let disposed = false
  const lang = languageFor(typeof navigator !== 'undefined' ? navigator.language : 'en')
  const words = WORDS[lang]

  const pluginBridge = /** @type {any} */ (globalThis.window)?.orca?.plugin
  const requestFn = injectedRequest !== undefined
    ? injectedRequest
    : (pluginBridge && typeof pluginBridge.request === 'function' ? pluginBridge.request.bind(pluginBridge) : null)

  // --- DOM ---------------------------------------------------------------------------------------
  rootEl.textContent = ''
  rootEl.className = 'sw-shell'

  const header = element('header', 'sw-unified-header')
  const headerTop = element('div', 'sw-unified-top')

  const statusWrap = element('div', 'sw-status')
  statusWrap.setAttribute('role', 'status')
  statusWrap.setAttribute('aria-live', 'polite')
  const statusDot = element('span', 'sw-status-dot')
  statusDot.dataset.state = 'loading'
  const statusLabel = element('span', 'sw-status-text', 'Shelfworn')
  statusWrap.append(statusDot, statusLabel)

  const headerRight = element('div', 'sw-unified-actions')
  const sourceSelect = document.createElement('select')
  sourceSelect.className = 'sw-source-select'
  sourceSelect.id = 'sw-source-select'
  sourceSelect.setAttribute('aria-label', 'Media player source')
  sourceSelect.hidden = true

  const folderToggleBtn = element('button', 'sw-local-btn sw-folder-toggle', 'Folder')
  folderToggleBtn.id = 'sw-folder-toggle'
  folderToggleBtn.type = 'button'
  folderToggleBtn.setAttribute('aria-expanded', 'false')
  folderToggleBtn.title = 'Add or clear a read-only local music or Spotube downloads folder'

  headerRight.append(sourceSelect, folderToggleBtn)
  headerTop.append(statusWrap, headerRight)

  // Optional source filter chips (hidden in clean single-disc Now Playing!)
  const filterBar = element('div', 'sw-unified-filters')
  filterBar.setAttribute('role', 'tablist')
  filterBar.setAttribute('aria-label', 'Shelf source filter')
  filterBar.hidden = true

  // Collapsible read-only local folder bar
  const folderForm = element('form', 'sw-folder-bar')
  folderForm.hidden = true
  const folderMeta = element('div', 'sw-folder-meta', 'No local folder selected')
  const folderRow = element('div', 'sw-folder-row')
  const browseFolderBtn = element('button', 'sw-local-btn sw-folder-browse', 'Browse…')
  browseFolderBtn.id = 'sw-folder-browse'
  browseFolderBtn.type = 'button'
  const folderInput = document.createElement('input')
  folderInput.className = 'sw-folder-input'
  folderInput.id = 'sw-folder-input'
  folderInput.type = 'text'
  folderInput.placeholder = 'Local music or Spotube downloads folder (read-only)...'
  folderInput.setAttribute('aria-label', 'Local music folder path')
  const applyFolderBtn = element('button', 'sw-local-btn sw-folder-apply', 'Use folder')
  applyFolderBtn.id = 'sw-folder-apply'
  applyFolderBtn.type = 'submit'
  const clearFolderBtn = element('button', 'sw-local-btn sw-folder-reset', 'Clear')
  clearFolderBtn.id = 'sw-folder-clear'
  clearFolderBtn.type = 'button'
  folderRow.append(browseFolderBtn, folderInput, applyFolderBtn, clearFolderBtn)
  folderForm.append(folderMeta, folderRow)

  header.append(headerTop, filterBar, folderForm)

  // Main 3D stage (1 WebGL2 context)
  const stageWrap = element('section', 'sw-local-stage-wrap')
  const stageEl = element('div', 'sw-stage')
  stageEl.id = 'sw-stage'
  stageEl.tabIndex = 0
  stageEl.setAttribute('role', 'button')
  stageEl.setAttribute('aria-label', 'Shelfworn 3D jewel case stage')
  const canvas = document.createElement('canvas')
  canvas.className = 'sw-canvas'
  canvas.setAttribute('aria-hidden', 'true')
  stageEl.append(canvas)

  const emptyBox = element('div', 'sw-unified-empty')
  emptyBox.hidden = true
  const emptyMsg = element('p', 'sw-unified-empty-msg', 'No active media player.')
  const emptyActions = element('div', 'sw-folder-row')
  const emptyAddFolderBtn = element('button', 'sw-local-btn', 'Add music folder…')
  emptyAddFolderBtn.type = 'button'
  const emptyRetryBtn = element('button', 'sw-local-btn', 'Retry')
  emptyRetryBtn.type = 'button'
  emptyRetryBtn.hidden = true
  emptyActions.append(emptyAddFolderBtn, emptyRetryBtn)
  emptyBox.append(emptyMsg, emptyActions)

  stageWrap.append(stageEl, emptyBox)

  // Unified bottom dock
  const dock = element('section', 'sw-dock')
  dock.setAttribute('aria-label', 'Playback and shelf controls')

  const noticeEl = element('p', 'sw-local-notice')
  noticeEl.hidden = true

  const identityRow = element('div', 'sw-dock-identity')
  const focusCaption = element('div', 'sw-focus-caption')
  const focusTitleEl = element('span', 'sw-focus-title', '')
  const focusArtistEl = element('span', 'sw-focus-artist', '')
  focusCaption.append(focusTitleEl, focusArtistEl)

  const identityActions = element('div', 'sw-identity-actions')
  const sourceBadge = element('span', 'sw-source-badge', '')
  sourceBadge.hidden = true

  const scratchDeckBtn = element('button', 'sw-scratch-btn', 'Scratch')
  scratchDeckBtn.id = 'sw-scratch-deck'
  scratchDeckBtn.type = 'button'
  scratchDeckBtn.hidden = true
  scratchDeckBtn.setAttribute('aria-pressed', 'false')
  scratchDeckBtn.title = 'Switch this Spotube track to Shelfworn DJ Scratch Deck'

  const albumNavWrap = element('div', 'sw-album-nav')
  albumNavWrap.hidden = true
  const prevCaseBtn = element('button', 'sw-icon-btn sw-nav-btn')
  prevCaseBtn.type = 'button'
  prevCaseBtn.setAttribute('aria-label', 'Previous disc')
  setButtonIcon(prevCaseBtn, 'chevronLeft')
  const caseCounterEl = element('span', 'sw-album-counter', '1 / 1')
  const nextCaseBtn = element('button', 'sw-icon-btn sw-nav-btn')
  nextCaseBtn.type = 'button'
  nextCaseBtn.setAttribute('aria-label', 'Next disc')
  setButtonIcon(nextCaseBtn, 'chevronRight')
  albumNavWrap.append(prevCaseBtn, caseCounterEl, nextCaseBtn)

  const openBtn = element('button', 'sw-hinge-btn', 'Open')
  openBtn.id = 'sw-open'
  openBtn.type = 'button'
  openBtn.setAttribute('aria-pressed', 'false')

  identityActions.append(sourceBadge, scratchDeckBtn, albumNavWrap, openBtn)
  identityRow.append(focusCaption, identityActions)

  const controlsRow = element('div', 'sw-local-controls')
  const transportGroup = element('div', 'sw-transport-group')
  const prevBtn = element('button', 'sw-icon-btn')
  prevBtn.type = 'button'
  prevBtn.setAttribute('aria-label', 'Previous track')
  setButtonIcon(prevBtn, 'prev')

  const playBtn = element('button', 'sw-local-play')
  playBtn.id = 'sw-play'
  playBtn.type = 'button'
  playBtn.setAttribute('aria-label', words.play)
  setButtonIcon(playBtn, 'play')

  const nextBtn = element('button', 'sw-icon-btn')
  nextBtn.type = 'button'
  nextBtn.setAttribute('aria-label', 'Next track')
  setButtonIcon(nextBtn, 'next')
  transportGroup.append(prevBtn, playBtn, nextBtn)

  const volumeGroup = element('div', 'sw-volume-group')
  const muteBtn = element('button', 'sw-icon-btn sw-mute-btn')
  muteBtn.type = 'button'
  muteBtn.setAttribute('aria-label', words.menu_mute)
  setButtonIcon(muteBtn, 'volume')
  const volumeSlider = document.createElement('input')
  volumeSlider.className = 'sw-volume-slider'
  volumeSlider.type = 'range'
  volumeSlider.min = '0'
  volumeSlider.max = '100'
  volumeSlider.step = '1'
  volumeSlider.value = '80'
  volumeSlider.style?.setProperty?.('--vol-pct', '80%')
  volumeSlider.setAttribute('aria-label', words.menu_volume)
  volumeGroup.append(muteBtn, volumeSlider)
  controlsRow.append(transportGroup, volumeGroup)

  const progressWrap = element('div', 'sw-progress')
  progressWrap.hidden = true
  const progressTrack = element('div', 'sw-progress-track')
  const progressFill = element('div', 'sw-progress-fill')
  progressTrack.append(progressFill)
  const timeRow = element('div', 'sw-time-row')
  const elapsedEl = element('span', 'sw-time', '0:00')
  const durationEl = element('span', 'sw-time', '0:00')
  timeRow.append(elapsedEl, durationEl)
  progressWrap.append(progressTrack, timeRow)

  const stageBar = element('div', 'sw-local-bar')
  stageBar.hidden = true
  const viewsWrap = element('div', 'sw-local-views')
  viewsWrap.setAttribute('role', 'group')
  viewsWrap.setAttribute('aria-label', words.views)
  const viewButtons = new Map()
  for (const [idx, view] of VIEWS.entries()) {
    const label = words[/** @type {keyof typeof words} */ (view.id)] ?? view.id
    const button = element('button', 'sw-view-btn', label)
    button.type = 'button'
    button.dataset.view = view.id
    button.title = `${label} (${idx + 1})`
    button.setAttribute('aria-pressed', 'false')
    button.addEventListener('click', () => {
      if (opened) return
      selectView(view.id)
    })
    viewButtons.set(view.id, button)
    viewsWrap.append(button)
  }
  const styleGroup = element('div', 'sw-bar-group')
  const skinBtn = element('button', 'sw-meta-btn', words.skin_translucent)
  skinBtn.type = 'button'
  styleGroup.append(skinBtn)
  stageBar.append(viewsWrap, styleGroup)

  dock.append(noticeEl, identityRow, controlsRow, progressWrap, stageBar)
  rootEl.append(header, stageWrap, dock)
  const disposeHolidayCard = mountHolidayCard(rootEl)

  // --- State -------------------------------------------------------------------------------------
  const localBridge = requestFn ? createLocalBridge(requestFn) : null
  const skinState = createSkin({ read: () => DEFAULT_SKIN, write: () => {} })
  const reducedQuery = globalThis.window?.matchMedia?.('(prefers-reduced-motion: reduce)')
  let reducedMotion = Boolean(reducedQuery?.matches)
  let currentViewId = viewOf('cascade').id
  let activeFilter = /** @type {'all' | 'queue' | 'playlists' | 'local'} */ ('all')

  let smtcState = clearedState('idle', '')
  let smtcReceivedAt = Date.now()
  let smtcLoading = true
  let smtcError = null
  let smtcArtImage = null
  let smtcArtRevision = null

  let spotubeOnline = false
  let spotubeQueueItems = []
  let spotubePlaylists = []
  let spotubeLive = { playing: false, albumId: null, trackId: null, online: false }
  let spotubeRefreshGen = 0
  const spotubePlaylistTracks = new Map()
  let activeSpotubePlaylistId = null

  let nuclearOnline = false
  let nuclearQueueItems = []
  let nuclearPlaylists = []
  let nuclearLive = { playing: false, albumId: null, trackId: null, online: false }

  let localConfig = { mode: 'unconfigured', status: 'unconfigured', folderPath: null, folderLabel: null, albumCount: 0, truncated: false, error: null }
  let localAlbums = []
  /** @type {{ playing: boolean, albumId: string | null, trackId: string | null }} */
  const localNow = { playing: false, albumId: null, trackId: null }
  let localTracksByAlbum = new Map()
  let realLocalPlayer = null
  let localPlayerHandle = null

  let composed = composeUnifiedShelf({})
  let focusedId = null
  let focusedIndex = -1
  let opened = false
  let activeTracks = []
  let activeLayout = listLayout(0, [0])
  let activeLengths = null
  let selectedRow = -1
  let hoverRow = -1
  let noticeText = ''
  let folderBusy = false
  let folderPanelOpen = false
  let soundLevel = 0.8
  let soundMuted = false

  let stage = null
  let scratch = null
  const skinCache = new Map()
  const coverCache = new Map()
  const coverInflight = new Map()
  const skinInflight = new Set()
  let listInk = null
  let listMade = null
  let listKey = ''
  let visualGeneration = 0
  let coverVersion = 0

  const disc = { spin: 0, spin2: 0, whirl: 0 }
  const hinge = { open: 0, leaf: 0 }
  const turn = { yaw: 0, pitch: 0, dyaw: 0, dpitch: 0 }
  const shelfScroll = { pos: 0, goal: 0, vel: 0 }
  let mix = only(currentViewId)
  let mixSpeed = only()
  let viewElapsed = 2
  let lastPlaced = []
  let lastOpenPlaced = null
  let rafId = 0
  let lastFrameMs = 0
  let progressTimer = null
  let nuclearPollTimer = null

  const pointer = { down: false, mode: 'none', id: -1, startX: 0, startY: 0, lastX: 0, lastY: 0, moved: false }
  const nuclearPlaylistTracks = new Map()
  let activeNuclearPlaylistId = null

  const focusedNow = {
    get playing() {
      const c = getFocusedCase()
      if (!c) return false
      if (c.kind === 'local') return Boolean(localNow.playing && localNow.albumId === c.id)
      if (c.kind === 'spotube-queue') {
        if (localNow.playing && localNow.albumId === c.id) return true
        return Boolean(spotubeLive.playing && spotubeLive.albumId === c.id)
      }
      if (c.kind === 'spotube-playlist') {
        if (localNow.playing && localNow.albumId === c.id) return true
        return Boolean(spotubeLive.playing && (activeSpotubePlaylistId === c.playlistId || spotubeLive.albumId === c.id))
      }
      if (c.kind === 'nuclear-queue') return Boolean(nuclearLive.playing && nuclearLive.albumId === c.id)
      if (c.kind === 'nuclear-playlist') return Boolean(nuclearLive.playing && (activeNuclearPlaylistId === c.playlistId || nuclearLive.albumId === c.id))
      if (c.kind === 'smtc') return smtcState.status === 'playing'
      return false
    },
    get albumId() {
      const c = getFocusedCase()
      if (!c) return null
      if (c.kind === 'local') return localNow.albumId
      if (c.kind === 'spotube-queue') return localNow.albumId === c.id ? localNow.albumId : spotubeLive.albumId
      if (c.kind === 'spotube-playlist') return localNow.albumId === c.id ? localNow.albumId : (activeSpotubePlaylistId === c.playlistId ? c.id : spotubeLive.albumId)
      if (c.kind === 'nuclear-queue') return nuclearLive.albumId
      if (c.kind === 'nuclear-playlist') return activeNuclearPlaylistId === c.playlistId ? c.id : nuclearLive.albumId
      if (c.kind === 'smtc') return 'smtc:current'
      return null
    }
  }

  // Strictly local-only view passed to bindLocalScratch so remote (SMTC / Nuclear) discs
  // NEVER advertise cursor: grab and NEVER swallow click-to-pause.
  const localScratchNow = {
    get playing() {
      return canScratchCase(getFocusedCase(), localNow)
    },
    get albumId() {
      return canScratchCase(getFocusedCase(), localNow) ? localNow.albumId : null
    }
  }

  const scratchPlayerProxy = {
    // HONEST SCRATCH BOUNDARY: only local/downloaded tracks playing via local AudioWorklet can scratch!
    grab: () => canScratchCase(getFocusedCase(), localNow) && Boolean(realLocalPlayer?.grab?.()),
    turn: (...args) => realLocalPlayer?.turn?.(...args),
    release: (...args) => realLocalPlayer?.release?.(...args),
    position: () => (canScratchCase(getFocusedCase(), localNow) ? (realLocalPlayer?.position?.() ?? null) : null)
  }

  function getFocusedCase() {
    if (focusedIndex >= 0 && focusedIndex < composed.cases.length) return composed.cases[focusedIndex]
    return null
  }

  function disposeLidList() {
    listInk?.dispose?.()
    listInk = null
    listMade = null
    listKey = ''
  }

  function disposeAllSkins() {
    for (const entry of skinCache.values()) disposeSkinObject(entry.skin)
    skinCache.clear()
    skinInflight.clear()
    disposeLidList()
  }

  function trimSkinCache(keepIds = new Set()) {
    if (skinCache.size <= MAX_SHELF_SKINS) return
    const ordered = [...skinCache.entries()].sort((a, b) => a[1].used - b[1].used)
    for (const [id, entry] of ordered) {
      if (skinCache.size <= MAX_SHELF_SKINS) break
      if (id === focusedId || keepIds.has(id)) continue
      disposeSkinObject(entry.skin)
      skinCache.delete(id)
    }
  }

  function cacheCover(id, img) {
    coverCache.delete(id)
    coverCache.set(id, img)
    while (coverCache.size > MAX_COVER_CACHE) {
      const oldest = coverCache.keys().next().value
      if (oldest === focusedId) break
      coverCache.delete(oldest)
    }
  }

  function loadCoverForCase(item) {
    if (!item) return Promise.resolve(null)
    if (item.kind === 'smtc') return Promise.resolve(smtcArtImage)
    if (!item.hasCover) return Promise.resolve(null)
    if (coverCache.has(item.id)) return Promise.resolve(coverCache.get(item.id))
    const inflight = coverInflight.get(item.id)
    if (inflight) return inflight
    const version = coverVersion
    const p = (async () => {
      try {
        let dataUrl = null
        if (item.kind === 'local' && localBridge) {
          const res = await localBridge.cover(item.id)
          dataUrl = res?.dataUrl ?? null
        } else if ((item.kind === 'spotube-queue' || item.kind === 'spotube-playlist') && item.artworkKey && requestFn) {
          const res = await requestFn('spotube.artwork', { key: item.artworkKey }, { timeoutMs: 5000 })
          dataUrl = typeof res?.dataUrl === 'string' ? res.dataUrl : null
        } else if ((item.kind === 'nuclear-queue' || item.kind === 'nuclear-playlist') && item.artworkKey && requestFn) {
          const res = await requestFn('nuclear.artwork', { key: item.artworkKey }, { timeoutMs: 5000 })
          dataUrl = typeof res?.dataUrl === 'string' ? res.dataUrl : null
        }
        const img = dataUrl ? await decodeCoverImg(dataUrl).catch(() => null) : null
        if (!disposed && version === coverVersion) cacheCover(item.id, img)
        return img
      } catch {
        return null
      } finally {
        if (coverInflight.get(item.id) === p) coverInflight.delete(item.id)
      }
    })()
    coverInflight.set(item.id, p)
    return p
  }

  function buildSkinForCase(item, img) {
    if (!stage || !item) return null
    const skinName = skinState.get()
    const artTag = item.kind === 'smtc' ? (smtcArtRevision ?? 'none') : (img ? 'img' : 'blank')
    const key = `${item.id}:${skinName}:${coverVersion}:${artTag}`
    const existing = skinCache.get(item.id)
    if (existing && existing.key === key) {
      existing.used = performance.now()
      return existing.skin
    }
    const pixels = renderLocalTextures(item, img, { size: 1024, spineWidth: 128, skin: skinName })
    const built = {
      print: createSkinTexture(pixels.print, stage.anisotropy),
      label: createSkinTexture(pixels.label, stage.anisotropy),
      native: pixels.native ?? 1024,
      ...(pixels.print2 ? { print2: createSkinTexture(pixels.print2, stage.anisotropy) } : {}),
      ...(pixels.front ? { front: createSkinTexture(pixels.front, stage.anisotropy) } : {})
    }
    if (existing) disposeSkinObject(existing.skin)
    skinCache.set(item.id, { skin: built, key, used: performance.now() })
    trimSkinCache()
    return built
  }

  function requestNeighborSkin(item) {
    if (!stage || !item || disposed || skinInflight.has(item.id)) return
    const skinName = skinState.get()
    const existing = skinCache.get(item.id)
    if (existing && existing.key.startsWith(`${item.id}:${skinName}:`)) return
    skinInflight.add(item.id)
    const gen = visualGeneration
    void loadCoverForCase(item).then((img) => {
      if (disposed || gen !== visualGeneration) return
      buildSkinForCase(item, img)
      requestRender()
    }).finally(() => {
      skinInflight.delete(item.id)
    })
  }

  async function ensureTracksForFocused() {
    const item = getFocusedCase()
    if (!item) {
      activeTracks = []
      activeLayout = listLayout(0, [0])
      activeLengths = null
      selectedRow = -1
      return
    }
    if (item.kind === 'smtc') {
      activeTracks = [{ id: 'smtc:0', title: item.title, seconds: smtcState.durationMs ? smtcState.durationMs / 1000 : 0 }]
    } else if (item.kind === 'spotube-queue') {
      activeTracks = [{
        id: item.streamTrackId,
        trackId: item.trackId,
        title: item.album ? `${item.title} (${item.album})` : item.title,
        seconds: item.durationMs ? item.durationMs / 1000 : 0,
        codec: 'OPUS',
        disc: 1,
        number: 1,
        trouble: null
      }]
    } else if (item.kind === 'spotube-playlist' && requestFn && item.playlistId) {
      if (spotubePlaylistTracks.has(item.playlistId)) {
        activeTracks = spotubePlaylistTracks.get(item.playlistId)
      } else {
        const res = await requestFn('spotube.playlistTracks', { playlistId: item.playlistId }, { timeoutMs: 4000 }).catch(() => null)
        const raw = Array.isArray(res?.tracks) ? res.tracks : []
        const mapped = raw
          .filter((tr) => typeof tr?.trackId === 'string' && tr.trackId)
          .map((tr, i) => ({
            id: `sp:${tr.trackId}`,
            trackId: tr.trackId,
            title: tr?.artist ? `${tr.title ?? 'Untitled'} — ${tr.artist}` : (tr?.title ?? `Track ${i + 1}`),
            seconds: typeof tr?.durationMs === 'number' && tr.durationMs > 0 ? tr.durationMs / 1000 : 0,
            codec: 'OPUS',
            disc: 1,
            number: i + 1,
            trouble: null
          }))
        if (mapped.length > 0) spotubePlaylistTracks.set(item.playlistId, mapped)
        activeTracks = mapped
      }
    } else if (item.kind === 'nuclear-queue') {
      activeTracks = [{ id: `nqt:${item.id}`, title: item.album ? `${item.title} (${item.album})` : item.title, queueIndex: item.queueIndex }]
    } else if (item.kind === 'nuclear-playlist' && requestFn && item.playlistId) {
      if (nuclearPlaylistTracks.has(item.playlistId)) {
        activeTracks = nuclearPlaylistTracks.get(item.playlistId)
      } else {
        const res = await requestFn('nuclear.playlistTracks', { playlistId: item.playlistId }, { timeoutMs: 4000 }).catch(() => null)
        const raw = Array.isArray(res?.tracks) ? res.tracks : []
        const mapped = raw.map((tr, i) => ({
          id: typeof tr?.id === 'string' && tr.id ? tr.id : `npt:${item.playlistId}:${i}`,
          title: tr?.artist ? `${tr.title ?? 'Untitled'} — ${tr.artist}` : (tr?.title ?? `Track ${i + 1}`),
          seconds: typeof tr?.durationMs === 'number' && tr.durationMs > 0 ? tr.durationMs / 1000 : 0,
          trouble: null
        }))
        if (mapped.length > 0) nuclearPlaylistTracks.set(item.playlistId, mapped)
        activeTracks = mapped
      }
    } else if (item.kind === 'local' && localBridge) {
      if (localTracksByAlbum.has(item.id)) {
        activeTracks = localTracksByAlbum.get(item.id)
      } else {
        const list = await localBridge.tracks(item.id).catch(() => [])
        localTracksByAlbum.set(item.id, list)
        activeTracks = list
      }
    } else {
      activeTracks = []
    }
    activeLayout = listLayout(activeTracks.length, [activeTracks.length])
    activeLengths = null
    selectedRow = activeTracks.length ? 0 : -1
  }

  async function ensureLidList(imageOverride) {
    const item = getFocusedCase()
    if (!stage || !item || !opened || activeTracks.length === 0) return
    const img = imageOverride !== undefined ? imageOverride : (item.kind === 'smtc' ? smtcArtImage : (coverCache.get(item.id) ?? null))
    const nextKey = `${item.id}:${activeTracks.length}:${coverVersion}:${img ? 'img' : 'blank'}`
    if (listMade && listInk && listKey === nextKey) return
    try {
      const titles = activeTracks.map((t) => t.title)
      const quiet = activeTracks.flatMap((t, i) => (t.trouble ? [i] : []))
      const made = renderLocalList(item, titles, img, 1408, quiet, [titles.length])
      const ink = createMaskTexture(listMaskPixels(made), stage.anisotropy)
      activeLengths = made.lengths
      listInk?.dispose?.()
      listMade = made
      listInk = ink
      listKey = nextKey
    } catch {
      // non-fatal lid paint error
    }
    requestRender()
  }

  async function syncFocusedVisuals() {
    const item = getFocusedCase()
    if (!stage || !item) return
    const gen = ++visualGeneration
    const img = await loadCoverForCase(item)
    if (disposed || gen !== visualGeneration || getFocusedCase()?.id !== item.id) return
    buildSkinForCase(item, img)
    await ensureTracksForFocused()
    if (disposed || gen !== visualGeneration || getFocusedCase()?.id !== item.id) return
    if (opened) await ensureLidList(img)
    renderUI()
    requestRender()
  }

  async function getSpotubeTracksForAlbumId(albumId) {
    const qMatch = composed.cases.find((c) => c.id === albumId && c.kind === 'spotube-queue')
    if (qMatch) {
      return [{
        id: qMatch.streamTrackId,
        title: qMatch.title,
        seconds: qMatch.durationMs ? qMatch.durationMs / 1000 : 0,
        codec: 'OPUS',
        disc: 1,
        number: 1,
        trouble: null
      }]
    }
    const plMatch = composed.cases.find((c) => c.id === albumId && c.kind === 'spotube-playlist')
    if (plMatch && requestFn) {
      if (spotubePlaylistTracks.has(plMatch.playlistId)) return spotubePlaylistTracks.get(plMatch.playlistId)
      const res = await requestFn('spotube.playlistTracks', { playlistId: plMatch.playlistId }, { timeoutMs: 4000 }).catch(() => null)
      const raw = Array.isArray(res?.tracks) ? res.tracks : []
      const mapped = raw
        .filter((tr) => typeof tr?.trackId === 'string' && tr.trackId)
        .map((tr, i) => ({
          id: `sp:${tr.trackId}`,
          trackId: tr.trackId,
          title: tr?.artist ? `${tr.title ?? 'Untitled'} — ${tr.artist}` : (tr?.title ?? `Track ${i + 1}`),
          seconds: typeof tr?.durationMs === 'number' && tr.durationMs > 0 ? tr.durationMs / 1000 : 0,
          codec: 'OPUS',
          disc: 1,
          number: i + 1,
          trouble: null
        }))
      if (mapped.length > 0) spotubePlaylistTracks.set(plMatch.playlistId, mapped)
      return mapped
    }
    return []
  }

  async function readSpotubeAudioRange(trackId, offset, length, { signal } = {}) {
    if (!requestFn) throw Object.assign(new Error('bridge_missing'), { code: 'unavailable' })
    if (!Number.isSafeInteger(offset) || offset < 0) throw Object.assign(new Error('range_out_of_bounds'), { code: 'invalid_params' })
    if (!Number.isSafeInteger(length) || length < 1 || length > MAX_TRANSFER_BYTES) {
      throw Object.assign(new Error('range_too_large'), { code: 'invalid_params' })
    }
    const result = await requestFn('spotube.audio', { trackId, offset, length }, { signal, timeoutMs: 15_000 })
    if (!result || result.trackId !== trackId || result.offset !== offset ||
        !Number.isSafeInteger(result.length) || result.length < 1 || result.length > length ||
        !Number.isSafeInteger(result.total) || result.total < 1 || offset + result.length > result.total ||
        typeof result.base64 !== 'string' ||
        (result.type !== undefined && !isAudioMime(result.type))) {
      throw Object.assign(new Error('bad_audio'), { code: 'unavailable' })
    }
    const bytes = decodeBase64(result.base64, result.length)
    return { bytes, total: result.total, offset, length: result.length, requestedLength: length, type: result.type ?? 'audio/webm' }
  }

  function createUnifiedAudioBridge() {
    if (!localBridge) return null
    return {
      ...localBridge,
      spotubeTracks: getSpotubeTracksForAlbumId,
      spotubeAudio: readSpotubeAudioRange,
      async localFetch(url, init = {}) {
        const target = String(url)
        const m = /^\/api\/tracks\/([^/?#]+)$/u.exec(target)
        if (m) {
          let decoded = ''
          try { decoded = decodeURIComponent(m[1]) } catch { decoded = '' }
          if (decoded.startsWith('sq:') || decoded.startsWith('spl:')) {
            const list = await getSpotubeTracksForAlbumId(decoded)
            return responseLike({ status: 200, headers: { 'content-type': 'application/json' }, json: list })
          }
        }
        return localBridge.localFetch(url, init)
      }
    }
  }

  function ensureLocalAudio() {
    if (realLocalPlayer || !localBridge) return
    const unifiedBridge = createUnifiedAudioBridge()
    if (!unifiedBridge) return
    try {
      const made = createLocalPlayer({
        bridge: unifiedBridge,
        workerUrl: new URL('./feeder-worker.js', import.meta.url).href,
        reelUrl: new URL('./reel-worklet.js', import.meta.url).href,
        listener: {
          changed(nowPlaying) {
            Object.assign(localNow, nowPlaying)
            recompose({ preserveFocus: true })
            renderUI()
            requestRender()
          },
          trouble(what, about, codec) {
            noticeText = mapMediaTrouble(what, about, codec)
            renderUI()
          },
          heard() {}
        }
      })
      realLocalPlayer = made.player
      localPlayerHandle = made
      realLocalPlayer.volume(soundMuted ? 0 : soundLevel)
    } catch (error) {
      noticeText = `Audio player unavailable: ${error?.message ?? error}`
      renderUI()
    }
  }

  async function teardownLocalAudio() {
    const prevPlayer = realLocalPlayer
    const prevHandle = localPlayerHandle
    realLocalPlayer = null
    localPlayerHandle = null
    localNow.playing = false
    localNow.albumId = null
    localNow.trackId = null
    try { await prevPlayer?.stop?.() } catch { /* ignore */ }
    try { await prevHandle?.dispose?.() } catch { /* ignore */ }
  }

  function activeLocalTrackInfo() {
    if (!localNow.albumId) return null
    const spotubeCase = composed.cases.find((c) => c.id === localNow.albumId && (c.kind === 'spotube-queue' || c.kind === 'spotube-playlist'))
    if (spotubeCase) {
      return {
        playing: localNow.playing,
        albumId: localNow.albumId,
        title: spotubeCase.title,
        artist: spotubeCase.artist
      }
    }
    const list = localTracksByAlbum.get(localNow.albumId) ?? []
    const tr = list.find((t) => t.id === localNow.trackId)
    const album = localAlbums.find((a) => a.id === localNow.albumId)
    return {
      playing: localNow.playing,
      albumId: localNow.albumId,
      title: tr?.title ?? album?.title ?? '',
      artist: album?.artist ?? ''
    }
  }

  function recompose({ preserveFocus = true } = {}) {
    const prevId = focusedId
    composed = composeUnifiedShelf({
      smtc: smtcState,
      spotubeOnline,
      spotubeQueue: spotubeQueueItems,
      spotubePlaylists,
      nuclearOnline,
      nuclearQueue: nuclearQueueItems,
      nuclearPlaylists,
      localConfig,
      localAlbums,
      localActiveTrack: activeLocalTrackInfo(),
      activeFilter
    })
    activeFilter = composed.effectiveFilter

    let nextIdx = -1
    if (preserveFocus && prevId) {
      nextIdx = composed.cases.findIndex((c) => c.id === prevId)
    }
    if (nextIdx < 0 && composed.defaultFocusId) {
      nextIdx = composed.cases.findIndex((c) => c.id === composed.defaultFocusId)
    }
    if (nextIdx < 0 && composed.cases.length > 0) nextIdx = 0

    const nextItem = nextIdx >= 0 ? composed.cases[nextIdx] : null
    const changedFocus = nextItem?.id !== prevId
    focusedIndex = nextIdx
    focusedId = nextItem?.id ?? null

    if (changedFocus) {
      opened = false
      hoverRow = -1
      disposeLidList()
      if (focusedIndex >= 0) {
        shelfScroll.goal = focusedIndex
        shelfScroll.pos = focusedIndex
        shelfScroll.vel = 0
      }
      if (nextItem) void syncFocusedVisuals()
    } else if (nextItem) {
      if (focusedIndex >= 0) shelfScroll.goal = focusedIndex
      if (stage && !skinCache.has(nextItem.id)) void syncFocusedVisuals()
    }

    renderUI()
    requestRender()
  }

  function focusCaseAt(index, { open = false } = {}) {
    if (composed.cases.length === 0) return
    const clamped = albumAt(index, composed.cases.length)
    const nextItem = composed.cases[clamped]
    if (!nextItem) return
    const changed = nextItem.id !== focusedId
    focusedIndex = clamped
    focusedId = nextItem.id
    shelfScroll.goal = clamped
    if (reducedMotion || Math.abs(shelfScroll.pos - clamped) > Math.max(4, composed.cases.length / 2)) {
      shelfScroll.pos = clamped
      shelfScroll.vel = 0
    }
    if (changed) {
      opened = Boolean(open)
      hoverRow = -1
      disposeLidList()
      void syncFocusedVisuals()
    } else if (open && !opened) {
      opened = true
      void ensureLidList()
    }
    renderUI()
    requestRender()
  }

  async function playFocused(trackIndex = null) {
    const item = getFocusedCase()
    if (!item) return
    noticeText = ''
    if (item.kind === 'local') {
      ensureLocalAudio()
      await ensureTracksForFocused()
      const idx = trackIndex !== null ? trackIndex : Math.max(0, selectedRow)
      const track = activeTracks[idx]
      if (!track) return
      if (track.trouble) {
        noticeText = `${track.title} cannot sound (${track.trouble}).`
        renderUI()
        return
      }
      selectedRow = idx
      await realLocalPlayer?.play(item.id, track.id)
      renderUI()
      return
    }
    if (item.kind === 'spotube-queue' || item.kind === 'spotube-playlist') {
      // Default Spotube tracks to native Spotube playback so sidebar and Spotube behave
      // identically and music continues seamlessly when switching Orca tabs.
      if (realLocalPlayer) await teardownLocalAudio()
      if (!requestFn) return
      if (item.kind === 'spotube-queue') {
        activeSpotubePlaylistId = null
        spotubeRefreshGen++
        await requestFn('spotube.control', { action: 'playIndex', index: item.queueIndex }).catch(() => {
          noticeText = 'Could not reach Spotube Connect API.'
        })
        spotubeLive = { online: true, playing: true, albumId: item.id, trackId: item.streamTrackId }
        void refreshSpotube()
      } else {
        activeSpotubePlaylistId = item.playlistId
        spotubeRefreshGen++
        await ensureTracksForFocused()
        const idx = trackIndex !== null ? trackIndex : Math.max(0, selectedRow)
        const chosen = activeTracks[idx]
        const queuedMatch = chosen?.trackId
          ? spotubeQueueItems.find((q) => q.trackId === chosen.trackId)
          : null
        if (queuedMatch) {
          await requestFn('spotube.control', { action: 'playIndex', index: queuedMatch.index }).catch(() => {
            noticeText = 'Could not reach Spotube Connect API.'
          })
        } else {
          await requestFn('spotube.control', { action: 'playPlaylist', playlistId: item.playlistId }).catch(() => {
            noticeText = 'Could not reach Spotube Connect API.'
          })
        }
        spotubeLive = { online: true, playing: true, albumId: item.id, trackId: chosen?.id ?? null }
        void refreshSpotube()
      }
      renderUI()
      return
    }
    // Pure remote playback: tear down local AudioWorklet cleanly first.
    if (realLocalPlayer) await teardownLocalAudio()

    if (item.kind === 'nuclear-queue' && requestFn) {
      activeNuclearPlaylistId = null
      await requestFn('nuclear.playQueueIndex', { index: item.queueIndex }).catch(() => {
        noticeText = 'Could not reach Nuclear playback API.'
      })
      void refreshNuclear()
    } else if (item.kind === 'nuclear-playlist' && requestFn) {
      const startIndex = trackIndex !== null ? trackIndex : 0
      activeNuclearPlaylistId = item.playlistId
      await requestFn('nuclear.playPlaylist', { playlistId: item.playlistId, startIndex }).catch(() => {
        noticeText = 'Could not reach Nuclear playback API.'
      })
      void refreshNuclear()
    } else if (item.kind === 'smtc' && smtcState.controls?.selection) {
      const action = smtcState.status === 'playing' ? 'pause' : 'play'
      await transport.control(smtcState.controls.selection, action, null)
    }
    renderUI()
  }

  async function toggleSpotubeScratchDeck(trackIndex = null) {
    const item = getFocusedCase()
    if (!item || (item.kind !== 'spotube-queue' && item.kind !== 'spotube-playlist')) return
    noticeText = ''
    // If Scratch Deck is already active on this Spotube disc, tear it down cleanly.
    if (realLocalPlayer && localNow.albumId === item.id) {
      await teardownLocalAudio()
      renderUI()
      requestRender()
      return
    }
    // Explicit user opt-in: pause Spotube cleanly first (zero double audio), then stream via AudioWorklet.
    spotubeRefreshGen++
    if (requestFn) {
      await requestFn('spotube.control', { action: 'pause' }).catch(() => {})
    }
    spotubeLive = { ...spotubeLive, playing: false }
    activeSpotubePlaylistId = item.kind === 'spotube-playlist' ? item.playlistId : null
    await ensureTracksForFocused()
    const idx = trackIndex !== null ? trackIndex : Math.max(0, selectedRow)
    const track = activeTracks[idx]
    if (!track) {
      noticeText = 'No streamable track available for Scratch Deck.'
      renderUI()
      return
    }
    opened = true
    ensureLocalAudio()
    selectedRow = idx
    await realLocalPlayer?.play(item.id, track.id)
    renderUI()
    requestRender()
  }

  async function togglePlayPause() {
    const item = getFocusedCase()
    if (!item) return
    if (item.kind === 'local') {
      if (localNow.playing && localNow.albumId === item.id) {
        await realLocalPlayer?.pause()
      } else if (localNow.albumId === item.id && localNow.trackId) {
        await realLocalPlayer?.resume()
      } else {
        await playFocused(selectedRow >= 0 ? selectedRow : 0)
      }
      return
    }
    if (item.kind === 'spotube-queue' || item.kind === 'spotube-playlist') {
      // Explicit Scratch Deck active on this disc: control the in-panel AudioWorklet.
      if (localNow.playing && localNow.albumId === item.id) {
        await realLocalPlayer?.pause()
        return
      }
      if (localNow.albumId === item.id && localNow.trackId) {
        if (requestFn) await requestFn('spotube.control', { action: 'pause' }).catch(() => {})
        await realLocalPlayer?.resume()
        return
      }
      // Default native Spotube playback: pause or resume Spotube directly without hijacking audio.
      const isCurrentSpotube = item.kind === 'spotube-queue'
        ? spotubeLive.albumId === item.id
        : activeSpotubePlaylistId === item.playlistId
      if (focusedNow.playing && requestFn) {
        spotubeRefreshGen++
        await requestFn('spotube.control', { action: 'pause' }).catch(() => {})
        spotubeLive = { ...spotubeLive, playing: false }
        renderUI()
        void refreshSpotube()
        return
      }
      if (spotubeOnline && isCurrentSpotube && requestFn) {
        spotubeRefreshGen++
        await requestFn('spotube.control', { action: 'play' }).catch(() => {})
        spotubeLive = { ...spotubeLive, playing: true }
        renderUI()
        void refreshSpotube()
        return
      }
      await playFocused(selectedRow >= 0 ? selectedRow : 0)
      return
    }
    if ((item.kind === 'nuclear-queue' || item.kind === 'nuclear-playlist') && requestFn) {
      const isCurrentNuclear = item.kind === 'nuclear-queue'
        ? nuclearLive.albumId === item.id
        : activeNuclearPlaylistId === item.playlistId
      if (focusedNow.playing) {
        await requestFn('nuclear.control', { action: 'pause' }).catch(() => {
          noticeText = 'Could not reach Nuclear playback API.'
        })
        nuclearLive = { ...nuclearLive, playing: false }
        renderUI()
        void refreshNuclear()
      } else if (nuclearOnline && isCurrentNuclear) {
        await requestFn('nuclear.control', { action: 'play' }).catch(() => {
          noticeText = 'Could not reach Nuclear playback API.'
        })
        nuclearLive = { ...nuclearLive, playing: true }
        renderUI()
        void refreshNuclear()
      } else {
        await playFocused(selectedRow >= 0 ? selectedRow : 0)
      }
      return
    }
    if (item.kind === 'smtc' && smtcState.controls?.selection) {
      const action = smtcState.status === 'playing' ? 'pause' : 'play'
      await transport.control(smtcState.controls.selection, action, null)
    }
  }

  async function skipTrack(delta) {
    const item = getFocusedCase()
    if (!item) return
    if (item.kind === 'local' && realLocalPlayer) {
      await realLocalPlayer.skip(delta)
    } else if (item.kind === 'spotube-queue' || item.kind === 'spotube-playlist') {
      if (localNow.albumId === item.id && item.kind === 'spotube-playlist' && realLocalPlayer) {
        await realLocalPlayer.skip(delta)
      } else if (localNow.albumId === item.id && item.kind === 'spotube-queue' && composed.cases.length > 1) {
        focusCaseAt(focusedIndex + (delta < 0 ? -1 : 1), { open: opened })
        await playFocused(0)
      } else if (requestFn) {
        await requestFn('spotube.control', { action: delta < 0 ? 'previous' : 'next' }).catch(() => {})
        void refreshSpotube()
      }
    } else if ((item.kind === 'nuclear-queue' || item.kind === 'nuclear-playlist') && requestFn) {
      await requestFn('nuclear.control', { action: delta < 0 ? 'previous' : 'next' }).catch(() => {
        noticeText = 'Could not reach Nuclear playback API.'
      })
      void refreshNuclear()
    } else if (item.kind === 'smtc' && smtcState.controls?.selection) {
      await transport.control(smtcState.controls.selection, delta < 0 ? 'previous' : 'next', null)
    }
  }

  function applyVolume(nextLevel) {
    soundLevel = Math.max(0, Math.min(1, Math.round(nextLevel * 100) / 100))
    if (soundLevel > 0 && soundMuted) soundMuted = false
    const effective = soundMuted ? 0 : soundLevel
    const pct = Math.round(effective * 100)
    volumeSlider.value = String(pct)
    volumeSlider.style?.setProperty?.('--vol-pct', `${pct}%`)
    setButtonIcon(muteBtn, soundMuted || effective === 0 ? 'muted' : 'volume')
    const item = getFocusedCase()
    if (item?.kind === 'local' || ((item?.kind === 'spotube-queue' || item?.kind === 'spotube-playlist') && localNow.albumId === item.id)) {
      realLocalPlayer?.volume?.(effective)
    } else if ((item?.kind === 'spotube-queue' || item?.kind === 'spotube-playlist') && spotubeOnline && requestFn) {
      void requestFn('spotube.control', { action: 'volume', value: effective }).catch(() => {})
    } else if ((item?.kind === 'nuclear-queue' || item?.kind === 'nuclear-playlist') && nuclearOnline && requestFn) {
      void requestFn('nuclear.control', { action: 'volume', value: effective }).catch(() => {})
    }
  }

  function selectView(viewId) {
    const resolved = viewOf(viewId).id
    if (resolved === currentViewId) return
    currentViewId = resolved
    viewElapsed = 0
    if (reducedMotion) {
      mix = only(currentViewId)
      mixSpeed = only()
    }
    renderUI()
    requestRender()
  }

  function setFilter(nextFilter) {
    if (activeFilter === nextFilter) return
    activeFilter = nextFilter
    recompose({ preserveFocus: false })
  }

  async function refreshLocal() {
    if (!localBridge) return
    try {
      const cfg = await localBridge.config()
      localConfig = cfg
      if (cfg.mode === 'folder') {
        const lib = await localBridge.library()
        localAlbums = lib.albums
        if (cfg.status !== 'ready' && cfg.error) {
          noticeText = mapFolderError({ message: cfg.error })
        }
      } else {
        // Strictly ignore bundled synthetic sample albums on the unified shelf!
        localAlbums = []
        localTracksByAlbum.clear()
      }
    } catch {
      localAlbums = []
    }
    recompose({ preserveFocus: true })
  }

  async function refreshSpotube() {
    if (!requestFn || disposed) return
    const gen = ++spotubeRefreshGen
    try {
      const status = await requestFn('spotube.status', {}, { timeoutMs: 2500 })
      if (disposed || gen !== spotubeRefreshGen) return
      spotubeOnline = Boolean(status?.online)
      if (!spotubeOnline) {
        spotubeQueueItems = []
        spotubePlaylists = []
        spotubePlaylistTracks.clear()
        activeSpotubePlaylistId = null
        spotubeLive = { playing: false, albumId: null, trackId: null, online: false }
        if (localNow.albumId && (localNow.albumId.startsWith('sq:') || localNow.albumId.startsWith('spl:'))) {
          await teardownLocalAudio()
        }
      } else {
        const [qRes, plRes] = await Promise.all([
          requestFn('spotube.queue', {}, { timeoutMs: 3500 }).catch(() => null),
          requestFn('spotube.playlists', {}, { timeoutMs: 3500 }).catch(() => null)
        ])
        if (disposed || gen !== spotubeRefreshGen) return
        spotubeQueueItems = Array.isArray(qRes?.items) ? qRes.items : []
        spotubePlaylists = Array.isArray(plRes?.playlists) ? plRes.playlists : []
        const cur = spotubeQueueItems.find((i) => i.isCurrent)
        spotubeLive = {
          online: true,
          playing: status?.playback?.status === 'playing',
          albumId: cur ? `sq:${cur.id}` : spotubeLive.albumId,
          trackId: cur ? `sp:${cur.trackId}` : spotubeLive.trackId
        }
      }
    } catch {
      if (gen !== spotubeRefreshGen) return
      spotubeOnline = false
      spotubeQueueItems = []
      spotubePlaylists = []
    }
    if (disposed || gen !== spotubeRefreshGen) return
    recompose({ preserveFocus: true })
  }

  async function refreshNuclear() {
    if (!requestFn || disposed) return
    try {
      const status = await requestFn('nuclear.status', {}, { timeoutMs: 2500 })
      if (disposed) return
      nuclearOnline = Boolean(status?.online)
      if (!nuclearOnline) {
        nuclearQueueItems = []
        nuclearPlaylists = []
        nuclearPlaylistTracks.clear()
        activeNuclearPlaylistId = null
        nuclearLive = { playing: false, albumId: null, trackId: null, online: false }
      } else {
        const [qRes, plRes] = await Promise.all([
          requestFn('nuclear.queue', {}, { timeoutMs: 3500 }).catch(() => null),
          requestFn('nuclear.playlists', {}, { timeoutMs: 3500 }).catch(() => null)
        ])
        if (disposed) return
        nuclearQueueItems = Array.isArray(qRes?.items) ? qRes.items : []
        nuclearPlaylists = Array.isArray(plRes?.playlists) ? plRes.playlists : []
        const cur = nuclearQueueItems.find((i) => i.isCurrent)
        nuclearLive = {
          online: true,
          playing: status?.playback?.status === 'playing',
          albumId: cur ? `nq:${cur.id}` : nuclearLive.albumId,
          trackId: cur ? `nqt:${cur.id}` : nuclearLive.trackId
        }
      }
    } catch {
      nuclearOnline = false
      nuclearQueueItems = []
      nuclearPlaylists = []
    }
    recompose({ preserveFocus: true })
  }

  async function handleSetFolder(rawPath) {
    if (folderBusy || !localBridge) return
    const trimmed = String(rawPath ?? '').trim()
    if (!trimmed) {
      noticeText = 'Enter a local music or Spotube downloads folder path.'
      renderUI()
      return
    }
    folderBusy = true
    noticeText = ''
    renderUI()
    try {
      await localBridge.setFolder(trimmed)
      await teardownLocalAudio()
      coverVersion++
      coverCache.clear()
      localTracksByAlbum.clear()
      disposeAllSkins()
      await refreshLocal()
      folderPanelOpen = false
    } catch (error) {
      noticeText = mapFolderError(error)
    } finally {
      folderBusy = false
      if (!disposed) renderUI()
    }
  }

  async function handlePickFolder() {
    if (folderBusy || !localBridge) return
    folderBusy = true
    noticeText = ''
    renderUI()
    try {
      const res = await localBridge.pickFolder()
      if (!res.cancelled) {
        await teardownLocalAudio()
        coverVersion++
        coverCache.clear()
        localTracksByAlbum.clear()
        disposeAllSkins()
        await refreshLocal()
        folderPanelOpen = false
      }
    } catch (error) {
      noticeText = mapFolderError(error)
    } finally {
      folderBusy = false
      if (!disposed) renderUI()
    }
  }

  async function handleClearFolder() {
    if (folderBusy || !localBridge) return
    folderBusy = true
    noticeText = ''
    renderUI()
    try {
      await teardownLocalAudio()
      await localBridge.resetFolder()
      localConfig = { mode: 'unconfigured', status: 'unconfigured', folderPath: null, folderLabel: null, albumCount: 0, truncated: false, error: null }
      localAlbums = []
      localTracksByAlbum.clear()
      coverVersion++
      coverCache.clear()
      disposeAllSkins()
      folderPanelOpen = false
      recompose({ preserveFocus: true })
    } catch (error) {
      noticeText = mapFolderError(error)
    } finally {
      folderBusy = false
      if (!disposed) renderUI()
    }
  }

  function updateProgressBar() {
    const item = getFocusedCase()
    if (!item) {
      progressWrap.hidden = true
      return
    }
    if (item.kind === 'smtc') {
      const proj = projectPosition(smtcState, smtcReceivedAt, Date.now())
      if (!proj) {
        progressWrap.hidden = true
        return
      }
      progressWrap.hidden = false
      progressFill.style.width = `${(proj.fraction * 100).toFixed(2)}%`
      elapsedEl.textContent = formatTimeMs(proj.positionMs)
      durationEl.textContent = formatTimeMs(proj.durationMs)
      return
    }
    if ((item.kind === 'local' || item.kind === 'spotube-queue' || item.kind === 'spotube-playlist') && localNow.albumId === item.id) {
      const pos = realLocalPlayer?.position?.()
      if (pos && pos.of > 0) {
        progressWrap.hidden = false
        progressFill.style.width = `${Math.min(100, Math.max(0, (pos.at / pos.of) * 100)).toFixed(2)}%`
        elapsedEl.textContent = formatTimeMs(pos.at * 1000)
        durationEl.textContent = formatTimeMs(pos.of * 1000)
        return
      }
    }
    progressWrap.hidden = true
  }

  function renderUI() {
    const item = getFocusedCase()
    const isPlaying = focusedNow.playing
    rootEl.dataset.filter = activeFilter
    rootEl.dataset.singleDisc = composed.isSingleDiscClean ? 'true' : 'false'
    rootEl.dataset.caseCount = String(composed.cases.length)
    rootEl.dataset.open = opened ? 'true' : 'false'
    rootEl.dataset.scratchable = canScratchCase(item, localNow) ? 'true' : 'false'

    // Status indicator
    if (smtcLoading && !item) {
      statusDot.dataset.state = 'loading'
      statusLabel.textContent = 'Connecting'
    } else if (isPlaying) {
      statusDot.dataset.state = 'playing'
      statusLabel.textContent = item?.kind === 'local'
        ? 'Playing · Local'
        : (item?.kind === 'spotube-queue' || item?.kind === 'spotube-playlist')
          ? 'Playing · Spotube'
          : (item?.kind === 'smtc' ? 'Playing' : 'Playing · Nuclear')
    } else if (item) {
      statusDot.dataset.state = 'paused'
      statusLabel.textContent = composed.isSingleDiscClean ? 'Paused' : 'Shelfworn'
    } else {
      statusDot.dataset.state = 'idle'
      statusLabel.textContent = 'Shelfworn'
    }

    // SMTC source selector: shown only when multiple SMTC players exist
    if (smtcState.sources.length > 1) {
      sourceSelect.hidden = false
      sourceSelect.textContent = ''
      const autoOpt = document.createElement('option')
      autoOpt.value = ''
      autoOpt.textContent = 'Auto'
      sourceSelect.append(autoOpt)
      for (const s of smtcState.sources) {
        const opt = document.createElement('option')
        opt.value = s.id
        opt.textContent = s.label
        sourceSelect.append(opt)
      }
      sourceSelect.value = smtcState.manual && smtcState.sourceId ? smtcState.sourceId : ''
    } else {
      sourceSelect.hidden = true
    }

    // Folder button & collapsible bar
    const hasUserFolder = localConfig.mode === 'folder'
    folderToggleBtn.textContent = hasUserFolder && localConfig.folderLabel ? `Folder · ${localConfig.folderLabel}` : 'Folder'
    folderToggleBtn.setAttribute('aria-expanded', String(folderPanelOpen))
    folderForm.hidden = !folderPanelOpen
    folderMeta.textContent = folderBusy
      ? 'Scanning folder…'
      : hasUserFolder
        ? `Read-only folder: ${localConfig.folderLabel ?? localConfig.folderPath} (${localAlbums.length} ${localAlbums.length === 1 ? 'album' : 'albums'})`
        : 'Add a read-only local music or Spotube downloads folder'
    if (hasUserFolder && localConfig.folderPath && !folderInput.value) {
      folderInput.value = localConfig.folderPath
    }
    browseFolderBtn.disabled = folderBusy
    applyFolderBtn.disabled = folderBusy
    clearFolderBtn.disabled = folderBusy || !hasUserFolder

    // Optional filter chips — hidden completely in clean single-disc Now Playing!
    filterBar.hidden = !composed.showFilters
    filterBar.textContent = ''
    if (composed.showFilters) {
      for (const f of composed.filters) {
        const chip = element('button', 'sw-filter-chip', f.count > 0 ? `${f.label} · ${f.count}` : f.label)
        chip.type = 'button'
        chip.setAttribute('role', 'tab')
        chip.dataset.filter = f.id
        chip.setAttribute('aria-selected', String(f.id === activeFilter))
        chip.addEventListener('click', () => setFilter(f.id))
        filterBar.append(chip)
      }
    }

    // Stage vs empty state (zero fake/sample discs!)
    const hasCases = composed.cases.length > 0
    stageEl.hidden = !hasCases
    emptyBox.hidden = hasCases
    dock.hidden = !hasCases
    if (!hasCases) {
      emptyMsg.textContent = smtcError
        ? smtcError
        : 'No active media player. Play audio in Spotube or another player, or add a local music folder.'
      emptyRetryBtn.hidden = !smtcError
    }

    // Dock metadata & honest source badge
    if (item) {
      focusTitleEl.textContent = item.title
      focusArtistEl.textContent = [item.artist, item.album && item.album !== item.title ? item.album : ''].filter(Boolean).join(' · ')
      if (item.kind === 'local') {
        sourceBadge.textContent = canScratchCase(item, localNow) ? 'Local · Scratch' : 'Local'
        sourceBadge.hidden = false
      } else if (item.kind === 'spotube-queue' || item.kind === 'spotube-playlist') {
        sourceBadge.textContent = canScratchCase(item, localNow) ? 'Spotube · Scratch' : 'Spotube'
        sourceBadge.hidden = false
      } else if (item.kind === 'nuclear-queue' || item.kind === 'nuclear-playlist') {
        sourceBadge.textContent = 'Nuclear'
        sourceBadge.hidden = false
      } else if (item.sourceLabel) {
        sourceBadge.textContent = item.sourceLabel
        sourceBadge.hidden = false
      } else {
        sourceBadge.hidden = true
      }
    }

    const isSpotubeItem = Boolean(item && (item.kind === 'spotube-queue' || item.kind === 'spotube-playlist'))
    const deckActiveOnItem = Boolean(isSpotubeItem && realLocalPlayer && localNow.albumId === item.id)
    scratchDeckBtn.hidden = !isSpotubeItem
    scratchDeckBtn.textContent = deckActiveOnItem ? 'Deck · On' : 'Scratch'
    scratchDeckBtn.setAttribute('aria-pressed', String(deckActiveOnItem))

    openBtn.textContent = opened ? 'Close' : 'Open'
    openBtn.setAttribute('aria-pressed', String(opened))
    openBtn.disabled = !item

    const multiCase = composed.cases.length > 1
    albumNavWrap.hidden = opened || !multiCase
    if (multiCase) {
      caseCounterEl.textContent = `${focusedIndex + 1} / ${composed.cases.length}`
    }

    setButtonIcon(playBtn, isPlaying ? 'pause' : 'play')
    playBtn.setAttribute('aria-label', isPlaying ? words.pause : words.play)
    const canTransport = Boolean(item && (item.kind !== 'smtc' || smtcState.controls))
    playBtn.disabled = !canTransport
    prevBtn.disabled = !canTransport
    nextBtn.disabled = !canTransport
    volumeGroup.hidden = !item || item.kind === 'smtc'

    // Multi-case shelf view bar: hidden in clean single-disc mode (zero dead Library chrome!)
    stageBar.hidden = opened || !multiCase
    for (const [id, button] of viewButtons) {
      button.setAttribute('aria-pressed', String(id === currentViewId))
    }
    const isClassic = skinState.get() === 'classic'
    skinBtn.textContent = isClassic ? words.skin_classic : words.skin_translucent

    noticeEl.hidden = !noticeText
    noticeEl.textContent = noticeText
    updateProgressBar()
  }

  // --- Render loop -------------------------------------------------------------------------------
  const turnQuat = new Quaternion()
  const turnEuler = new Euler()
  const isDocHidden = () => Boolean(globalThis.document?.hidden)

  function requestRender() {
    if (disposed || rafId !== 0 || isDocHidden()) return
    rafId = globalThis.window?.requestAnimationFrame?.(frame) ?? 0
  }

  function stepViewMix(dt) {
    viewElapsed = Math.min(4, viewElapsed + dt)
    if (reducedMotion) {
      const changed = mix[currentViewId] !== 1
      mix = only(currentViewId)
      mixSpeed = only()
      return changed
    }
    const goal = only(currentViewId)
    let far = 0
    const next = { ...mix }
    for (const { id } of VIEWS) {
      ;[next[id], mixSpeed[id]] = pull(mix[id], mixSpeed[id], goal[id], dt)
      far = Math.max(far, Math.abs(next[id] - goal[id]), Math.abs(mixSpeed[id]))
    }
    if (far < 0.0006) {
      mix = goal
      mixSpeed = only()
      return false
    }
    mix = next
    return true
  }

  function stepShelfScroll(dt) {
    if (pointer.down && pointer.mode === 'shelf') return false
    if (reducedMotion) {
      const moved = shelfScroll.pos !== shelfScroll.goal
      shelfScroll.pos = shelfScroll.goal
      shelfScroll.vel = 0
      return moved
    }
    if (Math.abs(shelfScroll.pos - shelfScroll.goal) < 0.001 && Math.abs(shelfScroll.vel) < 0.002) {
      shelfScroll.pos = shelfScroll.goal
      shelfScroll.vel = 0
      return false
    }
    ;[shelfScroll.pos, shelfScroll.vel] = pull(shelfScroll.pos, shelfScroll.vel, shelfScroll.goal, dt)
    return true
  }

  function frame(nowMs) {
    rafId = 0
    if (disposed || isDocHidden()) {
      lastFrameMs = 0
      return
    }
    const dt = lastFrameMs > 0 ? Math.min(0.05, Math.max(0, (nowMs - lastFrameMs) / 1000)) : 1 / 60
    lastFrameMs = nowMs

    const item = getFocusedCase()
    const openGoal = opened ? 1 : 0
    hinge.open = reducedMotion ? openGoal : toward(hinge.open, openGoal, 7.5, dt)

    let moving = hinge.open !== openGoal
    moving = stepViewMix(dt) || moving
    moving = stepShelfScroll(dt) || moving

    if (scratch) {
      const target = { spin: disc.spin, whirl: disc.whirl }
      if (scratch.follow(target, dt)) {
        disc.spin = target.spin
        disc.whirl = target.whirl
      }
    }

    if (stage && item && !stage.isLost()) {
      const rect = stageEl.getBoundingClientRect()
      const width = Math.max(1, rect.width)
      const height = Math.max(1, rect.height)
      stage.resize(width, height)
      const aspect = width / height
      const activeSkin = skinCache.get(item.id)?.skin ?? null

      if (opened && activeSkin) {
        const pose = openFrame(aspect, hinge.open)
        const rows = activeLayout.rows
        const list = listInk && listMade
          ? {
            ink: listInk,
            vivid: listMade.vivid,
            lit: [
              { rect: selectedRow >= 0 && selectedRow < rows.length ? rows[selectedRow] : null, amount: 1 },
              { rect: hoverRow >= 0 && hoverRow < rows.length ? rows[hoverRow] : null, amount: hoverRow >= 0 ? 1 : 0 }
            ],
            mark: hoverRow >= 0 ? 1 : 0
          }
          : null
        const placed = {
          album: item.id,
          position: pose.position,
          quaternion: pose.quaternion,
          pivot: pose.pivot,
          open: pose.open,
          tall: pose.tall,
          spin: disc.spin,
          spin2: 0,
          double: item.discs === 2,
          leaf: 0,
          playing: 0,
          focus: 0,
          skin: activeSkin,
          list
        }
        lastPlaced = [placed]
        lastOpenPlaced = placed
        stage.draw(lastPlaced, { fov: pose.lens, wide: pose.wide, fade: 1, close: 1, bend: 1, dim: 0, flat: 0, zoom: { z: 1, x: 0, y: 0 }, live: moving })
      } else if (activeSkin) {
        const view = viewOf(currentViewId)
        const framing = sidebarShelfFrame(mix, aspect, { light: Boolean(stage.modest) })
        const [before, after] = neighborRange(view, Boolean(stage.modest), composed.cases.length)
        const centerSlot = Math.round(shelfScroll.pos)
        const cases = []
        const keepIds = new Set([item.id])

        for (let offset = -before; offset <= after; offset++) {
          const slot = centerSlot + offset
          const idx = albumAt(slot, composed.cases.length)
          const entry = composed.cases[idx]
          if (!entry) continue
          keepIds.add(entry.id)
          const entrySkin = skinCache.get(entry.id)?.skin ?? null
          if (!entrySkin) {
            requestNeighborSkin(entry)
            continue
          }
          const rel = slot - shelfScroll.pos
          const pose = poseBetween(mix, rel, viewElapsed, framing.fov, {
            chance: chanceOf(entry.id),
            slot,
            side: 0,
            light: Boolean(stage.modest),
            wider: 1
          })
          const quaternion = pose.quaternion.clone()
          if (offset === 0 && (turn.yaw !== 0 || turn.pitch !== 0)) {
            turnEuler.set(turn.pitch, turn.yaw, 0, 'YXZ')
            turnQuat.setFromEuler(turnEuler)
            quaternion.multiply(turnQuat)
          }
          cases.push({
            album: entry.id,
            slot,
            position: pose.position,
            quaternion,
            pivot: 0,
            open: 0,
            tall: false,
            spin: 0,
            spin2: 0,
            double: entry.discs === 2,
            leaf: 0,
            playing: 0,
            focus: offset === 0 ? 0.55 : 0,
            skin: entrySkin
          })
        }
        trimSkinCache(keepIds)
        cases.sort((a, b) => b.position.lengthSq() - a.position.lengthSq())
        lastPlaced = cases
        lastOpenPlaced = null
        stage.draw(cases, {
          fov: framing.fov,
          wide: framing.wide,
          fade: 1,
          close: 0,
          bend: 0,
          dim: view.dim ?? 0,
          flat: view.flat ? 1 : 0,
          zoom: { z: 1, x: 0, y: framing.zoomY },
          slide: framing.slide,
          live: moving
        })
      }
    }

    if ((moving || focusedNow.playing) && !disposed && !isDocHidden()) {
      rafId = globalThis.window?.requestAnimationFrame?.(frame) ?? 0
    } else {
      lastFrameMs = 0
    }
  }

  // --- Wire SMTC transport -----------------------------------------------------------------------
  const transport = createPanelTransport({
    request: requestFn,
    onState(nextState, meta) {
      if (disposed) return
      smtcState = nextState
      smtcReceivedAt = meta.receivedAt
      smtcLoading = meta.loading
      smtcError = meta.errorMessage
      recompose({ preserveFocus: true })
    },
    onArtwork(art) {
      if (disposed) return
      if (!art.dataUrl) {
        smtcArtImage = null
        smtcArtRevision = null
        skinCache.delete('smtc:current')
        if (getFocusedCase()?.kind === 'smtc') void syncFocusedVisuals()
        return
      }
      void decodeCoverImg(art.dataUrl).then((img) => {
        if (disposed || smtcState.artRevision !== art.revision) return
        smtcArtImage = img
        smtcArtRevision = art.revision
        skinCache.delete('smtc:current')
        if (getFocusedCase()?.kind === 'smtc') void syncFocusedVisuals()
      }).catch(() => {})
    }
  })

  // --- Wire DOM listeners ------------------------------------------------------------------------
  const localXY = (event) => {
    const rect = stageEl.getBoundingClientRect()
    return { x: event.clientX - rect.left, y: event.clientY - rect.top }
  }

  const onStagePointerDown = (event) => {
    if (!event.isPrimary || event.button !== 0 || !stage || !getFocusedCase()) return
    pointer.down = true
    pointer.id = event.pointerId
    pointer.startX = pointer.lastX = event.clientX
    pointer.startY = pointer.lastY = event.clientY
    pointer.moved = false
    pointer.mode = !opened && composed.cases.length > 1 ? 'shelf' : 'none'
    canvas.setPointerCapture?.(event.pointerId)
  }

  const onStagePointerMove = (event) => {
    if (pointer.down && event.pointerId === pointer.id) {
      const dx = event.clientX - pointer.lastX
      pointer.lastX = event.clientX
      pointer.lastY = event.clientY
      if (!pointer.moved && Math.hypot(event.clientX - pointer.startX, event.clientY - pointer.startY) > DRAG_THRESHOLD_PX) {
        pointer.moved = true
      }
      if (pointer.moved && pointer.mode === 'shelf' && composed.cases.length > 1) {
        const width = Math.max(120, stageEl.getBoundingClientRect().width)
        shelfScroll.pos -= (dx / width) * 2.4
        shelfScroll.goal = shelfScroll.pos
        requestRender()
      }
      return
    }
    if (!stage || !opened || !lastOpenPlaced) return
    const { x, y } = localXY(event)
    const at = stage.onList(lastOpenPlaced, x, y)
    const row = at ? rowAt(activeLayout, activeLengths ?? activeLayout.rows.map((r) => r.width), at) : -1
    if (row !== hoverRow) {
      hoverRow = row
      requestRender()
    }
  }

  const onStagePointerUp = (event) => {
    const wasMode = pointer.mode
    const wasMoved = pointer.moved
    pointer.down = false
    pointer.mode = 'none'
    pointer.id = -1
    pointer.moved = false

    if (wasMode === 'shelf' && wasMoved && composed.cases.length > 1) {
      focusCaseAt(Math.round(shelfScroll.pos), { open: false })
      return
    }
    const item = getFocusedCase()
    if (!item) return

    if (!opened) {
      if (stage && lastPlaced.length > 1) {
        const { x, y } = localXY(event)
        const picked = stage.pick(lastPlaced, x, y)
        if (picked >= 0 && lastPlaced[picked] && lastPlaced[picked].album !== item.id) {
          const idx = composed.cases.findIndex((c) => c.id === lastPlaced[picked].album)
          if (idx >= 0) focusCaseAt(idx, { open: false })
          return
        }
      }
      opened = true
      void syncFocusedVisuals()
      return
    }

    if (stage && lastOpenPlaced) {
      const { x, y } = localXY(event)
      const at = stage.onList(lastOpenPlaced, x, y)
      if (at) {
        const idx = event.pointerType === 'touch'
          ? rowAtTouch(activeLayout, at)
          : rowAt(activeLayout, activeLengths ?? activeLayout.rows.map((r) => r.width), at)
        if (idx >= 0 && idx < activeTracks.length) {
          selectedRow = idx
          void playFocused(idx)
          return
        }
      }
      const which = stage.discUnder(lastOpenPlaced, x, y)
      if (which >= 0 && !canScratchCase(item, localNow)) {
        void togglePlayPause()
      }
    }
  }

  const onStageWheel = (event) => {
    if (!getFocusedCase()) return
    if (!opened && composed.cases.length > 1) {
      event.preventDefault()
      const delta = Math.abs(event.deltaX) > Math.abs(event.deltaY) ? event.deltaX : event.deltaY
      if (delta !== 0) focusCaseAt(focusedIndex + (delta > 0 ? 1 : -1), { open: false })
    }
  }

  const onStageKeyDown = (event) => {
    if (!getFocusedCase()) return
    if (!opened) {
      if (event.key === 'Enter' || event.key === ' ') {
        event.preventDefault()
        opened = true
        void syncFocusedVisuals()
      } else if (event.key === 'ArrowLeft' || event.key === 'ArrowRight') {
        event.preventDefault()
        focusCaseAt(focusedIndex + (event.key === 'ArrowRight' ? 1 : -1), { open: false })
      }
      return
    }
    if (event.key === 'Escape') {
      event.preventDefault()
      opened = false
      renderUI()
      requestRender()
    } else if (event.key === ' ') {
      event.preventDefault()
      void togglePlayPause()
    } else if (event.key === 'ArrowUp' || event.key === 'ArrowDown') {
      event.preventDefault()
      if (activeTracks.length) {
        selectedRow = Math.max(0, Math.min(activeTracks.length - 1, selectedRow + (event.key === 'ArrowDown' ? 1 : -1)))
        requestRender()
      }
    } else if (event.key === 'Enter') {
      event.preventDefault()
      void playFocused(selectedRow >= 0 ? selectedRow : 0)
    }
  }

  folderToggleBtn.addEventListener('click', () => {
    folderPanelOpen = !folderPanelOpen
    renderUI()
  })
  emptyAddFolderBtn.addEventListener('click', () => {
    folderPanelOpen = true
    renderUI()
  })
  emptyRetryBtn.addEventListener('click', () => {
    transport.retryNow()
    void refreshSpotube()
    void refreshNuclear()
    void refreshLocal()
  })
  browseFolderBtn.addEventListener('click', () => { void handlePickFolder() })
  folderForm.addEventListener('submit', (e) => {
    e.preventDefault()
    void handleSetFolder(folderInput.value)
  })
  clearFolderBtn.addEventListener('click', () => { void handleClearFolder() })
  sourceSelect.addEventListener('change', () => {
    void transport.selectSource(sourceSelect.value || null)
  })
  prevCaseBtn.addEventListener('click', () => focusCaseAt(focusedIndex - 1))
  nextCaseBtn.addEventListener('click', () => focusCaseAt(focusedIndex + 1))
  scratchDeckBtn.addEventListener('click', () => { void toggleSpotubeScratchDeck() })
  openBtn.addEventListener('click', () => {
    opened = !opened
    if (opened) void syncFocusedVisuals()
    else {
      renderUI()
      requestRender()
    }
  })
  playBtn.addEventListener('click', () => { void togglePlayPause() })
  prevBtn.addEventListener('click', () => { void skipTrack(-1) })
  nextBtn.addEventListener('click', () => { void skipTrack(1) })
  muteBtn.addEventListener('click', () => {
    soundMuted = !soundMuted
    applyVolume(soundLevel)
  })
  volumeSlider.addEventListener('input', () => applyVolume(Number(volumeSlider.value) / 100))
  skinBtn.addEventListener('click', () => {
    skinState.set(skinState.get() === 'translucent' ? 'classic' : 'translucent')
    disposeAllSkins()
    void syncFocusedVisuals()
  })
  stageEl.addEventListener('pointerdown', onStagePointerDown)
  stageEl.addEventListener('pointermove', onStagePointerMove)
  stageEl.addEventListener('pointerup', onStagePointerUp)
  stageEl.addEventListener('wheel', onStageWheel, { passive: false })
  stageEl.addEventListener('keydown', onStageKeyDown)

  const onResize = () => requestRender()
  const resizeObserver = typeof ResizeObserver === 'function' ? new ResizeObserver(onResize) : null
  resizeObserver?.observe(stageEl)
  globalThis.window?.addEventListener?.('resize', onResize)

  // --- Boot --------------------------------------------------------------------------------------
  try {
    stage = await createLocalStage(canvas, {
      doubles: true,
      onContextLost: () => {
        noticeText = '3D graphics context lost.'
        renderUI()
      },
      onContextRestored: () => {
        noticeText = ''
        renderUI()
        requestRender()
      }
    })
    rootEl.dataset.renderer = 'webgl2'
  } catch (error) {
    rootEl.dataset.renderer = 'none'
    noticeText = `3D case unavailable: ${error?.message ?? error}`
  }

  if (stage) {
    scratch = bindLocalScratch(canvas, scratchPlayerProxy, localScratchNow, {
      open: () => (opened && focusedId ? { album: focusedId, playing: 0 } : null),
      project: (_c, x, y, playing) => {
        if (!lastOpenPlaced) return null
        const rect = canvas.getBoundingClientRect()
        return stage.roundDisc(lastOpenPlaced, x - rect.left, y - rect.top, playing ?? 0) ?? null
      },
      wake: requestRender,
      stop: () => {},
      restful: () => reducedMotion,
      tap: () => { void togglePlayPause() },
      fingers: { active: () => false, down: () => {} }
    })
  }

  transport.start()
  await Promise.all([refreshSpotube(), refreshNuclear(), refreshLocal()])

  progressTimer = setInterval(() => {
    if (!disposed) updateProgressBar()
  }, 500)

  if (nuclearPollMs > 0 && requestFn) {
    nuclearPollTimer = setInterval(() => {
      if (!disposed) {
        void refreshSpotube()
        void refreshNuclear()
      }
    }, nuclearPollMs)
  }

  const onVisibilityChange = () => {
    if (disposed) return
    if (isDocHidden()) {
      // Pause only 3D WebGL rendering while hidden; keep AudioContext/AudioWorklet playback running!
      if (rafId !== 0) {
        globalThis.window?.cancelAnimationFrame?.(rafId)
        rafId = 0
      }
      lastFrameMs = 0
      return
    }
    // Snap 3D case, spinning disc, and progress bar back to current playback position on return.
    lastFrameMs = 0
    updateProgressBar()
    renderUI()
    requestRender()
  }
  globalThis.document?.addEventListener?.('visibilitychange', onVisibilityChange)

  async function dispose() {
    if (disposed) return
    disposed = true
    visualGeneration++
    if (rafId !== 0) {
      globalThis.window?.cancelAnimationFrame?.(rafId)
      rafId = 0
    }
    clearInterval(progressTimer)
    clearInterval(nuclearPollTimer)
    resizeObserver?.disconnect()
    globalThis.document?.removeEventListener?.('visibilitychange', onVisibilityChange)
    globalThis.window?.removeEventListener?.('resize', onResize)
    globalThis.window?.removeEventListener?.('pagehide', onUnload)
    globalThis.window?.removeEventListener?.('beforeunload', onUnload)
    disposeHolidayCard()
    transport.dispose()
    spotubePlaylistTracks.clear()
    nuclearPlaylistTracks.clear()
    scratch?.destroy()
    scratch = null
    await teardownLocalAudio()
    stage?.dispose()
    stage = null
    disposeAllSkins()
    coverCache.clear()
    coverInflight.clear()
  }

  function onUnload() {
    void dispose()
  }
  globalThis.window?.addEventListener?.('pagehide', onUnload)
  globalThis.window?.addEventListener?.('beforeunload', onUnload)

  renderUI()
  requestRender()

  return {
    dispose,
    setFilter,
    focusCaseAt,
    playFocused,
    togglePlayPause,
    toggleScratchDeck: toggleSpotubeScratchDeck,
    refreshSpotube,
    refreshNuclear,
    refreshLocal,
    applyFolder: handleSetFolder,
    pickFolder: handlePickFolder,
    clearFolder: handleClearFolder,
    applyVolume,
    canScratchFocused: () => canScratchCase(getFocusedCase(), localNow),
    getSnapshot: () => ({
      ...composed,
      focusedId,
      focusedIndex,
      focusedCase: getFocusedCase(),
      activeTracks: activeTracks.slice(),
      opened,
      activeFilter,
      smtc: smtcState,
      spotubeOnline,
      nuclearOnline,
      localConfig,
      localPlaying: localNow.playing,
      hasLocalAudioEngine: Boolean(realLocalPlayer),
      canScratch: canScratchCase(getFocusedCase(), localNow)
    })
  }
}

// Auto-mount when loaded by panel/shelfworn.html
if (typeof document !== 'undefined') {
  const boot = () => {
    const root = document.getElementById('shelfworn-shell')
    if (root) {
      void mountShelfwornPanel(root).then((panel) => {
        ;(/** @type {any} */ (window)).__shelfwornPanel = panel
      })
    }
  }
  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', boot, { once: true })
  } else {
    boot()
  }
}
