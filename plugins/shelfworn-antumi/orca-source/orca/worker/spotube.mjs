// SPDX-License-Identifier: GPL-3.0-or-later
// Localhost-only Spotube 6.3.0 client (HTTP :14769 /stream, /protocol, /prefetch,
// /health + WS :14769/control), strictly read-only DataStore preferences reader,
// and bounded queue/playlist normalizers.
//
// Security & privacy guarantees:
// - Strictly loopback (127.0.0.1:<port>) for HTTP and WebSocket.
// - Never fetches audio from external internet hosts.
// - Never reads Spotube secret stores (spotube_cookies.preferences_pb,
//   spotube_plugins.preferences_pb) and never writes to Spotube's data dir.
// - Strict trackId/playlistId validation prevents path traversal & query injection.

import { randomUUID } from 'node:crypto'
import { readFile, stat } from 'node:fs/promises'
import { homedir } from 'node:os'
import { join, resolve } from 'node:path'
import { cleanText, failure, parseLocalApiUrl } from './nuclear.mjs'

export const DEFAULT_SPOTUBE_PORT = 14769
export const DEFAULT_SPOTUBE_API_URL = `http://127.0.0.1:${DEFAULT_SPOTUBE_PORT}`
export const SPOTUBE_TRACK_ID = /^[A-Za-z0-9_-]{1,128}$/u
export const SPOTUBE_PLAYLIST_ID = /^[A-Za-z0-9_:-]{1,128}$/u
export const MAX_STREAM_TRANSFER_BYTES = 128 * 1024

const MAX_PREF_FILE_BYTES = 8 * 1024 * 1024
const MAX_QUEUE_ITEMS = 250
const MAX_PLAYLISTS = 100
const MAX_PLAYLIST_TRACKS = 500
const MAX_PROTO_FIELDS = 16_384
const CONTENT_RANGE_RE = /^bytes (\d+)-(\d+)\/(\d+)$/i
const AUDIO_MIME_RE = /^audio\/[a-z0-9.+-]+$/iu

const BLOCKED_PREF_FILES = new Set([
  'spotube_cookies.preferences_pb',
  'spotube_plugins.preferences_pb'
])

/**
 * Resolve Spotube 6.3.0's local app data directory. Never writes to this directory.
 * @param {NodeJS.ProcessEnv} [env]
 */
export function defaultSpotubeDataDir(env = process.env) {
  if (process.platform === 'win32') {
    const base = env.LOCALAPPDATA || join(env.USERPROFILE || homedir(), 'AppData', 'Local')
    return resolve(join(base, 'Spotube', 'Spotube'))
  }
  if (process.platform === 'darwin') {
    return resolve(join(env.HOME || homedir(), 'Library', 'Application Support', 'Spotube'))
  }
  const xdg = env.XDG_DATA_HOME || join(env.HOME || homedir(), '.local', 'share')
  return resolve(join(xdg, 'spotube'))
}

/**
 * Resolve Spotube integration configuration from environment variables or defaults.
 * @param {NodeJS.ProcessEnv} [env]
 */
export function spotubeConfigFromEnv(env = process.env) {
  const dataDir = typeof env.SHELFWORN_SPOTUBE_DATA_DIR === 'string' && env.SHELFWORN_SPOTUBE_DATA_DIR.trim()
    ? resolve(env.SHELFWORN_SPOTUBE_DATA_DIR.trim())
    : defaultSpotubeDataDir(env)
  const rawApiUrl = typeof env.SHELFWORN_SPOTUBE_API_URL === 'string' && env.SHELFWORN_SPOTUBE_API_URL.trim()
    ? env.SHELFWORN_SPOTUBE_API_URL.trim()
    : null
  const apiUrl = rawApiUrl ? parseLocalApiUrl(rawApiUrl) : null
  return { dataDir, apiUrl }
}

function combineSignals(timeoutMs, externalSignal) {
  const timeoutSignal = AbortSignal.timeout(timeoutMs)
  if (!externalSignal) return timeoutSignal
  if (typeof AbortSignal.any === 'function') {
    return AbortSignal.any([timeoutSignal, externalSignal])
  }
  return externalSignal
}

/**
 * Validate a Spotube track ID strictly against traversal, slashes, query injection, or control chars.
 * @param {unknown} value
 */
export function isValidSpotubeTrackId(value) {
  return typeof value === 'string' && SPOTUBE_TRACK_ID.test(value)
}

/**
 * Validate a Spotube playlist/collection ID strictly.
 * @param {unknown} value
 */
export function isValidSpotubePlaylistId(value) {
  return typeof value === 'string' && SPOTUBE_PLAYLIST_ID.test(value)
}

/**
 * Normalize an HTTP Content-Type header to a clean audio MIME type (stripping codec params).
 * @param {string | null | undefined} raw
 */
export function sanitizeAudioContentType(raw) {
  if (typeof raw !== 'string') return 'application/octet-stream'
  const base = raw.split(';')[0].trim().toLowerCase()
  if (base === 'application/octet-stream' || (base.length <= 64 && AUDIO_MIME_RE.test(base))) {
    return base
  }
  return 'application/octet-stream'
}

/**
 * Minimal, zero-dependency, bounds-checked decoder for AndroidX DataStore
 * `PreferenceMap` protobuf files (`.preferences_pb`).
 *
 * Wire schema:
 *   PreferenceMap { repeated Entry preferences = 1; }
 *   Entry         { string key = 1; Value value = 2; }
 *   Value         { oneof: bool=1, float=2, int=3, long=4, string=5, string_set=6, double=7 }
 *
 * @param {Uint8Array} buf
 * @returns {Record<string, string | number | boolean | string[]>}
 */
export function parsePreferenceMap(buf) {
  /** @type {Record<string, string | number | boolean | string[]>} */
  const result = {}
  if (!(buf instanceof Uint8Array) || buf.length === 0) return result

  const readVarint = (bytes, pos, end) => {
    let val = 0n
    let shift = 0n
    let p = pos
    for (let i = 0; i < 10; i++) {
      if (p >= end) return null
      const b = bytes[p++]
      val |= BigInt(b & 0x7f) << shift
      if ((b & 0x80) === 0) return { val, next: p }
      shift += 7n
    }
    return null
  }

  const skipField = (bytes, wireType, pos, end) => {
    if (wireType === 0) {
      const v = readVarint(bytes, pos, end)
      return v ? v.next : null
    }
    if (wireType === 1) return pos + 8 <= end ? pos + 8 : null
    if (wireType === 2) {
      const len = readVarint(bytes, pos, end)
      if (!len) return null
      const n = Number(len.val)
      return Number.isSafeInteger(n) && n >= 0 && len.next + n <= end ? len.next + n : null
    }
    if (wireType === 5) return pos + 4 <= end ? pos + 4 : null
    return null
  }

  const parseValue = (bytes, start, end) => {
    let p = start
    let out = null
    for (let i = 0; p < end && i < 64; i++) {
      const tag = readVarint(bytes, p, end)
      if (!tag) break
      p = tag.next
      const field = Number(tag.val >> 3n)
      const wire = Number(tag.val & 7n)
      if (field === 1 && wire === 0) {
        const v = readVarint(bytes, p, end)
        if (!v) break
        out = v.val !== 0n
        p = v.next
      } else if ((field === 3 || field === 4) && wire === 0) {
        const v = readVarint(bytes, p, end)
        if (!v) break
        out = Number(v.val)
        p = v.next
      } else if (field === 5 && wire === 2) {
        const len = readVarint(bytes, p, end)
        if (!len) break
        const n = Number(len.val)
        if (!Number.isSafeInteger(n) || n < 0 || len.next + n > end) break
        out = Buffer.from(bytes.subarray(len.next, len.next + n)).toString('utf8')
        p = len.next + n
      } else if (field === 6 && wire === 2) {
        const len = readVarint(bytes, p, end)
        if (!len) break
        const n = Number(len.val)
        if (!Number.isSafeInteger(n) || n < 0 || len.next + n > end) break
        const setEnd = len.next + n
        let sp = len.next
        const items = []
        for (let k = 0; sp < setEnd && k < 1024; k++) {
          const st = readVarint(bytes, sp, setEnd)
          if (!st) break
          sp = st.next
          if (Number(st.val >> 3n) === 1 && Number(st.val & 7n) === 2) {
            const sl = readVarint(bytes, sp, setEnd)
            if (!sl) break
            const sn = Number(sl.val)
            if (!Number.isSafeInteger(sn) || sn < 0 || sl.next + sn > setEnd) break
            items.push(Buffer.from(bytes.subarray(sl.next, sl.next + sn)).toString('utf8'))
            sp = sl.next + sn
          } else {
            const skipped = skipField(bytes, Number(st.val & 7n), sp, setEnd)
            if (skipped === null) break
            sp = skipped
          }
        }
        out = items
        p = setEnd
      } else {
        const skipped = skipField(bytes, wire, p, end)
        if (skipped === null) break
        p = skipped
      }
    }
    return out
  }

  let p = 0
  const end = buf.length
  for (let i = 0; p < end && i < MAX_PROTO_FIELDS; i++) {
    const tag = readVarint(buf, p, end)
    if (!tag) break
    p = tag.next
    const field = Number(tag.val >> 3n)
    const wire = Number(tag.val & 7n)
    if (field === 1 && wire === 2) {
      const len = readVarint(buf, p, end)
      if (!len) break
      const n = Number(len.val)
      if (!Number.isSafeInteger(n) || n < 0 || len.next + n > end) break
      const entryEnd = len.next + n
      let ep = len.next
      let key = ''
      let val = null
      for (let k = 0; ep < entryEnd && k < 32; k++) {
        const et = readVarint(buf, ep, entryEnd)
        if (!et) break
        ep = et.next
        const ef = Number(et.val >> 3n)
        const ew = Number(et.val & 7n)
        if (ef === 1 && ew === 2) {
          const kl = readVarint(buf, ep, entryEnd)
          if (!kl) break
          const kn = Number(kl.val)
          if (!Number.isSafeInteger(kn) || kn < 0 || kl.next + kn > entryEnd) break
          key = Buffer.from(buf.subarray(kl.next, kl.next + kn)).toString('utf8')
          ep = kl.next + kn
        } else if (ef === 2 && ew === 2) {
          const vl = readVarint(buf, ep, entryEnd)
          if (!vl) break
          const vn = Number(vl.val)
          if (!Number.isSafeInteger(vn) || vn < 0 || vl.next + vn > entryEnd) break
          val = parseValue(buf, vl.next, vl.next + vn)
          ep = vl.next + vn
        } else {
          const skipped = skipField(buf, ew, ep, entryEnd)
          if (skipped === null) break
          ep = skipped
        }
      }
      if (key && val !== null) result[key] = val
      p = entryEnd
    } else {
      const skipped = skipField(buf, wire, p, end)
      if (skipped === null) break
      p = skipped
    }
  }
  return result
}

/**
 * Strictly read-only Spotube DataStore reader.
 * Hard-blocklists secret files (cookies & plugin credentials) and never reads music cache files.
 * @param {{ dataDir: string }} options
 */
export function createSpotubeDiskStore({ dataDir }) {
  const root = resolve(dataDir)

  async function readPreferenceFile(fileName) {
    if (BLOCKED_PREF_FILES.has(fileName)) return null
    const full = join(root, fileName)
    try {
      const info = await stat(full)
      if (!info.isFile() || info.size <= 0 || info.size > MAX_PREF_FILE_BYTES) return null
      const buf = await readFile(full)
      return parsePreferenceMap(buf)
    } catch {
      return null
    }
  }

  function safeJson(raw) {
    if (typeof raw !== 'string' || !raw.trim()) return null
    try {
      return JSON.parse(raw)
    } catch {
      return null
    }
  }

  return {
    root,
    async readPort() {
      const prefs = await readPreferenceFile('spotube.preferences_pb')
      const settings = safeJson(prefs?.user_settings)
      const port = Number(settings?.playbackProxyServerPort)
      if (Number.isSafeInteger(port) && port >= 1024 && port <= 65535) return port
      return DEFAULT_SPOTUBE_PORT
    },
    async readQueueState() {
      const prefs = await readPreferenceFile('spotube_audio_player_queue.preferences_pb')
      return safeJson(prefs?.audio_player_queue_state)
    },
    async readLocalPlaylists() {
      const prefs = await readPreferenceFile('spotube_local_playlists.preferences_pb')
      if (!prefs) return []
      const out = []
      for (const [key, val] of Object.entries(prefs)) {
        const parsed = safeJson(val)
        if (Array.isArray(parsed)) {
          for (const item of parsed) if (item && typeof item === 'object') out.push(item)
        } else if (parsed && typeof parsed === 'object') {
          if (Array.isArray(parsed.playlists)) {
            for (const item of parsed.playlists) if (item && typeof item === 'object') out.push(item)
          } else {
            out.push({ id: key, ...parsed })
          }
        }
      }
      return out
    }
  }
}

async function readBoundedResponseBytes(response, maxBytes) {
  if (!response?.body || typeof response.body.getReader !== 'function') {
    const ab = await response.arrayBuffer()
    if (ab.byteLength > maxBytes) return null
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
  return Buffer.concat(chunks, total)
}

/**
 * Strictly localhost-only HTTP client for Spotube 6.3.0's StreamProxy (`127.0.0.1:14769`).
 * @param {{ baseUrl?: string, fetchImpl?: typeof fetch, timeoutMs?: number }} [options]
 */
export function createSpotubeHttpClient({
  baseUrl = DEFAULT_SPOTUBE_API_URL,
  fetchImpl = globalThis.fetch,
  timeoutMs = 3000
} = {}) {
  const origin = parseLocalApiUrl(baseUrl)
  /** @type {Map<string, Promise<boolean>>} */
  const prefetchInFlight = new Map()

  async function health(signal) {
    try {
      const res = await fetchImpl(`${origin}/health`, {
        method: 'GET',
        redirect: 'manual',
        signal: combineSignals(Math.min(timeoutMs, 1500), signal)
      })
      const ok = res.status === 200
      await res.body?.cancel?.().catch(() => {})
      return { ok, status: res.status }
    } catch {
      return { ok: false, status: 0 }
    }
  }

  async function getProtocol(trackId, signal) {
    if (!isValidSpotubeTrackId(trackId)) throw failure('invalid_params', 'invalid_track_id')
    try {
      const res = await fetchImpl(`${origin}/protocol/${encodeURIComponent(trackId)}`, {
        method: 'GET',
        redirect: 'manual',
        signal: combineSignals(timeoutMs, signal)
      })
      if (!res.ok) {
        await res.body?.cancel?.().catch(() => {})
        return null
      }
      const text = (await res.text()).trim().toUpperCase()
      return text === 'PROGRESSIVE' || text === 'DASH' || text === 'HLS' ? text : null
    } catch {
      return null
    }
  }

  async function prefetch(trackId, signal) {
    if (!isValidSpotubeTrackId(trackId)) throw failure('invalid_params', 'invalid_track_id')
    const existing = prefetchInFlight.get(trackId)
    if (existing) return existing
    const run = (async () => {
      try {
        const res = await fetchImpl(`${origin}/prefetch/${encodeURIComponent(trackId)}`, {
          method: 'GET',
          redirect: 'manual',
          signal: combineSignals(Math.max(timeoutMs, 12_000), signal)
        })
        if (res.status === 204 || res.status === 200 || (res.status >= 300 && res.status < 400)) {
          // Drain/cancel cleanly (Spotube emits keepalive '.' bytes while joining DASH segments)
          if (res.status === 200 && res.body) {
            await readBoundedResponseBytes(res, 64 * 1024).catch(() => null)
          } else {
            await res.body?.cancel?.().catch(() => {})
          }
          return true
        }
        await res.body?.cancel?.().catch(() => {})
        return false
      } catch {
        return false
      } finally {
        prefetchInFlight.delete(trackId)
      }
    })()
    prefetchInFlight.set(trackId, run)
    return run
  }

  async function fetchStreamOnce(trackId, offset, length, signal) {
    const end = offset + length - 1
    const res = await fetchImpl(`${origin}/stream/${encodeURIComponent(trackId)}`, {
      method: 'GET',
      redirect: 'manual',
      headers: { Range: `bytes=${offset}-${end}` },
      signal: combineSignals(Math.max(timeoutMs, 8000), signal)
    })

    if (res.status >= 300 && res.status < 400) {
      await res.body?.cancel?.().catch(() => {})
      return { redirect: true }
    }
    if (res.status === 416) {
      await res.body?.cancel?.().catch(() => {})
      throw failure('invalid_params', 'range_out_of_bounds')
    }
    if (res.status === 404) {
      await res.body?.cancel?.().catch(() => {})
      throw failure('invalid_params', 'unknown_track')
    }
    if (res.status === 206) {
      const cr = res.headers?.get?.('content-range') ?? ''
      const m = CONTENT_RANGE_RE.exec(cr.trim())
      if (!m) {
        await res.body?.cancel?.().catch(() => {})
        throw failure('unavailable', 'bad_content_range')
      }
      const start = Number(m[1])
      const rangeEnd = Number(m[2])
      const total = Number(m[3])
      const expectedLen = rangeEnd - start + 1
      if (!Number.isSafeInteger(start) || !Number.isSafeInteger(rangeEnd) || !Number.isSafeInteger(total) ||
          start !== offset || rangeEnd < start || rangeEnd >= total || expectedLen > length) {
        await res.body?.cancel?.().catch(() => {})
        throw failure('unavailable', 'bad_content_range')
      }
      const bytes = await readBoundedResponseBytes(res, length)
      if (!bytes || bytes.length === 0 || bytes.length !== expectedLen) {
        throw failure('unavailable', 'short_read')
      }
      return {
        redirect: false,
        bytes,
        total,
        offset,
        length: bytes.length,
        type: sanitizeAudioContentType(res.headers?.get?.('content-type'))
      }
    }
    if (res.status === 200) {
      if (offset !== 0) {
        await res.body?.cancel?.().catch(() => {})
        throw failure('unavailable', 'range_unsupported')
      }
      const bytes = await readBoundedResponseBytes(res, length)
      if (!bytes || bytes.length === 0) {
        throw failure('unavailable', 'range_unsupported')
      }
      return {
        redirect: false,
        bytes,
        total: bytes.length,
        offset: 0,
        length: bytes.length,
        type: sanitizeAudioContentType(res.headers?.get?.('content-type'))
      }
    }
    await res.body?.cancel?.().catch(() => {})
    throw failure('unavailable', `spotube_http_${res.status}`)
  }

  /**
   * Read a strictly bounded (<= 128 KiB) byte range from Spotube's local stream proxy.
   */
  async function readStreamRange(trackId, offset, length, { signal } = {}) {
    if (!isValidSpotubeTrackId(trackId)) throw failure('invalid_params', 'invalid_track_id')
    if (!Number.isSafeInteger(offset) || offset < 0) throw failure('invalid_params', 'range_out_of_bounds')
    if (!Number.isSafeInteger(length) || length < 1 || length > MAX_STREAM_TRANSFER_BYTES) {
      throw failure('invalid_params', 'range_too_large')
    }
    const first = await fetchStreamOnce(trackId, offset, length, signal)
    if (!first.redirect) return first
    // Uncached DASH/HLS track redirected to /manifest/{id}: trigger Spotube's local prefetch once, then retry.
    const prefetched = await prefetch(trackId, signal)
    if (!prefetched) throw failure('unavailable', 'stream_redirect')
    const second = await fetchStreamOnce(trackId, offset, length, signal)
    if (second.redirect) throw failure('unavailable', 'stream_redirect')
    return second
  }

  return {
    origin,
    health,
    getProtocol,
    prefetch,
    readStreamRange
  }
}

/**
 * Localhost-only WebSocket client for Spotube 6.3.0 Connect (`ws://127.0.0.1:<port>/control`).
 * Connects lazily on demand and never spawns timers when disposed.
 */
export function createSpotubeWsClient({
  baseUrl = DEFAULT_SPOTUBE_API_URL,
  WebSocketImpl = globalThis.WebSocket,
  deviceId = 'shelfworn-orca-local',
  deviceName = 'Shelfworn (Orca)',
  onEvent = null
} = {}) {
  const origin = parseLocalApiUrl(baseUrl)
  const wsUrl = `${origin.replace(/^http:/u, 'ws:')}/control`

  /** @type {any} */
  let socket = null
  let disposed = false
  let connecting = false

  const state = {
    connected: false,
    paired: false,
    waitingForPermission: false,
    playerState: null,
    queue: null
  }

  function handleMessage(rawData) {
    if (typeof rawData !== 'string' || rawData.length > 2 * 1024 * 1024) return
    let msg
    try {
      msg = JSON.parse(rawData)
    } catch {
      return
    }
    if (!msg || typeof msg !== 'object') return
    const type = msg.type || msg.event
    if (type === 'connected') {
      state.paired = true
      state.waitingForPermission = false
    } else if (type === 'waitingForPermission') {
      state.paired = false
      state.waitingForPermission = true
    } else if (type === 'playerState') {
      state.paired = true
      state.waitingForPermission = false
      state.playerState = msg.state ?? msg
    } else if (type === 'queueUpdated') {
      state.paired = true
      state.waitingForPermission = false
      state.queue = msg.queue ?? msg
    }
    try { onEvent?.(type, msg) } catch { /* ignore */ }
  }

  function ensureConnected() {
    if (disposed || connecting || state.connected || typeof WebSocketImpl !== 'function') return
    connecting = true
    try {
      const ws = new WebSocketImpl(wsUrl, {
        headers: {
          'X-Device-Id': deviceId,
          'X-Device-Name': deviceName
        }
      })
      socket = ws
      ws.addEventListener('open', () => {
        if (disposed || socket !== ws) return
        connecting = false
        state.connected = true
      })
      ws.addEventListener('message', (event) => {
        if (disposed || socket !== ws) return
        handleMessage(typeof event?.data === 'string' ? event.data : String(event?.data ?? ''))
      })
      const onEnd = () => {
        if (socket === ws) {
          socket = null
          connecting = false
          state.connected = false
        }
      }
      ws.addEventListener('close', onEnd)
      ws.addEventListener('error', onEnd)
    } catch {
      connecting = false
      socket = null
    }
  }

  function sendCommand(command) {
    if (disposed || !socket || !state.connected) return false
    try {
      socket.send(JSON.stringify({ commandId: randomUUID(), command }))
      return true
    } catch {
      return false
    }
  }

  function close() {
    const ws = socket
    socket = null
    connecting = false
    state.connected = false
    state.waitingForPermission = false
    if (ws) {
      try { ws.close() } catch { /* ignore */ }
    }
  }

  function dispose() {
    disposed = true
    close()
    state.paired = false
    state.playerState = null
    state.queue = null
  }

  return {
    wsUrl,
    state,
    ensureConnected,
    sendCommand,
    close,
    dispose
  }
}

function pickThumbnailUrl(entity) {
  if (!entity || typeof entity !== 'object') return null
  if (typeof entity.coverUrl === 'string' && entity.coverUrl) return entity.coverUrl
  if (typeof entity.thumbnailUrl === 'string' && entity.thumbnailUrl) return entity.thumbnailUrl
  const thumbs = entity.album?.thumbnails ?? entity.thumbnails ?? entity.images
  if (Array.isArray(thumbs) && thumbs.length > 0) {
    // Prefer ~300-640px cover
    const sorted = [...thumbs]
      .filter((t) => t && (typeof t === 'string' || typeof t.url === 'string'))
      .sort((a, b) => (Number(b?.width) || 0) - (Number(a?.width) || 0))
    const first = sorted[0]
    return typeof first === 'string' ? first : first?.url ?? null
  }
  return null
}

function formatArtists(raw) {
  if (typeof raw === 'string') return cleanText(raw, 256)
  if (Array.isArray(raw)) {
    return cleanText(
      raw.map((a) => (typeof a === 'string' ? a : (a?.name ?? ''))).filter(Boolean).join(', '),
      256
    )
  }
  return ''
}

/**
 * Normalize a Spotube queue from either Connect WS `queueUpdated` or DataStore `audio_player_queue_state`.
 */
export function normalizeSpotubeQueue(raw, { registerArt = () => null, maxItems = MAX_QUEUE_ITEMS } = {}) {
  if (!raw || typeof raw !== 'object') {
    return { currentIndex: -1, totalCount: 0, truncated: false, items: [], currentTrack: null }
  }
  const rawEntries = Array.isArray(raw.entries) ? raw.entries : (Array.isArray(raw.items) ? raw.items : [])
  const currentIndex = typeof raw.currentIndex === 'number' && Number.isSafeInteger(raw.currentIndex)
    ? raw.currentIndex
    : -1

  const items = []
  let currentTrack = null
  const limit = Math.min(rawEntries.length, maxItems)

  for (let i = 0; i < limit; i++) {
    const entry = rawEntries[i]
    if (!entry || typeof entry !== 'object') continue
    const tr = entry.track && typeof entry.track === 'object' ? entry.track : entry
    const rawId = tr.trackId ?? tr.id ?? entry.trackId ?? entry.id
    if (!isValidSpotubeTrackId(rawId)) continue

    const title = cleanText(tr.title ?? tr.name ?? 'Untitled track', 256) || 'Untitled track'
    const artist = formatArtists(tr.artists ?? tr.artist) || 'Unknown artist'
    const album = cleanText(typeof tr.album === 'string' ? tr.album : (tr.album?.title ?? tr.album?.name ?? ''), 256)
    const durationMs = typeof tr.durationMs === 'number' && Number.isFinite(tr.durationMs) && tr.durationMs > 0
      ? Math.round(tr.durationMs)
      : null
    const artUrl = pickThumbnailUrl(tr) ?? pickThumbnailUrl(entry)
    const artworkKey = artUrl ? registerArt(artUrl) : null
    const isCurrent = i === currentIndex

    const normalized = {
      id: `${rawId}:${i}`,
      trackId: rawId,
      index: i,
      isCurrent,
      title,
      artist,
      album,
      durationMs,
      artworkKey
    }
    items.push(normalized)
    if (isCurrent) currentTrack = normalized
  }

  return {
    currentIndex,
    totalCount: rawEntries.length,
    truncated: rawEntries.length > limit,
    items,
    currentTrack: currentTrack ?? items[0] ?? null
  }
}

/**
 * Normalize Spotube playlists from local playlists store + queue collection history.
 */
export function normalizeSpotubePlaylists({ localPlaylists = [], queueState = null } = {}, { registerArt = () => null } = {}) {
  /** @type {Map<string, any>} */
  const byId = new Map()

  if (Array.isArray(localPlaylists)) {
    for (const pl of localPlaylists) {
      if (!pl || typeof pl !== 'object') continue
      const rawId = String(pl.id ?? '').trim()
      if (!isValidSpotubePlaylistId(rawId)) continue
      const tracks = Array.isArray(pl.tracks) ? pl.tracks : (Array.isArray(pl.items) ? pl.items : [])
      const artUrl = pickThumbnailUrl(pl) ?? (tracks[0] ? pickThumbnailUrl(tracks[0]) : null)
      byId.set(rawId, {
        id: rawId,
        name: cleanText(pl.name ?? pl.title ?? 'Playlist', 200) || 'Playlist',
        sourceUri: typeof pl.sourceUri === 'string' ? pl.sourceUri : null,
        itemCount: tracks.length,
        artworkKey: artUrl ? registerArt(artUrl) : null,
        kind: 'local',
        _rawTracks: tracks
      })
    }
  }

  const collections = []
  if (queueState?.currentCollectionEntry && typeof queueState.currentCollectionEntry === 'object') {
    collections.push(queueState.currentCollectionEntry)
  }
  if (Array.isArray(queueState?.collectionHistory)) {
    for (const c of queueState.collectionHistory) {
      if (c && typeof c === 'object') collections.push(c)
    }
  }

  for (const col of collections) {
    const colType = typeof col.type === 'string' ? col.type.toLowerCase() : ''
    const colId = typeof col.id === 'string' ? col.id.trim() : ''
    if (!colType || !colId || !isValidSpotubeTrackId(colId)) continue
    if (!['playlist', 'album', 'artist', 'saved_tracks'].includes(colType)) continue
    const compositeId = `${colType}:${colId}`
    if (byId.has(compositeId)) continue
    const sourceUri = colType === 'saved_tracks' ? 'spotube://saved_tracks' : `spotube://${colType}/${colId}`
    const isCurrentCol = queueState?.currentCollectionEntry?.id === colId && queueState?.currentCollectionEntry?.type === col.type
    const currentEntries = isCurrentCol && Array.isArray(queueState?.entries) ? queueState.entries : []
    const artUrl = pickThumbnailUrl(col) ?? (currentEntries[0] ? pickThumbnailUrl(currentEntries[0].track ?? currentEntries[0]) : null)
    const label = cleanText(col.name ?? col.title ?? '', 200) ||
      (colType === 'saved_tracks' ? 'Liked Songs' : (isCurrentCol ? 'Current Spotube Playlist' : `Spotube ${colType}`))
    byId.set(compositeId, {
      id: compositeId,
      name: label,
      sourceUri,
      itemCount: currentEntries.length,
      artworkKey: artUrl ? registerArt(artUrl) : null,
      kind: 'collection',
      _rawTracks: currentEntries
    })
    if (byId.size >= MAX_PLAYLISTS) break
  }

  return [...byId.values()].slice(0, MAX_PLAYLISTS)
}

/**
 * Normalize tracks inside a Spotube playlist/collection for panel rendering & click-to-play.
 */
export function normalizeSpotubePlaylistTracks(playlist, { registerArt = () => null, maxTracks = MAX_PLAYLIST_TRACKS } = {}) {
  const raw = Array.isArray(playlist?._rawTracks) ? playlist._rawTracks : []
  const limit = Math.min(raw.length, maxTracks)
  const tracks = []
  for (let i = 0; i < limit; i++) {
    const entry = raw[i]
    if (!entry || typeof entry !== 'object') continue
    const tr = entry.track && typeof entry.track === 'object' ? entry.track : entry
    const rawId = tr.trackId ?? tr.id ?? entry.trackId ?? entry.id
    if (!isValidSpotubeTrackId(rawId)) continue
    const artUrl = pickThumbnailUrl(tr) ?? pickThumbnailUrl(entry)
    tracks.push({
      id: `${rawId}:${i}`,
      trackId: rawId,
      title: cleanText(tr.title ?? tr.name ?? 'Untitled track', 256) || 'Untitled track',
      artist: formatArtists(tr.artists ?? tr.artist) || 'Unknown artist',
      album: cleanText(typeof tr.album === 'string' ? tr.album : (tr.album?.title ?? tr.album?.name ?? ''), 256),
      durationMs: typeof tr.durationMs === 'number' && Number.isFinite(tr.durationMs) && tr.durationMs > 0
        ? Math.round(tr.durationMs)
        : null,
      artworkKey: artUrl ? registerArt(artUrl) : null
    })
  }
  return {
    playlistId: playlist?.id ?? '',
    name: playlist?.name ?? 'Playlist',
    totalCount: raw.length,
    truncated: raw.length > limit,
    tracks
  }
}
