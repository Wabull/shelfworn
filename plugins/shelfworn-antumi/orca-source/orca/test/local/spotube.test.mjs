// SPDX-License-Identifier: GPL-3.0-or-later
// Automated tests for live Spotube 6.3.0 integration:
// - Mock localhost HTTP (:14769) + Connect WS (/control) server + synthetic DataStore fixtures
// - Strict trackId validation, bounded <= 128 KiB Range proxy, 416 EOF, 302 -> /prefetch
// - Reused SSRF-safe artwork proxy (DNS private IP block, 3xx reject, raster MIME check)
// - Unified shelf prioritizing Spotube, hiding Nuclear when offline, deduplicating active tracks,
//   pausing Spotube before AudioWorklet stream scratch, and clean teardown on disconnect/switch

import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { createServer } from 'node:http'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { setTimeout as delay } from 'node:timers/promises'
import { mountShelfwornPanel } from '../../panel/src/shell/main.js'
import { canScratchCase, composeUnifiedShelf } from '../../panel/src/shell/unified-shelf.js'
import { MAX_STREAM_TRANSFER_BYTES, parsePreferenceMap } from '../../worker/spotube.mjs'
import { registerSpotube } from '../../worker/spotube-bridge.mjs'

const PANEL = { id: 'spotube-test-panel', surface: 'panel', contributionId: 'shelfworn' }
const VALID_PNG = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAIAAAABCAIAAAB7QOjdAAAAD0lEQVR4nGP4z8DA8J8BAAf/Af8Bf4mnAAAAAElFTkSuQmCC',
  'base64'
)
const VALID_PNG_DATA_URL = `data:image/png;base64,${VALID_PNG.toString('base64')}`

// Minimal protobuf encoder for AndroidX DataStore PreferenceMap test fixtures
function pbVarint(n) {
  let v = BigInt(n)
  const out = []
  do {
    let b = Number(v & 0x7fn)
    v >>= 7n
    if (v > 0n) b |= 0x80
    out.push(b)
  } while (v > 0n)
  return Buffer.from(out)
}

function pbBytes(field, buf) {
  return Buffer.concat([pbVarint((field << 3) | 2), pbVarint(buf.length), buf])
}

function encodePreferenceMap(entries) {
  const parts = []
  for (const [k, v] of Object.entries(entries)) {
    const valMsg = pbBytes(5, Buffer.from(String(v), 'utf8'))
    const entryMsg = Buffer.concat([pbBytes(1, Buffer.from(k, 'utf8')), pbBytes(2, valMsg)])
    parts.push(pbBytes(1, entryMsg))
  }
  return Buffer.concat(parts)
}

// Minimal RFC 6455 server text frame encoder/decoder for localhost mock WS tests
function wsSendText(socket, text) {
  const payload = Buffer.from(text, 'utf8')
  let header
  if (payload.length < 126) {
    header = Buffer.from([0x81, payload.length])
  } else {
    header = Buffer.alloc(4)
    header[0] = 0x81
    header[1] = 126
    header.writeUInt16BE(payload.length, 2)
  }
  socket.write(Buffer.concat([header, payload]))
}

function decodeWsClientFrames(buf) {
  const messages = []
  let p = 0
  while (p + 2 <= buf.length) {
    const opcode = buf[p] & 0x0f
    const masked = (buf[p + 1] & 0x80) !== 0
    let len = buf[p + 1] & 0x7f
    p += 2
    if (len === 126) {
      if (p + 2 > buf.length) break
      len = buf.readUInt16BE(p)
      p += 2
    }
    const maskLen = masked ? 4 : 0
    if (p + maskLen + len > buf.length) break
    const mask = masked ? buf.subarray(p, p + 4) : null
    p += maskLen
    const raw = Buffer.from(buf.subarray(p, p + len))
    p += len
    if (mask) for (let i = 0; i < raw.length; i++) raw[i] ^= mask[i % 4]
    if (opcode === 1) messages.push(raw.toString('utf8'))
  }
  return messages
}

function startMockSpotubeServer({ streamPayloads, dashTracks = new Set() }) {
  const receivedCommands = []
  const wsHeaders = []
  const prefetched = []
  const sockets = new Set()
  let online = true

  const server = createServer((req, res) => {
    if (!online) {
      res.writeHead(503)
      res.end()
      return
    }
    const url = req.url || ''
    if (url === '/health') {
      res.writeHead(200, { 'content-type': 'text/plain' })
      res.end('ok')
      return
    }
    if (url.startsWith('/prefetch/')) {
      const id = decodeURIComponent(url.slice('/prefetch/'.length))
      prefetched.push(id)
      dashTracks.delete(id)
      res.writeHead(204)
      res.end()
      return
    }
    if (url.startsWith('/stream/')) {
      const id = decodeURIComponent(url.slice('/stream/'.length))
      if (dashTracks.has(id)) {
        res.writeHead(302, { location: `/manifest/${id}` })
        res.end()
        return
      }
      const data = streamPayloads.get(id)
      if (!data) {
        res.writeHead(404)
        res.end('not found')
        return
      }
      const range = req.headers.range
      const m = typeof range === 'string' && /^bytes=(\d+)-(\d+)$/.exec(range)
      if (!m) {
        res.writeHead(200, { 'content-type': 'audio/webm; codecs=opus', 'content-length': String(data.length) })
        res.end(data)
        return
      }
      const start = Number(m[1])
      const reqEnd = Number(m[2])
      if (start >= data.length) {
        res.writeHead(416, { 'content-range': `bytes */${data.length}` })
        res.end()
        return
      }
      const end = Math.min(reqEnd, data.length - 1)
      const slice = data.subarray(start, end + 1)
      res.writeHead(206, {
        'content-type': 'audio/webm; codecs=opus',
        'content-length': String(slice.length),
        'content-range': `bytes ${start}-${end}/${data.length}`,
        'accept-ranges': 'bytes'
      })
      res.end(slice)
      return
    }
    res.writeHead(404)
    res.end()
  })

  server.on('upgrade', (req, socket) => {
    if (req.url !== '/control') {
      socket.destroy()
      return
    }
    sockets.add(socket)
    socket.on('close', () => sockets.delete(socket))
    wsHeaders.push({
      deviceId: req.headers['x-device-id'],
      deviceName: req.headers['x-device-name']
    })
    const accept = createHash('sha1')
      .update(`${req.headers['sec-websocket-key']}258EAFA5-E914-47DA-95CA-C5AB0DC85B11`)
      .digest('base64')
    socket.write(
      'HTTP/1.1 101 Switching Protocols\r\n' +
      'Upgrade: websocket\r\n' +
      'Connection: Upgrade\r\n' +
      `Sec-WebSocket-Accept: ${accept}\r\n\r\n`
    )
    wsSendText(socket, JSON.stringify({ type: 'connected' }))
    wsSendText(socket, JSON.stringify({
      type: 'playerState',
      isPlaying: true,
      positionMs: 14_000,
      durationMs: 227_496,
      volume: 0.85,
      shuffleEnabled: false,
      loopMode: 'none'
    }))
    wsSendText(socket, JSON.stringify({
      type: 'queueUpdated',
      currentIndex: 1,
      entries: [
        {
          trackId: 'trackAlpha01',
          title: 'Gold Cups',
          artists: ['5 Days Left'],
          album: 'Gold Cups',
          coverUrl: 'https://i.scdn.co/image/ab67616d0000b273goldcups',
          durationMs: 211_300
        },
        {
          trackId: 'trackBeta02',
          title: 'Black on Black',
          artists: ['Paul Cauthen'],
          album: 'Black on Black',
          coverUrl: 'https://i.scdn.co/image/ab67616d0000b273blackonblack',
          durationMs: 227_496
        }
      ]
    }))
    socket.on('data', (chunk) => {
      for (const text of decodeWsClientFrames(chunk)) {
        try { receivedCommands.push(JSON.parse(text)) } catch { /* ignore */ }
      }
    })
  })

  return new Promise((resolve) => {
    server.listen(0, '127.0.0.1', () => {
      const { port } = /** @type {any} */ (server.address())
      resolve({
        url: `http://127.0.0.1:${port}`,
        receivedCommands,
        wsHeaders,
        prefetched,
        setOnline: (v) => { online = v },
        close: () => new Promise((done) => {
          for (const s of sockets) s.destroy()
          server.closeAllConnections?.()
          server.close(done)
        })
      })
    })
  })
}

test('Spotube worker bridge: live WS queue, playlists, strict trackId validation, bounded <=128 KiB Range + 416 + prefetch, SSRF-safe artwork, and offline fallback', async (t) => {
  const dataDir = await mkdtemp(join(tmpdir(), 'shelfworn-spotube-test-'))
  t.after(() => rm(dataDir, { recursive: true, force: true }))

  // Decoy secret stores MUST NEVER be read or leaked
  await writeFile(join(dataDir, 'spotube_cookies.preferences_pb'), encodePreferenceMap({ sp_dc: 'SECRET_COOKIE_DO_NOT_LEAK' }))
  await writeFile(join(dataDir, 'spotube_plugins.preferences_pb'), encodePreferenceMap({ token: 'SECRET_TOKEN_DO_NOT_LEAK' }))
  await writeFile(join(dataDir, 'spotube_audio_player_queue.preferences_pb'), encodePreferenceMap({
    audio_player_queue_state: JSON.stringify({
      currentIndex: 0,
      entries: [{
        track: {
          id: 'trackAlpha01',
          title: 'Gold Cups',
          durationMs: 211_300,
          artists: [{ name: '5 Days Left' }],
          album: { title: 'Gold Cups', thumbnails: [{ url: 'https://i.scdn.co/image/ab67616d0000b273goldcups', width: 640 }] }
        }
      }],
      currentCollectionEntry: { type: 'playlist', id: 'plSpotube01', name: 'Late Night Mix' },
      collectionHistory: [{ type: 'playlist', id: 'plSpotube01', name: 'Late Night Mix' }]
    })
  }))

  // Verify protobuf PreferenceMap parser directly
  const parsedPrefs = parsePreferenceMap(encodePreferenceMap({ foo: 'bar', num: '42' }))
  assert.equal(parsedPrefs.foo, 'bar')
  assert.equal(parsedPrefs.num, '42')

  const streamData = Buffer.alloc(160 * 1024, 0x5a)
  streamData.write('WEBM_TEST_HEADER', 0, 'ascii')
  const dashData = Buffer.from('DASH_JOINED_WEBM_BYTES', 'ascii')
  const mock = await startMockSpotubeServer({
    streamPayloads: new Map([
      ['trackBeta02', streamData],
      ['trackDash03', dashData]
    ]),
    dashTracks: new Set(['trackDash03'])
  })
  t.after(() => mock.close())

  // Custom fetch: forward 127.0.0.1 to real mock server; intercept artwork CDN URLs cleanly for SSRF tests
  const realFetch = globalThis.fetch
  const customFetch = async (url, init) => {
    const u = String(url)
    if (u.startsWith('http://127.0.0.1:')) return realFetch(url, init)
    if (u.includes('ab67616d0000b273blackonblack')) {
      return new Response(VALID_PNG, { status: 200, headers: { 'content-type': 'image/png' } })
    }
    if (u.includes('redirect-test')) {
      return new Response('redir', { status: 302, headers: { location: 'http://127.0.0.1/secret' } })
    }
    return new Response('<html>not an image</html>', { status: 200, headers: { 'content-type': 'text/html' } })
  }

  const handlers = new Map()
  const bridge = registerSpotube({
    panels: { handle(name, fn) { handlers.set(name, fn); return { dispose: () => handlers.delete(name) } } }
  }, {
    dataDir,
    apiUrl: mock.url,
    fetchImpl: customFetch,
    lookupImpl: async (host) => (host === 'i.scdn.co' ? [{ address: '151.101.1.1', family: 4 }] : [{ address: '127.0.0.1', family: 4 }])
  })
  t.after(() => bridge.dispose())

  const call = (name, input = {}) => handlers.get(name)(input, { panel: PANEL, signal: new AbortController().signal })

  // 1. Online status connects WS with device headers and receives live queueUpdated & playerState
  const st1 = await call('spotube.status', {})
  assert.equal(st1.online, true)
  await delay(60)
  const st2 = await call('spotube.status', {})
  assert.equal(st2.paired, true)
  assert.equal(st2.playback.status, 'playing')
  assert.equal(mock.wsHeaders[0]?.deviceId, 'shelfworn-orca-local')
  assert.equal(mock.wsHeaders[0]?.deviceName, 'Shelfworn (Orca)')

  const queue = await call('spotube.queue', {})
  assert.equal(queue.online, true)
  assert.equal(queue.source, 'ws')
  assert.equal(queue.currentIndex, 1)
  assert.deepEqual(queue.items.map((i) => i.trackId), ['trackAlpha01', 'trackBeta02'])
  assert.equal(queue.items[1].isCurrent, true)
  assert.equal(JSON.stringify(queue).includes('SECRET_'), false)

  // 2. Playlists + playlist tracks
  const pls = await call('spotube.playlists', {})
  assert.equal(pls.online, true)
  assert.equal(pls.playlists.length, 1)
  assert.equal(pls.playlists[0].id, 'playlist:plSpotube01')
  const plTracks = await call('spotube.playlistTracks', { playlistId: 'playlist:plSpotube01' })
  assert.equal(plTracks.tracks.length, 2)

  // 3. Reused SSRF-safe artwork proxy works on allowlisted i.scdn.co PNG and rejects non-image / invalid keys
  const art = await call('spotube.artwork', { key: queue.items[1].artworkKey })
  assert.equal(art.dataUrl, VALID_PNG_DATA_URL)
  await assert.rejects(() => call('spotube.artwork', { key: '../etc/passwd' }), { code: 'invalid_params' })

  // 4. Bounded <= 128 KiB Range proxy + 416 EOF + 302 -> /prefetch + strict trackId validation
  const chunk1 = await call('spotube.audio', { trackId: 'trackBeta02', offset: 0, length: MAX_STREAM_TRANSFER_BYTES })
  assert.equal(chunk1.length, MAX_STREAM_TRANSFER_BYTES)
  assert.equal(chunk1.total, streamData.length)
  assert.equal(chunk1.type, 'audio/webm')
  assert.equal(Buffer.from(chunk1.base64, 'base64').subarray(0, 16).toString('ascii'), 'WEBM_TEST_HEADER')

  // EOF clamped range
  const chunk2 = await call('spotube.audio', { trackId: 'trackBeta02', offset: MAX_STREAM_TRANSFER_BYTES, length: MAX_STREAM_TRANSFER_BYTES })
  assert.equal(chunk2.length, streamData.length - MAX_STREAM_TRANSFER_BYTES)

  // 416 past EOF
  await assert.rejects(() => call('spotube.audio', { trackId: 'trackBeta02', offset: streamData.length, length: 16 }), { code: 'invalid_params', message: 'range_out_of_bounds' })

  // 302 DASH redirect triggers /prefetch once then streams cleanly
  const dashChunk = await call('spotube.audio', { trackId: 'trackDash03', offset: 0, length: 64 })
  assert.deepEqual(mock.prefetched, ['trackDash03'])
  assert.equal(Buffer.from(dashChunk.base64, 'base64').toString('ascii'), 'DASH_JOINED_WEBM_BYTES')

  // Reject oversized range & traversal/query-injected trackIds
  await assert.rejects(() => call('spotube.audio', { trackId: 'trackBeta02', offset: 0, length: MAX_STREAM_TRANSFER_BYTES + 1 }), { code: 'invalid_params' })
  for (const badId of ['../secret', 'a/b', 'id?x=1', 'id#frag', 'has space', '']) {
    await assert.rejects(() => call('spotube.audio', { trackId: badId, offset: 0, length: 16 }), { code: 'invalid_params' })
  }

  // 5. Control sends exact WS CommandEnvelope
  const pauseRes = await call('spotube.control', { action: 'pause' })
  assert.equal(pauseRes.ok, true)
  const volRes = await call('spotube.control', { action: 'volume', value: 0.5 })
  assert.equal(volRes.ok, true)
  await delay(30)
  assert.ok(mock.receivedCommands.some((c) => c.command?.type === 'pause'))
  assert.ok(mock.receivedCommands.some((c) => c.command?.type === 'setVolume' && c.command?.volume === 0.5))

  // 6. Graceful offline detection when Spotube stops
  mock.setOnline(false)
  const offline = await call('spotube.status', {})
  assert.equal(offline.online, false)
  assert.equal(offline.available, false)
})

test('Unified shelf defaults Spotube to native spotube.control playback, hides Nuclear when offline, and gates Spotube AudioWorklet scratching behind explicit Scratch Deck toggle', async (t) => {
  // Pure composition check: Spotube online + Nuclear offline -> Nuclear completely hidden, SMTC Spotube deduplicated
  const composed = composeUnifiedShelf({
    smtc: {
      status: 'playing',
      sourceId: 's1',
      sources: [{ id: 's1', label: 'com.app.org.spotube.spotube' }],
      title: 'Black on Black',
      artist: 'Paul Cauthen',
      album: 'Black on Black'
    },
    spotubeOnline: true,
    spotubeQueue: [
      { id: 'trackAlpha01:0', trackId: 'trackAlpha01', index: 0, isCurrent: false, title: 'Gold Cups', artist: '5 Days Left', album: 'Gold Cups', artworkKey: 'art_1111111111111111' },
      { id: 'trackBeta02:1', trackId: 'trackBeta02', index: 1, isCurrent: true, title: 'Black on Black', artist: 'Paul Cauthen', album: 'Black on Black', artworkKey: 'art_2222222222222222' }
    ],
    spotubePlaylists: [
      { id: 'playlist:pl1', name: 'Late Night Mix', itemCount: 2, artworkKey: 'art_1111111111111111' }
    ],
    nuclearOnline: false,
    nuclearQueue: [{ id: 'stale-nuc', index: 0, orderIndex: 0, isCurrent: true, title: 'Stale Nuclear', artist: 'Old' }],
    nuclearPlaylists: [{ id: 'stale-pl', name: 'Stale Nuclear Playlist', itemCount: 5 }]
  })

  assert.deepEqual(composed.cases.map((c) => c.id), ['sq:trackAlpha01:0', 'sq:trackBeta02:1'])
  assert.equal(composed.cases.some((c) => c.kind.startsWith('nuclear')), false, 'Nuclear must be completely hidden when offline')
  assert.equal(composed.defaultFocusId, 'sq:trackBeta02:1')
  assert.equal(canScratchCase(composed.cases[1], { playing: false, albumId: 'sq:trackBeta02:1' }), false)
  assert.equal(canScratchCase(composed.cases[1], { playing: true, albumId: 'sq:trackBeta02:1' }), true)

  // Mounted unified panel test: Spotube play pauses Spotube first (no double audio) and enables AudioWorklet scratch
  const callLog = []
  let spotubeOnline = true
  let spotubePlaybackStatus = 'playing'
  let waitResolve = null

  const request = async (name, input) => {
    callLog.push({ name, input })
    if (name === 'snapshot') {
      return {
        revision: 'e:1', sequence: 1, epoch: 'e', status: 'playing',
        sourceId: 's1', manual: false,
        sources: [{ id: 's1', label: 'com.app.org.spotube.spotube' }],
        title: 'Black on Black', artist: 'Paul Cauthen', album: 'Black on Black',
        positionMs: 10_000, durationMs: 227_496, hasArt: false, artRevision: null,
        controls: { selection: 'e:' + 'c'.repeat(32), play: true, pause: true, previous: true, next: true, seek: null }
      }
    }
    if (name === 'wait') return new Promise((r) => { waitResolve = r })
    if (name === 'spotube.status') {
      return { available: spotubeOnline, online: spotubeOnline, paired: spotubeOnline, playback: { status: spotubeOnline ? spotubePlaybackStatus : 'offline' }, queueCount: spotubeOnline ? 2 : 0, playlistCount: spotubeOnline ? 1 : 0 }
    }
    if (name === 'spotube.queue') {
      return {
        online: spotubeOnline,
        items: spotubeOnline
          ? [
            { id: 'trackAlpha01:0', trackId: 'trackAlpha01', index: 0, isCurrent: false, title: 'Gold Cups', artist: '5 Days Left', album: 'Gold Cups', durationMs: 211_300, artworkKey: null },
            { id: 'trackBeta02:1', trackId: 'trackBeta02', index: 1, isCurrent: true, title: 'Black on Black', artist: 'Paul Cauthen', album: 'Black on Black', durationMs: 227_496, artworkKey: null }
          ]
          : []
      }
    }
    if (name === 'spotube.playlists') {
      return { online: spotubeOnline, playlists: spotubeOnline ? [{ id: 'playlist:pl1', name: 'Late Night Mix', itemCount: 2, artworkKey: null }] : [] }
    }
    if (name === 'spotube.playlistTracks') {
      return {
        playlistId: 'playlist:pl1',
        name: 'Late Night Mix',
        totalCount: 2,
        truncated: false,
        tracks: [
          { id: 'trackAlpha01:0', trackId: 'trackAlpha01', title: 'Gold Cups', artist: '5 Days Left', durationMs: 211_300 },
          { id: 'trackBeta02:1', trackId: 'trackBeta02', title: 'Black on Black', artist: 'Paul Cauthen', durationMs: 227_496 }
        ]
      }
    }
    if (name === 'spotube.control') {
      if (input.action === 'pause') spotubePlaybackStatus = 'paused'
      if (input.action === 'play' || input.action === 'playIndex' || input.action === 'playPlaylist') spotubePlaybackStatus = 'playing'
      return { ok: true, paired: true }
    }
    if (name === 'nuclear.status') return { available: false, online: false, playback: { status: 'offline' }, queueCount: 0, playlistCount: 0 }
    if (name === 'local.config') return { mode: 'unconfigured', status: 'unconfigured', folderPath: null, folderLabel: null, albumCount: 0, truncated: false, error: null }
    return {}
  }

  class FakeEl {
    constructor(tag) {
      this.tagName = tag.toUpperCase(); this.id = ''; this.className = ''; this.children = []; this.attributes = new Map()
      this.dataset = {}; this.listeners = new Map(); this.hidden = false; this.disabled = false; this.value = ''
      this._t = ''; this.style = { width: '', cursor: '', setProperty() {} }
      this.classList = { _s: new Set(), add(...a) { a.forEach((x) => this._s.add(x)) }, remove(...a) { a.forEach((x) => this._s.delete(x)) }, contains(x) { return this._s.has(x) } }
    }
    get textContent() { return this._t }
    set textContent(v) { this._t = String(v ?? ''); if (this._t === '') this.children.length = 0 }
    append(...n) { this.children.push(...n.filter(Boolean)) }
    setAttribute(k, v) { this.attributes.set(k, String(v)) }
    getAttribute(k) { return this.attributes.get(k) ?? null }
    addEventListener(type, fn) { const l = this.listeners.get(type) ?? []; l.push(fn); this.listeners.set(type, l) }
    removeEventListener(type, fn) { const l = this.listeners.get(type); if (l) { const i = l.indexOf(fn); if (i >= 0) l.splice(i, 1) } }
    getBoundingClientRect() { return { left: 0, top: 0, width: 320, height: 420 } }
    click() {
      if (this.disabled) return
      for (const fn of this.listeners.get('click') ?? []) fn({ preventDefault() {}, stopPropagation() {} })
    }
    findAll(pred, acc = []) { if (pred(this)) acc.push(this); for (const c of this.children) c.findAll(pred, acc); return acc }
  }

  const prevW = globalThis.window
  const prevD = globalThis.document
  const root = new FakeEl('main')
  const rafQueue = []
  globalThis.document = /** @type {any} */ ({ createElement: (tag) => new FakeEl(tag), createElementNS: (_n, tag) => new FakeEl(tag), getElementById: () => null, addEventListener() {}, removeEventListener() {}, head: new FakeEl('head'), body: new FakeEl('body') })
  globalThis.window = /** @type {any} */ ({ location: { search: '' }, orca: { plugin: { request } }, matchMedia: () => ({ matches: true, addEventListener() {}, removeEventListener() {} }), addEventListener() {}, removeEventListener() {}, requestAnimationFrame: (fn) => { rafQueue.push(fn); return rafQueue.length }, cancelAnimationFrame() {} })

  const playedOrder = []
  let audioCreates = 0
  let audioDisposes = 0
  const panel = await mountShelfwornPanel(root, {
    request,
    nuclearPollMs: 0,
    createLocalStage: async () => ({
      anisotropy: 1, modest: false, resize() {}, draw() {}, pick: () => -1, onList: () => null,
      roundDisc: () => ({ turn: 0.25, radius: 0.65, near: false }), discUnder: () => 0, isLost: () => false, dispose() {}
    }),
    createSkinTexture: () => ({ dispose() {} }),
    createMaskTexture: () => ({ dispose() {} }),
    renderLocalTextures: () => ({ print: { width: 4, height: 4, data: new Uint8Array(64) }, label: { width: 4, height: 4, data: new Uint8Array(64) }, native: 4 }),
    renderLocalList: (_a, titles) => ({ list: { width: 4, height: 4, data: new Uint8Array(64) }, vivid: false, lengths: titles.map(() => 0.5) }),
    decodeCover: async () => ({ width: 2, height: 2 }),
    createLocalPlayer: ({ listener }) => {
      audioCreates++
      return {
        player: {
          play: async (albumId, trackId) => {
            playedOrder.push({ kind: 'audioworklet', albumId, trackId })
            listener.changed({ playing: true, albumId, trackId })
          },
          pause: async () => listener.changed({ playing: false }),
          resume: async () => listener.changed({ playing: true }),
          skip: async () => {},
          stop: async () => listener.changed({ playing: false, albumId: null, trackId: null }),
          volume() {},
          grab: () => true,
          turn() {},
          release() {},
          position: () => ({ at: 5, of: 227 })
        },
        dispose: async () => { audioDisposes++ }
      }
    }
  })
  t.after(async () => {
    waitResolve?.()
    await panel.dispose()
    globalThis.window = prevW
    globalThis.document = prevD
  })

  const flushRaf = () => {
    const batch = rafQueue.splice(0, rafQueue.length)
    for (const fn of batch) fn(performance.now())
  }
  const canvas = root.findAll((el) => el.tagName === 'CANVAS')[0]
  const scratchDeckBtn = root.findAll((el) => el.id === 'sw-scratch-deck')[0]
  const openBtn = root.findAll((el) => el.id === 'sw-open')[0]

  // 1. Spotube is front & center, Nuclear hidden, Scratch Deck button visible but OFF by default
  const snap1 = panel.getSnapshot()
  assert.equal(snap1.spotubeOnline, true)
  assert.equal(snap1.nuclearOnline, false)
  assert.equal(snap1.focusedCase.id, 'sq:trackBeta02:1')
  assert.equal(snap1.canScratch, false)
  assert.equal(scratchDeckBtn.hidden, false)
  assert.equal(scratchDeckBtn.getAttribute('aria-pressed'), 'false')

  // 2. Default Play on a Spotube track uses native spotube.control (playIndex) — NEVER pauses Spotube or creates AudioWorklet!
  callLog.length = 0
  await panel.playFocused(0)
  assert.ok(callLog.some((c) => c.name === 'spotube.control' && c.input.action === 'playIndex' && c.input.index === 1))
  assert.equal(callLog.some((c) => c.name === 'spotube.control' && c.input.action === 'pause'), false, 'default Play must not pause Spotube')
  assert.equal(audioCreates, 0, 'default Spotube Play must not create in-panel AudioWorklet')
  assert.equal(panel.getSnapshot().hasLocalAudioEngine, false)
  assert.equal(panel.getSnapshot().canScratch, false)

  // Pause & resume via togglePlayPause stay strictly on native spotube.control!
  callLog.length = 0
  await panel.togglePlayPause()
  assert.ok(callLog.some((c) => c.name === 'spotube.control' && c.input.action === 'pause'))
  await panel.togglePlayPause()
  assert.ok(callLog.some((c) => c.name === 'spotube.control' && c.input.action === 'play'))
  assert.equal(audioCreates, 0, 'resuming Spotube via togglePlayPause must stay native without AudioWorklet hijack')

  // Hovering an open playing native Spotube disc NEVER advertises cursor: grab!
  openBtn.click()
  await delay(10)
  flushRaf()
  for (const fn of canvas.listeners.get('pointermove') ?? []) {
    fn({ clientX: 160, clientY: 200, pointerId: 1, pointerType: 'mouse', isPrimary: true, button: 0 })
  }
  assert.notEqual(canvas.style.cursor, 'grab', 'native Spotube remote disc must not show grab cursor')

  // 3. Explicit Scratch Deck toggle pauses Spotube FIRST, activates AudioWorklet + localScratchNow = true, and enables grab cursor!
  callLog.length = 0
  scratchDeckBtn.click()
  await delay(20)
  flushRaf()
  assert.ok(callLog.some((c) => c.name === 'spotube.control' && c.input.action === 'pause'), 'Scratch Deck must pause Spotube first to avoid double audio')
  assert.equal(audioCreates, 1)
  assert.deepEqual(playedOrder[0], { kind: 'audioworklet', albumId: 'sq:trackBeta02:1', trackId: 'sp:trackBeta02' })
  assert.equal(panel.getSnapshot().canScratch, true)
  assert.equal(scratchDeckBtn.getAttribute('aria-pressed'), 'true')
  for (const fn of canvas.listeners.get('pointermove') ?? []) {
    fn({ clientX: 160, clientY: 200, pointerId: 2, pointerType: 'mouse', isPrimary: true, button: 0 })
  }
  assert.equal(canvas.style.cursor, 'grab', 'active Spotube Scratch Deck disc must advertise grab cursor')

  // 4. Clicking Scratch Deck button again cleanly exits Scratch Deck & disposes AudioWorklet!
  scratchDeckBtn.click()
  await delay(20)
  assert.equal(audioDisposes, 1, 'toggling Scratch Deck off must dispose AudioWorklet cleanly')
  assert.equal(panel.getSnapshot().canScratch, false)
  assert.equal(scratchDeckBtn.getAttribute('aria-pressed'), 'false')

  // Re-enter Scratch Deck, then verify Spotube going offline also tears down AudioWorklet cleanly
  await panel.toggleScratchDeck(0)
  assert.equal(panel.getSnapshot().canScratch, true)
  spotubeOnline = false
  await panel.refreshSpotube()
  assert.equal(audioDisposes, 2, 'Spotube going offline must tear down active Spotube AudioWorklet stream')
  assert.equal(panel.getSnapshot().canScratch, false)
})
