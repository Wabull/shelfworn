// SPDX-License-Identifier: GPL-3.0-or-later
import { isAbsolute, join } from 'node:path'
import { registerNuclear } from 'shelfworn:nuclear'
import { registerSpotube } from 'shelfworn:spotube'
import { parseLocalApiUrl } from 'shelfworn:loopback'

const offline = { available: false, online: false, playback: { status: 'offline' }, queueCount: 0, playlistCount: 0 }
const failure = code => Object.assign(new Error(code), { code })
const artHosts = new Set(['https://i.scdn.co', 'https://i.ytimg.com', 'https://lh3.googleusercontent.com',
  'https://yt3.googleusercontent.com', 'https://coverartarchive.org', 'https://archive.org',
  'https://lastfm.freetls.fastly.net', 'https://i.discogs.com'])

function mediaDirectory(value, dataDir, name) {
  if (!value) return join(dataDir, name + '-cache')
  if (typeof value !== 'string' || !isAbsolute(value) || /^[/\\]{2}/.test(value) || !/^[a-z]:[/\\]/i.test(value)) {
    throw failure('invalid_params')
  }
  return value
}

export function mediaServices({ dataDir, settings, signal, fetchImpl = fetch, WebSocketImpl = globalThis.WebSocket, lookupImpl }) {
  return async (method, params) => {
    const name = method.startsWith('nuclear.') ? 'nuclear' : method.startsWith('spotube.') ? 'spotube' : null
    const endpoint = name && settings[name + 'Url']
    if (!endpoint) {
      if (name && method === name + '.status') return offline
      throw failure('unavailable')
    }
    const apiUrl = parseLocalApiUrl(endpoint)
    const disk = mediaDirectory(settings[name + 'Directory'], dataDir, name)
    const transportFetch = (url, options) => {
      const origin = new URL(url).origin
      if (origin !== apiUrl && !artHosts.has(origin)) throw failure('unavailable')
      return fetchImpl(url, options)
    }
    const handlers = new Map()
    const orca = { panels: { handle(method, handler) {
      handlers.set(method, handler)
      return { dispose: () => handlers.delete(method) }
    } } }
    const common = { apiUrl, dataDir: disk, fetchImpl: transportFetch, lookupImpl }
    const bridge = name === 'nuclear' ? registerNuclear(orca, { ...common, panelId: 'shelf' })
      : registerSpotube(orca, { ...common, WebSocketImpl, allowedPanelIds: new Set(['shelf']), oneShot: true })
    const context = { panel: { id: 'antumi-shelf', contributionId: 'shelf', surface: 'panel' }, signal }
    const run = (route, input = {}) => {
      const handler = handlers.get(route)
      if (!handler) throw failure('invalid_params')
      return handler(input, context)
    }
    try {
      if (method === name + '.artwork') {
        for (const source of ['queue', 'playlists']) await run(name + '.' + source).catch(() => {})
      }
      if (method === 'spotube.control' && params.action === 'playPlaylist') await run('spotube.playlists')
      return await run(method, params)
    } finally {
      await bridge.dispose()
    }
  }
}
