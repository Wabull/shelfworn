// SPDX-License-Identifier: GPL-3.0-or-later
import { execFile } from 'node:child_process'
import { createHash, randomUUID } from 'node:crypto'
import { readFile, writeFile, rename, mkdir, rm } from 'node:fs/promises'
import { join, win32 } from 'node:path'
import { windowsScript } from './windows-script.mjs'
import { imageDimensions, imageType } from './compat/images.mjs'

const actions = new Set(['previous', 'next', 'play', 'pause', 'seek'])
const epoch = 'antumi-windows'
const error = code => Object.assign(new Error(code), { code })
const validSource = value => typeof value === 'string' && value.length > 0 && value.length <= 256 && !/[\u0000-\u001f\u007f]/u.test(value)
const number = value => typeof value === 'number' && Number.isFinite(value) && value >= 0 ? Math.floor(value) : null
const label = value => typeof value === 'string' ? value.slice(0, 512) : ''
const validTag = value => typeof value === 'string' && /^[a-f0-9]{64}$/.test(value)

export function readWindows(query, signal) {
  if (process.platform !== 'win32') return Promise.reject(error('unavailable'))
  const system = process.env.SystemRoot || process.env.WINDIR || 'C:\\Windows'
  const exe = win32.join(system, 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe')
  return new Promise((resolve, reject) => {
    const child = execFile(exe, ['-NoLogo', '-NoProfile', '-NonInteractive', '-EncodedCommand',
      Buffer.from(windowsScript, 'utf16le').toString('base64')], {
      signal, timeout: 8000, windowsHide: true, maxBuffer: 600 * 1024
    }, (failure, stdout) => {
      if (failure) { reject(error('unavailable')); return }
      try { resolve(JSON.parse(stdout)) }
      catch { reject(error('unavailable')) }
    })
    child.stdin.on('error', () => {})
    child.stdin.end(JSON.stringify(query), 'utf8')
  })
}

function sourceList(report) {
  if (!Array.isArray(report?.sessions) || report.overflow) return []
  const ids = report.sessions.filter(validSource)
  return ids.filter((id, index) => ids.indexOf(id) === index && ids.lastIndexOf(id) === index)
}

function snapshot(report, pin, now) {
  const ids = sourceList(report)
  const selection = report?.selected
  const id = selection?.id
  const present = ids.includes(id) && validTag(selection?.tag)
  const status = !report ? 'unavailable' : present && selection.status === 'Playing' ? 'playing'
    : present && selection.status === 'Paused' ? 'paused' : 'idle'
  const active = status === 'playing' || status === 'paused'
  const durationMs = active ? number(selection.duration) : null
  const min = active ? number(selection.seekMin) : null
  const max = active ? number(selection.seekMax) : null
  const caps = selection?.capabilities
  const positionMs = active ? number(selection.position) : null
  const controls = active ? {
    selection: selection.tag, play: caps?.play === true, pause: caps?.pause === true,
    previous: caps?.previous === true, next: caps?.next === true,
    seek: caps?.seek === true && min !== null && max > min && max <= durationMs ? { minMs: min, maxMs: max } : null
  } : null
  const artRevision = active && selection.hasArt === true ? selection.tag : null
  const payload = { status, sourceId: present ? id : null, manual: pin !== null,
    sources: ids.map(source => ({ id: source, label: source.slice(0, 128) })),
    title: active ? label(selection.title) : '', artist: active ? label(selection.artist) : '',
    album: active ? label(selection.album) : '', positionMs, durationMs, hasArt: artRevision !== null, artRevision, controls }
  return { ...payload, epoch, sequence: now(), revision: createHash('sha256').update(JSON.stringify(payload)).digest('hex') }
}

function artwork(report, revision) {
  if (report?.selected?.tag !== revision || typeof report.art !== 'string' || report.art.length > 508_000) return null
  const bytes = Buffer.from(report.art, 'base64')
  const image = imageDimensions(bytes)
  const type = imageType(bytes)
  if (!image || image.width > 4096 || image.height > 4096 || !['image/png', 'image/jpeg'].includes(type)) return null
  return 'data:' + type + ';base64,' + bytes.toString('base64')
}

async function storePin(dataDir, file, pin) {
  await mkdir(dataDir, { recursive: true })
  const pending = join(dataDir, randomUUID() + '.tmp')
  try {
    await writeFile(pending, JSON.stringify(pin), { flag: 'wx' })
    await rename(pending, file)
  } finally {
    await rm(pending, { force: true }).catch(() => {})
  }
}

export function windowsNow({ dataDir, signal, query = readWindows, now = Date.now }) {
  const file = join(dataDir, 'windows-source.json')
  const pin = () => readFile(file, 'utf8').then(value => {
    let source
    try { source = JSON.parse(value) }
    catch { throw error('source_config_unreadable') }
    if (source !== null && !validSource(source)) throw error('source_config_unreadable')
    return source
  }, failure => {
    if (failure.code === 'ENOENT') return null
    throw error('source_config_unreadable')
  })
  const read = args => query(args, signal).catch(() => null)
  return async (method, input) => {
    const selectedPin = await pin()
    if (method === 'snapshot' || method === 'wait') return snapshot(await read({ pin: selectedPin }), selectedPin, now)
    if (method === 'select') {
      if (input.sourceId !== null && !validSource(input.sourceId)) throw error('invalid_params')
      const report = await read({ pin: input.sourceId })
      if (!report) throw error('unavailable')
      if (input.sourceId !== null && !sourceList(report).includes(input.sourceId)) throw error('conflict')
      signal?.throwIfAborted()
      await storePin(dataDir, file, input.sourceId)
      return snapshot(report, input.sourceId, now)
    }
    if (method === 'artwork') {
      if (!validTag(input.revision)) throw error('invalid_params')
      return { revision: input.revision, dataUrl: artwork(await read({ pin: selectedPin, art: true }), input.revision) }
    }
    if (method !== 'control' || !validSource(input.sourceId) || !validTag(input.selection) || !actions.has(input.action) ||
        (input.action === 'seek' ? !Number.isSafeInteger(input.positionMs) || input.positionMs < 0 : input.positionMs !== null)) throw error('invalid_params')
    const seen = snapshot(await read({ pin: selectedPin }), selectedPin, now)
    if (seen.sourceId !== input.sourceId || seen.controls?.selection !== input.selection || await pin() !== selectedPin) return { result: 'stale' }
    if (!seen.controls[input.action]) return { result: 'unsupported' }
    if (input.action === 'seek' && (input.positionMs < seen.controls.seek.minMs || input.positionMs > seen.controls.seek.maxMs)) return { result: 'invalid' }
    signal?.throwIfAborted()
    const report = await read({ pin: selectedPin, id: input.sourceId, tag: input.selection, action: input.action, position: input.positionMs })
    return { result: report?.accepted ? 'ok' : 'stale' }
  }
}
