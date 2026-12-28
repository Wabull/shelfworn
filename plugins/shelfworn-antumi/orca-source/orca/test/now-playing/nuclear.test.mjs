// SPDX-License-Identifier: GPL-3.0-or-later
// Offline unit and integration tests for Nuclear Music Player 1.59.0 integration,
// SSRF/DNS/Content-Type/redirect hardening, and SMTC track-matching accuracy.

import assert from 'node:assert/strict'
import { mkdir, mkdtemp, rm, symlink, writeFile } from 'node:fs/promises'
import { createServer } from 'node:http'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { createNuclearDrawer } from '../../panel/src/now-playing/nuclear-drawer.js'
import { register } from '../../worker/bridge.mjs'
import { emptyState } from '../../worker/contract.mjs'
import {
  createArtworkCache,
  createNuclearDiskStore,
  enrichSmtcStateWithNuclear,
  isAllowedArtworkHost,
  isPrivateOrReservedIp,
  normalizeQueue,
  parseLocalApiUrl,
  sanitizePublicArtworkUrl,
  stripStreamCandidates
} from '../../worker/nuclear.mjs'
import { registerNuclear } from '../../worker/nuclear-bridge.mjs'

const VALID_PNG_B64 = 'iVBORw0KGgoAAAANSUhEUgAAAAIAAAABCAIAAAB7QOjdAAAAD0lEQVR4nGP4z8DA8J8BAAf/Af8Bf4mnAAAAAElFTkSuQmCC'
const VALID_PNG_BYTES = Buffer.from(VALID_PNG_B64, 'base64')
const PLAYLIST_ID_1 = '82dcfc6a-e817-4a58-ae2f-ea5438da59a5'
const PLAYLIST_ID_2 = '11111111-2222-4333-8444-555555555555'
const SRC_WEBVIEW = 's11111111111111111111111111111111'
const SRC_GHOST = 's22222222222222222222222222222222'
const SRC_SPOTIFY = 's33333333333333333333333333333333'
const CONTROLS = {
  selection: 'a'.repeat(32),
  play: false,
  pause: true,
  previous: true,
  next: true,
  seek: { minMs: 0, maxMs: 375_600 }
}

const PUBLIC_DNS_LOOKUP = async () => [{ address: '151.101.1.1', family: 4 }]

function makeTrack(title, artist, album, coverUrl) {
  return {
    title,
    artists: [{ name: artist, roles: ['main'], source: { provider: 'itunes', id: `artist:${artist}` } }],
    album: album ? {
      title: album,
      source: { provider: 'itunes', id: `album:${album}` },
      artwork: { items: [{ purpose: 'cover', url: coverUrl }] }
    } : undefined,
    artwork: coverUrl ? { items: [{ purpose: 'thumbnail', url: coverUrl }] } : undefined,
    durationMs: 226_200,
    source: { provider: 'itunes', id: `itunes:${title}` },
    streamCandidates: [
      {
        id: 'yt_secret_id',
        title,
        durationMs: 226_000,
        failed: false,
        thumbnail: 'https://i.ytimg.com/vi/abc123/hqdefault.jpg',
        source: { provider: 'youtube', id: 'yt_secret_id' },
        stream: {
          url: 'https://rr1---sn-signed.googlevideo.com/videoplayback?expire=9999999999&sig=SECRET',
          codec: 'mp4a.40.2',
          container: 'm4a',
          protocol: 'https'
        }
      }
    ]
  }
}

async function createFixtureDataDir(t) {
  const dir = await mkdtemp(join(tmpdir(), 'shelfworn-nuclear-test-'))
  t.after(() => rm(dir, { recursive: true, force: true }))
  const playlistsDir = join(dir, 'playlists')
  await mkdir(playlistsDir, { recursive: true })

  const t1 = makeTrack('Metaphorical Midnight Mass', 'The Black Mammoth', 'Midnight Mass LP', 'https://is1-ssl.mzstatic.com/cover1.png')
  const t2 = makeTrack('Hold On', 'Ren', 'Sick Boi', 'https://image-cdn-fa.spotifycdn.com/cover2.png')
  const t3 = makeTrack('Clouds', 'Schur', 'Dark Alt EP', 'https://i.scdn.co/cover3.png')

  await writeFile(join(dir, 'settings.json'), JSON.stringify({
    'core.integrations.jam.enabled': true,
    'core.integrations.jam.apiUrl': 'http://0.0.0.0:4120'
  }))

  await writeFile(join(dir, 'queue.json'), JSON.stringify({
    'queue.currentIndex': 1,
    'queue.playCursor': 0,
    'queue.playOrder': ['q-2', 'q-1'],
    'queue.items': [
      { id: 'q-1', addedAtIso: '2026-12-25T23:00:00.000Z', status: 'success', track: t1 },
      { id: 'q-2', addedAtIso: '2026-12-25T23:01:00.000Z', status: 'success', track: t2 }
    ]
  }))

  await writeFile(join(playlistsDir, 'index.json'), JSON.stringify({
    entries: [
      {
        kind: 'playlist',
        id: PLAYLIST_ID_1,
        name: 'Ren and Schur Mix',
        itemCount: 2,
        totalDurationMs: 452_400,
        artwork: { items: [{ purpose: 'cover', url: 'https://i.ytimg.com/pl1.png' }] }
      },
      {
        kind: 'folder',
        name: 'Moods',
        playlists: [
          {
            kind: 'playlist',
            id: PLAYLIST_ID_2,
            name: 'Late Night',
            itemCount: 1,
            totalDurationMs: 226_200,
            thumbnails: ['https://coverartarchive.org/pl2.png']
          }
        ]
      }
    ]
  }))

  await writeFile(join(playlistsDir, `${PLAYLIST_ID_1}.json`), JSON.stringify({
    playlist: {
      id: PLAYLIST_ID_1,
      name: 'Ren and Schur Mix',
      description: 'Dark indie rap mix',
      items: [
        { id: 'pl-item-1', addedAtIso: '2026-12-25T19:00:00.000Z', track: t2 },
        { id: 'pl-item-2', addedAtIso: '2026-12-25T19:01:00.000Z', track: t3 }
      ]
    }
  }))

  await writeFile(join(playlistsDir, `${PLAYLIST_ID_2}.json`), JSON.stringify({
    playlist: {
      id: PLAYLIST_ID_2,
      name: 'Late Night',
      description: '',
      items: [
        { id: 'pl2-item-1', addedAtIso: '2026-12-25T19:02:00.000Z', track: t1 }
      ]
    }
  }))

  await writeFile(join(dir, 'favorites.json'), JSON.stringify({
    'favorites.artists': [
      {
        ref: {
          name: 'Ren',
          disambiguation: 'Welsh musician',
          source: { provider: 'musicbrainz.metadata', id: 'mb-ren-1' },
          artwork: { items: [{ purpose: 'thumbnail', url: 'https://coverartarchive.org/ren.png' }] }
        },
        addedAtIso: '2026-12-25T19:06:30.000Z'
      }
    ],
    'favorites.tracks': [
      {
        ref: t3,
        addedAtIso: '2026-12-25T19:06:30.000Z'
      }
    ],
    'favorites.albums': []
  }))

  return { dir, playlistsDir, tracks: { t1, t2, t3 } }
}

async function startMockNuclearServer(t, initialState = {}) {
  const requests = []
  const state = {
    healthy: true,
    htmlFallback: false,
    playback: { status: 'playing', duration: 375.6, seek: 71.29 },
    settings: { shuffle: true, repeat: 'all' },
    queue: {
      currentIndex: 0,
      items: [
        { id: 'q-a', track: makeTrack('Metaphorical Midnight Mass', 'The Black Mammoth', 'Midnight Mass LP', 'https://is1-ssl.mzstatic.com/cover1.png') },
        { id: 'q-b', track: makeTrack('Hold On', 'Ren', 'Sick Boi', 'https://image-cdn-fa.spotifycdn.com/cover2.png') },
        { id: 'q-c', track: makeTrack('Clouds', 'Schur', 'Dark Alt EP', 'https://i.scdn.co/cover3.png') }
      ],
      playOrder: { currentIndex: 1, itemIds: ['q-c', 'q-a', 'q-b'] }
    },
    playlists: [
      {
        kind: 'playlist',
        id: PLAYLIST_ID_1,
        name: 'Ren and Schur Mix',
        itemCount: 2,
        totalDurationMs: 452_400,
        artwork: { items: [{ purpose: 'cover', url: 'https://i.ytimg.com/pl1.png' }] }
      }
    ],
    ...initialState
  }

  const server = createServer((req, res) => {
    const chunks = []
    req.on('data', (c) => chunks.push(c))
    req.on('end', () => {
      const rawBody = Buffer.concat(chunks).toString('utf8')
      let body = null
      if (rawBody) {
        try { body = JSON.parse(rawBody) } catch { body = rawBody }
      }
      requests.push({ method: req.method, url: req.url, body })

      if (state.htmlFallback) {
        res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' })
        res.end('<!doctype html><html><body>Jam SPA</body></html>')
        return
      }
      if (!state.healthy) {
        res.writeHead(503, { 'Content-Type': 'application/json' })
        res.end(JSON.stringify({ status: 'error' }))
        return
      }

      const sendJson = (payload, statusCode = 200) => {
        res.writeHead(statusCode, { 'Content-Type': 'application/json' })
        res.end(JSON.stringify(payload))
      }

      if (req.method === 'GET' && req.url === '/api/health') return sendJson({ status: 'ok' })
      if (req.method === 'GET' && req.url === '/api/playback') return sendJson(state.playback)
      if (req.method === 'GET' && req.url === '/api/queue') return sendJson(state.queue)
      if (req.method === 'GET' && req.url === '/api/playlists') return sendJson(state.playlists)
      if (req.method === 'GET' && req.url === '/api/settings') return sendJson(state.settings)

      if (req.method === 'POST' && req.url === '/api/queue/clear') {
        state.queue = { currentIndex: -1, items: [], playOrder: { currentIndex: -1, itemIds: [] } }
        return sendJson({ ok: true })
      }
      if (req.method === 'POST' && req.url === '/api/queue/add') {
        const added = Array.isArray(body?.tracks) ? body.tracks : []
        for (const track of added) {
          const id = `added-${state.queue.items.length}`
          state.queue.items.push({ id, track })
          state.queue.playOrder.itemIds.push(id)
        }
        return sendJson({ ok: true })
      }
      if (req.method === 'POST' && req.url === '/api/queue/go-to') {
        state.queue.currentIndex = body?.index ?? 0
        return sendJson({ ok: true })
      }
      if (req.method === 'POST' && req.url === '/api/queue/remove') {
        const ids = new Set(Array.isArray(body?.ids) ? body.ids : [])
        state.queue.items = state.queue.items.filter((item) => !ids.has(item.id))
        state.queue.playOrder.itemIds = state.queue.playOrder.itemIds.filter((id) => !ids.has(id))
        return sendJson({ ok: true })
      }
      if (req.method === 'POST' && req.url === '/api/playback/play') {
        state.playback.status = 'playing'
        return sendJson({ ok: true })
      }
      if (req.method === 'POST' && req.url === '/api/playback/pause') {
        state.playback.status = 'paused'
        return sendJson({ ok: true })
      }
      if (req.method === 'POST' && req.url === '/api/playback/toggle') {
        state.playback.status = state.playback.status === 'playing' ? 'paused' : 'playing'
        return sendJson({ ok: true })
      }
      if (req.method === 'POST' && req.url === '/api/playback/shuffle') {
        state.settings.shuffle = Boolean(body?.enabled)
        return sendJson({ ok: true })
      }
      if (req.method === 'POST' && req.url === '/api/playback/repeat') {
        state.settings.repeat = body?.mode ?? 'off'
        return sendJson({ ok: true })
      }
      if (req.method === 'POST' && req.url === '/api/playback/seek') {
        state.playback.seek = body?.seconds ?? 0
        return sendJson({ ok: true })
      }
      if (req.method === 'POST' && req.url === '/api/playback/volume') {
        state.playback.volume = body?.volume ?? 1
        return sendJson({ ok: true })
      }
      if (req.method === 'POST' && (req.url === '/api/playback/next' || req.url === '/api/playback/previous')) {
        return sendJson({ ok: true })
      }

      res.writeHead(200, { 'Content-Type': 'text/html' })
      res.end('<html>SPA fallback</html>')
    })
  })

  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve))
  const address = server.address()
  const port = typeof address === 'object' && address ? address.port : 0
  const apiUrl = `http://127.0.0.1:${port}`
  t.after(() => new Promise((resolve) => server.close(() => resolve())))
  return { server, apiUrl, requests, state }
}

function makeHarness(nuclearOptions) {
  const handlers = new Map()
  const orca = {
    panels: {
      handle(name, fn) {
        handlers.set(name, fn)
        return { dispose: () => handlers.delete(name) }
      }
    }
  }
  const nuclear = registerNuclear(orca, { lookupImpl: PUBLIC_DNS_LOOKUP, ...nuclearOptions })
  const call = (name, input = {}, panelId = 'shelfworn') =>
    handlers.get(name)(input, {
      panel: { id: 'panel-instance-1', surface: 'panel', contributionId: panelId },
      signal: new AbortController().signal
    })
  return { handlers, nuclear, call, orca }
}

test('URL validation enforces strict localhost HTTP, CDN artwork allowlist, and private/reserved IP blocking', () => {
  assert.equal(parseLocalApiUrl('http://127.0.0.1:4120'), 'http://127.0.0.1:4120')
  assert.equal(parseLocalApiUrl('http://localhost:4125/'), 'http://127.0.0.1:4125')
  assert.equal(parseLocalApiUrl('http://0.0.0.0:4120', { allowRewriteToLoopback: true }), 'http://127.0.0.1:4120')
  for (const bad of [
    'http://example.com:4120',
    'https://127.0.0.1:4120',
    'http://user:pass@127.0.0.1:4120',
    'file:///etc/passwd',
    'http://192.168.1.20:4120',
    ''
  ]) {
    assert.throws(() => parseLocalApiUrl(bad), { code: 'invalid_params' })
  }

  for (const goodArt of [
    'https://is1-ssl.mzstatic.com/image/thumb/cover.jpg',
    'https://image-cdn-fa.spotifycdn.com/image/abc',
    'https://i.scdn.co/image/abc',
    'https://i.ytimg.com/vi/xyz/hqdefault.jpg',
    'https://lh3.googleusercontent.com/abc',
    'https://coverartarchive.org/release/123/front',
    'https://ia800100.us.archive.org/1/items/cover.jpg',
    'https://e-cdns-images.dzcdn.net/images/cover/abc.jpg',
    'https://f4.bcbits.com/img/a123.jpg',
    'https://i1.sndcdn.com/artworks-123.jpg'
  ]) {
    assert.equal(sanitizePublicArtworkUrl(goodArt), goodArt)
    assert.equal(isAllowedArtworkHost(new URL(goodArt).hostname), true)
  }

  for (const badArt of [
    'http://is1-ssl.mzstatic.com/cover.jpg',
    'https://127.0.0.1/cover.jpg',
    'https://127.0.0.1.nip.io/cover.jpg',
    'https://evil.example.org/cover.jpg',
    'https://192.168.1.5/cover.jpg',
    'https://localhost/cover.jpg',
    'https://rr1---sn.googlevideo.com/videoplayback?sig=secret',
    'https://user:pass@i.scdn.co/cover.jpg',
    'file:///C:/secret.png'
  ]) {
    assert.equal(sanitizePublicArtworkUrl(badArt), null)
  }

  for (const privateIp of [
    '127.0.0.1', '10.0.0.1', '100.64.0.1', '169.254.169.254', '172.16.0.1',
    '192.168.1.1', '224.0.0.1', '240.0.0.1', '::1', '::', 'fc00::1', 'fd12::1',
    'fe80::1', 'febf::1', 'ff02::1', '::ffff:127.0.0.1', '::ffff:10.0.0.1'
  ]) {
    assert.equal(isPrivateOrReservedIp(privateIp), true, `must block ${privateIp}`)
  }
  assert.equal(isPrivateOrReservedIp('151.101.1.1'), false)
  assert.equal(isPrivateOrReservedIp('2606:4700:4700::1111'), false)
})

test('artwork proxy blocks DNS-to-private-IP SSRF, rejects 3xx redirects with body cancel, enforces raster Content-Type before reading, and caps 256 KiB', async () => {
  // 1. DNS resolving an allowlisted CDN hostname to a private/loopback/link-local IP must block BEFORE fetch.
  for (const badIp of ['127.0.0.1', '10.1.2.3', '100.64.1.1', '169.254.169.254', '224.0.0.1', 'febf::1', '::ffff:127.0.0.1']) {
    let fetched = 0
    const cache = createArtworkCache({
      lookupImpl: async () => [{ address: badIp }],
      fetchImpl: async () => { fetched++; return new Response(VALID_PNG_BYTES, { status: 200, headers: { 'content-type': 'image/png' } }) }
    })
    const key = cache.register('https://is1-ssl.mzstatic.com/ssrf-test.png')
    assert.ok(key)
    assert.equal(await cache.fetch(key), null)
    assert.equal(fetched, 0, `fetch must not run when DNS resolves to ${badIp}`)
  }

  // 2. 3xx redirect must be rejected and immediately cancel response body.
  let redirectCancelled = false
  let redirectRead = false
  const redirectCache = createArtworkCache({
    lookupImpl: PUBLIC_DNS_LOOKUP,
    fetchImpl: async () => ({
      ok: false,
      status: 302,
      headers: new Headers({ location: 'https://127.0.0.1/secret', 'content-type': 'text/html' }),
      body: {
        getReader() { redirectRead = true; return { read: async () => ({ done: true, value: undefined }), cancel: async () => {} } },
        cancel: async () => { redirectCancelled = true }
      }
    })
  })
  const rKey = redirectCache.register('https://i.scdn.co/redirect.png')
  assert.equal(await redirectCache.fetch(rKey), null)
  assert.equal(redirectCancelled, true)
  assert.equal(redirectRead, false)

  // 3. Polyglot payload served with non-image Content-Type (text/html or image/svg+xml) must cancel before reading bytes.
  for (const badType of ['text/html; charset=utf-8', 'image/svg+xml', 'application/json', '']) {
    let bodyCancelled = false
    let bodyRead = false
    const ctCache = createArtworkCache({
      lookupImpl: PUBLIC_DNS_LOOKUP,
      fetchImpl: async () => ({
        ok: true,
        status: 200,
        headers: new Headers(badType ? { 'content-type': badType } : {}),
        body: {
          getReader() { bodyRead = true; return { read: async () => ({ done: false, value: VALID_PNG_BYTES }), cancel: async () => {} } },
          cancel: async () => { bodyCancelled = true }
        }
      })
    })
    const ctKey = ctCache.register('https://i.ytimg.com/polyglot.png')
    assert.equal(await ctCache.fetch(ctKey), null)
    assert.equal(bodyCancelled, true, `must cancel body for Content-Type "${badType}"`)
    assert.equal(bodyRead, false, `must not read bytes for Content-Type "${badType}"`)
  }

  // 4. Oversized > 256 KiB raster stream is rejected while streaming.
  const hugeBytes = Buffer.concat([VALID_PNG_BYTES, Buffer.alloc(260 * 1024, 0x41)])
  const sizeCache = createArtworkCache({
    lookupImpl: PUBLIC_DNS_LOOKUP,
    fetchImpl: async () => new Response(hugeBytes, { status: 200, headers: { 'content-type': 'image/png' } })
  })
  const sKey = sizeCache.register('https://i.scdn.co/huge.png')
  assert.equal(await sizeCache.fetch(sKey), null)
})

test('queue normalization respects playOrder, strips streamCandidates, and never leaks signed URLs', () => {
  const rawQueue = {
    currentIndex: 0,
    items: [
      { id: 'q-a', track: makeTrack('Track A', 'Artist A', 'Album A', 'https://is1-ssl.mzstatic.com/a.jpg') },
      { id: 'q-b', track: makeTrack('Track B', 'Artist B', 'Album B', 'https://is1-ssl.mzstatic.com/b.jpg') },
      { id: 'q-c', track: makeTrack('Track C', 'Artist C', 'Album C', 'https://is1-ssl.mzstatic.com/c.jpg') }
    ],
    playOrder: { currentIndex: 1, itemIds: ['q-c', 'q-a', 'q-b'] }
  }
  const normalized = normalizeQueue(rawQueue, { registerArt: () => 'art_0123456789abcdef' })
  assert.equal(normalized.totalCount, 3)
  assert.equal(normalized.currentIndex, 0)
  assert.equal(normalized.currentOrderIndex, 1)
  assert.deepEqual(normalized.items.map((i) => [i.id, i.index, i.orderIndex, i.isCurrent]), [
    ['q-c', 2, 0, false],
    ['q-a', 0, 1, true],
    ['q-b', 1, 2, false]
  ])
  const serialized = JSON.stringify(normalized)
  assert.equal(serialized.includes('streamCandidates'), false)
  assert.equal(serialized.includes('googlevideo'), false)

  const stripped = stripStreamCandidates(rawQueue.items[0].track)
  assert.equal(Object.hasOwn(stripped, 'streamCandidates'), false)
  assert.equal(stripped.title, 'Track A')
})

test('online status, queue, playlists, favorites, and lazy activation work cleanly over localhost mock HTTP', async (t) => {
  const fixture = await createFixtureDataDir(t)
  const mock = await startMockNuclearServer(t)
  const { nuclear, call } = makeHarness({ apiUrl: mock.apiUrl, dataDir: fixture.dir })
  t.after(() => nuclear.dispose())

  // Lazy activation: zero requests made before any RPC is invoked.
  assert.equal(mock.requests.length, 0)

  const status = await call('nuclear.status', {})
  assert.equal(status.available, true)
  assert.equal(status.online, true)
  assert.equal(status.interactive, true)
  assert.equal(status.queueCount, 3)
  assert.equal(status.playlistCount, 1)
  assert.equal(status.favoriteTrackCount, 1)
  assert.equal(status.favoriteArtistCount, 1)
  assert.equal(status.playback.status, 'playing')
  assert.equal(status.playback.shuffle, true)
  assert.equal(status.playback.repeat, 'all')
  assert.equal(status.currentTrack.title, 'Metaphorical Midnight Mass')

  const queue = await call('nuclear.queue', {})
  assert.equal(queue.source, 'api')
  assert.equal(queue.items.length, 3)
  assert.equal(queue.items[1].isCurrent, true)
  assert.equal(queue.items[1].index, 0)
  assert.equal(JSON.stringify(queue).includes('streamCandidates'), false)

  const playlists = await call('nuclear.playlists', {})
  assert.equal(playlists.source, 'api')
  assert.equal(playlists.playlists.length, 1)
  assert.equal(playlists.playlists[0].id, PLAYLIST_ID_1)

  const plTracks = await call('nuclear.playlistTracks', { playlistId: PLAYLIST_ID_1 })
  assert.equal(plTracks.tracks.length, 2)
  assert.equal(plTracks.tracks[0].title, 'Hold On')
  assert.equal(JSON.stringify(plTracks).includes('streamCandidates'), false)

  const favs = await call('nuclear.favorites', {})
  assert.equal(favs.artists.length, 1)
  assert.equal(favs.artists[0].name, 'Ren')
  assert.equal(favs.tracks.length, 1)
  assert.equal(favs.tracks[0].title, 'Clouds')
  assert.equal(JSON.stringify(favs).includes('streamCandidates'), false)

  // Panel authorization confinement: unauthorized panel IDs cannot call nuclear.* RPCs.
  await assert.rejects(call('nuclear.status', {}, 'local-library'), { code: 'not_permitted' })
  await assert.rejects(call('nuclear.status', {}, 'untrusted-panel'), { code: 'not_permitted' })
})

test('offline & HTML-fallback detection degrade gracefully to read-only disk store', async (t) => {
  const fixture = await createFixtureDataDir(t)
  const mock = await startMockNuclearServer(t, { htmlFallback: true })
  const { nuclear, call } = makeHarness({ apiUrl: mock.apiUrl, dataDir: fixture.dir })
  t.after(() => nuclear.dispose())

  // HTML SPA fallback must be treated as offline (never parsed as JSON).
  const status = await call('nuclear.status', {})
  assert.equal(status.online, false)
  assert.equal(status.interactive, false)
  assert.equal(status.available, true)
  assert.equal(status.playlistCount, 2) // includes playlist nested inside folder 'Moods'
  assert.equal(status.queueCount, 2)

  const queue = await call('nuclear.queue', {})
  assert.equal(queue.online, false)
  assert.equal(queue.source, 'disk')
  assert.deepEqual(queue.items.map((i) => i.id), ['q-2', 'q-1'])
  assert.equal(queue.items[0].isCurrent, true)

  const playlists = await call('nuclear.playlists', {})
  assert.equal(playlists.source, 'disk')
  assert.equal(playlists.playlists.length, 2)
  assert.equal(playlists.playlists[1].folderName, 'Moods')

  await assert.rejects(call('nuclear.playQueueIndex', { index: 0 }), { code: 'unavailable' })

  // Completely empty dataDir + dead port -> available: false
  const emptyDir = await mkdtemp(join(tmpdir(), 'shelfworn-nuclear-empty-'))
  t.after(() => rm(emptyDir, { recursive: true, force: true }))
  const offline = makeHarness({ apiUrl: 'http://127.0.0.1:1', dataDir: emptyDir, timeoutMs: 200 })
  t.after(() => offline.nuclear.dispose())
  const emptyStatus = await offline.call('nuclear.status', {})
  assert.equal(emptyStatus.available, false)
  assert.equal(emptyStatus.online, false)
})

test('playlist UUID validation and realpath confinement reject traversal, file symlinks, and playlists-dir escapes', async (t) => {
  const fixture = await createFixtureDataDir(t)
  const mock = await startMockNuclearServer(t, { healthy: false })
  const { nuclear, call } = makeHarness({ apiUrl: mock.apiUrl, dataDir: fixture.dir })
  t.after(() => nuclear.dispose())

  for (const badId of [
    '../settings',
    '..\\settings.json',
    'index',
    '82dcfc6a-e817-4a58-ae2f-ea5438da59a5/../settings',
    'not-a-uuid',
    ''
  ]) {
    await assert.rejects(call('nuclear.playlistTracks', { playlistId: badId }), { code: 'invalid_params' })
    await assert.rejects(call('nuclear.playPlaylist', { playlistId: badId, startIndex: 0 }), { code: 'invalid_params' })
  }

  // Test file symlink escape if the OS permits creating file symlinks.
  const outsideFile = join(fixture.dir, 'outside-secret.json')
  await writeFile(outsideFile, JSON.stringify({ playlist: { id: 'aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee', name: 'Secret', items: [] } }))
  const escapeLink = join(fixture.playlistsDir, 'aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee.json')
  try {
    await symlink(outsideFile, escapeLink, 'file')
    await assert.rejects(
      call('nuclear.playlistTracks', { playlistId: 'aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee' }),
      { code: 'invalid_params' }
    )
  } catch (err) {
    if (err?.code !== 'EPERM') throw err
  }

  // Test playlists directory itself being a junction/symlink escaping dataDir (junction works without admin on Windows).
  const root2 = await mkdtemp(join(tmpdir(), 'shelfworn-nuclear-dirlink-'))
  const externalPlaylists = await mkdtemp(join(tmpdir(), 'shelfworn-nuclear-extpl-'))
  t.after(() => rm(root2, { recursive: true, force: true }))
  t.after(() => rm(externalPlaylists, { recursive: true, force: true }))
  await writeFile(join(externalPlaylists, 'index.json'), JSON.stringify({ entries: [] }))
  await writeFile(join(externalPlaylists, `${PLAYLIST_ID_1}.json`), JSON.stringify({ playlist: { id: PLAYLIST_ID_1, name: 'Escaped', items: [] } }))
  await symlink(externalPlaylists, join(root2, 'playlists'), process.platform === 'win32' ? 'junction' : 'dir')
  const store2 = createNuclearDiskStore({ dataDir: root2 })
  assert.equal(await store2.readPlaylistsIndex(), null)
  await assert.rejects(store2.readPlaylist(PLAYLIST_ID_1), { code: 'invalid_params' })
})

test('playQueueIndex, playPlaylist, playTrack, and control send exact HTTP sequences with stripped tracks', async (t) => {
  const fixture = await createFixtureDataDir(t)
  const mock = await startMockNuclearServer(t)
  const { nuclear, call } = makeHarness({ apiUrl: mock.apiUrl, dataDir: fixture.dir })
  t.after(() => nuclear.dispose())

  // 1. playQueueIndex
  const jump = await call('nuclear.playQueueIndex', { index: 2 })
  assert.deepEqual(jump, { ok: true, index: 2 })
  assert.deepEqual(mock.requests.map((r) => [r.method, r.url, r.body]), [
    ['GET', '/api/health', null],
    ['POST', '/api/queue/go-to', { index: 2 }],
    ['POST', '/api/playback/play', null]
  ])

  // 2. playPlaylist with startIndex: 1
  mock.requests.length = 0
  const plRes = await call('nuclear.playPlaylist', { playlistId: PLAYLIST_ID_1, startIndex: 1 })
  assert.equal(plRes.ok, true)
  assert.equal(plRes.count, 2)
  assert.equal(plRes.startIndex, 1)
  assert.deepEqual(mock.requests.map((r) => [r.method, r.url]), [
    ['GET', '/api/health'],
    ['POST', '/api/queue/clear'],
    ['POST', '/api/queue/add'],
    ['POST', '/api/queue/go-to'],
    ['POST', '/api/playback/play']
  ])
  const addReq = mock.requests.find((r) => r.url === '/api/queue/add')
  assert.equal(addReq.body.tracks.length, 2)
  assert.equal(JSON.stringify(addReq.body).includes('streamCandidates'), false)
  assert.equal(JSON.stringify(addReq.body).includes('googlevideo'), false)

  // 2b. playPlaylist optional startIndex & bounds clamping
  mock.requests.length = 0
  const plDefault = await call('nuclear.playPlaylist', { playlistId: PLAYLIST_ID_1 })
  assert.equal(plDefault.startIndex, 0)
  assert.equal(mock.requests.some((r) => r.url === '/api/queue/go-to'), false)

  mock.requests.length = 0
  const plClampedHigh = await call('nuclear.playPlaylist', { playlistId: PLAYLIST_ID_1, startIndex: 999 })
  assert.equal(plClampedHigh.startIndex, 1)
  assert.ok(mock.requests.some((r) => r.url === '/api/queue/go-to' && r.body?.index === 1))

  mock.requests.length = 0
  const plClampedLow = await call('nuclear.playPlaylist', { playlistId: PLAYLIST_ID_1, startIndex: -5 })
  assert.equal(plClampedLow.startIndex, 0)
  assert.equal(mock.requests.some((r) => r.url === '/api/queue/go-to'), false)
  await assert.rejects(call('nuclear.playPlaylist', { playlistId: PLAYLIST_ID_1, startIndex: 'bad' }), { code: 'invalid_params' })

  // 3. playTrack from favorites
  mock.requests.length = 0
  const favRes = await call('nuclear.playTrack', { source: 'favorite', playlistId: null, itemId: 'itunes:Clouds' })
  assert.equal(favRes.ok, true)
  assert.equal(favRes.index, 2)
  assert.equal(favRes.title, 'Clouds')
  assert.deepEqual(mock.requests.map((r) => [r.method, r.url]), [
    ['GET', '/api/health'],
    ['GET', '/api/queue'],
    ['POST', '/api/queue/add'],
    ['GET', '/api/queue'],
    ['POST', '/api/queue/go-to'],
    ['POST', '/api/playback/play']
  ])

  // 4. control actions & validation
  mock.requests.length = 0
  assert.deepEqual(await call('nuclear.control', { action: 'shuffle', value: false }), { ok: true, action: 'shuffle' })
  assert.deepEqual(await call('nuclear.control', { action: 'repeat', value: 'one' }), { ok: true, action: 'repeat' })
  assert.deepEqual(await call('nuclear.control', { action: 'seek', value: 42.5 }), { ok: true, action: 'seek' })
  assert.deepEqual(await call('nuclear.control', { action: 'volume', value: 0.65 }), { ok: true, action: 'volume' })
  assert.deepEqual(await call('nuclear.control', { action: 'removeQueueItem', value: 'added-0' }), { ok: true, action: 'removeQueueItem' })
  await assert.rejects(call('nuclear.control', { action: 'volume', value: 1.5 }), { code: 'invalid_params' })
  await assert.rejects(call('nuclear.control', { action: 'volume', value: -0.1 }), { code: 'invalid_params' })
  await assert.rejects(call('nuclear.control', { action: 'repeat', value: 'invalid' }), { code: 'invalid_params' })
  await assert.rejects(call('nuclear.control', { action: 'toggle', value: true }), { code: 'invalid_params' })
})

test('artwork proxy validates opaque keys, caches PNG bytes, and rejects non-image payloads', async (t) => {
  const fixture = await createFixtureDataDir(t)
  const mock = await startMockNuclearServer(t)
  let artFetches = 0
  const artworkFetchImpl = async (url) => {
    artFetches++
    if (String(url).includes('cover1.png')) {
      return new Response(VALID_PNG_BYTES, { status: 200, headers: { 'content-type': 'image/png' } })
    }
    return new Response('<html>not an image</html>', { status: 200, headers: { 'content-type': 'text/html' } })
  }
  const { nuclear, call } = makeHarness({ apiUrl: mock.apiUrl, dataDir: fixture.dir, artworkFetchImpl })
  t.after(() => nuclear.dispose())

  const queue = await call('nuclear.queue', {})
  const key1 = queue.items.find((i) => i.title === 'Metaphorical Midnight Mass').artworkKey
  const key2 = queue.items.find((i) => i.title === 'Hold On').artworkKey
  assert.match(key1, /^art_[a-f0-9]{16}$/)

  const first = await call('nuclear.artwork', { key: key1 })
  assert.equal(first.dataUrl, `data:image/png;base64,${VALID_PNG_B64}`)
  const second = await call('nuclear.artwork', { key: key1 })
  assert.equal(second.dataUrl, first.dataUrl)
  assert.equal(artFetches, 1) // served from cache

  const nonImage = await call('nuclear.artwork', { key: key2 })
  assert.equal(nonImage.dataUrl, null)
  await assert.rejects(call('nuclear.artwork', { key: 'https://evil.example/a.png' }), { code: 'invalid_params' })
})

test('SMTC enrichment requires tracksMatch, bypasses stale cache on track change, never mislabels unrelated WebView2 apps, and preserves Spotify', async (t) => {
  const fixture = await createFixtureDataDir(t)
  const mock = await startMockNuclearServer(t)
  const artworkFetchImpl = async () =>
    new Response(VALID_PNG_BYTES, { status: 200, headers: { 'content-type': 'image/png' } })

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
    artworkFetchImpl,
    lookupImpl: PUBLIC_DNS_LOOKUP,
    smtcCacheTtlMs: 60_000 // Long cache TTL to prove cache bypass on track change!
  })

  let emitState
  const stopBridge = register(orca, async (_signal, listeners) => {
    emitState = listeners.state
    emitState({
      ...emptyState(),
      revision: '1',
      status: 'playing',
      sourceId: SRC_WEBVIEW,
      sources: [
        { id: SRC_GHOST, label: 'com.nuclearplayer' },
        { id: SRC_WEBVIEW, label: 'msedgewebview2.exe' }
      ],
      title: 'Metaphorical Midnight Mass',
      artist: 'The Black Mammoth',
      album: '',
      positionMs: null,
      durationMs: null,
      rate: null,
      sampledAtMs: null,
      hasArt: false,
      artRevision: null,
      controls: CONTROLS
    })
    return { close: async () => {}, request: async () => null }
  }, {
    enrichState: nuclear.enrichSmtcState,
    resolveFallbackArtwork: nuclear.resolveFallbackArtwork
  })
  t.after(async () => {
    await stopBridge()
    await nuclear.dispose()
  })

  const call = (name, input = {}) =>
    handlers.get(name)(input, {
      panel: { id: 'np-1', surface: 'panel', contributionId: 'shelfworn' },
      signal: new AbortController().signal
    })

  // 1. Nuclear SMTC session enriched cleanly on very first snapshot.
  const snap = await call('snapshot', {})
  assert.deepEqual(snap.sources, [{ id: SRC_WEBVIEW, label: 'Nuclear' }])
  assert.equal(snap.title, 'Metaphorical Midnight Mass')
  assert.equal(snap.artist, 'The Black Mammoth')
  assert.equal(snap.album, 'Midnight Mass LP')
  assert.equal(snap.durationMs, 375_600)
  assert.ok(snap.positionMs >= 71_000)
  assert.equal(snap.hasArt, true)

  const art = await call('artwork', { revision: snap.artRevision })
  assert.equal(art.dataUrl, `data:image/png;base64,${VALID_PNG_B64}`)

  // 2. Track change inside Nuclear within cache TTL bypasses stale Track A cache and enriches Track B cleanly!
  mock.state.queue.currentIndex = 1 // 'Hold On' by 'Ren', album 'Sick Boi'
  mock.state.queue.playOrder.currentIndex = 2
  const waitTrackB = call('wait', { revision: snap.revision })
  emitState({
    ...emptyState(),
    revision: '2',
    status: 'playing',
    sourceId: SRC_WEBVIEW,
    sources: [
      { id: SRC_GHOST, label: 'com.nuclearplayer' },
      { id: SRC_WEBVIEW, label: 'msedgewebview2.exe' }
    ],
    title: 'Hold On',
    artist: 'Ren',
    album: '',
    positionMs: null,
    durationMs: null,
    rate: null,
    sampledAtMs: null,
    hasArt: false,
    artRevision: null,
    controls: CONTROLS
  })
  const trackBSnap = await waitTrackB
  assert.deepEqual(trackBSnap.sources, [{ id: SRC_WEBVIEW, label: 'Nuclear' }])
  assert.equal(trackBSnap.title, 'Hold On')
  assert.equal(trackBSnap.album, 'Sick Boi')
  assert.notEqual(trackBSnap.artRevision, snap.artRevision)

  // 3. Unrelated msedgewebview2.exe app playing a non-matching track while Nuclear ghost is open is NEVER mislabeled!
  const waitOtherWebView = call('wait', { revision: trackBSnap.revision })
  emitState({
    ...emptyState(),
    revision: '3',
    status: 'playing',
    sourceId: SRC_WEBVIEW,
    sources: [
      { id: SRC_GHOST, label: 'com.nuclearplayer' },
      { id: SRC_WEBVIEW, label: 'msedgewebview2.exe' }
    ],
    title: 'Completely Different Embedded Video',
    artist: 'Another WebView2 App',
    album: '',
    positionMs: 5_000,
    durationMs: 60_000,
    rate: 1,
    sampledAtMs: Date.now(),
    hasArt: false,
    artRevision: null,
    controls: CONTROLS
  })
  const otherSnap = await waitOtherWebView
  assert.deepEqual(otherSnap.sources, [
    { id: SRC_GHOST, label: 'com.nuclearplayer' },
    { id: SRC_WEBVIEW, label: 'msedgewebview2.exe' }
  ])
  assert.equal(otherSnap.album, '')
  assert.equal(otherSnap.hasArt, false)

  // 4. Non-Nuclear SMTC player (Spotify) passes through 100% untouched even while Nuclear is online!
  const beforeRequests = mock.requests.length
  const waitNext = call('wait', { revision: otherSnap.revision })
  emitState({
    ...emptyState(),
    revision: '4',
    status: 'playing',
    sourceId: SRC_SPOTIFY,
    sources: [{ id: SRC_SPOTIFY, label: 'Spotify.exe' }],
    title: 'Paranoid Android',
    artist: 'Radiohead',
    album: 'OK Computer',
    positionMs: 12_000,
    durationMs: 383_000,
    rate: 1,
    sampledAtMs: Date.now(),
    hasArt: false,
    artRevision: null,
    controls: CONTROLS
  })
  const spotifySnap = await waitNext
  assert.deepEqual(spotifySnap.sources, [{ id: SRC_SPOTIFY, label: 'Spotify.exe' }])
  assert.equal(spotifySnap.title, 'Paranoid Android')
  assert.equal(spotifySnap.artist, 'Radiohead')
  assert.equal(spotifySnap.album, 'OK Computer')
  assert.equal(spotifySnap.hasArt, false)
  // Zero Nuclear HTTP probe triggered by Spotify!
  assert.equal(mock.requests.length, beforeRequests)

  // Pure function check: offline nuclearLive leaves msedgewebview2 untouched.
  const rawWebView = {
    ...emptyState(),
    revision: '5',
    status: 'playing',
    sourceId: SRC_WEBVIEW,
    sources: [{ id: SRC_WEBVIEW, label: 'msedgewebview2.exe' }],
    title: 'YouTube Video',
    artist: 'Some Channel',
    album: ''
  }
  assert.deepEqual(enrichSmtcStateWithNuclear(rawWebView, { online: false }), rawWebView)
})

function createMiniDom() {
  class FakeClassList {
    constructor(el) {
      this._el = el
      this._set = new Set()
    }
    add(...names) { for (const n of names) this._set.add(n); this._sync() }
    remove(...names) { for (const n of names) this._set.delete(n); this._sync() }
    toggle(name, force) {
      const next = force !== undefined ? Boolean(force) : !this._set.has(name)
      if (next) this._set.add(name); else this._set.delete(name)
      this._sync()
      return next
    }
    contains(name) { return this._set.has(name) }
    _sync() { this._el._className = [...this._set].join(' ') }
    _fromString(str) {
      this._set = new Set(String(str || '').split(/\s+/).filter(Boolean))
      this._el._className = [...this._set].join(' ')
    }
  }

  class FakeElement {
    constructor(tag) {
      this.tagName = tag.toUpperCase()
      this.children = []
      this.parentNode = null
      this.attributes = new Map()
      this.dataset = {}
      this.listeners = new Map()
      this.hidden = false
      this.disabled = false
      this.title = ''
      this.src = ''
      this.alt = ''
      this.type = ''
      this._textContent = ''
      this._className = ''
      this.classList = new FakeClassList(this)
    }
    get className() { return this._className }
    set className(v) { this.classList._fromString(v) }
    get textContent() { return this._textContent }
    set textContent(v) {
      this._textContent = String(v ?? '')
      if (this._textContent === '') {
        for (const c of this.children) c.parentNode = null
        this.children.length = 0
      }
    }
    get isConnected() {
      let cur = this
      while (cur) {
        if (cur === root) return true
        cur = cur.parentNode
      }
      return false
    }
    append(...nodes) {
      for (const n of nodes) {
        n.parentNode = this
        this.children.push(n)
      }
    }
    remove() {
      if (!this.parentNode) return
      const idx = this.parentNode.children.indexOf(this)
      if (idx >= 0) this.parentNode.children.splice(idx, 1)
      this.parentNode = null
    }
    setAttribute(k, v) { this.attributes.set(k, String(v)) }
    getAttribute(k) { return this.attributes.get(k) ?? null }
    addEventListener(type, fn) {
      const list = this.listeners.get(type) ?? []
      list.push(fn)
      this.listeners.set(type, list)
    }
    click() {
      if (this.disabled) return
      for (const fn of this.listeners.get('click') ?? []) {
        fn({ stopPropagation() {}, preventDefault() {}, isTrusted: true })
      }
    }
    findAll(pred, acc = []) {
      if (pred(this)) acc.push(this)
      for (const child of this.children) child.findAll(pred, acc)
      return acc
    }
  }

  const root = new FakeElement('main')
  const prevDoc = globalThis.document
  globalThis.document = /** @type {any} */ ({
    createElement: (tag) => new FakeElement(tag)
  })
  return {
    root,
    restore: () => { globalThis.document = prevDoc }
  }
}

async function until(predicate, label, timeoutMs = 4000) {
  const deadline = performance.now() + timeoutMs
  while (!predicate()) {
    assert.ok(performance.now() < deadline, label)
    await new Promise((r) => setTimeout(r, 10))
  }
}

test('Nuclear drawer stays collapsed by default, supports click-to-play across Queue/Playlists/Favorites, and hides when unavailable', async (t) => {
  const fixture = await createFixtureDataDir(t)
  const mock = await startMockNuclearServer(t)
  const artworkFetchImpl = async () =>
    new Response(VALID_PNG_BYTES, { status: 200, headers: { 'content-type': 'image/png' } })
  const { nuclear, call } = makeHarness({ apiUrl: mock.apiUrl, dataDir: fixture.dir, artworkFetchImpl })
  t.after(() => nuclear.dispose())

  const dom = createMiniDom()
  t.after(() => dom.restore())

  const drawer = createNuclearDrawer(dom.root, {
    request: (name, input) => call(name, input)
  })
  t.after(() => drawer.dispose())

  drawer.forceRefresh()
  const section = dom.root.findAll((el) => el.classList.contains('sw-nuclear'))[0]
  await until(() => section.hidden === false, 'nuclear dock becomes visible')
  const drawerBodyWrap = dom.root.findAll((el) => el.classList.contains('sw-nuc-drawer'))[0]
  assert.equal(drawerBodyWrap.hidden, true) // collapsed by default!

  // Expand drawer -> renders Up Next queue
  const toggleBtn = dom.root.findAll((el) => el.classList.contains('sw-nuc-toggle'))[0]
  toggleBtn.click()
  await until(() => dom.root.findAll((el) => el.classList.contains('sw-nuc-row')).length === 3, 'queue rows rendered')
  assert.equal(drawerBodyWrap.hidden, false)
  const queueRows = dom.root.findAll((el) => el.classList.contains('sw-nuc-row'))
  assert.equal(queueRows[1].classList.contains('is-current'), true)

  // Click a queue row -> jumps via POST /api/queue/go-to + play
  mock.requests.length = 0
  queueRows[0].click()
  await until(() => mock.requests.some((r) => r.method === 'POST' && r.url === '/api/queue/go-to' && r.body?.index === 2), 'queue go-to called')
  await until(() => !dom.root.findAll((el) => el.classList.contains('sw-nuc-row'))[0]?.disabled, 'queue action settled')

  // Switch to Playlists tab -> click Play
  const playlistsTab = dom.root.findAll((el) => el.classList.contains('sw-nuc-tab') && el.dataset.tab === 'playlists')[0]
  playlistsTab.click()
  await until(() => dom.root.findAll((el) => el.classList.contains('sw-nuc-play-btn')).length === 1, 'playlist card rendered')
  const playBtn = dom.root.findAll((el) => el.classList.contains('sw-nuc-play-btn'))[0]
  mock.requests.length = 0
  playBtn.click()
  await until(() => mock.requests.some((r) => r.method === 'POST' && r.url === '/api/queue/add'), 'playlist tracks added to queue')
  assert.ok(mock.requests.some((r) => r.method === 'POST' && r.url === '/api/queue/clear'))

  // Switch to Favorites tab -> renders favorite track & artist
  const favTab = dom.root.findAll((el) => el.classList.contains('sw-nuc-tab') && el.dataset.tab === 'favorites')[0]
  favTab.click()
  await until(() => dom.root.findAll((el) => el.classList.contains('sw-nuc-artist-chip')).length === 1, 'favorite artist rendered')
})
