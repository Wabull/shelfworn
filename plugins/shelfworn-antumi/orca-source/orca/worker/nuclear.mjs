// SPDX-License-Identifier: GPL-3.0-or-later
// Localhost-only Nuclear Music Player 1.59.0 client, read-only disk store,
// bounded artwork proxy cache, payload normalizers, and SMTC enrichment.

import { createHash } from 'node:crypto'
import { lookup as dnsLookup } from 'node:dns/promises'
import { access, readFile, realpath, stat } from 'node:fs/promises'
import { isIP } from 'node:net'
import { homedir } from 'node:os'
import { isAbsolute, join, relative, resolve, sep } from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'
import { artworkUrl } from './contract.mjs'

export const DEFAULT_NUCLEAR_PORT = 4120
export const DEFAULT_NUCLEAR_API_URL = `http://127.0.0.1:${DEFAULT_NUCLEAR_PORT}`
export const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/iu
export const ARTWORK_KEY_PATTERN = /^art_[a-f0-9]{16}$/u

const MAX_DISK_FILE_BYTES = 8 * 1024 * 1024
const MAX_ARTWORK_RAW_BYTES = 256 * 1024
const MAX_ARTWORK_DATA_URL_BYTES = 512 * 1024
const MAX_QUEUE_PANEL_ITEMS = 250
const MAX_PLAYLIST_PANEL_TRACKS = 500
const MAX_FAVORITE_ITEMS = 300
const CONTROL_CHARS = /\p{Cc}/gu

const ALLOWED_ARTWORK_EXACT_HOSTS = new Set([
  'i.scdn.co',
  'i.ytimg.com',
  'lh3.googleusercontent.com',
  'yt3.googleusercontent.com',
  'coverartarchive.org',
  'archive.org',
  'lastfm.freetls.fastly.net',
  'i.discogs.com'
])

const ALLOWED_ARTWORK_HOST_SUFFIXES = [
  '.mzstatic.com',
  '.spotifycdn.com',
  '.archive.org',
  '.dzcdn.net',
  '.bcbits.com',
  '.sndcdn.com'
]

const ALLOWED_ARTWORK_CONTENT_TYPES = new Set([
  'image/png',
  'image/jpeg',
  'image/jpg',
  'image/webp'
])

const PNG_MAGIC = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])
const JPEG_MAGIC = Buffer.from([0xff, 0xd8, 0xff])
const RIFF_MAGIC = Buffer.from('RIFF', 'ascii')
const WEBP_MAGIC = Buffer.from('WEBP', 'ascii')

export function failure(code, reason) {
  return Object.assign(new Error(reason ?? code), { code })
}

export function cleanText(value, maxLength = 384) {
  if (typeof value !== 'string') return ''
  const stripped = value.replace(CONTROL_CHARS, ' ').replace(/\s+/g, ' ').trim()
  return stripped.length > maxLength ? stripped.slice(0, maxLength) : stripped
}

/**
 * Resolve Nuclear's persistent app data directory. Never writes to this directory.
 * @param {NodeJS.ProcessEnv} [env]
 */
export function defaultNuclearDataDir(env = process.env) {
  if (process.platform === 'win32') {
    const base = env.APPDATA || join(env.USERPROFILE || homedir(), 'AppData', 'Roaming')
    return resolve(join(base, 'com.nuclearplayer'))
  }
  if (process.platform === 'darwin') {
    return resolve(join(env.HOME || homedir(), 'Library', 'Application Support', 'com.nuclearplayer'))
  }
  const xdg = env.XDG_CONFIG_HOME || join(env.HOME || homedir(), '.config')
  return resolve(join(xdg, 'com.nuclearplayer'))
}

/**
 * Strictly validate and normalize Nuclear's Jam HTTP API URL to http://127.0.0.1:<port>.
 * Rejects non-HTTP schemes and non-loopback hosts unless allowRewriteToLoopback is true
 * (used only when reading settings.json where Jam binds 0.0.0.0:<port> or LAN IP:<port>).
 * @param {unknown} raw
 * @param {{ allowRewriteToLoopback?: boolean }} [options]
 */
export function parseLocalApiUrl(raw, { allowRewriteToLoopback = false } = {}) {
  if (typeof raw !== 'string' || !raw.trim()) {
    throw failure('invalid_params', 'invalid_api_url')
  }
  let parsed
  try {
    parsed = new URL(raw.trim())
  } catch {
    throw failure('invalid_params', 'invalid_api_url')
  }
  if (parsed.protocol !== 'http:') {
    throw failure('invalid_params', 'api_url_must_be_http')
  }
  if (parsed.username || parsed.password) {
    throw failure('invalid_params', 'api_url_credentials_forbidden')
  }
  const host = parsed.hostname.toLowerCase()
  const isLoopback = host === '127.0.0.1' || host === 'localhost'
  if (!isLoopback && !allowRewriteToLoopback) {
    throw failure('invalid_params', 'non_loopback_api_url')
  }
  const port = parsed.port ? Number(parsed.port) : 80
  if (!Number.isSafeInteger(port) || port < 1 || port > 65535) {
    throw failure('invalid_params', 'invalid_api_port')
  }
  return `http://127.0.0.1:${port}`
}

/**
 * Resolve Nuclear integration configuration from environment variables or defaults.
 * @param {NodeJS.ProcessEnv} [env]
 */
export function nuclearConfigFromEnv(env = process.env) {
  const dataDir = typeof env.SHELFWORN_NUCLEAR_DATA_DIR === 'string' && env.SHELFWORN_NUCLEAR_DATA_DIR.trim()
    ? resolve(env.SHELFWORN_NUCLEAR_DATA_DIR.trim())
    : defaultNuclearDataDir(env)
  const rawApiUrl = typeof env.SHELFWORN_NUCLEAR_API_URL === 'string' && env.SHELFWORN_NUCLEAR_API_URL.trim()
    ? env.SHELFWORN_NUCLEAR_API_URL.trim()
    : null
  const apiUrl = rawApiUrl ? parseLocalApiUrl(rawApiUrl) : null
  return { dataDir, apiUrl }
}

/**
 * Explicit allowlist of Nuclear's public artwork CDN hosts.
 * @param {string} host
 */
export function isAllowedArtworkHost(host) {
  if (typeof host !== 'string' || !host) return false
  const lower = host.toLowerCase().replace(/\.+$/u, '')
  if (ALLOWED_ARTWORK_EXACT_HOSTS.has(lower)) return true
  return ALLOWED_ARTWORK_HOST_SUFFIXES.some((suffix) => lower.length > suffix.length && lower.endsWith(suffix))
}

/**
 * Check whether an IP address (IPv4 or IPv6) falls inside loopback, private,
 * link-local, CGNAT, multicast, ULA, or reserved ranges.
 * @param {string} host
 */
export function isPrivateOrReservedIp(host) {
  const stripped = host.startsWith('[') && host.endsWith(']') ? host.slice(1, -1) : host
  const ipKind = isIP(stripped)
  if (ipKind === 4) {
    const parts = stripped.split('.').map(Number)
    if (parts[0] === 0 || parts[0] === 10 || parts[0] === 127) return true
    if (parts[0] === 100 && parts[1] >= 64 && parts[1] <= 127) return true // CGNAT 100.64.0.0/10
    if (parts[0] === 169 && parts[1] === 254) return true // link-local
    if (parts[0] === 172 && parts[1] >= 16 && parts[1] <= 31) return true // RFC 1918
    if (parts[0] === 192 && parts[1] === 0 && (parts[2] === 0 || parts[2] === 2)) return true
    if (parts[0] === 192 && parts[1] === 168) return true // RFC 1918
    if (parts[0] === 198 && (parts[1] === 18 || parts[1] === 19)) return true
    if (parts[0] === 198 && parts[1] === 51 && parts[2] === 100) return true
    if (parts[0] === 203 && parts[1] === 0 && parts[2] === 113) return true
    if (parts[0] >= 224) return true // multicast 224.0.0.0/4 & reserved 240.0.0.0/4
    return false
  }
  if (ipKind === 6) {
    const lower = stripped.toLowerCase()
    if (lower === '::' || lower === '::1' || lower.startsWith('0:0:0:0:0:0:0:0') || lower.startsWith('0:0:0:0:0:0:0:1')) {
      return true
    }
    if (lower.startsWith('::ffff:')) {
      const mapped = lower.slice('::ffff:'.length)
      return isIP(mapped) === 4 ? isPrivateOrReservedIp(mapped) : true
    }
    const firstHextet = lower.split(':')[0]
    if (firstHextet) {
      const val = Number.parseInt(firstHextet, 16)
      if (!Number.isNaN(val)) {
        if ((val & 0xfe00) === 0xfc00) return true // fc00::/7 ULA
        if ((val & 0xffc0) === 0xfe80) return true // fe80::/10 link-local (fe80..febf)
        if ((val & 0xff00) === 0xff00) return true // ff00::/8 multicast
      }
    }
    return false
  }
  return false
}

/**
 * Validate an external artwork URL before registering or fetching it.
 * Only permits HTTPS URLs on Nuclear's allowlisted artwork CDNs and blocks
 * credentials, signed stream URLs, and private/loopback/reserved hosts.
 * @param {unknown} raw
 * @returns {string | null}
 */
export function sanitizePublicArtworkUrl(raw) {
  if (typeof raw !== 'string') return null
  const trimmed = raw.trim()
  if (!trimmed || trimmed.length > 2048) return null
  let parsed
  try {
    parsed = new URL(trimmed)
  } catch {
    return null
  }
  if (parsed.protocol !== 'https:' || parsed.username || parsed.password) return null
  const host = parsed.hostname.toLowerCase()
  if (!host || host === 'localhost' || host.endsWith('.local') || host.endsWith('.internal')) return null
  if (host === 'googlevideo.com' || host.endsWith('.googlevideo.com')) return null
  if (isIP(host) !== 0 || isPrivateOrReservedIp(host)) return null
  if (!isAllowedArtworkHost(host)) return null
  return parsed.href
}

function pickArtworkItemsUrl(artwork) {
  const items = artwork?.items
  if (!Array.isArray(items) || items.length === 0) return null
  for (const purpose of ['cover', 'thumbnail']) {
    for (const item of items) {
      if (item && typeof item === 'object' && item.purpose === purpose) {
        const safe = sanitizePublicArtworkUrl(item.url)
        if (safe) return safe
      }
    }
  }
  for (const item of items) {
    if (item && typeof item === 'object') {
      const safe = sanitizePublicArtworkUrl(item.url)
      if (safe) return safe
    }
  }
  return null
}

/**
 * Resolve best artwork URL from a Nuclear track or playlist entry before stripping streamCandidates.
 * @param {any} entity
 * @returns {string | null}
 */
export function extractArtworkUrl(entity) {
  if (!entity || typeof entity !== 'object') return null
  const direct = pickArtworkItemsUrl(entity.artwork)
  if (direct) return direct
  const albumArt = pickArtworkItemsUrl(entity.album?.artwork)
  if (albumArt) return albumArt
  if (Array.isArray(entity.thumbnails)) {
    for (const thumb of entity.thumbnails) {
      const safe = sanitizePublicArtworkUrl(thumb)
      if (safe) return safe
    }
  }
  if (Array.isArray(entity.streamCandidates)) {
    for (const cand of entity.streamCandidates) {
      const safe = sanitizePublicArtworkUrl(cand?.thumbnail)
      if (safe) return safe
    }
  }
  return null
}

/**
 * Strip streamCandidates (and any transient stream URLs) from a Nuclear Track object
 * while retaining the metadata fields Nuclear needs for POST /api/queue/add.
 * @param {any} track
 */
export function stripStreamCandidates(track) {
  if (!track || typeof track !== 'object' || Array.isArray(track)) return null
  const out = {}
  for (const [key, value] of Object.entries(track)) {
    if (key === 'streamCandidates' || key === 'stream') continue
    out[key] = value
  }
  return out
}

export function formatArtists(artists) {
  if (!Array.isArray(artists)) return ''
  const names = []
  for (const artist of artists) {
    const name = typeof artist === 'string' ? cleanText(artist, 128) : cleanText(artist?.name, 128)
    if (name && !names.includes(name)) names.push(name)
  }
  return cleanText(names.join(', '), 384)
}

function normalizeDurationMs(raw) {
  if (typeof raw !== 'number' || !Number.isFinite(raw) || raw <= 0) return null
  return Math.min(7 * 24 * 60 * 60 * 1000, Math.round(raw))
}

function combineSignals(timeoutMs, externalSignal) {
  const timeoutSignal = AbortSignal.timeout(timeoutMs)
  return externalSignal ? AbortSignal.any([timeoutSignal, externalSignal]) : timeoutSignal
}

/**
 * Localhost-only HTTP client for Nuclear's built-in Jam REST API (http://127.0.0.1:4120).
 * Verifies Content-Type: application/json on every response to reject Jam SPA HTML fallbacks.
 * @param {{ apiUrl?: string, timeoutMs?: number, fetchImpl?: typeof fetch }} [options]
 */
export function createNuclearClient({
  apiUrl = DEFAULT_NUCLEAR_API_URL,
  timeoutMs = 2500,
  fetchImpl = globalThis.fetch
} = {}) {
  const baseUrl = parseLocalApiUrl(apiUrl)

  async function requestJson(method, path, body, { signal, requestTimeoutMs = timeoutMs } = {}) {
    if (typeof fetchImpl !== 'function') throw failure('unavailable', 'fetch_unavailable')
    if (!path.startsWith('/api/')) throw failure('invalid_params', 'invalid_api_path')
    const url = `${baseUrl}${path}`
    const headers = { Accept: 'application/json' }
    const init = {
      method,
      headers,
      redirect: 'error',
      signal: combineSignals(requestTimeoutMs, signal)
    }
    if (body !== undefined) {
      headers['Content-Type'] = 'application/json'
      init.body = JSON.stringify(body)
    }
    let response
    try {
      response = await fetchImpl(url, init)
    } catch (error) {
      if (signal?.aborted) throw failure('cancelled')
      throw failure('unavailable', error instanceof Error ? error.message : 'nuclear_unreachable')
    }
    if (!response.ok) {
      throw failure('unavailable', `http_${response.status}`)
    }
    const contentType = (response.headers?.get?.('content-type') ?? '').toLowerCase()
    if (!contentType.includes('application/json')) {
      throw failure('unavailable', 'non_json_response')
    }
    try {
      return await response.json()
    } catch {
      throw failure('unavailable', 'invalid_json_response')
    }
  }

  return {
    apiUrl: baseUrl,
    async health(signal, { requestTimeoutMs = Math.min(timeoutMs, 1000) } = {}) {
      try {
        const data = await requestJson('GET', '/api/health', undefined, { signal, requestTimeoutMs })
        return { ok: Boolean(data && typeof data === 'object' && data.status === 'ok') }
      } catch {
        return { ok: false }
      }
    },
    getPlayback: (signal, opts) => requestJson('GET', '/api/playback', undefined, { signal, ...opts }),
    getQueue: (signal, opts) => requestJson('GET', '/api/queue', undefined, { signal, ...opts }),
    getPlaylistsIndex: (signal, opts) => requestJson('GET', '/api/playlists', undefined, { signal, ...opts }),
    getSettings: (signal, opts) => requestJson('GET', '/api/settings', undefined, { signal, ...opts }),
    play: (signal) => requestJson('POST', '/api/playback/play', undefined, { signal }),
    pause: (signal) => requestJson('POST', '/api/playback/pause', undefined, { signal }),
    toggle: (signal) => requestJson('POST', '/api/playback/toggle', undefined, { signal }),
    next: (signal) => requestJson('POST', '/api/playback/next', undefined, { signal }),
    previous: (signal) => requestJson('POST', '/api/playback/previous', undefined, { signal }),
    seek: (seconds, signal) => requestJson('POST', '/api/playback/seek', { seconds }, { signal }),
    setVolume: (volume, signal) => requestJson('POST', '/api/playback/volume', { volume }, { signal }),
    setShuffle: (enabled, signal) => requestJson('POST', '/api/playback/shuffle', { enabled }, { signal }),
    setRepeat: (mode, signal) => requestJson('POST', '/api/playback/repeat', { mode }, { signal }),
    queueGoTo: (index, signal) => requestJson('POST', '/api/queue/go-to', { index }, { signal }),
    queueAdd: (tracks, signal) => requestJson('POST', '/api/queue/add', { tracks }, { signal }),
    queueRemove: (ids, signal) => requestJson('POST', '/api/queue/remove', { ids }, { signal }),
    queueClear: (signal) => requestJson('POST', '/api/queue/clear', undefined, { signal })
  }
}

async function readBoundedJsonFile(filePath, retries = 1) {
  for (let attempt = 0; attempt <= retries; attempt++) {
    try {
      const info = await stat(filePath)
      if (!info.isFile() || info.size > MAX_DISK_FILE_BYTES) return null
      const text = await readFile(filePath, 'utf8')
      return JSON.parse(text)
    } catch (error) {
      const code = error?.code
      if (code === 'ENOENT' || code === 'ENOTDIR') return null
      if (attempt < retries && (code === 'EBUSY' || code === 'EAGAIN' || error instanceof SyntaxError)) {
        await delay(120)
        continue
      }
      return null
    }
  }
  return null
}

function isConfinedChild(parentReal, targetReal) {
  const rel = relative(parentReal, targetReal)
  return Boolean(rel) && !rel.startsWith('..') && !isAbsolute(rel) && !rel.includes(sep) && !rel.includes('/') && !rel.includes('\\')
}

/**
 * Strictly read-only disk store for %APPDATA%\com.nuclearplayer.
 * Enforces UUID filename validation and realpath confinement for playlists/<uuid>.json.
 * @param {{ dataDir: string }} options
 */
export function createNuclearDiskStore({ dataDir }) {
  const rootDir = resolve(dataDir)
  const playlistsDir = join(rootDir, 'playlists')

  async function readConfinedRootFile(fileName) {
    let rootReal
    try {
      rootReal = await realpath(rootDir)
    } catch {
      return null
    }
    const candidate = join(rootReal, fileName)
    let targetReal
    try {
      targetReal = await realpath(candidate)
    } catch {
      return null
    }
    if (!isConfinedChild(rootReal, targetReal)) return null
    return readBoundedJsonFile(targetReal)
  }

  return {
    dataDir: rootDir,

    async hasData() {
      for (const relPath of ['queue.json', join('playlists', 'index.json'), 'favorites.json']) {
        try {
          await access(join(rootDir, relPath))
          return true
        } catch {
          // continue
        }
      }
      return false
    },

    async readSettings() {
      const raw = await readConfinedRootFile('settings.json')
      if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null
      const jamEnabled = raw['core.integrations.jam.enabled'] === true
      let jamApiUrl = DEFAULT_NUCLEAR_API_URL
      if (typeof raw['core.integrations.jam.apiUrl'] === 'string' && raw['core.integrations.jam.apiUrl'].trim()) {
        try {
          jamApiUrl = parseLocalApiUrl(raw['core.integrations.jam.apiUrl'], { allowRewriteToLoopback: true })
        } catch {
          jamApiUrl = DEFAULT_NUCLEAR_API_URL
        }
      }
      return { jamEnabled, jamApiUrl }
    },

    async readQueue() {
      const raw = await readConfinedRootFile('queue.json')
      return raw && typeof raw === 'object' && !Array.isArray(raw) ? raw : null
    },

    async readPlaylistsIndex() {
      let rootReal
      let playlistsReal
      try {
        rootReal = await realpath(rootDir)
        playlistsReal = await realpath(playlistsDir)
      } catch {
        return null
      }
      if (!isConfinedChild(rootReal, playlistsReal)) return null
      let targetReal
      try {
        targetReal = await realpath(join(playlistsReal, 'index.json'))
      } catch {
        return null
      }
      if (!isConfinedChild(playlistsReal, targetReal)) return null
      const raw = await readBoundedJsonFile(targetReal)
      if (!raw || typeof raw !== 'object') return null
      return Array.isArray(raw.entries) ? raw.entries : (Array.isArray(raw) ? raw : null)
    },

    async readPlaylist(playlistId) {
      if (typeof playlistId !== 'string' || !UUID_PATTERN.test(playlistId)) {
        throw failure('invalid_params', 'invalid_playlist_id')
      }
      const normalizedId = playlistId.toLowerCase()
      let rootReal
      let playlistsReal
      try {
        rootReal = await realpath(rootDir)
        playlistsReal = await realpath(playlistsDir)
      } catch {
        throw failure('unavailable', 'playlists_dir_missing')
      }
      if (!isConfinedChild(rootReal, playlistsReal)) {
        throw failure('invalid_params', 'playlists_dir_escape')
      }
      const candidate = join(playlistsReal, `${normalizedId}.json`)
      let targetReal
      try {
        targetReal = await realpath(candidate)
      } catch (error) {
        if (error?.code === 'ENOENT') throw failure('unavailable', 'playlist_not_found')
        throw failure('invalid_params', 'playlist_path_invalid')
      }
      if (!isConfinedChild(playlistsReal, targetReal)) {
        throw failure('invalid_params', 'playlist_path_escape')
      }
      const raw = await readBoundedJsonFile(targetReal)
      if (!raw || typeof raw !== 'object') {
        throw failure('unavailable', 'playlist_unreadable')
      }
      const playlist = raw.playlist && typeof raw.playlist === 'object' ? raw.playlist : raw
      return playlist
    },

    async readFavorites() {
      const raw = await readConfinedRootFile('favorites.json')
      return raw && typeof raw === 'object' && !Array.isArray(raw) ? raw : null
    }
  }
}

function detectImageMime(bytes) {
  if (bytes.length >= 8 && bytes.subarray(0, 8).equals(PNG_MAGIC)) return 'image/png'
  if (bytes.length >= 3 && bytes.subarray(0, 3).equals(JPEG_MAGIC)) return 'image/jpeg'
  if (bytes.length >= 12 && bytes.subarray(0, 4).equals(RIFF_MAGIC) && bytes.subarray(8, 12).equals(WEBP_MAGIC)) {
    return 'image/webp'
  }
  return null
}

async function readBoundedResponseBytes(response, maxBytes) {
  const declared = Number(response.headers?.get?.('content-length') ?? '0')
  if (Number.isFinite(declared) && declared > maxBytes) return null
  if (!response.body || typeof response.body.getReader !== 'function') {
    const ab = await response.arrayBuffer()
    if (ab.byteLength === 0 || ab.byteLength > maxBytes) return null
    return Buffer.from(ab)
  }
  const reader = response.body.getReader()
  const chunks = []
  let total = 0
  try {
    while (true) {
      const { done, value } = await reader.read()
      if (done) break
      if (!value) continue
      total += value.byteLength
      if (total > maxBytes) {
        await reader.cancel().catch(() => {})
        return null
      }
      chunks.push(Buffer.from(value))
    }
  } finally {
    reader.releaseLock?.()
  }
  return total > 0 ? Buffer.concat(chunks, total) : null
}

/**
 * Bounded artwork URL registry + LRU cache.
 * The panel receives only opaque keys (`art_<16hex>`), never fetching external URLs directly.
 * Enforces allowlisted HTTPS CDNs, DNS private/reserved IP blocking, redirect rejection with
 * immediate body cancellation, Content-Type validation before reading, and 256 KiB byte cap.
 */
export function createArtworkCache({
  maxKeys = 512,
  maxEntries = 64,
  maxRawBytes = MAX_ARTWORK_RAW_BYTES,
  timeoutMs = 4000,
  fetchImpl = globalThis.fetch,
  lookupImpl = dnsLookup
} = {}) {
  /** @type {Map<string, string>} */
  const urlByKey = new Map()
  /** @type {Map<string, { dataUrl: string | null, strictDataUrl: string | null }>} */
  const cache = new Map()

  function register(rawUrl) {
    const safeUrl = sanitizePublicArtworkUrl(rawUrl)
    if (!safeUrl) return null
    const key = `art_${createHash('sha256').update(safeUrl).digest('hex').slice(0, 16)}`
    if (urlByKey.has(key)) {
      urlByKey.delete(key)
    } else if (urlByKey.size >= maxKeys) {
      const oldest = urlByKey.keys().next().value
      if (oldest) urlByKey.delete(oldest)
    }
    urlByKey.set(key, safeUrl)
    return key
  }

  function touchCache(key, entry) {
    cache.delete(key)
    if (cache.size >= maxEntries) {
      const oldest = cache.keys().next().value
      if (oldest) cache.delete(oldest)
    }
    cache.set(key, entry)
  }

  async function verifyResolvedHostIsPublic(hostname) {
    if (typeof lookupImpl !== 'function') return false
    try {
      const records = await lookupImpl(hostname, { all: true })
      if (!Array.isArray(records) || records.length === 0) return false
      for (const rec of records) {
        if (!rec || typeof rec.address !== 'string' || isPrivateOrReservedIp(rec.address)) {
          return false
        }
      }
      return true
    } catch {
      return false
    }
  }

  async function fetchRegistered(key, { strictPngJpeg = false, signal } = {}) {
    if (typeof key !== 'string' || !ARTWORK_KEY_PATTERN.test(key)) return null
    const cached = cache.get(key)
    if (cached) {
      touchCache(key, cached)
      return strictPngJpeg ? cached.strictDataUrl : cached.dataUrl
    }
    const targetUrl = urlByKey.get(key)
    if (!targetUrl || typeof fetchImpl !== 'function') return null

    const safeUrl = sanitizePublicArtworkUrl(targetUrl)
    if (!safeUrl) return null
    const parsed = new URL(safeUrl)
    if (!(await verifyResolvedHostIsPublic(parsed.hostname))) {
      touchCache(key, { dataUrl: null, strictDataUrl: null })
      return null
    }

    try {
      const response = await fetchImpl(safeUrl, {
        method: 'GET',
        redirect: 'manual',
        signal: combineSignals(timeoutMs, signal),
        headers: { Accept: 'image/jpeg,image/png,image/webp;q=0.8,*/*;q=0.1' }
      })

      // Reject all 3xx redirects and immediately cancel/drain body to avoid leaking sockets.
      if (response.status >= 300 && response.status < 400) {
        await response.body?.cancel?.().catch(() => {})
        touchCache(key, { dataUrl: null, strictDataUrl: null })
        return null
      }
      if (!response.ok) {
        await response.body?.cancel?.().catch(() => {})
        touchCache(key, { dataUrl: null, strictDataUrl: null })
        return null
      }

      // Strictly require a raster image Content-Type before reading any response bytes.
      const rawContentType = (response.headers?.get?.('content-type') ?? '').split(';')[0].trim().toLowerCase()
      if (!ALLOWED_ARTWORK_CONTENT_TYPES.has(rawContentType)) {
        await response.body?.cancel?.().catch(() => {})
        touchCache(key, { dataUrl: null, strictDataUrl: null })
        return null
      }

      const bytes = await readBoundedResponseBytes(response, maxRawBytes)
      if (!bytes) {
        touchCache(key, { dataUrl: null, strictDataUrl: null })
        return null
      }
      const mime = detectImageMime(bytes)
      if (!mime) {
        touchCache(key, { dataUrl: null, strictDataUrl: null })
        return null
      }
      const b64 = bytes.toString('base64')
      const dataUrl = `data:${mime};base64,${b64}`
      if (Buffer.byteLength(dataUrl, 'utf8') >= MAX_ARTWORK_DATA_URL_BYTES) {
        touchCache(key, { dataUrl: null, strictDataUrl: null })
        return null
      }
      const strictDataUrl = (mime === 'image/png' || mime === 'image/jpeg')
        ? artworkUrl({ mime, bytes: b64 })
        : null
      const entry = { dataUrl, strictDataUrl }
      touchCache(key, entry)
      return strictPngJpeg ? entry.strictDataUrl : entry.dataUrl
    } catch {
      // Transient fetch failure: do not cache permanently so a retry can succeed.
      return null
    }
  }

  return {
    register,
    fetch: fetchRegistered,
    hasKey: (key) => urlByKey.has(key),
    clear: () => {
      urlByKey.clear()
      cache.clear()
    }
  }
}

/**
 * Normalize a Nuclear queue payload from either GET /api/queue or disk queue.json.
 * Orders rows in effective playOrder, strips streamCandidates, and bounds list length.
 */
export function normalizeQueue(rawQueue, { registerArt = () => null, maxItems = MAX_QUEUE_PANEL_ITEMS } = {}) {
  if (!rawQueue || typeof rawQueue !== 'object') {
    return {
      currentIndex: -1,
      currentOrderIndex: -1,
      totalCount: 0,
      truncated: false,
      items: [],
      currentTrack: null
    }
  }

  const rawItems = Array.isArray(rawQueue.items)
    ? rawQueue.items
    : (Array.isArray(rawQueue['queue.items']) ? rawQueue['queue.items'] : [])
  const rawCurrentIndex = typeof rawQueue.currentIndex === 'number'
    ? rawQueue.currentIndex
    : (typeof rawQueue['queue.currentIndex'] === 'number' ? rawQueue['queue.currentIndex'] : -1)
  const rawPlayOrder = rawQueue.playOrder ?? rawQueue['queue.playOrder']

  const byId = new Map()
  const rawEntries = []
  for (let i = 0; i < rawItems.length; i++) {
    const item = rawItems[i]
    if (!item || typeof item !== 'object') continue
    const id = typeof item.id === 'string' && item.id ? item.id.slice(0, 128) : `q_${i}`
    const entry = { item, id, rawIndex: i }
    rawEntries.push(entry)
    if (!byId.has(id)) byId.set(id, entry)
  }

  const orderIds = Array.isArray(rawPlayOrder?.itemIds)
    ? rawPlayOrder.itemIds
    : (Array.isArray(rawPlayOrder) ? rawPlayOrder : [])

  const ordered = []
  const seen = new Set()
  for (const id of orderIds) {
    if (typeof id !== 'string' || seen.has(id)) continue
    const match = byId.get(id)
    if (match) {
      ordered.push(match)
      seen.add(id)
    }
  }
  for (const entry of rawEntries) {
    if (!seen.has(entry.id)) {
      ordered.push(entry)
      seen.add(entry.id)
    }
  }

  const activeRawEntry = rawCurrentIndex >= 0 && rawCurrentIndex < rawItems.length
    ? rawEntries.find((e) => e.rawIndex === rawCurrentIndex) ?? null
    : null

  let currentOrderIndex = -1
  if (activeRawEntry) {
    currentOrderIndex = ordered.findIndex((e) => e.rawIndex === activeRawEntry.rawIndex)
  } else if (typeof rawPlayOrder?.currentIndex === 'number' &&
      rawPlayOrder.currentIndex >= 0 && rawPlayOrder.currentIndex < ordered.length) {
    currentOrderIndex = rawPlayOrder.currentIndex
  }

  const totalCount = ordered.length
  let sliceStart = 0
  let sliceEnd = totalCount
  if (totalCount > maxItems) {
    const anchor = currentOrderIndex >= 0 ? currentOrderIndex : 0
    const before = Math.min(25, anchor)
    sliceStart = Math.max(0, Math.min(anchor - before, totalCount - maxItems))
    sliceEnd = sliceStart + maxItems
  }

  const makePanelTrack = (entry, orderIndex) => {
    const track = entry.item.track && typeof entry.item.track === 'object' ? entry.item.track : {}
    const artworkKey = registerArt(extractArtworkUrl(track))
    return {
      id: entry.id,
      index: entry.rawIndex,
      orderIndex,
      isCurrent: orderIndex === currentOrderIndex,
      title: cleanText(track.title, 384) || 'Untitled track',
      artist: formatArtists(track.artists),
      album: cleanText(track.album?.title, 384),
      durationMs: normalizeDurationMs(track.durationMs),
      artworkKey
    }
  }

  const items = []
  for (let i = sliceStart; i < sliceEnd; i++) {
    items.push(makePanelTrack(ordered[i], i))
  }

  const currentTrack = currentOrderIndex >= 0 && currentOrderIndex < ordered.length
    ? makePanelTrack(ordered[currentOrderIndex], currentOrderIndex)
    : null

  return {
    currentIndex: currentTrack ? currentTrack.index : -1,
    currentOrderIndex,
    totalCount,
    truncated: totalCount > items.length,
    items,
    currentTrack
  }
}

/**
 * Normalize Nuclear playlists index entries (flattening folder entries while preserving folderName).
 */
export function normalizePlaylistsIndex(entries, { registerArt = () => null } = {}) {
  if (!Array.isArray(entries)) return []
  const out = []
  const seen = new Set()

  function visit(list, folderName) {
    for (const entry of list) {
      if (!entry || typeof entry !== 'object') continue
      if (entry.kind === 'folder' && Array.isArray(entry.playlists)) {
        visit(entry.playlists, cleanText(entry.name, 128) || folderName)
        continue
      }
      if (typeof entry.id !== 'string' || !UUID_PATTERN.test(entry.id)) continue
      const id = entry.id.toLowerCase()
      if (seen.has(id)) continue
      seen.add(id)
      const artworkKey = registerArt(extractArtworkUrl(entry))
      out.push({
        id,
        name: cleanText(entry.name, 200) || 'Untitled playlist',
        folderName: folderName || null,
        itemCount: Number.isSafeInteger(entry.itemCount) && entry.itemCount >= 0 ? entry.itemCount : 0,
        totalDurationMs: normalizeDurationMs(entry.totalDurationMs),
        artworkKey
      })
    }
  }

  visit(entries, null)
  return out
}

/**
 * Normalize a loaded playlist file into panel-safe tracks + sanitized worker-only rawTracks.
 */
export function normalizePlaylistTracks(rawPlaylist, playlistId, { registerArt = () => null, maxTracks = MAX_PLAYLIST_PANEL_TRACKS } = {}) {
  const rawItems = Array.isArray(rawPlaylist?.items) ? rawPlaylist.items : []
  const tracks = []
  const rawTracks = []
  const rawTracksById = new Map()

  for (let i = 0; i < rawItems.length; i++) {
    const item = rawItems[i]
    const rawTrack = item?.track && typeof item.track === 'object' ? item.track : null
    if (!rawTrack) continue
    const itemId = typeof item.id === 'string' && item.id ? item.id.slice(0, 128) : `pl_${i}`
    const cleaned = stripStreamCandidates(rawTrack)
    if (cleaned) {
      rawTracks.push(cleaned)
      rawTracksById.set(itemId, cleaned)
    }
    if (tracks.length < maxTracks) {
      const artworkKey = registerArt(extractArtworkUrl(rawTrack))
      tracks.push({
        itemId,
        index: rawTracks.length - 1,
        title: cleanText(rawTrack.title, 384) || 'Untitled track',
        artist: formatArtists(rawTrack.artists),
        album: cleanText(rawTrack.album?.title, 384),
        durationMs: normalizeDurationMs(rawTrack.durationMs),
        artworkKey
      })
    }
  }

  return {
    playlistId: playlistId.toLowerCase(),
    name: cleanText(rawPlaylist?.name, 200) || 'Untitled playlist',
    description: cleanText(rawPlaylist?.description, 384),
    totalCount: rawTracks.length,
    truncated: rawTracks.length > tracks.length,
    tracks,
    rawTracks,
    rawTracksById
  }
}

/**
 * Normalize Nuclear favorites.json into panel-safe artists & tracks + worker-only raw track map.
 */
export function normalizeFavorites(rawFavorites, { registerArt = () => null, maxItems = MAX_FAVORITE_ITEMS } = {}) {
  const rawArtists = Array.isArray(rawFavorites?.['favorites.artists']) ? rawFavorites['favorites.artists'] : []
  const rawTracks = Array.isArray(rawFavorites?.['favorites.tracks']) ? rawFavorites['favorites.tracks'] : []

  const artists = []
  for (let i = 0; i < rawArtists.length && artists.length < maxItems; i++) {
    const ref = rawArtists[i]?.ref
    if (!ref || typeof ref !== 'object') continue
    const name = cleanText(ref.name, 200)
    if (!name) continue
    const id = cleanText(ref.source?.id, 128) || `fav_artist_${i}`
    artists.push({
      id,
      name,
      disambiguation: cleanText(ref.disambiguation, 200),
      artworkKey: registerArt(extractArtworkUrl(ref))
    })
  }

  const tracks = []
  const rawTracksById = new Map()
  for (let i = 0; i < rawTracks.length; i++) {
    const ref = rawTracks[i]?.ref
    if (!ref || typeof ref !== 'object') continue
    const id = cleanText(ref.source?.id, 128) || `fav_track_${i}`
    const cleaned = stripStreamCandidates(ref)
    if (cleaned) rawTracksById.set(id, cleaned)
    if (tracks.length < maxItems) {
      tracks.push({
        id,
        title: cleanText(ref.title, 384) || 'Untitled track',
        artist: formatArtists(ref.artists),
        album: cleanText(ref.album?.title, 384),
        durationMs: normalizeDurationMs(ref.durationMs),
        artworkKey: registerArt(extractArtworkUrl(ref))
      })
    }
  }

  return { artists, tracks, rawTracksById }
}

const WEBVIEW_LABEL_RE = /msedgewebview2/iu
const NUCLEAR_LABEL_RE = /(?:com\.nuclearplayer|\bnuclear\b)/iu

function normMatchText(value) {
  return cleanText(value, 384).toLowerCase()
}

export function tracksMatch(smtcState, nuclearTrack) {
  if (!nuclearTrack || !smtcState?.title) return false
  const smtcTitle = normMatchText(smtcState.title)
  const nucTitle = normMatchText(nuclearTrack.title)
  if (!smtcTitle || !nucTitle || smtcTitle !== nucTitle) return false
  if (!smtcState.artist || !nuclearTrack.artist) return true
  const smtcArtist = normMatchText(smtcState.artist)
  const nucArtist = normMatchText(nuclearTrack.artist)
  return smtcArtist === nucArtist || nucArtist.includes(smtcArtist) || smtcArtist.includes(nucArtist)
}

/**
 * Cheap pre-check so non-Nuclear SMTC players (e.g. Spotify) incur zero Nuclear probe overhead.
 */
export function shouldProbeNuclearForSmtc(smtcState) {
  if (!smtcState || (smtcState.status !== 'playing' && smtcState.status !== 'paused')) return false
  if (!Array.isArray(smtcState.sources)) return false
  return smtcState.sources.some((s) => typeof s?.label === 'string' &&
    (WEBVIEW_LABEL_RE.test(s.label) || NUCLEAR_LABEL_RE.test(s.label)))
}

/**
 * Pure SMTC enrichment: when Nuclear HTTP API is online and its current track matches
 * the active msedgewebview2.exe (or com.nuclearplayer) SMTC session, relabel it to "Nuclear",
 * hide the dead empty com.nuclearplayer ghost entry, and backfill missing album/timeline/art.
 * Non-Nuclear players (e.g. Spotify or unrelated WebView2 apps) are returned untouched.
 */
export function enrichSmtcStateWithNuclear(smtcState, nuclearLive, { nowMs = Date.now() } = {}) {
  if (!smtcState || !nuclearLive || !nuclearLive.online) return smtcState
  if (smtcState.status !== 'playing' && smtcState.status !== 'paused') return smtcState
  if (!Array.isArray(smtcState.sources) || smtcState.sources.length === 0) return smtcState

  const activeSource = smtcState.sources.find((s) => s.id === smtcState.sourceId)
  if (!activeSource) return smtcState

  const nuclearPlaybackActive = nuclearLive.playback?.status === 'playing' || nuclearLive.playback?.status === 'paused'
  const currentTrack = nuclearLive.currentTrack ?? null
  const activeIsWebView = WEBVIEW_LABEL_RE.test(activeSource.label)
  const activeIsNuclear = NUCLEAR_LABEL_RE.test(activeSource.label)
  const isTrackMatched = Boolean(currentTrack && tracksMatch(smtcState, currentTrack))

  // Require an explicit normalized title/artist match before labeling msedgewebview2.exe as Nuclear
  // so unrelated WebView2 apps are never mislabeled and track transitions never graft stale metadata.
  const matchedActive = activeIsNuclear || (activeIsWebView && nuclearPlaybackActive && isTrackMatched)
  if (!matchedActive) return smtcState

  const nextSources = []
  for (const s of smtcState.sources) {
    if (s.id === activeSource.id) {
      nextSources.push({ ...s, label: 'Nuclear' })
    } else if (NUCLEAR_LABEL_RE.test(s.label)) {
      // Suppress the redundant empty com.nuclearplayer ghost session.
      continue
    } else {
      nextSources.push(s)
    }
  }

  const next = {
    ...smtcState,
    sources: nextSources
  }

  // Only backfill metadata/artwork/timeline when the current Nuclear track actually matches SMTC
  // (or SMTC's com.nuclearplayer session reported an empty title).
  const canBackfillMetadata = isTrackMatched || (activeIsNuclear && !smtcState.title && Boolean(currentTrack))
  if (canBackfillMetadata && currentTrack) {
    if (!next.title && currentTrack.title) next.title = cleanText(currentTrack.title, 384)
    if (!next.artist && currentTrack.artist) next.artist = cleanText(currentTrack.artist, 384)
    if (!next.album && currentTrack.album) next.album = cleanText(currentTrack.album, 384)
    if (!next.hasArt && currentTrack.artworkKey && ARTWORK_KEY_PATTERN.test(currentTrack.artworkKey)) {
      next.hasArt = true
      next.artRevision = `nuclear:${currentTrack.artworkKey}`
    }

    if (next.positionMs === null && nuclearLive.playback &&
        typeof nuclearLive.playback.durationMs === 'number' && nuclearLive.playback.durationMs > 0 &&
        typeof nuclearLive.playback.seekMs === 'number' && nuclearLive.playback.seekMs >= 0) {
      const durationMs = Math.min(7 * 24 * 60 * 60 * 1000, Math.round(nuclearLive.playback.durationMs))
      const positionMs = Math.min(durationMs, Math.max(0, Math.round(nuclearLive.playback.seekMs)))
      next.durationMs = durationMs
      next.positionMs = positionMs
      next.rate = next.status === 'playing' ? 1 : 0
      next.sampledAtMs = Math.trunc(nowMs)
    }
  }

  return next
}
