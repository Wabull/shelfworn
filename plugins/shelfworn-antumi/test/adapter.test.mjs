import assert from 'node:assert/strict'
import { mkdtemp, mkdir, readdir } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { identifyFolder, writeSavedLibraryConfig } from '../src/folder-identity.mjs'
import { mediaServices } from '../src/services.mjs'
import { windowsNow } from '../src/windows-now.mjs'

const temporary = () => mkdtemp(join(tmpdir(), 'adapter-'))

test('folder persistence fails closed and cleans up its pending write', async () => {
  const dir = await temporary()
  const root = join(dir, 'synthetic')
  const dataDir = join(dir, 'private')
  await mkdir(root)
  await mkdir(join(dataDir, 'antumi-library.json'), { recursive: true })
  await assert.rejects(writeSavedLibraryConfig(dataDir, root, await identifyFolder(root)))
  assert.deepEqual(await readdir(dataDir), ['antumi-library.json'])
})

test('Windows source switching cancels a stale seek and never targets an ambiguous session', async () => {
  let current = 'Fixture A'
  let ids = ['Fixture A', 'Fixture B']
  let unavailable = false
  const sent = []
  const tags = { 'Fixture A': 'a'.repeat(64), 'Fixture B': 'b'.repeat(64) }
  const windows = windowsNow({ dataDir: await temporary(), query: async input => {
    if (unavailable) throw new Error('offline')
    if (input.action) sent.push(input)
    const id = input.pin || current
    return { sessions: ids, accepted: true, selected: { id, tag: tags[id],
      status: 'Playing', position: 7, duration: 150, seekMin: 0, seekMax: 140,
      capabilities: { seek: true } } }
  } })
  const snapshot = await windows('snapshot', {})
  const seek = { sourceId: snapshot.sourceId, selection: snapshot.controls.selection, action: 'seek', positionMs: 120 }
  current = 'Fixture B'
  assert.deepEqual(await windows('control', seek), { result: 'stale' })
  assert.equal(sent.length, 0)
  assert.equal((await windows('select', { sourceId: 'Fixture A' })).manual, true)
  assert.equal((await windows('snapshot', {})).sourceId, 'Fixture A')
  assert.deepEqual(await windows('control', { ...seek, positionMs: 145 }), { result: 'invalid' })
  assert.deepEqual(await windows('control', seek), { result: 'ok' })
  assert.deepEqual(sent.map(command => command.id), ['Fixture A'])
  ids = ['Fixture A', 'Fixture A', 'Fixture B']
  assert.deepEqual(await windows('control', seek), { result: 'stale' })
  unavailable = true
  assert.equal((await windows('snapshot', {})).status, 'unavailable')
  assert.equal(sent.length, 1)
})

test('Spotube defaults to paired native commands and fails closed when unpaired or offline', async () => {
  let online = true
  let paired = true
  const sent = []
  const sockets = []
  class MockSocket extends EventTarget {
    constructor(url, options) {
      super()
      assert.equal(url, 'ws://127.0.0.1:31471/control')
      assert.equal(options.headers['X-Device-Id'], 'shelfworn-antumi')
      sockets.push(this)
      queueMicrotask(() => {
        this.dispatchEvent(new Event('open'))
        this.dispatchEvent(new MessageEvent('message', {
          data: JSON.stringify(paired ? { type: 'playerState', state: { isPlaying: true } }
            : { type: 'waitingForPermission' })
        }))
      })
    }
    send(message) { sent.push(JSON.parse(message).command) }
    close() { this.closed = true }
  }
  const run = mediaServices({ dataDir: await temporary(), settings: { spotubeUrl: 'http://127.0.0.1:31471' },
    WebSocketImpl: MockSocket, fetchImpl: async url => {
      assert.equal(url, 'http://127.0.0.1:31471/health')
      return new Response(null, { status: online ? 200 : 503 })
    } })
  assert.equal((await run('spotube.status', {})).online, true)
  assert.equal((await run('spotube.control', { action: 'pause' })).ok, true)
  paired = false
  assert.equal((await run('spotube.control', { action: 'pause' })).waitingForPermission, true)
  online = false
  assert.equal((await run('spotube.status', {})).online, false)
  await assert.rejects(run('spotube.control', { action: 'pause' }), { code: 'unavailable' })
  assert.deepEqual(sent, [{ type: 'pause' }])
  assert.ok(sockets.every(socket => socket.closed))
})

test('Nuclear uses the configured loopback endpoint and stops when it goes offline', async () => {
  let online = true
  const writes = []
  const run = mediaServices({ dataDir: await temporary(), settings: { nuclearUrl: 'http://127.0.0.1:31412' },
    fetchImpl: async (url, options) => {
      const target = new URL(url)
      assert.equal(target.origin, 'http://127.0.0.1:31412')
      if (!online) return new Response(null, { status: 503 })
      if (options.method === 'POST') {
        writes.push([target.pathname, JSON.parse(options.body)])
        return Response.json({ ok: true })
      }
      const replies = { '/api/health': { status: 'ok' }, '/api/settings': { shuffle: false },
        '/api/queue': { currentIndex: -1, items: [] }, '/api/playback': { status: 'paused' },
        '/api/playlists': [] }
      return Response.json(replies[target.pathname])
    } })
  assert.equal((await run('nuclear.status', {})).online, true)
  assert.deepEqual((await run('nuclear.queue', {})).items, [])
  await run('nuclear.control', { action: 'shuffle', value: true })
  online = false
  assert.equal((await run('nuclear.status', {})).online, false)
  await assert.rejects(run('nuclear.control', { action: 'shuffle', value: false }), { code: 'unavailable' })
  assert.deepEqual(writes, [['/api/playback/shuffle', { enabled: true }]])
})
