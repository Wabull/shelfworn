// SPDX-License-Identifier: GPL-3.0-or-later
// Automated tests for the unified ONE-shelf Shelfworn sidebar panel covering:
// 1. Clean single-disc Now Playing with no Nuclear queue and no user folder (zero fake discs, zero dead chrome)
// 2. Nuclear queue order and artwork around the current disc
// 3. No duplicate current track across combined SMTC / Nuclear / Local sources
// 4. Honest scratch boundary (AudioWorklet only on local tracks, never on remote Nuclear/SMTC discs)
// 5. Graceful fallback when Nuclear or local folder is unavailable

import assert from 'node:assert/strict'
import { test } from 'node:test'
import { canScratchCase, composeUnifiedShelf, sameTrackIdentity } from '../panel/src/shell/unified-shelf.js'
import { mountShelfwornPanel } from '../panel/src/shell/main.js'

const VALID_PNG_DATA_URL = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAIAAAABCAIAAAB7QOjdAAAAD0lEQVR4nGP4z8DA8J8BAAf/Af8Bf4mnAAAAAElFTkSuQmCC'

function createFakeDom(requestFn) {
  class FakeElement {
    constructor(tag) {
      this.tagName = tag.toUpperCase()
      this.id = ''
      this.className = ''
      this.children = []
      this.parentNode = null
      this.attributes = new Map()
      this.dataset = {}
      this.listeners = new Map()
      this.hidden = false
      this.disabled = false
      this.value = ''
      this.title = ''
      this.type = ''
      this.min = ''
      this.max = ''
      this.step = ''
      this.tabIndex = 0
      this._textContent = ''
      this.style = { width: '', cursor: '', setProperty() {} }
      this.classList = {
        _s: new Set(),
        add(...a) { a.forEach((x) => this._s.add(x)) },
        remove(...a) { a.forEach((x) => this._s.delete(x)) },
        contains(x) { return this._s.has(x) }
      }
    }
    get textContent() { return this._textContent }
    set textContent(v) {
      this._textContent = String(v ?? '')
      if (this._textContent === '') {
        for (const c of this.children) c.parentNode = null
        this.children.length = 0
      }
    }
    append(...nodes) {
      for (const n of nodes) {
        if (!n) continue
        n.parentNode = this
        this.children.push(n)
      }
    }
    setAttribute(k, v) { this.attributes.set(k, String(v)) }
    getAttribute(k) { return this.attributes.get(k) ?? null }
    addEventListener(type, fn) {
      const list = this.listeners.get(type) ?? []
      list.push(fn)
      this.listeners.set(type, list)
    }
    removeEventListener(type, fn) {
      const list = this.listeners.get(type)
      if (!list) return
      const idx = list.indexOf(fn)
      if (idx >= 0) list.splice(idx, 1)
    }
    getBoundingClientRect() { return { left: 0, top: 0, width: 320, height: 420 } }
    click() {
      if (this.disabled) return
      for (const fn of this.listeners.get('click') ?? []) fn({ preventDefault() {}, stopPropagation() {} })
    }
    findAll(pred, acc = []) {
      if (pred(this)) acc.push(this)
      for (const c of this.children) c.findAll(pred, acc)
      return acc
    }
  }

  const prevWindow = globalThis.window
  const prevDoc = globalThis.document
  const root = new FakeElement('main')
  let nextRaf = 1
  globalThis.document = /** @type {any} */ ({
    createElement: (tag) => new FakeElement(tag),
    createElementNS: (_ns, tag) => new FakeElement(tag),
    getElementById: () => null,
    addEventListener() {},
    removeEventListener() {},
    head: new FakeElement('head'),
    body: new FakeElement('body')
  })
  globalThis.window = /** @type {any} */ ({
    location: { search: '' },
    orca: { plugin: { request: requestFn } },
    matchMedia: () => ({ matches: true, addEventListener() {}, removeEventListener() {} }),
    addEventListener() {},
    removeEventListener() {},
    requestAnimationFrame: () => nextRaf++,
    cancelAnimationFrame() {}
  })
  return {
    root,
    restore: () => {
      globalThis.window = prevWindow
      globalThis.document = prevDoc
    }
  }
}

function makeFakeDeps() {
  let localPlayerCreates = 0
  let localPlayerDisposes = 0
  let localPlayCalls = []
  return {
    deps: {
      createLocalStage: async () => ({
        anisotropy: 1,
        modest: false,
        resize() {},
        draw() {},
        pick: () => -1,
        onList: () => null,
        roundDisc: () => null,
        discUnder: () => -1,
        isLost: () => false,
        dispose() {}
      }),
      createSkinTexture: () => ({ dispose() {} }),
      createMaskTexture: () => ({ dispose() {} }),
      renderLocalTextures: () => ({
        print: { width: 4, height: 4, data: new Uint8Array(64) },
        label: { width: 4, height: 4, data: new Uint8Array(64) },
        native: 4
      }),
      renderLocalList: (_album, titles) => ({
        list: { width: 4, height: 4, data: new Uint8Array(64) },
        vivid: false,
        lengths: titles.map(() => 0.5)
      }),
      decodeCover: async (url) => ({ width: 2, height: 2, src: url }),
      createLocalPlayer: ({ listener }) => {
        localPlayerCreates++
        return {
          player: {
            play: async (albumId, trackId) => {
              localPlayCalls.push({ albumId, trackId })
              listener.changed({ playing: true, albumId, trackId })
            },
            pause: async () => { listener.changed({ playing: false }) },
            resume: async () => { listener.changed({ playing: true }) },
            skip: async () => {},
            stop: async () => { listener.changed({ playing: false, albumId: null, trackId: null }) },
            volume() {},
            grab: () => true,
            turn() {},
            release() {},
            position: () => ({ at: 5, of: 60 })
          },
          dispose: async () => { localPlayerDisposes++ }
        }
      }
    },
    stats: () => ({ localPlayerCreates, localPlayerDisposes, localPlayCalls })
  }
}

test('Criterion 1: single-disc clean Now Playing hides fake sample discs and dead Library chrome', () => {
  // Bundled sample album present in localConfig (mode: 'sample') MUST NOT create fake discs!
  const result = composeUnifiedShelf({
    smtc: {
      status: 'playing',
      sourceId: 's11111111111111111111111111111111',
      sources: [{ id: 's11111111111111111111111111111111', label: 'Spotify.exe' }],
      title: 'Paranoid Android',
      artist: 'Radiohead',
      album: 'OK Computer',
      hasArt: true,
      artRevision: 'e:1'
    },
    nuclearOnline: false,
    nuclearQueue: [],
    nuclearPlaylists: [],
    localConfig: { mode: 'sample', status: 'ready', albumCount: 1 },
    localAlbums: [{ id: 'lSAMPLE000001', title: 'Synthetic Study', artist: 'Fixture Composer', tracks: 3, discs: 1, hasCover: true }]
  })

  assert.equal(result.isSingleDiscClean, true)
  assert.equal(result.showFilters, false)
  assert.deepEqual(result.filters, [])
  assert.equal(result.cases.length, 1)
  assert.equal(result.cases[0].id, 'smtc:current')
  assert.equal(result.cases[0].title, 'Paranoid Android')
  assert.equal(result.cases[0].scratchable, false)
  assert.equal(result.defaultFocusId, 'smtc:current')
})

test('Criteria 2 & 3: Nuclear queue preserves playOrder, deduplicates current SMTC/Local track, and exposes only active filter chips', () => {
  const queue = [
    { id: 'q-1', index: 2, orderIndex: 0, isCurrent: false, title: 'Clouds', artist: 'Schur', album: 'Dark Alt', durationMs: 194_000, artworkKey: 'art_1111111111111111' },
    { id: 'q-2', index: 0, orderIndex: 1, isCurrent: true, title: 'Hold On', artist: 'Ren', album: 'Sick Boi', durationMs: 226_000, artworkKey: 'art_2222222222222222' },
    { id: 'q-3', index: 1, orderIndex: 2, isCurrent: false, title: 'Chalk Outlines', artist: 'Ren', album: 'Single', durationMs: 210_000, artworkKey: 'art_3333333333333333' }
  ]
  const playlists = [
    { id: '82dcfc6a-e817-4a58-ae2f-ea5438da59a5', name: 'Ren Mix', itemCount: 30, artworkKey: 'art_4444444444444444' }
  ]
  const localAlbums = [
    // Single-track download mirroring currently playing Nuclear track -> MUST be deduplicated!
    { id: 'lLOCALDUP0001', title: 'Hold On', artist: 'Ren', tracks: 1, discs: 1, hasCover: true },
    // Distinct local Spotube download -> MUST remain on unified shelf!
    { id: 'lLOCALNEW0002', title: 'Spotube Download Track', artist: 'Indie Artist', tracks: 1, discs: 1, hasCover: true }
  ]

  const merged = composeUnifiedShelf({
    smtc: {
      status: 'playing',
      sourceId: 's11111111111111111111111111111111',
      sources: [{ id: 's11111111111111111111111111111111', label: 'Nuclear' }],
      title: 'Hold On',
      artist: 'Ren',
      album: 'Sick Boi',
      hasArt: true,
      artRevision: 'e:1'
    },
    nuclearOnline: true,
    nuclearQueue: queue,
    nuclearPlaylists: playlists,
    localConfig: { mode: 'folder', status: 'ready', folderPath: 'C:\\Music', folderLabel: 'Music', albumCount: 2 },
    localAlbums
  })

  // Exact playOrder preserved for queue + distinct local album appended; Hold On appears ONLY ONCE!
  assert.deepEqual(merged.cases.map((c) => c.id), ['nq:q-1', 'nq:q-2', 'nq:q-3', 'lLOCALNEW0002'])
  assert.equal(merged.cases.filter((c) => sameTrackIdentity(c, { title: 'Hold On', artist: 'Ren' })).length, 1)
  assert.equal(merged.defaultFocusId, 'nq:q-2')
  assert.equal(merged.showFilters, true)
  assert.deepEqual(merged.filters.map((f) => f.id), ['all', 'queue', 'playlists', 'local'])
  assert.equal(merged.cases[1].artworkKey, 'art_2222222222222222')

  // Honest scratch boundary checks
  assert.equal(canScratchCase(merged.cases[1], { playing: true, albumId: 'nq:q-2' }), false)
  assert.equal(canScratchCase(merged.cases[3], { playing: true, albumId: 'lLOCALNEW0002' }), true)
  assert.equal(canScratchCase(merged.cases[3], { playing: false, albumId: 'lLOCALNEW0002' }), false)
})

test('Criteria 1, 2, 3 & 5: mounted unified panel handles single-disc Now Playing, offline fallback, Nuclear merge, and honest local scratch lifecycle', async (t) => {
  const state = {
    nuclearOnline: false,
    folderMode: 'sample',
    folderAlbums: [{ id: 'lSAMPLE000001', title: 'Synthetic Study', artist: 'Fixture', year: 2026, tracks: 1, discs: 1, hasCover: true }]
  }
  const controlsCalled = []
  let waitResolve = null

  const request = async (name, input) => {
    if (name === 'snapshot') {
      return {
        revision: 'e:1', sequence: 1, epoch: 'e', status: 'playing',
        sourceId: 's11111111111111111111111111111111', manual: false,
        sources: [{ id: 's11111111111111111111111111111111', label: 'Spotify.exe' }],
        title: 'Airbag', artist: 'Radiohead', album: 'OK Computer',
        positionMs: 10_000, durationMs: 284_000, hasArt: true, artRevision: 'e:1',
        controls: { selection: 'e:' + 'a'.repeat(32), play: false, pause: true, previous: true, next: true, seek: null }
      }
    }
    if (name === 'wait') return new Promise((resolve) => { waitResolve = resolve })
    if (name === 'artwork') return { revision: input.revision, dataUrl: VALID_PNG_DATA_URL }
    if (name === 'control') { controlsCalled.push(input.action); return { result: 'accepted' } }
    if (name === 'nuclear.status') {
      if (!state.nuclearOnline) return { available: false, online: false, interactive: false, playback: { status: 'offline' }, queueCount: 0, playlistCount: 0 }
      return { available: true, online: true, interactive: true, playback: { status: 'playing', seekMs: 5000, durationMs: 200_000 }, queueCount: 2, playlistCount: 0 }
    }
    if (name === 'nuclear.queue') {
      return {
        online: state.nuclearOnline,
        items: state.nuclearOnline
          ? [
            { id: 'q1', index: 0, orderIndex: 0, isCurrent: true, title: 'Airbag', artist: 'Radiohead', album: 'OK Computer', durationMs: 284_000, artworkKey: 'art_1111111111111111' },
            { id: 'q2', index: 1, orderIndex: 1, isCurrent: false, title: 'Subterranean Homesick Alien', artist: 'Radiohead', album: 'OK Computer', durationMs: 267_000, artworkKey: 'art_2222222222222222' }
          ]
          : []
      }
    }
    if (name === 'nuclear.playlists') return { online: state.nuclearOnline, playlists: [] }
    if (name === 'nuclear.artwork') return { key: input.key, dataUrl: VALID_PNG_DATA_URL }
    if (name === 'local.config') {
      return {
        mode: state.folderMode,
        status: state.folderMode === 'folder' ? 'ready' : 'ready',
        folderPath: state.folderMode === 'folder' ? 'C:\\Downloads' : null,
        folderLabel: state.folderMode === 'folder' ? 'Downloads' : 'Bundled sample',
        albumCount: state.folderAlbums.length,
        truncated: false,
        error: null
      }
    }
    if (name === 'local.library') return { configured: true, albums: state.folderAlbums }
    if (name === 'local.tracks') return { albumId: input.albumId, tracks: [{ id: 'tLOCAL0000001', title: 'Downloaded M4A', seconds: 120, codec: 'AAC', disc: 1, number: 1, trouble: null }] }
    if (name === 'local.cover') return { albumId: input.albumId, dataUrl: VALID_PNG_DATA_URL, mime: 'image/png', bytes: 100 }
    if (name === 'local.setFolder') {
      state.folderMode = 'folder'
      state.folderAlbums = [{ id: 'lDOWNLOAD0001', title: 'Downloaded M4A', artist: 'Spotube Artist', year: 2026, tracks: 1, discs: 1, hasCover: true }]
      return { mode: 'folder', status: 'ready', folderPath: input.path, folderLabel: 'Downloads', albumCount: 1, truncated: false, error: null }
    }
    if (name === 'local.resetFolder') {
      state.folderMode = 'sample'
      return { mode: 'sample', status: 'ready', folderPath: null, folderLabel: 'Bundled sample', albumCount: 1, truncated: false, error: null }
    }
    return {}
  }

  const dom = createFakeDom(request)
  const { deps, stats } = makeFakeDeps()
  const panel = await mountShelfwornPanel(dom.root, { request, ...deps, nuclearPollMs: 0 })
  t.after(async () => {
    waitResolve?.()
    await panel.dispose()
    dom.restore()
  })

  // 1. Clean single-disc Now Playing: zero fake sample discs, zero local audio engine, zero filter chrome!
  const snap1 = panel.getSnapshot()
  assert.equal(snap1.isSingleDiscClean, true)
  assert.equal(snap1.showFilters, false)
  assert.equal(snap1.cases.length, 1)
  assert.equal(snap1.focusedCase.id, 'smtc:current')
  assert.equal(snap1.hasLocalAudioEngine, false)
  assert.equal(snap1.canScratch, false)
  assert.equal(stats().localPlayerCreates, 0)

  // 2. Nuclear comes online with queue containing Airbag (duplicate of SMTC) + Subterranean -> deduplicated to 2 cases!
  state.nuclearOnline = true
  await panel.refreshNuclear()
  const snap2 = panel.getSnapshot()
  assert.deepEqual(snap2.cases.map((c) => c.id), ['nq:q1', 'nq:q2'])
  assert.equal(snap2.focusedCase.id, 'nq:q1')
  assert.equal(snap2.canScratch, false)

  // 3. User adds a local downloads folder -> merges into the SAME unified shelf, and playing local activates honest scratch!
  await panel.applyFolder('C:\\Downloads')
  const snap3 = panel.getSnapshot()
  assert.deepEqual(snap3.cases.map((c) => c.id), ['nq:q1', 'nq:q2', 'lDOWNLOAD0001'])
  assert.equal(snap3.showFilters, true)
  panel.focusCaseAt(2)
  await panel.playFocused(0)
  assert.equal(stats().localPlayerCreates, 1)
  assert.equal(panel.getSnapshot().canScratch, true)

  // 4. Clearing the local folder tears down local audio cleanly and returns to Nuclear without showing a fake sample disc.
  await panel.clearFolder()
  assert.equal(stats().localPlayerDisposes, 1)
  assert.deepEqual(panel.getSnapshot().cases.map((c) => c.id), ['nq:q1', 'nq:q2'])
})

test('B1 & B2 regressions: Nuclear playlist tracks hydrate, Nuclear volume/pause work, remote discs never show grab cursor and click-to-pause cleanly, and folder swap disposes local audio', async (t) => {
  const PLAYLIST_ID = '82dcfc6a-e817-4a58-ae2f-ea5438da59a5'
  const rpcCalls = []
  let smtcStatus = 'playing'
  let nuclearStatus = 'playing'
  let folderMode = 'unconfigured'
  let waitResolve = null

  const request = async (name, input) => {
    rpcCalls.push({ name, input })
    if (name === 'snapshot') {
      return {
        revision: 'e:1', sequence: 1, epoch: 'e', status: smtcStatus,
        sourceId: 's11111111111111111111111111111111', manual: false,
        sources: [{ id: 's11111111111111111111111111111111', label: 'Spotify.exe' }],
        title: 'Karma Police', artist: 'Radiohead', album: 'OK Computer',
        positionMs: 12_000, durationMs: 264_000, hasArt: false, artRevision: null,
        controls: { selection: 'e:' + 'b'.repeat(32), play: true, pause: true, previous: true, next: true, seek: null }
      }
    }
    if (name === 'wait') return new Promise((resolve) => { waitResolve = resolve })
    if (name === 'control') {
      if (input.action === 'pause') smtcStatus = 'paused'
      if (input.action === 'play') smtcStatus = 'playing'
      return { result: 'accepted' }
    }
    if (name === 'nuclear.status') {
      return {
        available: true, online: true, interactive: true,
        playback: { status: nuclearStatus, seekMs: 5000, durationMs: 210_000 },
        queueCount: 1, playlistCount: 1
      }
    }
    if (name === 'nuclear.queue') {
      return {
        online: true,
        items: [{ id: 'q1', index: 0, orderIndex: 0, isCurrent: true, title: 'Hold On', artist: 'Ren', album: 'Sick Boi', durationMs: 226_000, artworkKey: null }]
      }
    }
    if (name === 'nuclear.playlists') {
      return {
        online: true,
        playlists: [{ id: PLAYLIST_ID, name: 'Ren Mix', itemCount: 2, artworkKey: null }]
      }
    }
    if (name === 'nuclear.playlistTracks') {
      return {
        playlistId: PLAYLIST_ID,
        name: 'Ren Mix',
        totalCount: 2,
        truncated: false,
        tracks: [
          { id: 'pt-1', title: 'Hi Ren', artist: 'Ren', album: 'Single', durationMs: 540_000 },
          { id: 'pt-2', title: 'Chalk Outlines', artist: 'Ren', album: 'Single', durationMs: 210_000 }
        ]
      }
    }
    if (name === 'nuclear.playPlaylist') { nuclearStatus = 'playing'; return { ok: true } }
    if (name === 'nuclear.control') {
      if (input.action === 'pause') nuclearStatus = 'paused'
      if (input.action === 'play') nuclearStatus = 'playing'
      return { ok: true }
    }
    if (name === 'local.config') {
      return {
        mode: folderMode, status: folderMode === 'folder' ? 'ready' : 'unconfigured',
        folderPath: folderMode === 'folder' ? 'C:\\MusicA' : null,
        folderLabel: folderMode === 'folder' ? 'MusicA' : null,
        albumCount: folderMode === 'folder' ? 1 : 0, truncated: false, error: null
      }
    }
    if (name === 'local.library') {
      return {
        configured: folderMode === 'folder',
        albums: folderMode === 'folder'
          ? [{ id: 'lLOCALTEST001', title: 'Local Album', artist: 'Local Artist', year: 2026, tracks: 1, discs: 1, hasCover: false }]
          : []
      }
    }
    if (name === 'local.tracks') {
      return { albumId: input.albumId, tracks: [{ id: 'tLOCAL0000001', title: 'Local Track', seconds: 100, codec: 'AAC', disc: 1, number: 1, trouble: null }] }
    }
    if (name === 'local.setFolder') {
      folderMode = 'folder'
      return { mode: 'folder', status: 'ready', folderPath: input.path, folderLabel: 'Music', albumCount: 1, truncated: false, error: null }
    }
    return {}
  }

  const dom = createFakeDom(request)
  const { deps, stats } = makeFakeDeps()
  let drawCb = null
  const customDeps = {
    ...deps,
    createLocalStage: async () => ({
      anisotropy: 1,
      modest: false,
      resize() {},
      draw(cases) { drawCb?.(cases) },
      pick: () => -1,
      onList: () => null,
      roundDisc: () => ({ turn: 0.25, radius: 0.65, near: false }),
      discUnder: () => 0,
      isLost: () => false,
      dispose() {}
    })
  }
  const rafQueue = []
  globalThis.window.requestAnimationFrame = (fn) => { rafQueue.push(fn); return rafQueue.length }
  const flushRaf = () => {
    const batch = rafQueue.splice(0, rafQueue.length)
    for (const fn of batch) fn(performance.now())
  }

  const panel = await mountShelfwornPanel(dom.root, { request, ...customDeps, nuclearPollMs: 0 })
  t.after(async () => {
    waitResolve?.()
    await panel.dispose()
    dom.restore()
  })

  // B1: Switch to Nuclear Playlists, open case -> playlist tracks hydrate from nuclear.playlistTracks!
  panel.setFilter('playlists')
  const openBtn = dom.root.findAll((el) => el.id === 'sw-open')[0]
  openBtn.click()
  await new Promise((r) => setTimeout(r, 10))
  const snapPl = panel.getSnapshot()
  assert.equal(snapPl.focusedCase.kind, 'nuclear-playlist')
  assert.equal(snapPl.activeTracks.length, 2, 'Nuclear playlist tracks must hydrate when opened')
  assert.ok(snapPl.activeTracks[0].title.includes('Hi Ren'))
  assert.ok(rpcCalls.some((c) => c.name === 'nuclear.playlistTracks' && c.input.playlistId === PLAYLIST_ID))

  // B1: Playing then pausing a Nuclear playlist + adjusting volume sends nuclear.control directly!
  await panel.playFocused(0)
  assert.ok(rpcCalls.some((c) => c.name === 'nuclear.playPlaylist' && c.input.playlistId === PLAYLIST_ID))
  await panel.togglePlayPause()
  assert.ok(rpcCalls.some((c) => c.name === 'nuclear.control' && c.input.action === 'pause'))
  panel.applyVolume(0.45)
  assert.ok(rpcCalls.some((c) => c.name === 'nuclear.control' && c.input.action === 'volume' && c.input.value === 0.45))

  // B2: Hovering an open playing remote (Nuclear Queue) disc NEVER sets cursor = 'grab', and clicking disc pauses!
  nuclearStatus = 'playing'
  panel.setFilter('queue')
  await panel.refreshNuclear()
  openBtn.click()
  await new Promise((r) => setTimeout(r, 10))
  flushRaf()

  const canvas = dom.root.findAll((el) => el.tagName === 'CANVAS')[0]
  const stageEl = dom.root.findAll((el) => el.className === 'sw-stage')[0]
  for (const fn of canvas.listeners.get('pointermove') ?? []) {
    fn({ clientX: 160, clientY: 200, pointerId: 1, pointerType: 'mouse', isPrimary: true, button: 0 })
  }
  assert.notEqual(canvas.style.cursor, 'grab', 'playing remote disc must NOT advertise grab cursor')

  const pauseCountBefore = rpcCalls.filter((c) => c.name === 'nuclear.control' && c.input.action === 'pause').length
  for (const fn of stageEl.listeners.get('pointerdown') ?? []) {
    fn({ clientX: 160, clientY: 200, pointerId: 1, pointerType: 'mouse', isPrimary: true, button: 0 })
  }
  for (const fn of stageEl.listeners.get('pointerup') ?? []) {
    fn({ clientX: 160, clientY: 200, pointerId: 1, pointerType: 'mouse', isPrimary: true, button: 0 })
  }
  await new Promise((r) => setTimeout(r, 10))
  const pauseCountAfter = rpcCalls.filter((c) => c.name === 'nuclear.control' && c.input.action === 'pause').length
  assert.equal(pauseCountAfter, pauseCountBefore + 1, 'clicking open playing remote disc must toggle pause cleanly')

  // B2 contrast + folder-swap teardown: open playing LOCAL disc DOES show grab cursor, and swapping folder disposes audio!
  await panel.applyFolder('C:\\MusicA')
  panel.setFilter('local')
  await panel.playFocused(0)
  openBtn.click()
  await new Promise((r) => setTimeout(r, 10))
  flushRaf()
  assert.equal(panel.getSnapshot().canScratch, true)
  for (const fn of canvas.listeners.get('pointermove') ?? []) {
    fn({ clientX: 160, clientY: 200, pointerId: 2, pointerType: 'mouse', isPrimary: true, button: 0 })
  }
  assert.equal(canvas.style.cursor, 'grab', 'playing local disc MUST advertise grab cursor')

  const disposesBeforeSwap = stats().localPlayerDisposes
  await panel.applyFolder('C:\\MusicB')
  assert.equal(stats().localPlayerDisposes, disposesBeforeSwap + 1, 'swapping folders during local playback must dispose previous local audio')
})

test('Background playback regression: hiding sidebar pauses only 3D rAF rendering without stopping audio, and returning triggers a fresh render', async (t) => {
  let pauseCalls = 0
  let stopCalls = 0
  let disposeCalls = 0
  let waitResolve = null

  const request = async (name) => {
    if (name === 'snapshot') return { revision: 'e:1', sequence: 1, epoch: 'e', status: 'idle', sourceId: null, manual: false, sources: [] }
    if (name === 'wait') return new Promise((resolve) => { waitResolve = resolve })
    if (name === 'nuclear.status' || name === 'spotube.status') return { available: false, online: false, playback: { status: 'offline' }, queueCount: 0, playlistCount: 0 }
    if (name === 'local.config') return { mode: 'folder', status: 'ready', folderPath: 'C:\\Music', folderLabel: 'Music', albumCount: 1, truncated: false, error: null }
    if (name === 'local.library') return { configured: true, albums: [{ id: 'lBGPLAY000001', title: 'Background Album', artist: 'Artist', year: 2026, tracks: 1, discs: 1, hasCover: false }] }
    if (name === 'local.tracks') return { albumId: 'lBGPLAY000001', tracks: [{ id: 'tBGPLAY000001', title: 'Keep Playing', seconds: 180, codec: 'AAC', disc: 1, number: 1, trouble: null }] }
    return {}
  }

  const dom = createFakeDom(request)
  const docListeners = new Map()
  let rafRequests = 0
  let rafCancels = 0
  globalThis.document.hidden = false
  globalThis.document.addEventListener = (type, fn) => {
    const list = docListeners.get(type) ?? []
    list.push(fn)
    docListeners.set(type, list)
  }
  globalThis.document.removeEventListener = (type, fn) => {
    const list = docListeners.get(type)
    if (!list) return
    const idx = list.indexOf(fn)
    if (idx >= 0) list.splice(idx, 1)
  }
  globalThis.window.requestAnimationFrame = () => ++rafRequests
  globalThis.window.cancelAnimationFrame = () => { rafCancels++ }

  const { deps } = makeFakeDeps()
  const customDeps = {
    ...deps,
    createLocalPlayer: ({ listener }) => ({
      player: {
        play: async (albumId, trackId) => { listener.changed({ playing: true, albumId, trackId }) },
        pause: async () => { pauseCalls++; listener.changed({ playing: false }) },
        resume: async () => { listener.changed({ playing: true }) },
        skip: async () => {},
        stop: async () => { stopCalls++; listener.changed({ playing: false, albumId: null, trackId: null }) },
        volume() {},
        grab: () => true,
        turn() {},
        release() {},
        position: () => ({ at: 42, of: 180 })
      },
      dispose: async () => { disposeCalls++ }
    })
  }

  const panel = await mountShelfwornPanel(dom.root, { request, ...customDeps, nuclearPollMs: 0 })
  t.after(async () => {
    waitResolve?.()
    await panel.dispose()
    dom.restore()
  })

  await panel.playFocused(0)
  assert.equal(panel.getSnapshot().localPlaying, true)
  assert.equal(panel.getSnapshot().hasLocalAudioEngine, true)

  // Simulate user clicking away to another Orca sidebar tab (document.hidden = true)
  const rafBeforeHide = rafRequests
  globalThis.document.hidden = true
  for (const fn of docListeners.get('visibilitychange') ?? []) fn()

  assert.equal(pauseCalls, 0, 'hiding sidebar must NOT pause active playback')
  assert.equal(stopCalls, 0, 'hiding sidebar must NOT stop active playback')
  assert.equal(disposeCalls, 0, 'hiding sidebar must NOT dispose AudioWorklet player')
  assert.equal(panel.getSnapshot().localPlaying, true, 'playback remains active while sidebar is hidden')
  assert.ok(rafCancels >= 1, 'pending 3D rAF is cancelled while hidden to save GPU')
  assert.equal(rafRequests, rafBeforeHide, 'no new 3D rAF scheduled while hidden')

  // Simulate user clicking back to Shelfworn sidebar tab (document.hidden = false)
  globalThis.document.hidden = false
  for (const fn of docListeners.get('visibilitychange') ?? []) fn()
  assert.ok(rafRequests > rafBeforeHide, 'returning to sidebar immediately schedules a fresh 3D render')
})
