// SPDX-License-Identifier: GPL-3.0-or-later
// Bounded Orca worker RPC bridge for Nuclear Music Player 1.59.0.
//
// Lazily discovers Nuclear's localhost Jam API (http://127.0.0.1:4120) and
// read-only %APPDATA%\com.nuclearplayer library files on first Now Playing
// request. Never modifies Nuclear files on disk and never opens connections
// during activate().

import { objectWith } from './contract.mjs'
import {
  ARTWORK_KEY_PATTERN,
  createArtworkCache,
  createNuclearClient,
  createNuclearDiskStore,
  DEFAULT_NUCLEAR_API_URL,
  enrichSmtcStateWithNuclear,
  failure,
  normalizeFavorites,
  normalizePlaylistsIndex,
  normalizePlaylistTracks,
  normalizeQueue,
  nuclearConfigFromEnv,
  shouldProbeNuclearForSmtc,
  tracksMatch,
  UUID_PATTERN
} from './nuclear.mjs'

export const DEFAULT_PANEL_IDS = ['shelfworn', 'now-playing']
export const MAX_REQUEST_BYTES = 64 * 1024
export const MAX_RESPONSE_BYTES = 1024 * 1024

const CONTROL_ACTIONS = new Set([
  'play', 'pause', 'toggle', 'next', 'previous',
  'shuffle', 'repeat', 'seek', 'volume', 'removeQueueItem', 'clearQueue'
])
const REPEAT_MODES = new Set(['off', 'all', 'one'])

const jsonBytes = (value) => Buffer.byteLength(JSON.stringify(value), 'utf8')

function normalizePlayback(rawPlayback, rawSettings) {
  const status = rawPlayback?.status === 'playing' || rawPlayback?.status === 'paused' || rawPlayback?.status === 'stopped'
    ? rawPlayback.status
    : 'stopped'
  const durationMs = typeof rawPlayback?.duration === 'number' && Number.isFinite(rawPlayback.duration) && rawPlayback.duration > 0
    ? Math.round(rawPlayback.duration * 1000)
    : null
  const seekMs = typeof rawPlayback?.seek === 'number' && Number.isFinite(rawPlayback.seek) && rawPlayback.seek >= 0
    ? Math.round(rawPlayback.seek * 1000)
    : null
  const shuffle = Boolean(rawSettings?.shuffle)
  const repeat = REPEAT_MODES.has(rawSettings?.repeat) ? rawSettings.repeat : 'off'
  return { status, seekMs, durationMs, shuffle, repeat }
}

/**
 * Register Nuclear RPC handlers on an Orca worker API for the Now Playing panel.
 * Registers:
 *   nuclear.status, nuclear.queue, nuclear.playlists, nuclear.playlistTracks,
 *   nuclear.favorites, nuclear.playQueueIndex, nuclear.playPlaylist,
 *   nuclear.playTrack, nuclear.control, nuclear.artwork
 *
 * Also returns `enrichSmtcState`, `resolveFallbackArtwork`, and `dispose` so
 * bridge.mjs can cleanly label & enrich Nuclear SMTC sessions without leaking
 * any side effects into activate() or non-Nuclear players.
 *
 * @param {{ panels: { handle: (name: string, handler: Function) => { dispose: () => void } } }} orca
 * @param {{
 *   dataDir?: string,
 *   apiUrl?: string | null,
 *   timeoutMs?: number,
 *   smtcProbeTimeoutMs?: number,
 *   smtcCacheTtlMs?: number,
 *   panelId?: string,
 *   panelIds?: string[],
 *   maxRequests?: number,
 *   windowMs?: number,
 *   maxInFlight?: number,
 *   now?: () => number,
 *   fetchImpl?: typeof fetch,
 *   artworkFetchImpl?: typeof fetch,
 *   lookupImpl?: (hostname: string, options: { all: true }) => Promise<Array<{ address: string }>>
 * }} [options]
 */
export function registerNuclear(orca, options = {}) {
  const envDefaults = nuclearConfigFromEnv()
  const allowedPanelIds = new Set(
    options.panelIds ?? (options.panelId ? [options.panelId] : DEFAULT_PANEL_IDS)
  )
  const dataDir = options.dataDir ?? envDefaults.dataDir
  const explicitApiUrl = options.apiUrl !== undefined ? options.apiUrl : envDefaults.apiUrl
  const timeoutMs = options.timeoutMs ?? 2500
  const smtcProbeTimeoutMs = options.smtcProbeTimeoutMs ?? 450
  const smtcCacheTtlMs = options.smtcCacheTtlMs ?? 1500
  const maxRequests = options.maxRequests ?? 600
  const windowMs = options.windowMs ?? 10_000
  const maxInFlight = options.maxInFlight ?? 16
  const now = options.now ?? (() => Date.now())

  const disk = createNuclearDiskStore({ dataDir })
  const artwork = createArtworkCache({
    fetchImpl: options.artworkFetchImpl ?? options.fetchImpl,
    lookupImpl: options.lookupImpl
  })
  const bridgeLifecycle = new AbortController()

  let disposed = false
  /** @type {ReturnType<typeof createNuclearClient> | null} */
  let client = explicitApiUrl ? createNuclearClient({ apiUrl: explicitApiUrl, timeoutMs, fetchImpl: options.fetchImpl }) : null
  let settingsChecked = false

  /** @type {{ at: number, value: any } | null} */
  let liveCache = null
  /** @type {Promise<any> | null} */
  let liveProbeInFlight = null

  async function getClient() {
    if (client) return client
    let resolvedUrl = DEFAULT_NUCLEAR_API_URL
    if (!settingsChecked) {
      settingsChecked = true
      const settings = await disk.readSettings()
      if (settings?.jamApiUrl) resolvedUrl = settings.jamApiUrl
    }
    client = createNuclearClient({ apiUrl: resolvedUrl, timeoutMs, fetchImpl: options.fetchImpl })
    return client
  }

  function invalidateLiveCache() {
    liveCache = null
  }

  async function probeLiveState(signal, { probeTimeoutMs = timeoutMs } = {}) {
    const http = await getClient()
    const health = await http.health(signal, { requestTimeoutMs: Math.min(probeTimeoutMs, 1000) })
    if (!health.ok) {
      const offline = {
        online: false,
        apiUrl: http.apiUrl,
        playback: { status: 'offline', seekMs: null, durationMs: null, shuffle: false, repeat: 'off' },
        queue: null,
        currentTrack: null
      }
      liveCache = { at: now(), value: offline }
      return offline
    }
    const [rawPlayback, rawQueue, rawSettings] = await Promise.all([
      http.getPlayback(signal, { requestTimeoutMs: probeTimeoutMs }).catch(() => null),
      http.getQueue(signal, { requestTimeoutMs: probeTimeoutMs }).catch(() => null),
      http.getSettings(signal, { requestTimeoutMs: probeTimeoutMs }).catch(() => null)
    ])
    const playback = normalizePlayback(rawPlayback, rawSettings)
    const queue = normalizeQueue(rawQueue, { registerArt: artwork.register })
    const live = {
      online: true,
      apiUrl: http.apiUrl,
      playback,
      queue,
      currentTrack: queue.currentTrack
    }
    liveCache = { at: now(), value: live }
    return live
  }

  async function getLiveState(_signal, { fresh = false, probeTimeoutMs = timeoutMs } = {}) {
    if (!fresh && liveCache && now() - liveCache.at < smtcCacheTtlMs) {
      return liveCache.value
    }
    if (!liveProbeInFlight) {
      // Tie the shared in-flight probe to bridgeLifecycle (never a single caller's signal)
      // so one cancelled poll cannot poison another concurrent caller with a false offline state.
      liveProbeInFlight = probeLiveState(bridgeLifecycle.signal, { probeTimeoutMs }).finally(() => {
        liveProbeInFlight = null
      })
    }
    return liveProbeInFlight
  }

  async function buildQueueResponse(signal) {
    const live = await getLiveState(signal, { fresh: true })
    if (disposed || signal?.aborted) throw failure('cancelled')
    if (live.online && live.queue) {
      return {
        online: true,
        interactive: true,
        source: 'api',
        currentIndex: live.queue.currentIndex,
        currentOrderIndex: live.queue.currentOrderIndex,
        totalCount: live.queue.totalCount,
        truncated: live.queue.truncated,
        shuffle: live.playback.shuffle,
        repeat: live.playback.repeat,
        items: live.queue.items
      }
    }
    const diskQueueRaw = await disk.readQueue()
    if (diskQueueRaw) {
      const normalized = normalizeQueue(diskQueueRaw, { registerArt: artwork.register })
      return {
        online: false,
        interactive: false,
        source: 'disk',
        currentIndex: normalized.currentIndex,
        currentOrderIndex: normalized.currentOrderIndex,
        totalCount: normalized.totalCount,
        truncated: normalized.truncated,
        shuffle: false,
        repeat: 'off',
        items: normalized.items
      }
    }
    return {
      online: false,
      interactive: false,
      source: 'none',
      currentIndex: -1,
      currentOrderIndex: -1,
      totalCount: 0,
      truncated: false,
      shuffle: false,
      repeat: 'off',
      items: []
    }
  }

  async function buildPlaylistsResponse(signal) {
    const live = await getLiveState(signal)
    if (disposed || signal?.aborted) throw failure('cancelled')
    if (live.online) {
      const http = await getClient()
      const apiEntries = await http.getPlaylistsIndex(signal).catch(() => null)
      if (Array.isArray(apiEntries)) {
        return {
          online: true,
          interactive: true,
          source: 'api',
          playlists: normalizePlaylistsIndex(apiEntries, { registerArt: artwork.register })
        }
      }
    }
    const diskEntries = await disk.readPlaylistsIndex()
    if (Array.isArray(diskEntries)) {
      return {
        online: live.online,
        interactive: live.online,
        source: 'disk',
        playlists: normalizePlaylistsIndex(diskEntries, { registerArt: artwork.register })
      }
    }
    return {
      online: live.online,
      interactive: live.online,
      source: 'none',
      playlists: []
    }
  }

  async function requireOnlineClient(signal) {
    const http = await getClient()
    const health = await http.health(signal)
    if (!health.ok) {
      invalidateLiveCache()
      throw failure('unavailable', 'nuclear_offline')
    }
    return http
  }

  /** @type {Map<string, { start: number, count: number, inFlight: number }>} */
  const buckets = new Map()

  function take(id) {
    const at = now()
    let bucket = buckets.get(id)
    if (!bucket || at - bucket.start >= windowMs) {
      bucket = { start: at, count: 0, inFlight: 0 }
      buckets.set(id, bucket)
    }
    if (bucket.count >= maxRequests) {
      const err = failure('rate_limited', 'too_many_requests')
      err.retryAfterMs = Math.max(1, bucket.start + windowMs - at)
      throw err
    }
    if (bucket.inFlight >= maxInFlight) throw failure('rate_limited', 'too_many_requests')
    bucket.count++
    bucket.inFlight++
    return () => { bucket.inFlight-- }
  }

  function checked(input) {
    if (jsonBytes(input) > MAX_REQUEST_BYTES) throw failure('invalid_params', 'too_large')
  }

  function bounded(result) {
    if (jsonBytes(result) > MAX_RESPONSE_BYTES) throw failure('unavailable', 'answer_too_large')
    return result
  }

  const registrations = []
  function handle(name, keys, run, { optionalKeys = [] } = {}) {
    const registration = orca.panels.handle(name, async (input, context = {}) => {
      if (disposed) throw failure('unavailable')
      const { panel, signal } = context
      if (!panel || panel.surface !== 'panel' || !allowedPanelIds.has(panel.contributionId) ||
          typeof panel.id !== 'string' || !panel.id || panel.id.length > 256) {
        throw failure('not_permitted')
      }
      if (signal?.aborted) throw failure('cancelled')
      checked(input)
      const exactMatch = objectWith(input, keys)
      const withOptionalMatch = optionalKeys.length > 0 && objectWith(input, [...keys, ...optionalKeys])
      if (!exactMatch && !withOptionalMatch) throw failure('invalid_params')
      const release = take(panel.id)
      try {
        const result = await run(input, signal)
        if (disposed || signal?.aborted) throw failure('cancelled')
        return bounded(result)
      } finally {
        release()
      }
    })
    registrations.push(registration)
  }

  handle('nuclear.status', [], async (_input, signal) => {
    const live = await getLiveState(signal, { fresh: true })
    if (disposed || signal?.aborted) throw failure('cancelled')
    const [diskHasData, diskPlaylists, diskFavorites, diskQueueRaw] = await Promise.all([
      disk.hasData(),
      live.online
        ? getClient().then((c) => c.getPlaylistsIndex(signal).catch(() => disk.readPlaylistsIndex()))
        : disk.readPlaylistsIndex(),
      disk.readFavorites(),
      live.online ? Promise.resolve(null) : disk.readQueue()
    ])
    const playlists = normalizePlaylistsIndex(diskPlaylists ?? [], { registerArt: artwork.register })
    const favorites = normalizeFavorites(diskFavorites ?? {}, { registerArt: artwork.register })
    const fallbackQueue = !live.online && diskQueueRaw
      ? normalizeQueue(diskQueueRaw, { registerArt: artwork.register })
      : null
    const queueCount = live.online ? (live.queue?.totalCount ?? 0) : (fallbackQueue?.totalCount ?? 0)
    const currentTrack = live.online ? live.currentTrack : (fallbackQueue?.currentTrack ?? null)
    const available = live.online || diskHasData || playlists.length > 0 || favorites.tracks.length > 0 || favorites.artists.length > 0
    return {
      available,
      online: live.online,
      interactive: live.online,
      playback: live.playback,
      currentTrack,
      queueCount,
      playlistCount: playlists.length,
      favoriteTrackCount: favorites.tracks.length,
      favoriteArtistCount: favorites.artists.length,
      apiUrl: live.apiUrl
    }
  })

  handle('nuclear.queue', [], async (_input, signal) => buildQueueResponse(signal))

  handle('nuclear.playlists', [], async (_input, signal) => buildPlaylistsResponse(signal))

  handle('nuclear.playlistTracks', ['playlistId'], async ({ playlistId }) => {
    if (typeof playlistId !== 'string' || !UUID_PATTERN.test(playlistId)) {
      throw failure('invalid_params', 'invalid_playlist_id')
    }
    const rawPlaylist = await disk.readPlaylist(playlistId)
    const normalized = normalizePlaylistTracks(rawPlaylist, playlistId, { registerArt: artwork.register })
    return {
      playlistId: normalized.playlistId,
      name: normalized.name,
      description: normalized.description,
      totalCount: normalized.totalCount,
      truncated: normalized.truncated,
      tracks: normalized.tracks
    }
  })

  handle('nuclear.favorites', [], async (_input, signal) => {
    const live = await getLiveState(signal)
    if (disposed || signal?.aborted) throw failure('cancelled')
    const raw = await disk.readFavorites()
    const normalized = normalizeFavorites(raw ?? {}, { registerArt: artwork.register })
    return {
      online: live.online,
      interactive: live.online,
      artists: normalized.artists,
      tracks: normalized.tracks
    }
  })

  handle('nuclear.playQueueIndex', ['index'], async ({ index }, signal) => {
    if (!Number.isSafeInteger(index) || index < 0 || index > 50_000) {
      throw failure('invalid_params', 'invalid_queue_index')
    }
    const http = await requireOnlineClient(signal)
    await http.queueGoTo(index, signal)
    await http.play(signal)
    invalidateLiveCache()
    return { ok: true, index }
  })

  handle('nuclear.playPlaylist', ['playlistId'], async ({ playlistId, startIndex = 0 }, signal) => {
    if (typeof playlistId !== 'string' || !UUID_PATTERN.test(playlistId)) {
      throw failure('invalid_params', 'invalid_playlist_id')
    }
    if (startIndex !== null && startIndex !== undefined && !Number.isSafeInteger(startIndex)) {
      throw failure('invalid_params', 'invalid_start_index')
    }
    const rawPlaylist = await disk.readPlaylist(playlistId)
    const normalized = normalizePlaylistTracks(rawPlaylist, playlistId, { registerArt: artwork.register })
    if (normalized.rawTracks.length === 0) {
      throw failure('unavailable', 'playlist_empty')
    }
    const rawStart = startIndex === null || startIndex === undefined ? 0 : startIndex
    const effectiveStart = Math.max(0, Math.min(normalized.rawTracks.length - 1, rawStart))
    const http = await requireOnlineClient(signal)
    await http.queueClear(signal)
    await http.queueAdd(normalized.rawTracks, signal)
    if (effectiveStart > 0) {
      await http.queueGoTo(effectiveStart, signal)
    }
    await http.play(signal)
    invalidateLiveCache()
    return {
      ok: true,
      playlistId: normalized.playlistId,
      name: normalized.name,
      count: normalized.rawTracks.length,
      startIndex: effectiveStart
    }
  }, { optionalKeys: ['startIndex'] })

  handle('nuclear.playTrack', ['source', 'playlistId', 'itemId'], async ({ source, playlistId, itemId }, signal) => {
    if ((source !== 'playlist' && source !== 'favorite') ||
        typeof itemId !== 'string' || !itemId || itemId.length > 128) {
      throw failure('invalid_params', 'invalid_track_ref')
    }
    let track = null
    if (source === 'playlist') {
      if (typeof playlistId !== 'string' || !UUID_PATTERN.test(playlistId)) {
        throw failure('invalid_params', 'invalid_playlist_id')
      }
      const rawPlaylist = await disk.readPlaylist(playlistId)
      const normalized = normalizePlaylistTracks(rawPlaylist, playlistId, { registerArt: artwork.register })
      track = normalized.rawTracksById.get(itemId) ?? null
    } else {
      if (playlistId !== null) throw failure('invalid_params', 'unexpected_playlist_id')
      const rawFavorites = await disk.readFavorites()
      const normalized = normalizeFavorites(rawFavorites ?? {}, { registerArt: artwork.register })
      track = normalized.rawTracksById.get(itemId) ?? null
    }
    if (!track) throw failure('unavailable', 'track_not_found')

    const http = await requireOnlineClient(signal)
    const beforeQueue = await http.getQueue(signal).catch(() => null)
    const beforeCount = Array.isArray(beforeQueue?.items) ? beforeQueue.items.length : 0
    await http.queueAdd([track], signal)
    const afterQueue = await http.getQueue(signal).catch(() => null)
    const afterItems = Array.isArray(afterQueue?.items) ? afterQueue.items : []
    const targetIndex = afterItems.length > 0 ? afterItems.length - 1 : beforeCount
    await http.queueGoTo(targetIndex, signal)
    await http.play(signal)
    invalidateLiveCache()
    return {
      ok: true,
      index: targetIndex,
      title: typeof track.title === 'string' ? track.title.slice(0, 384) : ''
    }
  })

  handle('nuclear.control', ['action', 'value'], async ({ action, value }, signal) => {
    if (typeof action !== 'string' || !CONTROL_ACTIONS.has(action)) {
      throw failure('invalid_params', 'invalid_control_action')
    }
    if (['play', 'pause', 'toggle', 'next', 'previous', 'clearQueue'].includes(action)) {
      if (value !== null) throw failure('invalid_params', 'unexpected_control_value')
    } else if (action === 'shuffle') {
      if (typeof value !== 'boolean') throw failure('invalid_params', 'invalid_shuffle_value')
    } else if (action === 'repeat') {
      if (typeof value !== 'string' || !REPEAT_MODES.has(value)) throw failure('invalid_params', 'invalid_repeat_value')
    } else if (action === 'seek') {
      if (typeof value !== 'number' || !Number.isFinite(value) || value < 0 || value > 7 * 24 * 3600) {
        throw failure('invalid_params', 'invalid_seek_value')
      }
    } else if (action === 'volume') {
      if (typeof value !== 'number' || !Number.isFinite(value) || value < 0 || value > 1) {
        throw failure('invalid_params', 'invalid_volume_value')
      }
    } else if (action === 'removeQueueItem') {
      if (typeof value !== 'string' || !value || value.length > 128) {
        throw failure('invalid_params', 'invalid_queue_item_id')
      }
    }

    const http = await requireOnlineClient(signal)
    if (action === 'play') await http.play(signal)
    else if (action === 'pause') await http.pause(signal)
    else if (action === 'toggle') await http.toggle(signal)
    else if (action === 'next') await http.next(signal)
    else if (action === 'previous') await http.previous(signal)
    else if (action === 'shuffle') await http.setShuffle(value, signal)
    else if (action === 'repeat') await http.setRepeat(value, signal)
    else if (action === 'seek') await http.seek(value, signal)
    else if (action === 'volume') await http.setVolume(value, signal)
    else if (action === 'removeQueueItem') await http.queueRemove([value], signal)
    else if (action === 'clearQueue') await http.queueClear(signal)
    invalidateLiveCache()
    return { ok: true, action }
  })

  handle('nuclear.artwork', ['key'], async ({ key }, signal) => {
    if (typeof key !== 'string' || !ARTWORK_KEY_PATTERN.test(key)) {
      throw failure('invalid_params', 'invalid_artwork_key')
    }
    const dataUrl = await artwork.fetch(key, { strictPngJpeg: false, signal })
    return { key, dataUrl }
  })

  /**
   * Optional SMTC state enricher called by bridge.mjs only when an active SMTC session
   * is present. Non-Nuclear players (e.g. Spotify) return immediately without probing.
   */
  async function enrichSmtcState(smtcState, signal) {
    if (disposed || !shouldProbeNuclearForSmtc(smtcState)) return smtcState
    try {
      // Bypass liveCache whenever SMTC advances to a track that does not match the cached
      // Nuclear currentTrack so track transitions never graft stale album/artwork/timeline.
      const cacheTrackMismatch = Boolean(
        liveCache?.value?.online && smtcState.title && !tracksMatch(smtcState, liveCache.value.currentTrack)
      )
      const live = await getLiveState(signal, {
        fresh: cacheTrackMismatch,
        probeTimeoutMs: smtcProbeTimeoutMs
      })
      return enrichSmtcStateWithNuclear(smtcState, live, { nowMs: now() })
    } catch {
      return smtcState
    }
  }

  /**
   * Resolve synthetic `nuclear:<art_...>` artwork revisions for bridge.mjs's artwork RPC.
   * Strictly enforces PNG/JPEG validation via contract.mjs so jewel-case validation passes.
   */
  async function resolveFallbackArtwork(nativeRevision, signal) {
    if (disposed || typeof nativeRevision !== 'string' || !nativeRevision.startsWith('nuclear:')) return null
    const key = nativeRevision.slice('nuclear:'.length)
    return artwork.fetch(key, { strictPngJpeg: true, signal })
  }

  async function dispose() {
    disposed = true
    bridgeLifecycle.abort()
    for (const registration of registrations) registration.dispose()
    registrations.length = 0
    buckets.clear()
    liveCache = null
    artwork.clear()
  }

  return {
    enrichSmtcState,
    resolveFallbackArtwork,
    dispose
  }
}

export { nuclearConfigFromEnv }
