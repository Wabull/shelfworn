// SPDX-License-Identifier: GPL-3.0-or-later
// Automated tests for the 3-source (Queue / Playlists / Local) 3D jewel-case shelf,
// verifying Nuclear Queue & Playlist rendering on src/stage.js, click-to-play,
// startIndex playback, GPU texture & AudioWorklet teardown, poll cleanup, and offline fallback.

import assert from 'node:assert/strict'
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { createServer } from 'node:http'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { mountLocalPanel } from '../../panel/src/local/main.js'
import { registerNuclear } from '../../worker/nuclear-bridge.mjs'

const VALID_PNG_B64 = 'iVBORw0KGgoAAAANSUhEUgAAAAIAAAABCAIAAAB7QOjdAAAAD0lEQVR4nGP4z8DA8J8BAAf/Af8Bf4mnAAAAAElFTkSuQmCC'
const VALID_PNG_BYTES = Buffer.from(VALID_PNG_B64, 'base64')
const PLAYLIST_ID_1 = '82dcfc6a-e817-4a58-ae2f-ea5438da59a5'
const PUBLIC_DNS_LOOKUP = async () => [{ address: '151.101.1.1', family: 4 }]

const LOCAL_ALBUM = {
  id: 'lAAAAAAAAAAAA',
  title: 'Glass Harbor',
  artist: 'Aurelia Quartet',
  year: 2021,
  tracks: 2,
  discs: 1,
  hasCover: true
}

const LOCAL_TRACKS = [
  { id: 'tAAAAAAAAAA01', title: 'Morning Tide', seconds: 60, codec: 'WAV', disc: 1, number: 1, trouble: null },
  { id: 'tAAAAAAAAAA02', title: 'Lantern Drift', seconds: 50, codec: 'WAV', disc: 1, number: 2, trouble: null }
]

function makeTrack(title, artist, album, coverUrl) {
  return {
    title,
    artists: [{ name: artist, roles: ['main'], source: { provider: 'itunes', id: `artist:${artist}` } }],
    album: { title: album, artwork: { items: [{ purpose: 'cover', url: coverUrl }] } },
    artwork: { items: [{ purpose: 'thumbnail', url: coverUrl }] },
    durationMs: 210_000,
    source: { provider: 'itunes', id: `itunes:${title}` }
  }
}

async function createNuclearFixtureDir(t) {
  const dir = await mkdtemp(join(tmpdir(), 'shelfworn-nuc-shelf-'))
  t.after(() => rm(dir, { recursive: true, force: true }))
  const playlistsDir = join(dir, 'playlists')
  await mkdir(playlistsDir, { recursive: true })
  const t1 = makeTrack('Hold On', 'Ren', 'Sick Boi', 'https://image-cdn-fa.spotifycdn.com/c1.png')
  const t2 = makeTrack('Clouds', 'Schur', 'Dark Alt EP', 'https://i.scdn.co/c2.png')
  const t3 = makeTrack('Chalk Outlines', 'Ren', 'Single', 'https://is1-ssl.mzstatic.com/c3.png')

  await writeFile(join(playlistsDir, 'index.json'), JSON.stringify({
    entries: [{
      kind: 'playlist',
      id: PLAYLIST_ID_1,
      name: 'Ren and Schur Mix',
      itemCount: 3,
      totalDurationMs: 630_000,
      artwork: { items: [{ purpose: 'cover', url: 'https://i.ytimg.com/pl1.png' }] }
    }]
  }))
  await writeFile(join(playlistsDir, `${PLAYLIST_ID_1}.json`), JSON.stringify({
    playlist: {
      id: PLAYLIST_ID_1,
      name: 'Ren and Schur Mix',
      items: [
        { id: 'p-1', track: t1 },
        { id: 'p-2', track: t2 },
        { id: 'p-3', track: t3 }
      ]
    }
  }))
  return { dir }
}

async function startMockNuclear(t, { online = true } = {}) {
  const requests = []
  const state = {
    online,
    playback: { status: 'playing', duration: 210, seek: 30 },
    settings: { shuffle: false, repeat: 'off' },
    queue: {
      currentIndex: 1,
      items: [
        { id: 'q-z', track: makeTrack('Zebra Song', 'Zed Artist', 'Zed Album', 'https://is1-ssl.mzstatic.com/z.png') },
        { id: 'q-a', track: makeTrack('Alpha Track', 'Alpha Artist', 'Alpha Album', 'https://image-cdn-fa.spotifycdn.com/a.png') },
        { id: 'q-m', track: makeTrack('Middle Jam', 'Mid Artist', 'Mid Album', 'https://i.scdn.co/m.png') }
      ],
      playOrder: { currentIndex: 1, itemIds: ['q-m', 'q-a', 'q-z'] }
    },
    playlists: [{
      kind: 'playlist',
      id: PLAYLIST_ID_1,
      name: 'Ren and Schur Mix',
      itemCount: 3,
      totalDurationMs: 630_000,
      artwork: { items: [{ purpose: 'cover', url: 'https://i.ytimg.com/pl1.png' }] }
    }]
  }

  const server = createServer((req, res) => {
    const chunks = []
    req.on('data', (c) => chunks.push(c))
    req.on('end', () => {
      const raw = Buffer.concat(chunks).toString('utf8')
      let body = null
      if (raw) { try { body = JSON.parse(raw) } catch { body = raw } }
      requests.push({ method: req.method, url: req.url, body })
      if (!state.online) {
        res.writeHead(503, { 'Content-Type': 'application/json' })
        res.end(JSON.stringify({ status: 'offline' }))
        return
      }
      const send = (obj) => {
        res.writeHead(200, { 'Content-Type': 'application/json' })
        res.end(JSON.stringify(obj))
      }
      if (req.method === 'GET' && req.url === '/api/health') return send({ status: 'ok' })
      if (req.method === 'GET' && req.url === '/api/playback') return send(state.playback)
      if (req.method === 'GET' && req.url === '/api/queue') return send(state.queue)
      if (req.method === 'GET' && req.url === '/api/playlists') return send(state.playlists)
      if (req.method === 'GET' && req.url === '/api/settings') return send(state.settings)
      if (req.method === 'POST') return send({ ok: true })
      res.writeHead(404)
      res.end()
    })
  })
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve))
  const port = server.address().port
  t.after(() => {
    server.closeAllConnections?.()
    return new Promise((resolve) => server.close(() => resolve()))
  })
  return { apiUrl: `http://127.0.0.1:${port}`, requests, state }
}

function installFakeDom(requestFn) {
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
      this.width = 72
      this.height = 72
      this._textContent = ''
      this.style = { cursor: '', setProperty() {} }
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
    getContext() {
      return {
        clearRect() {},
        drawImage() {},
        imageSmoothingEnabled: true,
        imageSmoothingQuality: 'high'
      }
    }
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

function makeDeps() {
  let texturesCreated = 0
  let texturesDisposed = 0
  let localPlayerCreates = 0
  let localPlayerDisposes = 0
  let lidListsPainted = []

  const deps = {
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
    createSkinTexture: () => {
      texturesCreated++
      return { dispose: () => { texturesDisposed++ } }
    },
    createMaskTexture: () => {
      texturesCreated++
      return { dispose: () => { texturesDisposed++ } }
    },
    renderLocalTextures: () => ({
      print: { width: 4, height: 4, data: new Uint8Array(64) },
      label: { width: 4, height: 4, data: new Uint8Array(64) },
      native: 4
    }),
    renderLocalList: (album, titles) => {
      lidListsPainted.push({ albumId: album.id, titles: [...titles] })
      return {
        list: { width: 4, height: 4, data: new Uint8Array(64) },
        vivid: false,
        lengths: titles.map(() => 0.5)
      }
    },
    decodeCover: async (url) => ({ width: 2, height: 2, src: url }),
    createLocalPlayer: () => {
      localPlayerCreates++
      return {
        player: {
          play: async () => {},
          pause: async () => {},
          resume: async () => {},
          skip: async () => {},
          stop: async () => {},
          volume() {},
          grab: () => true,
          turn() {},
          release() {},
          position: () => null
        },
        dispose: async () => { localPlayerDisposes++ }
      }
    }
  }
  return {
    deps,
    stats: () => ({ texturesCreated, texturesDisposed, localPlayerCreates, localPlayerDisposes, lidListsPainted })
  }
}

test('3D shelf switches cleanly across Local, Nuclear Queue, and Nuclear Playlists with texture/audio teardown, playOrder, startIndex, and poll cleanup', async (t) => {
  const fixture = await createNuclearFixtureDir(t)
  const mock = await startMockNuclear(t, { online: true })

  const handlers = new Map()
  const orca = {
    panels: {
      handle(name, fn) {
        handlers.set(name, fn)
        return { dispose: () => handlers.delete(name) }
      }
    }
  }
  const nuclear = registerNuclear(orca, {
    apiUrl: mock.apiUrl,
    dataDir: fixture.dir,
    lookupImpl: PUBLIC_DNS_LOOKUP,
    artworkFetchImpl: async () => new Response(VALID_PNG_BYTES, { status: 200, headers: { 'content-type': 'image/png' } })
  })
  t.after(() => nuclear.dispose())

  const smtcCalls = []
  const request = async (name, input, opts) => {
    if (['snapshot', 'wait', 'artwork', 'select', 'control'].includes(name)) {
      smtcCalls.push(name)
      throw new Error('SMTC must not be invoked by 3D shelf')
    }
    if (name.startsWith('nuclear.')) {
      return handlers.get(name)(input, {
        panel: { id: 'p-1', surface: 'panel', contributionId: 'shelfworn' },
        signal: opts?.signal ?? new AbortController().signal
      })
    }
    if (name === 'local.config') {
      return { mode: 'sample', status: 'ready', folderPath: null, folderLabel: 'Bundled sample', albumCount: 1, truncated: false, error: null }
    }
    if (name === 'local.library') return { configured: true, albums: [LOCAL_ALBUM] }
    if (name === 'local.tracks') return { albumId: LOCAL_ALBUM.id, tracks: LOCAL_TRACKS }
    if (name === 'local.cover') return { albumId: LOCAL_ALBUM.id, dataUrl: `data:image/png;base64,${VALID_PNG_B64}`, mime: 'image/png', bytes: VALID_PNG_BYTES.length }
    throw new Error(`Unexpected RPC ${name}`)
  }

  const { root, restore } = installFakeDom(request)
  const { deps, stats } = makeDeps()

  const panel = await mountLocalPanel(root, { ...deps, nuclearPollMs: 30 })
  t.after(async () => {
    await panel.dispose()
    restore()
  })

  // 1. Starts in Local mode with local audio player created.
  assert.equal(panel.getSnapshot().source, 'local')
  assert.equal(panel.getSnapshot().album.id, LOCAL_ALBUM.id)
  assert.equal(stats().localPlayerCreates, 1)
  assert.equal(stats().localPlayerDisposes, 0)

  // 2. Switch to Nuclear Queue -> disposes local AudioWorklet player & previous GPU textures,
  //    renders 1 case per queue track in exact playOrder, focused on Nuclear's active track.
  const queueSnap = await panel.switchSource('queue')
  assert.equal(queueSnap.source, undefined) // flow snapshot
  assert.equal(panel.getSnapshot().source, 'queue')
  assert.equal(stats().localPlayerDisposes, 1)
  assert.ok(stats().texturesDisposed > 0, 'Local GPU textures must be disposed on switch')
  assert.deepEqual(queueSnap.albums.map((a) => a.id), ['nq:q-m', 'nq:q-a', 'nq:q-z'])
  assert.equal(queueSnap.album.id, 'nq:q-a') // focused on currentIndex!
  assert.equal(queueSnap.albumIndex, 1)

  // Clicking Play / opening & playing in Queue mode calls nuclear.playQueueIndex & nuclear.control (never local audio!)
  mock.requests.length = 0
  await panel.flow.selectAlbum('nq:q-m', { open: true })
  await panel.flow.playIndex(0)
  assert.ok(mock.requests.some((r) => r.method === 'POST' && r.url === '/api/queue/go-to' && r.body?.index === 2))
  assert.ok(mock.requests.some((r) => r.method === 'POST' && r.url === '/api/playback/play'))

  mock.requests.length = 0
  panel.applyVolume(0.45)
  await new Promise((r) => setTimeout(r, 25))
  assert.ok(mock.requests.some((r) => r.method === 'POST' && r.url === '/api/playback/volume' && r.body?.volume === 0.45))

  // 3. Switch to Nuclear Playlists -> renders playlist as 3D case, opening paints tracks on lid,
  //    playing track #3 calls nuclear.playPlaylist with startIndex: 2!
  const beforePlaylistTextures = stats().texturesDisposed
  const plSnap = await panel.switchSource('playlists')
  assert.equal(panel.getSnapshot().source, 'playlists')
  assert.ok(stats().texturesDisposed > beforePlaylistTextures, 'Queue GPU textures must be disposed on switch')
  assert.equal(plSnap.albums.length, 1)
  assert.equal(plSnap.album.id, `np:${PLAYLIST_ID_1}`)
  assert.equal(plSnap.tracks.length, 3)

  // Open playlist case -> paints tracks on translucent lid via renderLocalList
  const openBtn = root.findAll((el) => el.id === 'local-open')[0]
  openBtn.click()
  await new Promise((r) => setTimeout(r, 20))
  assert.ok(stats().lidListsPainted.some((l) => l.albumId === `np:${PLAYLIST_ID_1}` && l.titles.length === 3))

  mock.requests.length = 0
  await panel.flow.playIndex(2)
  assert.ok(mock.requests.some((r) => r.method === 'POST' && r.url === '/api/queue/clear'))
  assert.ok(mock.requests.some((r) => r.method === 'POST' && r.url === '/api/queue/add'))
  assert.ok(mock.requests.some((r) => r.method === 'POST' && r.url === '/api/queue/go-to' && r.body?.index === 2))
  assert.equal(stats().localPlayerCreates, 1, 'local audio player must never be recreated in Nuclear modes')

  // 4. Switch back to Local -> stops Nuclear polling cleanly and recreates local player.
  await panel.switchSource('local')
  assert.equal(panel.getSnapshot().source, 'local')
  assert.equal(stats().localPlayerCreates, 2)
  // Allow any pre-switch shared probe batch to finish, then confirm zero new polls fire (> 4x pollMs).
  await new Promise((r) => setTimeout(r, 40))
  const reqCountAfterReturn = mock.requests.length
  await new Promise((r) => setTimeout(r, 130))
  assert.equal(mock.requests.length, reqCountAfterReturn, 'Nuclear polling must not leak after switching back to Local')
  assert.equal(smtcCalls.length, 0)
})

test('3D shelf starting directly in Queue mode never creates local AudioWorklet player and shows clean offline empty state when Nuclear is closed', async (t) => {
  const fixture = await createNuclearFixtureDir(t)
  const mock = await startMockNuclear(t, { online: false })

  const handlers = new Map()
  const orca = {
    panels: {
      handle(name, fn) {
        handlers.set(name, fn)
        return { dispose: () => handlers.delete(name) }
      }
    }
  }
  const nuclear = registerNuclear(orca, {
    apiUrl: mock.apiUrl,
    dataDir: fixture.dir,
    lookupImpl: PUBLIC_DNS_LOOKUP
  })
  t.after(() => nuclear.dispose())

  const request = async (name, input, opts) => {
    if (name.startsWith('nuclear.')) {
      return handlers.get(name)(input, {
        panel: { id: 'p-2', surface: 'panel', contributionId: 'shelfworn' },
        signal: opts?.signal ?? new AbortController().signal
      })
    }
    if (name === 'local.config') {
      return { mode: 'sample', status: 'ready', folderPath: null, folderLabel: 'Bundled sample', albumCount: 1, truncated: false, error: null }
    }
    if (name === 'local.library') return { configured: true, albums: [LOCAL_ALBUM] }
    if (name === 'local.tracks') return { albumId: LOCAL_ALBUM.id, tracks: LOCAL_TRACKS }
    if (name === 'local.cover') return { albumId: LOCAL_ALBUM.id, dataUrl: null, mime: null, bytes: 0 }
    throw new Error(`Unexpected RPC ${name}`)
  }

  const { root, restore } = installFakeDom(request)
  const { deps, stats } = makeDeps()

  const panel = await mountLocalPanel(root, { ...deps, initialSource: 'queue', nuclearPollMs: 0 })
  t.after(async () => {
    await panel.dispose()
    restore()
  })

  // Never created local audio player in Nuclear mode!
  assert.equal(stats().localPlayerCreates, 0)
  const snap = panel.getSnapshot()
  assert.equal(snap.source, 'queue')
  assert.equal(snap.albums.length, 0)
  assert.match(snap.notice, /Nuclear is not running/i)

  // Playlists mode offline shows the same helpful empty state without crashing.
  await panel.switchSource('playlists')
  assert.equal(panel.getSnapshot().albums.length, 0)
  assert.match(panel.getSnapshot().notice, /Nuclear is not running/i)

  // Clicking "Switch to Local" recovers immediately into Local library.
  const toLocalBtn = root.findAll((el) => el.textContent === 'Switch to Local')[0]
  assert.ok(toLocalBtn, 'offline empty state renders Switch to Local button')
  toLocalBtn.click()
  await new Promise((r) => setTimeout(r, 30))
  assert.equal(panel.getSnapshot().source, 'local')
  assert.equal(panel.getSnapshot().album.id, LOCAL_ALBUM.id)
  assert.equal(stats().localPlayerCreates, 1)
})
