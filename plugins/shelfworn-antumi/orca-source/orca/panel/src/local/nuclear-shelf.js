// SPDX-License-Identifier: GPL-3.0-or-later
// Adapts Nuclear Music Player RPCs (queue, playlists, artwork, playback control)
// into the Shelfworn 3D jewel-case shelf bridge & player interface.
// Never touches AudioContext, feeder-worker.js, direct.js, or Shelfworn.Media.exe.

const VALID_DATA_URL_RE = /^data:image\/(?:png|jpeg|webp);base64,/u
const MAX_ARTWORK_DATA_URL_BYTES = 512 * 1024
const OFFLINE_NOTICE = 'Nuclear is not running — open Nuclear or switch to Local.'

/**
 * @param {(name: string, input: unknown, opts?: { signal?: AbortSignal, timeoutMs?: number }) => Promise<any>} request
 * @param {{
 *   pollMs?: number,
 *   onPlaybackSync?: (info: {
 *     playing: boolean,
 *     albumId: string | null,
 *     trackId: string | null,
 *     online: boolean,
 *     queueCount: number,
 *     playlistCount: number
 *   }) => void,
 *   onTrouble?: (message: string) => void
 * }} [options]
 */
export function createNuclearShelfAdapter(request, { pollMs = 3000, onPlaybackSync, onTrouble } = {}) {
  let disposed = false
  let activeMode = /** @type {'queue' | 'playlists' | null} */ (null)
  let pollTimer = null
  let pollController = null
  let pollInFlight = false

  /** @type {Map<string, any>} */
  const queueItemsByCaseId = new Map()
  /** @type {Map<string, any>} */
  const playlistsByCaseId = new Map()
  /** @type {Map<string, any[]>} */
  const playlistTracksCache = new Map()

  let liveState = {
    online: false,
    playing: false,
    albumId: null,
    trackId: null,
    queueCount: 0,
    playlistCount: 0,
    seekSec: 0,
    durationSec: 0,
    sampledAtMs: 0
  }

  function emitPlayback() {
    if (disposed) return
    onPlaybackSync?.({
      playing: liveState.playing,
      albumId: liveState.albumId,
      trackId: liveState.trackId,
      online: liveState.online,
      queueCount: liveState.queueCount,
      playlistCount: liveState.playlistCount
    })
  }

  async function call(name, input, { signal, timeoutMs = 4500 } = {}) {
    if (disposed || typeof request !== 'function') {
      throw Object.assign(new Error('unavailable'), { code: 'unavailable' })
    }
    return request(name, input, { signal, timeoutMs })
  }

  function applyStatusToLive(status) {
    if (!status || typeof status !== 'object') return
    liveState.online = Boolean(status.online)
    liveState.queueCount = Number(status.queueCount) || 0
    liveState.playlistCount = Number(status.playlistCount) || 0
    const pb = status.playback
    liveState.playing = Boolean(status.online && pb?.status === 'playing')
    liveState.seekSec = typeof pb?.seekMs === 'number' && pb.seekMs >= 0 ? pb.seekMs / 1000 : 0
    liveState.durationSec = typeof pb?.durationMs === 'number' && pb.durationMs > 0 ? pb.durationMs / 1000 : 0
    liveState.sampledAtMs = Date.now()

    if (activeMode === 'queue' && status.currentTrack?.id) {
      const caseId = `nq:${status.currentTrack.id}`
      if (queueItemsByCaseId.has(caseId)) {
        liveState.albumId = caseId
        liveState.trackId = `nqt:${status.currentTrack.id}`
      }
    } else if (!status.online) {
      liveState.playing = false
      liveState.albumId = null
      liveState.trackId = null
    }
  }

  async function probeStatus(signal) {
    try {
      const status = await call('nuclear.status', {}, { signal, timeoutMs: 2500 })
      if (disposed || signal?.aborted) return null
      applyStatusToLive(status)
      emitPlayback()
      return status
    } catch {
      return null
    }
  }

  async function syncNow() {
    if (disposed || !activeMode || pollInFlight) return
    const ctrl = new AbortController()
    pollInFlight = true
    pollController = ctrl
    try {
      await probeStatus(ctrl.signal)
    } finally {
      if (pollController === ctrl) {
        pollInFlight = false
        pollController = null
      }
    }
  }

  function stopPolling() {
    activeMode = null
    if (pollTimer !== null) {
      clearInterval(pollTimer)
      pollTimer = null
    }
    if (pollController) {
      pollController.abort()
      pollController = null
    }
    pollInFlight = false
  }

  function startPolling(mode) {
    stopPolling()
    if (disposed || (mode !== 'queue' && mode !== 'playlists')) return
    activeMode = mode
    if (pollMs > 0) {
      pollTimer = setInterval(() => {
        if (!disposed && activeMode) void syncNow()
      }, pollMs)
    }
  }

  function bridgeFor(mode) {
    return {
      async config() {
        return {
          mode: 'nuclear',
          status: liveState.online ? 'ready' : 'offline',
          folderPath: null,
          folderLabel: mode === 'queue' ? 'Nuclear Queue' : 'Nuclear Playlists',
          albumCount: mode === 'queue' ? liveState.queueCount : liveState.playlistCount,
          truncated: false,
          error: liveState.online ? null : 'nuclear_offline'
        }
      },

      async library() {
        let status = null
        try {
          status = await call('nuclear.status', {}, { timeoutMs: 3000 })
          applyStatusToLive(status)
        } catch {
          liveState.online = false
          liveState.playing = false
          emitPlayback()
          return {
            configured: false,
            albums: [],
            preferredAlbumId: null,
            preserveOrder: mode === 'queue',
            notice: OFFLINE_NOTICE
          }
        }

        if (!status?.online) {
          emitPlayback()
          return {
            configured: false,
            albums: [],
            preferredAlbumId: null,
            preserveOrder: mode === 'queue',
            notice: OFFLINE_NOTICE
          }
        }

        if (mode === 'queue') {
          const queueRes = await call('nuclear.queue', {}, { timeoutMs: 4000 })
          if (!queueRes?.online) {
            liveState.online = false
            liveState.playing = false
            emitPlayback()
            return {
              configured: false,
              albums: [],
              preferredAlbumId: null,
              preserveOrder: true,
              notice: OFFLINE_NOTICE
            }
          }
          queueItemsByCaseId.clear()
          const items = Array.isArray(queueRes.items) ? queueRes.items : []
          let preferredAlbumId = null
          const albums = items.map((item) => {
            const caseId = `nq:${item.id}`
            const entry = {
              id: caseId,
              title: item.title || 'Untitled track',
              artist: item.artist || 'Unknown artist',
              year: null,
              tracks: 1,
              discs: 1,
              hasCover: Boolean(item.artworkKey),
              artworkKey: item.artworkKey ?? null,
              queueIndex: item.index,
              orderIndex: item.orderIndex,
              albumTitle: item.album || '',
              durationMs: item.durationMs ?? null,
              isCurrent: Boolean(item.isCurrent)
            }
            queueItemsByCaseId.set(caseId, entry)
            if (item.isCurrent) {
              preferredAlbumId = caseId
              liveState.albumId = caseId
              liveState.trackId = `nqt:${item.id}`
            }
            return entry
          })
          liveState.queueCount = Number(queueRes.totalCount) || albums.length
          emitPlayback()
          return {
            configured: true,
            albums,
            preferredAlbumId,
            preserveOrder: true,
            notice: albums.length === 0 ? 'Nuclear queue is empty — add tracks in Nuclear or switch to Playlists or Local.' : ''
          }
        }

        // mode === 'playlists'
        const plRes = await call('nuclear.playlists', {}, { timeoutMs: 4000 })
        if (!plRes?.online) {
          liveState.online = false
          liveState.playing = false
          emitPlayback()
          return {
            configured: false,
            albums: [],
            preferredAlbumId: null,
            preserveOrder: false,
            notice: OFFLINE_NOTICE
          }
        }
        playlistsByCaseId.clear()
        playlistTracksCache.clear()
        const rawPlaylists = Array.isArray(plRes.playlists) ? plRes.playlists : []
        const albums = rawPlaylists.map((pl) => {
          const caseId = `np:${pl.id}`
          const countLabel = `${pl.itemCount} ${pl.itemCount === 1 ? 'track' : 'tracks'}`
          const entry = {
            id: caseId,
            playlistId: pl.id,
            title: pl.name || 'Untitled playlist',
            artist: pl.folderName ? `${pl.folderName} · ${countLabel}` : countLabel,
            year: null,
            tracks: Number(pl.itemCount) || 0,
            discs: 1,
            hasCover: Boolean(pl.artworkKey),
            artworkKey: pl.artworkKey ?? null
          }
          playlistsByCaseId.set(caseId, entry)
          return entry
        })
        liveState.playlistCount = albums.length
        emitPlayback()
        return {
          configured: true,
          albums,
          preferredAlbumId: null,
          preserveOrder: false,
          notice: albums.length === 0 ? 'No Nuclear playlists found — create one in Nuclear or switch to Local.' : ''
        }
      },

      async tracks(caseId) {
        if (caseId.startsWith('nq:')) {
          const entry = queueItemsByCaseId.get(caseId)
          if (!entry) return []
          const rawId = caseId.slice('nq:'.length)
          return [{
            id: `nqt:${rawId}`,
            title: entry.albumTitle ? `${entry.title} (${entry.albumTitle})` : entry.title,
            seconds: typeof entry.durationMs === 'number' && entry.durationMs > 0 ? entry.durationMs / 1000 : 0,
            codec: 'Nuclear',
            disc: 1,
            number: (entry.orderIndex ?? 0) + 1,
            trouble: null,
            queueIndex: entry.queueIndex
          }]
        }
        if (caseId.startsWith('np:')) {
          const entry = playlistsByCaseId.get(caseId)
          if (!entry) return []
          if (playlistTracksCache.has(caseId)) return playlistTracksCache.get(caseId)
          const res = await call('nuclear.playlistTracks', { playlistId: entry.playlistId }, { timeoutMs: 4500 })
          const rawTracks = Array.isArray(res?.tracks) ? res.tracks : []
          const mapped = rawTracks.map((tr) => ({
            id: `npt:${entry.playlistId}:${tr.index}`,
            title: tr.artist ? `${tr.title} — ${tr.artist}` : tr.title,
            seconds: typeof tr.durationMs === 'number' && tr.durationMs > 0 ? tr.durationMs / 1000 : 0,
            codec: 'Nuclear',
            disc: 1,
            number: tr.index + 1,
            trouble: null,
            playlistId: entry.playlistId,
            startIndex: tr.index
          }))
          playlistTracksCache.set(caseId, mapped)
          return mapped
        }
        return []
      },

      async cover(caseId) {
        const entry = caseId.startsWith('nq:')
          ? queueItemsByCaseId.get(caseId)
          : playlistsByCaseId.get(caseId)
        const key = entry?.artworkKey
        if (!key) return { albumId: caseId, dataUrl: null, mime: null, bytes: 0 }
        try {
          const res = await call('nuclear.artwork', { key }, { timeoutMs: 5000 })
          const dataUrl = typeof res?.dataUrl === 'string' &&
            res.dataUrl.length < MAX_ARTWORK_DATA_URL_BYTES &&
            VALID_DATA_URL_RE.test(res.dataUrl)
            ? res.dataUrl
            : null
          return { albumId: caseId, dataUrl, mime: null, bytes: dataUrl ? dataUrl.length : 0 }
        } catch {
          return { albumId: caseId, dataUrl: null, mime: null, bytes: 0 }
        }
      }
    }
  }

  const player = {
    async play(caseId, trackId) {
      try {
        if (caseId.startsWith('nq:')) {
          const entry = queueItemsByCaseId.get(caseId)
          if (!entry) return
          await call('nuclear.playQueueIndex', { index: entry.queueIndex })
          liveState.playing = true
          liveState.albumId = caseId
          liveState.trackId = trackId ?? `nqt:${caseId.slice('nq:'.length)}`
          liveState.seekSec = 0
          liveState.durationSec = typeof entry.durationMs === 'number' ? entry.durationMs / 1000 : liveState.durationSec
          liveState.sampledAtMs = Date.now()
          emitPlayback()
          return
        }
        if (caseId.startsWith('np:')) {
          const entry = playlistsByCaseId.get(caseId)
          if (!entry) return
          let startIndex = 0
          if (typeof trackId === 'string' && trackId.startsWith(`npt:${entry.playlistId}:`)) {
            const parsed = Number.parseInt(trackId.slice(`npt:${entry.playlistId}:`.length), 10)
            if (Number.isSafeInteger(parsed) && parsed >= 0) startIndex = parsed
          }
          await call('nuclear.playPlaylist', { playlistId: entry.playlistId, startIndex })
          const cachedTracks = playlistTracksCache.get(caseId)
          const clickedTrack = Array.isArray(cachedTracks) ? cachedTracks[startIndex] : null
          liveState.playing = true
          liveState.albumId = caseId
          liveState.trackId = trackId ?? `npt:${entry.playlistId}:${startIndex}`
          liveState.seekSec = 0
          if (clickedTrack && typeof clickedTrack.seconds === 'number' && clickedTrack.seconds > 0) {
            liveState.durationSec = clickedTrack.seconds
          }
          liveState.sampledAtMs = Date.now()
          emitPlayback()
        }
      } catch {
        onTrouble?.('Could not reach Nuclear playback API.')
      }
    },

    async pause() {
      try {
        await call('nuclear.control', { action: 'pause', value: null })
        liveState.playing = false
        emitPlayback()
      } catch {
        onTrouble?.('Could not pause Nuclear.')
      }
    },

    async resume() {
      try {
        await call('nuclear.control', { action: 'play', value: null })
        liveState.playing = true
        liveState.sampledAtMs = Date.now()
        emitPlayback()
      } catch {
        onTrouble?.('Could not resume Nuclear.')
      }
    },

    async skip(by) {
      try {
        await call('nuclear.control', { action: by < 0 ? 'previous' : 'next', value: null })
        await syncNow()
      } catch {
        onTrouble?.('Could not skip track in Nuclear.')
      }
    },

    // Never interrupt active Nuclear playback while scrolling the 3D shelf.
    async stop() {},

    volume(level) {
      if (!liveState.online) return
      const clamped = Math.max(0, Math.min(1, Number(level) || 0))
      void call('nuclear.control', { action: 'volume', value: clamped }).catch(() => {})
    },

    async seek(seconds) {
      try {
        const clamped = Math.max(0, Number(seconds) || 0)
        await call('nuclear.control', { action: 'seek', value: clamped })
        liveState.seekSec = clamped
        liveState.sampledAtMs = Date.now()
      } catch {
        onTrouble?.('Could not seek in Nuclear.')
      }
    },

    position() {
      if (!liveState.online || !(liveState.durationSec > 0)) return null
      const elapsed = liveState.playing ? Math.max(0, (Date.now() - liveState.sampledAtMs) / 1000) : 0
      const at = Math.min(liveState.durationSec, Math.max(0, liveState.seekSec + elapsed))
      return { at, of: liveState.durationSec }
    },

    // Nuclear modes never engage AudioWorklet DJ scratching.
    grab: () => false,
    turn: () => {},
    release: () => {}
  }

  function dispose() {
    disposed = true
    stopPolling()
    queueItemsByCaseId.clear()
    playlistsByCaseId.clear()
    playlistTracksCache.clear()
  }

  return {
    probeStatus,
    syncNow,
    startPolling,
    stopPolling,
    bridgeFor,
    player,
    getLiveState: () => ({ ...liveState }),
    dispose
  }
}
