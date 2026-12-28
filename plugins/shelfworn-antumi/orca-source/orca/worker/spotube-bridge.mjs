// SPDX-License-Identifier: GPL-3.0-or-later
// Bounded panel RPC bridge for Spotube 6.3.0 (localhost :14769 HTTP StreamProxy +
// Connect WS + read-only DataStore fallback + reused SSRF-safe artwork proxy).
// Lazily initializes on the first panel RPC; never touches disk or localhost on activate().

import {
  ARTWORK_KEY_PATTERN,
  createArtworkCache,
  failure
} from './nuclear.mjs'
import {
  createSpotubeDiskStore,
  createSpotubeHttpClient,
  createSpotubeWsClient,
  isValidSpotubePlaylistId,
  isValidSpotubeTrackId,
  MAX_STREAM_TRANSFER_BYTES,
  normalizeSpotubePlaylists,
  normalizeSpotubePlaylistTracks,
  normalizeSpotubeQueue,
  spotubeConfigFromEnv
} from './spotube.mjs'

const MAX_REQUEST_BYTES = 64 * 1024
const MAX_RESPONSE_BYTES = 1024 * 1024
const DEFAULT_ALLOWED_PANELS = new Set(['shelfworn', 'now-playing', 'local-library'])

const jsonBytes = (value) => Buffer.byteLength(JSON.stringify(value ?? null), 'utf8')

function objectWith(value, keys) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false
  const got = Object.keys(value)
  return got.length === keys.length && keys.every((k) => Object.prototype.hasOwnProperty.call(value, k))
}

/**
 * Register bounded Spotube RPC handlers on the Orca worker panel bus.
 * @param {any} orca
 * @param {{
 *   dataDir?: string,
 *   apiUrl?: string | null,
 *   fetchImpl?: typeof fetch,
 *   lookupImpl?: any,
 *   WebSocketImpl?: any,
 *   allowedPanelIds?: Set<string>,
 *   timeoutMs?: number,
 *   windowMs?: number,
 *   maxRequests?: number,
 *   maxInFlight?: number,
 *   now?: () => number
 * }} [config]
 */
export function registerSpotube(orca, config = spotubeConfigFromEnv()) {
  const allowedPanelIds = config.allowedPanelIds ?? DEFAULT_ALLOWED_PANELS
  const fetchImpl = config.fetchImpl ?? globalThis.fetch
  const WebSocketImpl = config.WebSocketImpl ?? globalThis.WebSocket
  const timeoutMs = config.timeoutMs ?? 2500
  const windowMs = config.windowMs ?? 2000
  const maxRequests = config.maxRequests ?? 180
  const maxInFlight = config.maxInFlight ?? 8
  const now = config.now ?? (() => Date.now())

  const disk = createSpotubeDiskStore({ dataDir: config.dataDir ?? spotubeConfigFromEnv().dataDir })
  const artwork = createArtworkCache({
    fetchImpl,
    ...(config.lookupImpl ? { lookupImpl: config.lookupImpl } : {}),
    timeoutMs: 4000
  })

  let disposed = false
  let resolvedUrl = config.apiUrl ?? null
  /** @type {ReturnType<typeof createSpotubeHttpClient> | null} */
  let httpClient = null
  /** @type {ReturnType<typeof createSpotubeWsClient> | null} */
  let wsClient = null
  /** @type {Map<string, any>} */
  let playlistCatalog = new Map()

  async function getClients() {
    if (!resolvedUrl) {
      const port = await disk.readPort()
      resolvedUrl = `http://127.0.0.1:${port}`
    }
    if (!httpClient) {
      httpClient = createSpotubeHttpClient({ baseUrl: resolvedUrl, fetchImpl, timeoutMs })
    }
    if (!wsClient) {
      wsClient = createSpotubeWsClient({ baseUrl: resolvedUrl, WebSocketImpl })
    }
    return { http: httpClient, ws: wsClient }
  }

  async function probeOnline(signal) {
    const { http, ws } = await getClients()
    const h = await http.health(signal)
    if (h.ok) {
      ws.ensureConnected()
    } else if (ws.state.connected) {
      ws.close()
    }
    return { online: h.ok, http, ws }
  }

  async function loadQueueAndPlaylists(signal) {
    const { online, ws } = await probeOnline(signal)
    if (disposed || signal?.aborted) throw failure('cancelled')
    const [diskQueue, diskPlaylists] = await Promise.all([
      disk.readQueueState(),
      disk.readLocalPlaylists()
    ])
    const rawQueue = online && ws.state.queue ? ws.state.queue : (online ? diskQueue : null)
    const queueSource = online && ws.state.queue ? 'ws' : (online && diskQueue ? 'disk' : 'none')
    const queue = normalizeSpotubeQueue(rawQueue, { registerArt: artwork.register })
    const mergedQueueState = (diskQueue || ws.state.queue)
      ? { ...(diskQueue ?? {}), ...(ws.state.queue ?? {}) }
      : null
    const rawPlaylists = online ? normalizeSpotubePlaylists({ localPlaylists: diskPlaylists, queueState: mergedQueueState }, { registerArt: artwork.register }) : []
    playlistCatalog = new Map(rawPlaylists.map((pl) => [pl.id, pl]))
    return { online, ws, queue, queueSource, playlists: rawPlaylists }
  }

  /** @type {Map<string, { start: number, count: number, inFlight: number }>} */
  const buckets = new Map()
  function take(panelId) {
    const at = now()
    let b = buckets.get(panelId)
    if (!b || at - b.start >= windowMs) {
      b = { start: at, count: 0, inFlight: 0 }
      buckets.set(panelId, b)
    }
    if (b.count >= maxRequests) {
      const err = failure('rate_limited', 'too_many_requests')
      err.retryAfterMs = Math.max(1, b.start + windowMs - at)
      throw err
    }
    if (b.inFlight >= maxInFlight) throw failure('rate_limited', 'too_many_requests')
    b.count++
    b.inFlight++
    return () => { b.inFlight-- }
  }

  const registrations = []
  function handle(name, requiredKeys, run, { optionalKeys = [] } = {}) {
    const reg = orca.panels.handle(name, async (input, context = {}) => {
      if (disposed) throw failure('unavailable')
      const { panel, signal } = context
      if (!panel || panel.surface !== 'panel' || !allowedPanelIds.has(panel.contributionId) ||
          typeof panel.id !== 'string' || !panel.id || panel.id.length > 256) {
        throw failure('not_permitted')
      }
      if (signal?.aborted) throw failure('cancelled')
      if (jsonBytes(input) > MAX_REQUEST_BYTES) throw failure('invalid_params', 'too_large')
      if (!input || typeof input !== 'object' || Array.isArray(input)) throw failure('invalid_params')
      const allowed = new Set([...requiredKeys, ...optionalKeys])
      const keys = Object.keys(input)
      if (!requiredKeys.every((k) => Object.prototype.hasOwnProperty.call(input, k)) || !keys.every((k) => allowed.has(k))) {
        throw failure('invalid_params')
      }
      const release = take(panel.id)
      try {
        const result = await run(input, signal)
        if (disposed || signal?.aborted) throw failure('cancelled')
        if (jsonBytes(result) > MAX_RESPONSE_BYTES) throw failure('unavailable', 'answer_too_large')
        return result
      } finally {
        release()
      }
    })
    registrations.push(reg)
  }

  handle('spotube.status', [], async (_input, signal) => {
    const { online, ws, queue, playlists } = await loadQueueAndPlaylists(signal)
    const ps = ws.state.playerState
    const status = !online
      ? 'offline'
      : (ps?.isPlaying === true ? 'playing' : (ps?.isPlaying === false ? 'paused' : 'idle'))
    return {
      available: online,
      online,
      paired: Boolean(online && ws.state.paired),
      waitingForPermission: Boolean(online && ws.state.waitingForPermission),
      playback: {
        status,
        positionMs: typeof ps?.positionMs === 'number' && Number.isFinite(ps.positionMs) ? Math.max(0, Math.round(ps.positionMs)) : 0,
        durationMs: typeof ps?.durationMs === 'number' && Number.isFinite(ps.durationMs) ? Math.max(0, Math.round(ps.durationMs)) : 0,
        volume: typeof ps?.volume === 'number' && Number.isFinite(ps.volume) ? Math.max(0, Math.min(1, ps.volume)) : 1,
        shuffle: Boolean(ps?.shuffleEnabled),
        loopMode: typeof ps?.loopMode === 'string' ? ps.loopMode : 'none'
      },
      currentTrack: queue.currentTrack,
      queueCount: queue.totalCount,
      playlistCount: playlists.length
    }
  })

  handle('spotube.queue', [], async (_input, signal) => {
    const { online, queue, queueSource } = await loadQueueAndPlaylists(signal)
    return {
      online,
      source: queueSource,
      currentIndex: queue.currentIndex,
      totalCount: queue.totalCount,
      truncated: queue.truncated,
      items: queue.items
    }
  })

  handle('spotube.playlists', [], async (_input, signal) => {
    const { online, playlists } = await loadQueueAndPlaylists(signal)
    return {
      online,
      playlists: playlists.map((pl) => ({
        id: pl.id,
        name: pl.name,
        sourceUri: pl.sourceUri,
        itemCount: pl.itemCount,
        artworkKey: pl.artworkKey,
        kind: pl.kind
      }))
    }
  })

  handle('spotube.playlistTracks', ['playlistId'], async ({ playlistId }, signal) => {
    if (!isValidSpotubePlaylistId(playlistId)) throw failure('invalid_params', 'invalid_playlist_id')
    if (!playlistCatalog.has(playlistId)) {
      await loadQueueAndPlaylists(signal)
    }
    const found = playlistCatalog.get(playlistId)
    if (!found) throw failure('invalid_params', 'unknown_playlist')
    return normalizeSpotubePlaylistTracks(found, { registerArt: artwork.register })
  })

  handle('spotube.control', ['action'], async (input, signal) => {
    const { action } = input
    if (typeof action !== 'string') throw failure('invalid_params')
    const { online, ws } = await probeOnline(signal)
    if (!online) throw failure('unavailable', 'spotube_offline')

    let cmd = null
    if (action === 'pause') cmd = { type: 'pause' }
    else if (action === 'play' || action === 'togglePlayPause') cmd = { type: 'togglePlayPause' }
    else if (action === 'next') cmd = { type: 'skipNext' }
    else if (action === 'previous') cmd = { type: 'skipPrevious' }
    else if (action === 'seek') {
      if (typeof input.value !== 'number' || !Number.isFinite(input.value) || input.value < 0) {
        throw failure('invalid_params', 'invalid_seek')
      }
      cmd = { type: 'seek', positionMs: Math.round(input.value) }
    } else if (action === 'volume') {
      if (typeof input.value !== 'number' || !Number.isFinite(input.value) || input.value < 0 || input.value > 1) {
        throw failure('invalid_params', 'invalid_volume')
      }
      cmd = { type: 'setVolume', volume: input.value }
    } else if (action === 'playIndex') {
      if (!Number.isSafeInteger(input.index) || input.index < 0 || input.index > 10_000) {
        throw failure('invalid_params', 'invalid_index')
      }
      cmd = { type: 'playIndex', index: input.index }
    } else if (action === 'playPlaylist') {
      if (!isValidSpotubePlaylistId(input.playlistId)) throw failure('invalid_params', 'invalid_playlist_id')
      const pl = playlistCatalog.get(input.playlistId)
      if (!pl?.sourceUri) throw failure('invalid_params', 'unknown_playlist')
      cmd = { type: 'play', source: pl.sourceUri }
    } else {
      throw failure('invalid_params', 'unsupported_action')
    }

    const sent = ws.sendCommand(cmd)
    return { ok: sent, paired: ws.state.paired, waitingForPermission: ws.state.waitingForPermission }
  }, { optionalKeys: ['value', 'index', 'playlistId'] })

  handle('spotube.audio', ['trackId', 'offset', 'length'], async ({ trackId, offset, length }, signal) => {
    if (!isValidSpotubeTrackId(trackId)) throw failure('invalid_params', 'invalid_track_id')
    if (!Number.isSafeInteger(offset) || offset < 0) throw failure('invalid_params', 'range_out_of_bounds')
    if (!Number.isSafeInteger(length) || length < 1 || length > MAX_STREAM_TRANSFER_BYTES) {
      throw failure('invalid_params', 'range_too_large')
    }
    const { http } = await getClients()
    const read = await http.readStreamRange(trackId, offset, length, { signal })
    return {
      trackId,
      offset: read.offset,
      length: read.length,
      total: read.total,
      type: read.type,
      base64: read.bytes.toString('base64')
    }
  })

  handle('spotube.artwork', ['key'], async ({ key }, signal) => {
    if (typeof key !== 'string' || !ARTWORK_KEY_PATTERN.test(key)) {
      throw failure('invalid_params', 'invalid_artwork_key')
    }
    const dataUrl = await artwork.fetch(key, { strictPngJpeg: false, signal })
    return { key, dataUrl }
  })

  async function dispose() {
    if (disposed) return
    disposed = true
    for (const reg of registrations) {
      try { reg?.dispose?.() } catch { /* ignore */ }
    }
    registrations.length = 0
    wsClient?.dispose()
    wsClient = null
    httpClient = null
    playlistCatalog.clear()
    artwork.clear()
  }

  return { dispose, objectWith }
}
export { spotubeConfigFromEnv }
