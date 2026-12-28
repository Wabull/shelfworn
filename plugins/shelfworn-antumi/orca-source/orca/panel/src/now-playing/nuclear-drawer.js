// Shelfworn Now Playing for Orca — Collapsible Nuclear Music Player Drawer
// SPDX-License-Identifier: GPL-3.0-or-later
//
// Keeps the 3D Classic jewel case primary and uncluttered. Renders only when
// Nuclear is online or has saved library data on disk, collapsed by default.
// Uses DOM textContent exclusively (zero HTML interpolation, zero external URLs).

import { formatTimeMs, MAX_ARTWORK_DATA_URL_BYTES, sanitizeText } from './state-model.js'

const VALID_THUMB_PREFIXES = [
  'data:image/png;base64,',
  'data:image/jpeg;base64,',
  'data:image/webp;base64,'
]
const ARTWORK_CONCURRENCY = 3
const MAX_THUMB_CACHE = 120
const POLL_INTERVAL_MS = 8_000
const STATUS_THROTTLE_MS = 2_000

function isValidThumbDataUrl(value) {
  if (typeof value !== 'string' || value.length === 0 || value.length >= MAX_ARTWORK_DATA_URL_BYTES) return false
  return VALID_THUMB_PREFIXES.some((prefix) => value.startsWith(prefix))
}

function nextRepeatMode(current) {
  if (current === 'off') return 'all'
  if (current === 'all') return 'one'
  return 'off'
}

function repeatLabel(mode) {
  if (mode === 'all') return 'Repeat: All'
  if (mode === 'one') return 'Repeat: One'
  return 'Repeat: Off'
}

/**
 * Mount the collapsible Nuclear drawer into `parentEl`.
 * @param {HTMLElement} parentEl
 * @param {{
 *   request: ((name: string, input: unknown, opts?: { signal?: AbortSignal, timeoutMs?: number }) => Promise<any>) | null,
 *   onPlaybackAction?: () => void
 * }} options
 */
export function createNuclearDrawer(parentEl, { request, onPlaybackAction } = {}) {
  let disposed = false
  let expanded = false
  /** @type {'queue' | 'playlists' | 'favorites'} */
  let activeTab = 'queue'
  let actionBusy = false
  let lastStatusAt = 0
  let feedbackTimer = null
  let pollTimer = null
  const lifecycle = new AbortController()

  /** @type {any} */
  let statusData = null
  /** @type {any} */
  let queueData = null
  /** @type {any} */
  let playlistsData = null
  /** @type {any} */
  let favoritesData = null
  /** @type {string | null} */
  let expandedPlaylistId = null
  /** @type {Map<string, any>} */
  const playlistTracksCache = new Map()
  /** @type {Set<string>} */
  const loadingPlaylists = new Set()

  // Bounded thumbnail data-URL cache & concurrency queue
  /** @type {Map<string, string | null>} */
  const thumbCache = new Map()
  /** @type {Map<string, Array<HTMLImageElement>>} */
  const thumbWaiters = new Map()
  /** @type {string[]} */
  const thumbQueue = []
  let thumbInFlight = 0

  // --- Build static DOM skeleton (collapsed & hidden until Nuclear is detected) ---
  const root = document.createElement('section')
  root.className = 'sw-nuclear'
  root.setAttribute('aria-label', 'Nuclear library and queue')
  root.hidden = true

  const dock = document.createElement('div')
  dock.className = 'sw-nuc-dock'

  const toggleBtn = document.createElement('button')
  toggleBtn.type = 'button'
  toggleBtn.className = 'sw-nuc-toggle'
  toggleBtn.setAttribute('aria-expanded', 'false')
  toggleBtn.setAttribute('aria-controls', 'sw-nuc-drawer')

  const toggleLeft = document.createElement('span')
  toggleLeft.className = 'sw-nuc-toggle-left'

  const liveDot = document.createElement('span')
  liveDot.className = 'sw-nuc-dot'
  liveDot.dataset.online = 'false'

  const toggleTitle = document.createElement('span')
  toggleTitle.className = 'sw-nuc-toggle-title'
  toggleTitle.textContent = 'Nuclear'

  const togglePill = document.createElement('span')
  togglePill.className = 'sw-nuc-pill'
  togglePill.textContent = 'Queue'

  toggleLeft.append(liveDot, toggleTitle, togglePill)

  const toggleChevron = document.createElement('span')
  toggleChevron.className = 'sw-nuc-chevron'
  toggleChevron.setAttribute('aria-hidden', 'true')
  toggleChevron.textContent = '▾'

  toggleBtn.append(toggleLeft, toggleChevron)
  dock.append(toggleBtn)

  const drawer = document.createElement('div')
  drawer.className = 'sw-nuc-drawer'
  drawer.id = 'sw-nuc-drawer'
  drawer.hidden = true

  const tabBar = document.createElement('div')
  tabBar.className = 'sw-nuc-tabs'
  tabBar.setAttribute('role', 'tablist')
  tabBar.setAttribute('aria-label', 'Nuclear sections')

  /** @type {Record<'queue' | 'playlists' | 'favorites', { btn: HTMLButtonElement, count: HTMLSpanElement }>} */
  const tabs = /** @type {any} */ ({})
  for (const [id, label] of [
    ['queue', 'Up Next'],
    ['playlists', 'Playlists'],
    ['favorites', 'Favorites']
  ]) {
    const btn = document.createElement('button')
    btn.type = 'button'
    btn.className = 'sw-nuc-tab'
    btn.setAttribute('role', 'tab')
    btn.setAttribute('aria-selected', id === activeTab ? 'true' : 'false')
    btn.dataset.tab = id

    const text = document.createElement('span')
    text.textContent = label

    const count = document.createElement('span')
    count.className = 'sw-nuc-tab-count'
    count.hidden = true

    btn.append(text, count)
    tabBar.append(btn)
    tabs[id] = { btn, count }
  }

  const offlineBanner = document.createElement('p')
  offlineBanner.className = 'sw-nuc-banner'
  offlineBanner.textContent = 'Nuclear is closed — browsing saved library (read-only)'
  offlineBanner.hidden = true

  const feedbackEl = document.createElement('p')
  feedbackEl.className = 'sw-nuc-feedback'
  feedbackEl.setAttribute('role', 'status')
  feedbackEl.hidden = true

  const body = document.createElement('div')
  body.className = 'sw-nuc-body'
  body.setAttribute('role', 'tabpanel')

  drawer.append(tabBar, offlineBanner, feedbackEl, body)
  root.append(dock, drawer)
  parentEl.append(root)

  function showFeedback(message, isError = false) {
    if (disposed) return
    clearTimeout(feedbackTimer)
    feedbackEl.textContent = sanitizeText(message, 160)
    feedbackEl.dataset.tone = isError ? 'error' : 'info'
    feedbackEl.hidden = !feedbackEl.textContent
    if (feedbackEl.textContent) {
      feedbackTimer = setTimeout(() => {
        if (!disposed) {
          feedbackEl.hidden = true
          feedbackEl.textContent = ''
        }
      }, 3200)
    }
  }

  function callRpc(name, input, timeoutMs = 4500) {
    if (disposed || !request) return Promise.reject(new Error('unavailable'))
    return request(name, input, { signal: lifecycle.signal, timeoutMs })
  }

  function cacheThumb(key, value) {
    thumbCache.delete(key)
    if (thumbCache.size >= MAX_THUMB_CACHE) {
      const oldest = thumbCache.keys().next().value
      if (oldest !== undefined) thumbCache.delete(oldest)
    }
    thumbCache.set(key, value)
  }

  function pumpThumbs() {
    while (!disposed && thumbInFlight < ARTWORK_CONCURRENCY && thumbQueue.length > 0) {
      const key = thumbQueue.shift()
      if (!key || thumbCache.has(key)) continue
      thumbInFlight++
      void callRpc('nuclear.artwork', { key }, 5000)
        .then((res) => {
          const validUrl = res && isValidThumbDataUrl(res.dataUrl) ? res.dataUrl : null
          cacheThumb(key, validUrl)
          const waiters = thumbWaiters.get(key)
          thumbWaiters.delete(key)
          if (!disposed && validUrl && waiters) {
            for (const img of waiters) {
              if (img.isConnected) {
                img.src = validUrl
                img.hidden = false
              }
            }
          }
        })
        .catch(() => {
          thumbWaiters.delete(key)
        })
        .finally(() => {
          thumbInFlight--
          if (!disposed) pumpThumbs()
        })
    }
  }

  function createThumbElement(artworkKey, sizeClass = 'sw-nuc-thumb') {
    const wrap = document.createElement('span')
    wrap.className = sizeClass
    wrap.setAttribute('aria-hidden', 'true')

    const placeholder = document.createElement('span')
    placeholder.className = 'sw-nuc-thumb-disc'
    wrap.append(placeholder)

    if (artworkKey) {
      const img = document.createElement('img')
      img.className = 'sw-nuc-thumb-img'
      img.alt = ''
      img.decoding = 'async'
      if (thumbCache.has(artworkKey)) {
        const cached = thumbCache.get(artworkKey)
        if (cached) {
          img.src = cached
          wrap.append(img)
        }
      } else {
        img.hidden = true
        wrap.append(img)
        let list = thumbWaiters.get(artworkKey)
        if (!list) {
          list = []
          thumbWaiters.set(artworkKey, list)
          thumbQueue.push(artworkKey)
        }
        list.push(img)
        pumpThumbs()
      }
    }
    return wrap
  }

  function updateHeaderState() {
    if (!statusData || !statusData.available) {
      root.hidden = true
      return
    }
    root.hidden = false
    const online = Boolean(statusData.online)
    liveDot.dataset.online = online ? 'true' : 'false'
    offlineBanner.hidden = online

    const qCount = Number(statusData.queueCount) || 0
    const pCount = Number(statusData.playlistCount) || 0
    const fCount = (Number(statusData.favoriteTrackCount) || 0) + (Number(statusData.favoriteArtistCount) || 0)

    if (online && qCount > 0) {
      togglePill.textContent = `Queue · ${qCount}`
    } else if (pCount > 0) {
      togglePill.textContent = `Playlists · ${pCount}`
    } else if (online) {
      togglePill.textContent = 'Live'
    } else {
      togglePill.textContent = 'Library'
    }

    tabs.queue.count.textContent = qCount > 0 ? String(qCount) : ''
    tabs.queue.count.hidden = qCount === 0
    tabs.playlists.count.textContent = pCount > 0 ? String(pCount) : ''
    tabs.playlists.count.hidden = pCount === 0
    tabs.favorites.count.textContent = fCount > 0 ? String(fCount) : ''
    tabs.favorites.count.hidden = fCount === 0

    for (const id of /** @type {const} */ (['queue', 'playlists', 'favorites'])) {
      tabs[id].btn.setAttribute('aria-selected', id === activeTab ? 'true' : 'false')
      tabs[id].btn.classList.toggle('is-active', id === activeTab)
    }

    toggleBtn.setAttribute('aria-expanded', expanded ? 'true' : 'false')
    toggleChevron.textContent = expanded ? '▴' : '▾'
    drawer.hidden = !expanded
    root.dataset.expanded = expanded ? 'true' : 'false'
  }

  async function runInteractiveAction(label, fn) {
    if (disposed || actionBusy) return
    if (!statusData?.online) {
      showFeedback('Nuclear is offline — open Nuclear for playback control.', true)
      return
    }
    actionBusy = true
    showFeedback(label)
    renderActiveTab()
    try {
      await fn()
      if (disposed) return
      await refreshStatus(true)
      await loadActiveTab(true)
      onPlaybackAction?.()
    } catch {
      if (!disposed) showFeedback('Could not reach Nuclear playback API.', true)
    } finally {
      if (!disposed) {
        actionBusy = false
        renderActiveTab()
      }
    }
  }

  function renderQueueTab() {
    body.textContent = ''
    if (!queueData) {
      const loading = document.createElement('p')
      loading.className = 'sw-nuc-empty'
      loading.textContent = 'Loading Up Next…'
      body.append(loading)
      return
    }

    const online = Boolean(queueData.online && statusData?.online)

    if (online) {
      const toolbar = document.createElement('div')
      toolbar.className = 'sw-nuc-toolbar'

      const shuffleBtn = document.createElement('button')
      shuffleBtn.type = 'button'
      shuffleBtn.className = 'sw-nuc-chip'
      shuffleBtn.textContent = queueData.shuffle ? 'Shuffle: On' : 'Shuffle: Off'
      shuffleBtn.setAttribute('aria-pressed', queueData.shuffle ? 'true' : 'false')
      shuffleBtn.classList.toggle('is-active', Boolean(queueData.shuffle))
      shuffleBtn.disabled = actionBusy
      shuffleBtn.addEventListener('click', () => {
        void runInteractiveAction(queueData.shuffle ? 'Shuffle off' : 'Shuffle on', () =>
          callRpc('nuclear.control', { action: 'shuffle', value: !queueData.shuffle }))
      })

      const repeatBtn = document.createElement('button')
      repeatBtn.type = 'button'
      repeatBtn.className = 'sw-nuc-chip'
      repeatBtn.textContent = repeatLabel(queueData.repeat)
      repeatBtn.classList.toggle('is-active', queueData.repeat !== 'off')
      repeatBtn.disabled = actionBusy
      repeatBtn.addEventListener('click', () => {
        const next = nextRepeatMode(queueData.repeat)
        void runInteractiveAction(repeatLabel(next), () =>
          callRpc('nuclear.control', { action: 'repeat', value: next }))
      })

      const refreshBtn = document.createElement('button')
      refreshBtn.type = 'button'
      refreshBtn.className = 'sw-nuc-chip sw-nuc-chip-ghost'
      refreshBtn.textContent = 'Refresh'
      refreshBtn.disabled = actionBusy
      refreshBtn.addEventListener('click', () => {
        void loadActiveTab(true)
      })

      toolbar.append(shuffleBtn, repeatBtn, refreshBtn)
      body.append(toolbar)
    }

    const items = Array.isArray(queueData.items) ? queueData.items : []
    if (items.length === 0) {
      const empty = document.createElement('p')
      empty.className = 'sw-nuc-empty'
      empty.textContent = online
        ? 'Queue is empty. Play a playlist or favorite to start.'
        : 'No saved queue items found.'
      body.append(empty)
      return
    }

    const list = document.createElement('div')
    list.className = 'sw-nuc-list'
    list.setAttribute('role', 'list')

    let activeRowEl = null
    for (const item of items) {
      const row = document.createElement('button')
      row.type = 'button'
      row.className = 'sw-nuc-row'
      row.setAttribute('role', 'listitem')
      if (item.isCurrent) {
        row.classList.add('is-current')
        row.setAttribute('aria-current', 'true')
        activeRowEl = row
      }
      row.disabled = !online || actionBusy

      const thumb = createThumbElement(item.artworkKey)

      const info = document.createElement('span')
      info.className = 'sw-nuc-row-info'

      const title = document.createElement('span')
      title.className = 'sw-nuc-row-title'
      title.textContent = sanitizeText(item.title, 180) || 'Untitled track'

      const subParts = [sanitizeText(item.artist, 120), sanitizeText(item.album, 120)].filter(Boolean)
      const sub = document.createElement('span')
      sub.className = 'sw-nuc-row-sub'
      sub.textContent = subParts.join(' · ')

      info.append(title, sub)

      const dur = document.createElement('span')
      dur.className = 'sw-nuc-row-dur'
      dur.textContent = typeof item.durationMs === 'number' && item.durationMs > 0
        ? formatTimeMs(item.durationMs)
        : ''

      row.append(thumb, info, dur)
      row.title = online ? `Play ${title.textContent}` : title.textContent

      if (online) {
        row.addEventListener('click', () => {
          void runInteractiveAction(`Playing ${title.textContent}…`, () =>
            callRpc('nuclear.playQueueIndex', { index: item.index }))
        })
      }
      list.append(row)
    }

    body.append(list)
    if (activeRowEl && typeof activeRowEl.scrollIntoView === 'function') {
      activeRowEl.scrollIntoView({ block: 'nearest' })
    }
  }

  async function ensurePlaylistTracks(playlistId) {
    if (playlistTracksCache.has(playlistId) || loadingPlaylists.has(playlistId)) return
    loadingPlaylists.add(playlistId)
    renderPlaylistsTab()
    try {
      const data = await callRpc('nuclear.playlistTracks', { playlistId })
      if (!disposed) playlistTracksCache.set(playlistId, data)
    } catch {
      if (!disposed) showFeedback('Unable to read playlist tracks.', true)
    } finally {
      loadingPlaylists.delete(playlistId)
      if (!disposed && activeTab === 'playlists') renderPlaylistsTab()
    }
  }

  function renderPlaylistsTab() {
    body.textContent = ''
    if (!playlistsData) {
      const loading = document.createElement('p')
      loading.className = 'sw-nuc-empty'
      loading.textContent = 'Loading playlists…'
      body.append(loading)
      return
    }

    const online = Boolean(statusData?.online)
    const playlists = Array.isArray(playlistsData.playlists) ? playlistsData.playlists : []
    if (playlists.length === 0) {
      const empty = document.createElement('p')
      empty.className = 'sw-nuc-empty'
      empty.textContent = 'No Nuclear playlists found.'
      body.append(empty)
      return
    }

    const list = document.createElement('div')
    list.className = 'sw-nuc-list'

    for (const pl of playlists) {
      const card = document.createElement('div')
      card.className = 'sw-nuc-playlist-card'
      const isOpen = expandedPlaylistId === pl.id
      card.classList.toggle('is-open', isOpen)

      const head = document.createElement('div')
      head.className = 'sw-nuc-playlist-head'

      const expandBtn = document.createElement('button')
      expandBtn.type = 'button'
      expandBtn.className = 'sw-nuc-playlist-main'
      expandBtn.setAttribute('aria-expanded', isOpen ? 'true' : 'false')

      const thumb = createThumbElement(pl.artworkKey, 'sw-nuc-thumb sw-nuc-thumb-pl')
      const info = document.createElement('span')
      info.className = 'sw-nuc-row-info'

      const nameEl = document.createElement('span')
      nameEl.className = 'sw-nuc-row-title'
      nameEl.textContent = sanitizeText(pl.name, 160) || 'Untitled playlist'

      const metaParts = [`${pl.itemCount} ${pl.itemCount === 1 ? 'track' : 'tracks'}`]
      if (typeof pl.totalDurationMs === 'number' && pl.totalDurationMs > 0) {
        metaParts.push(formatTimeMs(pl.totalDurationMs))
      }
      if (pl.folderName) metaParts.push(sanitizeText(pl.folderName, 64))
      const subEl = document.createElement('span')
      subEl.className = 'sw-nuc-row-sub'
      subEl.textContent = metaParts.join(' · ')

      info.append(nameEl, subEl)
      expandBtn.append(thumb, info)
      expandBtn.addEventListener('click', () => {
        expandedPlaylistId = isOpen ? null : pl.id
        renderPlaylistsTab()
        if (expandedPlaylistId) void ensurePlaylistTracks(pl.id)
      })

      const playBtn = document.createElement('button')
      playBtn.type = 'button'
      playBtn.className = 'sw-nuc-play-btn'
      playBtn.textContent = 'Play'
      playBtn.title = online ? `Play ${nameEl.textContent}` : 'Nuclear is offline'
      playBtn.disabled = !online || actionBusy || pl.itemCount === 0
      playBtn.addEventListener('click', (event) => {
        event.stopPropagation()
        void runInteractiveAction(`Starting ${nameEl.textContent}…`, () =>
          callRpc('nuclear.playPlaylist', { playlistId: pl.id, startIndex: 0 }))
      })

      head.append(expandBtn, playBtn)
      card.append(head)

      if (isOpen) {
        const tracksWrap = document.createElement('div')
        tracksWrap.className = 'sw-nuc-pl-tracks'
        if (loadingPlaylists.has(pl.id)) {
          const msg = document.createElement('p')
          msg.className = 'sw-nuc-empty'
          msg.textContent = 'Loading tracks…'
          tracksWrap.append(msg)
        } else {
          const loaded = playlistTracksCache.get(pl.id)
          const tracks = Array.isArray(loaded?.tracks) ? loaded.tracks : []
          if (tracks.length === 0) {
            const msg = document.createElement('p')
            msg.className = 'sw-nuc-empty'
            msg.textContent = 'No tracks in playlist.'
            tracksWrap.append(msg)
          } else {
            for (const track of tracks) {
              const row = document.createElement('button')
              row.type = 'button'
              row.className = 'sw-nuc-row sw-nuc-row-compact'
              row.disabled = !online || actionBusy

              const tThumb = createThumbElement(track.artworkKey, 'sw-nuc-thumb sw-nuc-thumb-sm')
              const tInfo = document.createElement('span')
              tInfo.className = 'sw-nuc-row-info'

              const tTitle = document.createElement('span')
              tTitle.className = 'sw-nuc-row-title'
              tTitle.textContent = sanitizeText(track.title, 160) || 'Untitled track'

              const tSub = document.createElement('span')
              tSub.className = 'sw-nuc-row-sub'
              tSub.textContent = sanitizeText(track.artist, 120)

              tInfo.append(tTitle, tSub)

              const tDur = document.createElement('span')
              tDur.className = 'sw-nuc-row-dur'
              tDur.textContent = typeof track.durationMs === 'number' && track.durationMs > 0
                ? formatTimeMs(track.durationMs)
                : ''

              row.append(tThumb, tInfo, tDur)
              if (online) {
                row.addEventListener('click', () => {
                  void runInteractiveAction(`Playing ${tTitle.textContent}…`, () =>
                    callRpc('nuclear.playTrack', { source: 'playlist', playlistId: pl.id, itemId: track.itemId }))
                })
              }
              tracksWrap.append(row)
            }
          }
        }
        card.append(tracksWrap)
      }

      list.append(card)
    }

    body.append(list)
  }

  function renderFavoritesTab() {
    body.textContent = ''
    if (!favoritesData) {
      const loading = document.createElement('p')
      loading.className = 'sw-nuc-empty'
      loading.textContent = 'Loading favorites…'
      body.append(loading)
      return
    }

    const online = Boolean(statusData?.online)
    const favTracks = Array.isArray(favoritesData.tracks) ? favoritesData.tracks : []
    const favArtists = Array.isArray(favoritesData.artists) ? favoritesData.artists : []

    if (favTracks.length === 0 && favArtists.length === 0) {
      const empty = document.createElement('p')
      empty.className = 'sw-nuc-empty'
      empty.textContent = 'No Nuclear favorites found.'
      body.append(empty)
      return
    }

    if (favTracks.length > 0) {
      const heading = document.createElement('h2')
      heading.className = 'sw-nuc-subheading'
      heading.textContent = `Favorite Tracks (${favTracks.length})`
      body.append(heading)

      const list = document.createElement('div')
      list.className = 'sw-nuc-list'
      for (const track of favTracks) {
        const row = document.createElement('button')
        row.type = 'button'
        row.className = 'sw-nuc-row'
        row.disabled = !online || actionBusy

        const thumb = createThumbElement(track.artworkKey)
        const info = document.createElement('span')
        info.className = 'sw-nuc-row-info'

        const title = document.createElement('span')
        title.className = 'sw-nuc-row-title'
        title.textContent = sanitizeText(track.title, 180) || 'Untitled track'

        const sub = document.createElement('span')
        sub.className = 'sw-nuc-row-sub'
        sub.textContent = [sanitizeText(track.artist, 120), sanitizeText(track.album, 120)].filter(Boolean).join(' · ')

        info.append(title, sub)

        const dur = document.createElement('span')
        dur.className = 'sw-nuc-row-dur'
        dur.textContent = typeof track.durationMs === 'number' && track.durationMs > 0
          ? formatTimeMs(track.durationMs)
          : ''

        row.append(thumb, info, dur)
        if (online) {
          row.addEventListener('click', () => {
            void runInteractiveAction(`Playing ${title.textContent}…`, () =>
              callRpc('nuclear.playTrack', { source: 'favorite', playlistId: null, itemId: track.id }))
          })
        }
        list.append(row)
      }
      body.append(list)
    }

    if (favArtists.length > 0) {
      const heading = document.createElement('h2')
      heading.className = 'sw-nuc-subheading'
      heading.textContent = `Favorite Artists (${favArtists.length})`
      body.append(heading)

      const grid = document.createElement('div')
      grid.className = 'sw-nuc-artists'
      for (const artist of favArtists) {
        const chip = document.createElement('div')
        chip.className = 'sw-nuc-artist-chip'
        chip.title = artist.disambiguation ? `${artist.name} — ${artist.disambiguation}` : artist.name

        const thumb = createThumbElement(artist.artworkKey, 'sw-nuc-thumb sw-nuc-thumb-round')
        const name = document.createElement('span')
        name.className = 'sw-nuc-artist-name'
        name.textContent = sanitizeText(artist.name, 100)

        chip.append(thumb, name)
        grid.append(chip)
      }
      body.append(grid)
    }
  }

  function renderActiveTab() {
    if (!expanded) return
    if (activeTab === 'queue') renderQueueTab()
    else if (activeTab === 'playlists') renderPlaylistsTab()
    else renderFavoritesTab()
  }

  async function loadActiveTab(force = false) {
    if (disposed || !expanded || !request) return
    try {
      if (activeTab === 'queue') {
        if (force || !queueData) queueData = await callRpc('nuclear.queue', {})
      } else if (activeTab === 'playlists') {
        if (force || !playlistsData) playlistsData = await callRpc('nuclear.playlists', {})
      } else if (activeTab === 'favorites') {
        if (force || !favoritesData) favoritesData = await callRpc('nuclear.favorites', {})
      }
      if (!disposed) renderActiveTab()
    } catch {
      if (!disposed && expanded) {
        showFeedback('Unable to load Nuclear library data.', true)
      }
    }
  }

  async function refreshStatus(force = false) {
    if (disposed || !request) return
    const nowMs = Date.now()
    if (!force && nowMs - lastStatusAt < STATUS_THROTTLE_MS) return
    lastStatusAt = nowMs
    try {
      const next = await callRpc('nuclear.status', {})
      if (disposed || !next || typeof next !== 'object') return
      statusData = next
      if (!statusData.online && statusData.queueCount === 0 && statusData.playlistCount > 0 && activeTab === 'queue') {
        activeTab = 'playlists'
      }
      updateHeaderState()
      if (expanded) {
        if (activeTab === 'queue') {
          queueData = await callRpc('nuclear.queue', {}).catch(() => queueData)
        }
        renderActiveTab()
      }
    } catch {
      // Quietly hide Nuclear dock if the worker does not expose Nuclear RPCs
      if (!disposed && !statusData) {
        root.hidden = true
      }
    }
  }

  function syncPolling() {
    if (pollTimer !== null) {
      clearInterval(pollTimer)
      pollTimer = null
    }
    if (!disposed && expanded) {
      pollTimer = setInterval(() => {
        if (!disposed && expanded) void refreshStatus(true)
      }, POLL_INTERVAL_MS)
    }
  }

  toggleBtn.addEventListener('click', () => {
    expanded = !expanded
    updateHeaderState()
    syncPolling()
    if (expanded) {
      renderActiveTab()
      void loadActiveTab(true)
    }
  })

  for (const id of /** @type {const} */ (['queue', 'playlists', 'favorites'])) {
    tabs[id].btn.addEventListener('click', () => {
      if (activeTab === id) return
      activeTab = id
      updateHeaderState()
      renderActiveTab()
      void loadActiveTab(id === 'queue')
    })
  }

  function dispose() {
    if (disposed) return
    disposed = true
    lifecycle.abort()
    clearTimeout(feedbackTimer)
    if (pollTimer !== null) {
      clearInterval(pollTimer)
      pollTimer = null
    }
    thumbQueue.length = 0
    thumbWaiters.clear()
    thumbCache.clear()
    playlistTracksCache.clear()
    root.remove()
  }

  return {
    refresh: () => void refreshStatus(false),
    forceRefresh: () => void refreshStatus(true),
    dispose
  }
}
