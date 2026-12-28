// SPDX-License-Identifier: GPL-3.0-or-later
import { connect } from '@antumi/plugin-sdk/page'
import { mountShelfwornPanel } from 'shelfworn:shell'
import { createLocalPlayer } from './audio.js'

function resumeState(value) {
  const state = value?.version === 1 ? value : {}
  return {
    focus: typeof state.focus === 'string' && state.focus.length <= 512 ? state.focus : null,
    filter: ['all', 'queue', 'playlists', 'local'].includes(state.filter) ? state.filter : 'all',
    level: Number.isFinite(state.level) ? Math.max(0, Math.min(1, state.level)) : 0.8,
    muted: state.muted === true,
    greetingDismissed: state.greetingDismissed === true,
    open: state.open === true,
    row: state.row,
    view: typeof state.view === 'string' && state.view.length <= 32 ? state.view : 'cascade'
  }
}

function requestThrough(host) {
  let running = 0
  const waiting = []
  const drain = () => {
    while (running < 3 && waiting.length) {
      const next = waiting.shift()
      if (next.signal.aborted) continue
      running++
      void next.run().finally(() => { running--; drain() })
    }
  }
  return async (method, params = {}, options = {}) => {
    const timeout = AbortSignal.timeout(options.timeoutMs ?? 20_000)
    const signal = options.signal ? AbortSignal.any([options.signal, timeout]) : timeout
    if (method === 'wait') {
      await new Promise((resolve, reject) => {
        const stop = () => { clearTimeout(timer); reject(signal.reason) }
        const timer = setTimeout(() => { signal.removeEventListener('abort', stop); resolve() }, 2000)
        if (signal.aborted) stop()
        else signal.addEventListener('abort', stop, { once: true })
      })
    }
    return new Promise((resolve, reject) => {
      const abort = () => {
        const index = waiting.indexOf(next)
        if (index >= 0) waiting.splice(index, 1)
        reject(Object.assign(new Error('cancelled'), { code: 'cancelled' }))
      }
      const next = { signal, async run() {
        try {
          const answer = await host.call('request', { method, params })
          if (!answer?.ok) throw Object.assign(new Error(answer?.reason ?? 'unavailable'), { code: answer?.code })
          resolve(answer.data)
        } catch (error) { reject(error) }
        finally { signal.removeEventListener('abort', abort) }
      } }
      if (signal.aborted) { abort(); return }
      signal.addEventListener('abort', abort, { once: true })
      waiting.push(next)
      drain()
    })
  }
}

const root = document.getElementById('shelfworn-shell')
async function start() {
  const host = await connect()
  let last = ''
  await mountShelfwornPanel(root, {
    request: requestThrough(host),
    createLocalPlayer,
    restore: resumeState(host.state),
    save(state) {
      const payload = { version: 1, ...state }
      const key = JSON.stringify(payload)
      if (last !== key) {
        host.setState(payload)
        last = key
      }
    }
  })
}
void start().catch(() => {
  root.textContent = 'Shelfworn could not connect. Close and reopen the sidebar to retry.'
})
