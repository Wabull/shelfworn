// SPDX-License-Identifier: GPL-3.0-or-later
// Pure unified shelf composition, deduplication, optional filter calculation,
// and honest scratch-boundary rules for Shelfworn in Orca.
// Prioritizes live Spotube 6.3.0 Queue & Playlists front and center, hides Nuclear
// completely when Nuclear is offline, and merges optional user Local folders cleanly.

/**
 * Normalize a track title or artist for cross-source deduplication.
 * @param {unknown} value
 */
export function normalizeMatchString(value) {
  if (typeof value !== 'string') return ''
  return value.toLowerCase().replace(/\s+/gu, ' ').trim()
}

/**
 * Determine whether two track-like objects refer to the same currently playing track.
 * @param {{ title?: string, artist?: string } | null | undefined} a
 * @param {{ title?: string, artist?: string } | null | undefined} b
 */
export function sameTrackIdentity(a, b) {
  if (!a || !b) return false
  const titleA = normalizeMatchString(a.title)
  const titleB = normalizeMatchString(b.title)
  if (!titleA || !titleB || titleA !== titleB) return false
  const artistA = normalizeMatchString(a.artist)
  const artistB = normalizeMatchString(b.artist)
  if (!artistA || !artistB) return true
  return artistA === artistB || artistA.includes(artistB) || artistB.includes(artistA)
}

/**
 * Honest scratch boundary: audible DJ scratching is supported ONLY when Shelfworn's
 * own AudioWorklet engine (`localNow`) is actively sounding on the focused disc
 * (either a local/downloaded track OR a live Spotube AudioWorklet stream).
 * Pure remote SMTC or Nuclear playback NEVER advertises scratch.
 * @param {{ kind?: string, id?: string } | null | undefined} focusedCase
 * @param {{ playing?: boolean, albumId?: string | null } | null | undefined} localNow
 */
export function canScratchCase(focusedCase, localNow) {
  if (!focusedCase || !localNow?.playing || localNow.albumId !== focusedCase.id) return false
  return focusedCase.kind === 'local' || focusedCase.kind === 'spotube-queue' || focusedCase.kind === 'spotube-playlist'
}

/**
 * Compose ONE unified, deduplicated 3D shelf from Spotube 6.3.0 (front & center),
 * SMTC Now Playing, Nuclear (only when online), and an optional user-selected Local folder.
 *
 * Guarantees:
 * - Zero fake/sample discs: only user-configured `config.mode === 'folder'` activates Local.
 * - Zero Nuclear clutter when Nuclear is offline: hidden completely when `!nuclearOnline`.
 * - Zero dead Library chrome: filter chips stay hidden when only clean single-disc Now Playing exists.
 * - Zero duplicate current track across Spotube / SMTC / Nuclear / Local.
 * - Preserves live Queue order.
 *
 * @param {{
 *   smtc?: any,
 *   spotubeOnline?: boolean,
 *   spotubeQueue?: any[],
 *   spotubePlaylists?: any[],
 *   nuclearOnline?: boolean,
 *   nuclearQueue?: any[],
 *   nuclearPlaylists?: any[],
 *   localConfig?: any,
 *   localAlbums?: any[],
 *   localActiveTrack?: { playing?: boolean, albumId?: string | null, title?: string, artist?: string } | null,
 *   activeFilter?: 'all' | 'queue' | 'playlists' | 'local'
 * }} input
 */
export function composeUnifiedShelf({
  smtc = null,
  spotubeOnline = false,
  spotubeQueue = [],
  spotubePlaylists = [],
  nuclearOnline = false,
  nuclearQueue = [],
  nuclearPlaylists = [],
  localConfig = null,
  localAlbums = [],
  localActiveTrack = null,
  activeFilter = 'all'
} = {}) {
  const hasSpotubeQueue = Boolean(spotubeOnline && Array.isArray(spotubeQueue) && spotubeQueue.length > 0)
  const hasSpotubePlaylists = Boolean(spotubeOnline && Array.isArray(spotubePlaylists) && spotubePlaylists.length > 0)
  // Hide Nuclear completely whenever Nuclear is not running!
  const hasNuclearQueue = Boolean(nuclearOnline && Array.isArray(nuclearQueue) && nuclearQueue.length > 0)
  const hasNuclearPlaylists = Boolean(nuclearOnline && Array.isArray(nuclearPlaylists) && nuclearPlaylists.length > 0)
  const hasQueue = hasSpotubeQueue || hasNuclearQueue
  const hasPlaylists = hasSpotubePlaylists || hasNuclearPlaylists

  // Strictly ignore bundled synthetic sample albums — only show a real user-selected folder!
  const localActive = Boolean(localConfig?.mode === 'folder' && Array.isArray(localAlbums) && localAlbums.length > 0)
  const smtcActive = Boolean(smtc && (smtc.status === 'playing' || smtc.status === 'paused'))
  const smtcSourceLabel = smtc?.sources?.find((s) => s.id === smtc.sourceId)?.label ?? ''

  const spotubeQueueCases = hasSpotubeQueue
    ? spotubeQueue.map((item) => ({
      id: `sq:${item.id}`,
      kind: /** @type {const} */ ('spotube-queue'),
      trackId: item.trackId,
      streamTrackId: `sp:${item.trackId}`,
      title: item.title || 'Untitled track',
      artist: item.artist || 'Unknown artist',
      album: item.album || '',
      year: null,
      tracks: 1,
      discs: 1,
      hasCover: Boolean(item.artworkKey),
      artworkKey: item.artworkKey ?? null,
      queueIndex: item.index,
      durationMs: item.durationMs ?? null,
      isSpotubeCurrent: Boolean(item.isCurrent),
      scratchable: true
    }))
    : []

  const spotubePlaylistCases = hasSpotubePlaylists
    ? spotubePlaylists.map((pl) => ({
      id: `spl:${pl.id}`,
      kind: /** @type {const} */ ('spotube-playlist'),
      playlistId: pl.id,
      sourceUri: pl.sourceUri ?? null,
      title: pl.name || 'Spotube Playlist',
      artist: pl.itemCount > 0
        ? `Spotube · ${pl.itemCount} ${pl.itemCount === 1 ? 'track' : 'tracks'}`
        : 'Spotube Collection',
      album: '',
      year: null,
      tracks: Number(pl.itemCount) || 0,
      discs: 1,
      hasCover: Boolean(pl.artworkKey),
      artworkKey: pl.artworkKey ?? null,
      scratchable: true
    }))
    : []

  const nuclearQueueCases = hasNuclearQueue
    ? nuclearQueue.map((item) => ({
      id: `nq:${item.id}`,
      kind: /** @type {const} */ ('nuclear-queue'),
      title: item.title || 'Untitled track',
      artist: item.artist || 'Unknown artist',
      album: item.album || '',
      year: null,
      tracks: 1,
      discs: 1,
      hasCover: Boolean(item.artworkKey),
      artworkKey: item.artworkKey ?? null,
      queueIndex: item.index,
      orderIndex: item.orderIndex,
      durationMs: item.durationMs ?? null,
      isNuclearCurrent: Boolean(item.isCurrent),
      scratchable: false
    }))
    : []

  const nuclearPlaylistCases = hasNuclearPlaylists
    ? nuclearPlaylists.map((pl) => ({
      id: `np:${pl.id}`,
      kind: /** @type {const} */ ('nuclear-playlist'),
      playlistId: pl.id,
      title: pl.name || 'Untitled playlist',
      artist: pl.folderName
        ? `${pl.folderName} · ${pl.itemCount} ${pl.itemCount === 1 ? 'track' : 'tracks'}`
        : `${pl.itemCount} ${pl.itemCount === 1 ? 'track' : 'tracks'}`,
      album: '',
      year: null,
      tracks: Number(pl.itemCount) || 0,
      discs: 1,
      hasCover: Boolean(pl.artworkKey),
      artworkKey: pl.artworkKey ?? null,
      scratchable: false
    }))
    : []

  const queueCases = [...spotubeQueueCases, ...nuclearQueueCases]
  const playlistCases = [...spotubePlaylistCases, ...nuclearPlaylistCases]

  const localCases = localActive
    ? localAlbums.map((album) => ({
      id: album.id,
      kind: /** @type {const} */ ('local'),
      title: album.title || 'Untitled album',
      artist: album.artist || 'Unknown artist',
      album: album.title || '',
      year: album.year ?? null,
      tracks: Number(album.tracks) || 0,
      discs: Math.max(1, Number(album.discs) || 1),
      ...(Array.isArray(album.discTracks) && album.discTracks.length > 1 ? { discTracks: [...album.discTracks] } : {}),
      hasCover: Boolean(album.hasCover),
      scratchable: true
    }))
    : []

  const spotubeCurrent = spotubeQueueCases.find((c) => c.isSpotubeCurrent) ?? spotubeQueueCases[0] ?? null
  const nuclearCurrent = nuclearQueueCases.find((c) => c.isNuclearCurrent) ?? nuclearQueueCases[0] ?? null

  const smtcMatchesSpotube = Boolean(
    smtcActive && spotubeCurrent && (/spotube/i.test(smtcSourceLabel) || sameTrackIdentity(smtc, spotubeCurrent))
  )
  const smtcMatchesNuclear = Boolean(
    smtcActive && nuclearCurrent && (smtcSourceLabel === 'Nuclear' || sameTrackIdentity(smtc, nuclearCurrent))
  )
  const smtcMatchesLocal = Boolean(
    smtcActive && localActiveTrack && sameTrackIdentity(smtc, localActiveTrack)
  )
  const includeSmtcCase = smtcActive && !smtcMatchesSpotube && !smtcMatchesNuclear && !smtcMatchesLocal

  const smtcCase = includeSmtcCase
    ? {
      id: 'smtc:current',
      kind: /** @type {const} */ ('smtc'),
      title: smtc.title || 'Untitled track',
      artist: smtc.artist || '',
      album: smtc.album || '',
      year: null,
      tracks: 1,
      discs: 1,
      hasCover: Boolean(smtc.hasArt),
      artRevision: smtc.artRevision ?? null,
      sourceLabel: smtcSourceLabel || 'Now Playing',
      scratchable: false
    }
    : null

  // Optional filter chips — shown ONLY when multiple sources or playlists exist.
  /** @type {Array<{ id: 'all' | 'queue' | 'playlists' | 'local', label: string, count: number }>} */
  const filters = []
  const sourceKindCount = (hasQueue ? 1 : 0) + (hasPlaylists ? 1 : 0) + (localActive ? 1 : 0) + (includeSmtcCase ? 1 : 0)
  const showFilters = hasPlaylists || sourceKindCount > 1

  if (showFilters) {
    filters.push({ id: 'all', label: 'All', count: 0 })
    if (hasQueue) filters.push({ id: 'queue', label: 'Queue', count: queueCases.length })
    if (hasPlaylists) filters.push({ id: 'playlists', label: 'Playlists', count: playlistCases.length })
    if (localActive) filters.push({ id: 'local', label: 'Local', count: localCases.length })
  }

  const filterIds = new Set(filters.map((f) => f.id))
  const effectiveFilter = filterIds.has(activeFilter) ? activeFilter : 'all'

  /** @type {any[]} */
  let cases = []
  let preserveOrder = false

  if (effectiveFilter === 'queue') {
    cases = [...queueCases]
    preserveOrder = true
  } else if (effectiveFilter === 'playlists') {
    cases = [...playlistCases]
  } else if (effectiveFilter === 'local') {
    cases = [...localCases]
  } else {
    // Unified 'All' shelf: Spotube Queue first (front & center), distinct SMTC (if any),
    // Nuclear Queue (only when Nuclear is online, deduplicated), and Local folder albums.
    preserveOrder = hasQueue
    const activeReference = localActiveTrack?.playing
      ? localActiveTrack
      : (spotubeCurrent ?? smtcCase ?? nuclearCurrent)

    for (const sCase of spotubeQueueCases) {
      cases.push(sCase)
    }

    if (smtcCase) {
      if (!spotubeQueueCases.some((c) => sameTrackIdentity(c, smtcCase))) {
        cases.push(smtcCase)
      }
    }

    for (const nCase of nuclearQueueCases) {
      if (spotubeQueueCases.some((c) => sameTrackIdentity(c, nCase))) continue
      if (smtcCase && sameTrackIdentity(nCase, smtcCase)) continue
      if (localActiveTrack?.playing && sameTrackIdentity(nCase, localActiveTrack)) continue
      cases.push(nCase)
    }

    for (const lCase of localCases) {
      const isPlayingLocal = Boolean(localActiveTrack?.playing && localActiveTrack.albumId === lCase.id)
      if (!isPlayingLocal && lCase.tracks <= 1 && activeReference && sameTrackIdentity(lCase, activeReference)) {
        continue
      }
      cases.push(lCase)
    }
  }

  if (filters.length > 0 && filters[0].id === 'all') {
    filters[0].count = cases.length
  }

  let defaultFocusId = cases[0]?.id ?? null
  if (localActiveTrack?.playing && cases.some((c) => c.id === localActiveTrack.albumId)) {
    defaultFocusId = localActiveTrack.albumId
  } else if (spotubeCurrent && cases.some((c) => c.id === spotubeCurrent.id)) {
    defaultFocusId = spotubeCurrent.id
  } else if (smtcCase && cases.some((c) => c.id === smtcCase.id)) {
    defaultFocusId = smtcCase.id
  } else if (nuclearCurrent && cases.some((c) => c.id === nuclearCurrent.id)) {
    defaultFocusId = nuclearCurrent.id
  }

  const isSingleDiscClean = !hasQueue && !hasPlaylists && !localActive

  return {
    cases,
    filters,
    showFilters,
    effectiveFilter,
    preserveOrder,
    defaultFocusId,
    isSingleDiscClean,
    hasSpotubeQueue,
    hasSpotubePlaylists,
    hasNuclearQueue,
    hasNuclearPlaylists,
    hasQueue,
    hasPlaylists,
    localActive,
    smtcActive
  }
}
