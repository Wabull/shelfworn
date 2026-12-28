// SPDX-License-Identifier: GPL-3.0-or-later
import { registerLocal } from 'shelfworn:local'
import { mediaServices } from './services.mjs'
import { windowsNow } from './windows-now.mjs'
import { clearedState } from 'shelfworn:state'

const localMethods = new Set(['local.config', 'local.library', 'local.tracks', 'local.cover',
  'local.audio', 'local.setFolder', 'local.resetFolder', 'local.pickFolder'])
const panel = { id: 'antumi-shelf', contributionId: 'shelf', surface: 'panel' }
const offline = { ...clearedState('unavailable', 'antumi-offline'), epoch: 'antumi', sequence: 0 }

export function unavailableSource(method, input) {
  if (method === 'snapshot' || method === 'wait' || method === 'select') return offline
  if (method === 'control') return { result: 'stale' }
  if (method === 'artwork') return { revision: input?.revision, dataUrl: null }
  if (method === 'nuclear.status' || method === 'spotube.status') return { online: false }
  throw Object.assign(new Error('unavailable'), { code: 'unavailable' })
}

const windowsMethods = new Set(['snapshot', 'wait', 'select', 'control', 'artwork'])

export function dispatch({ dataDir, signal, settings = {}, source, localOptions = {} }) {
  const windows = settings.windowsNowPlaying === true ? windowsNow({ dataDir, signal }) : unavailableSource
  const services = mediaServices({ dataDir, settings, signal })
  source ??= (method, params) => windowsMethods.has(method) ? windows(method, params) : services(method, params)
  return async (method, params) => {
    if (!localMethods.has(method)) return source(method, params)
    const handlers = new Map()
    const dispose = registerLocal({
      panels: { handle(name, handler) {
        handlers.set(name, handler)
        return { dispose: () => handlers.delete(name) }
      } }
    }, { ...localOptions, panelId: 'shelf', dataDir })
    try {
      return await handlers.get(method)(params, { panel, signal })
    } finally {
      await dispose()
    }
  }
}

export async function envelope(run, body) {
  if (!body || typeof body.method !== 'string' || body.method.length > 64 || !body.params ||
      typeof body.params !== 'object' || Array.isArray(body.params)) {
    return { ok: false, code: 'invalid_params', reason: 'invalid_params' }
  }
  try {
    return { ok: true, data: await run(body.method, body.params) }
  } catch (error) {
    const safe = value => typeof value === 'string' && /^[a-z][a-z_0-9]{0,63}$/.test(value)
    return { ok: false, code: safe(error?.code) ? error.code : 'unavailable',
      reason: safe(error?.message) ? error.message : 'unavailable' }
  }
}
