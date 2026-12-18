import assert from 'node:assert/strict'
import { readFileSync, statSync } from 'node:fs'
import { request } from 'node:http'
import { after, before, test } from 'node:test'
import { fileURLToPath } from 'node:url'
import { createApp, fileFor, rangeOf } from '../server/app.mjs'
import { imageType, pick } from '../server/collection.mjs'
import { askDj, djCall } from '../server/dj.mjs'

const TONE = fileURLToPath(new URL('tone.flac', import.meta.url))
const albums = ['a1 A', 'a2 A', 'a3 A', 'b1 B', 'c1 C', 'c2 C'].map((s) => ({ id: s.split(' ')[0], artist: s.split(' ')[1], title: s, year: null, tracks: 1, hasCover: true }))
/** @type {any[]} */
const asked = []
/** @type {number[]} */
const counts = []
const server = createApp(
  {
    tracks: (id) => (id === 'a1' ? [{ id: 't1', title: 'One', seconds: 1 }] : []),
    audio: async (id) => {
      if (id === 'cloud') return { path: '', size: 0, missing: 'cloud_only' }
      return id === 't1' ? { path: TONE, size: statSync(TONE).size, missing: null } : null
    },
    albums, cover: async (id) => (id === 'a1' ? { bytes: Buffer.from([0xff, 0xd8, 1]), type: 'image/jpeg' } : null)
  },
  { ask: async (call) => (asked.push(call), { status: 200, body: { data: {} } }), card: async () => 1234, onWindows: (n) => counts.push(n) }
)
let port = 0
before(() => new Promise((resolve) => server.listen(0, '127.0.0.1', () => {
  port = /** @type {import('node:net').AddressInfo} */ (server.address()).port
  resolve(undefined)
})))
after(() => (server.close(), server.closeAllConnections()))

/** @param {string} path @param {{ method?: string, headers?: Record<string, string>, body?: string }} [options] @returns {Promise<any>} */
const get = (path, { method = 'GET', headers = {}, body } = {}) =>
  new Promise((resolve, reject) => {
    const req = request({ host: '127.0.0.1', port, path, method, headers }, (res) => {
      /** @type {Buffer[]} */
      const parts = []
      res.on('data', (d) => parts.push(d))
      res.on('end', () => resolve({ status: res.statusCode, type: res.headers['content-type'], range: res.headers['content-range'], bytes: Buffer.concat(parts) }))
    })
    req.on('error', reject)
    req.end(body)
  })

test('few albums still show every artist', () => {
  assert.deepEqual(pick(albums, 3).map((a) => a.id), ['a1', 'b1', 'c1'])
  assert.deepEqual(pick(albums, 4).map((a) => a.id), ['a1', 'a2', 'b1', 'c1'])
  assert.equal(pick(albums, 99).length, 6)
})

test('a picture is known by its bytes', () => {
  assert.equal(imageType(Buffer.from([0xff, 0xd8, 0xff])), 'image/jpeg')
  assert.equal(imageType(Buffer.from('\x89PNG\r\n', 'latin1')), 'image/png')
  assert.equal(imageType(Buffer.from('RIFF1234WEBP')), 'image/webp')
  assert.equal(imageType(Buffer.from('<svg onload=x>')), null)
})

test('the page is told how much of the card is free', async () => {
  assert.deepEqual(JSON.parse(String((await get('/api/card')).bytes)), { free: 1234 })
})

test('the page can only play, pause and ask', () => {
  assert.deepEqual(djCall('now', {}), { tool: 'now_playing', args: {} })
  assert.deepEqual(djCall('play', { albumId: 'x1', volume: 3 }), { tool: 'play', args: { albumId: 'x1' } })
  assert.deepEqual(djCall('play', { albumId: 'x1', trackId: 't2' }), { tool: 'play', args: { albumId: 'x1', trackId: 't2' } })
  assert.deepEqual(djCall('volume', { level: 40 }), { tool: 'set_volume', args: { level: 40 } })
  assert.deepEqual(djCall('control', { action: 'pause' }), { tool: 'control', args: { action: 'pause' } })
  for (const [name, input] of /** @type {[string, any][]} */ ([['play', {}], ['play', { albumId: '../x' }], ['play', { albumId: 'x1', trackId: '../x' }], ['control', { action: 'stop' }], ['set_volume', { level: 100 }], ['volume', { level: 101 }], ['volume', { level: '5' }], ['constructor', {}]])) assert.equal(djCall(name, input), null)
})

test('a closed B-Side is an answer, not a crash', async () => {
  const out = await askDj({ tool: 'now_playing', args: {} }, async () => { throw new Error('refused') })
  assert.equal(out.status, 503)
})

test('files stay inside their folders', () => {
  assert.ok(fileFor('/'))
  assert.ok(fileFor('/src/main.js'))
  for (const path of ['/../package.json', '/src/../../x', '/src/..\\..\\x', '/vendor/three/../../package.json']) assert.equal(fileFor(path), null, path)
})

test('albums and covers', async () => {
  assert.equal(JSON.parse((await get('/api/albums?n=2')).bytes).length, 2)
  assert.equal(JSON.parse((await get('/api/albums?n=all')).bytes).length, 6)
  assert.equal((await get('/api/cover/a1')).type, 'image/jpeg')
  assert.equal((await get('/api/cover/zz')).status, 404)
})

test('a range is what is asked for, inside the file', () => {
  assert.deepEqual(rangeOf(undefined, 10), { from: 0, to: 9 })
  assert.deepEqual(rangeOf('bytes=2-4', 10), { from: 2, to: 4 })
  assert.deepEqual(rangeOf('bytes=7-99', 10), { from: 7, to: 9 })
  assert.deepEqual(rangeOf('bytes=-3', 10), { from: 7, to: 9 })
  for (const bad of ['bytes=10-', 'bytes=5-2', 'bytes=-', 'lines=1-2', 'bytes=1-2,4-5']) assert.equal(rangeOf(bad, 10), null, bad)
})

test('a track is served by parts, and only a track of the collection', async () => {
  const file = readFileSync(TONE)
  const part = await get('/api/audio/t1', { headers: { range: 'bytes=10-19' } })
  assert.equal(part.status, 206)
  assert.equal(part.range, `bytes 10-19/${file.length}`)
  assert.deepEqual(part.bytes, file.subarray(10, 20))
  assert.equal((await get('/api/audio/t1')).bytes.length, file.length)
  assert.equal((await get('/api/audio/t1', { headers: { range: 'bytes=99999999-' } })).status, 416)
  for (const id of ['nope', '..%2F..%2Fpackage.json', 'C:%5Cx.flac']) assert.equal((await get(`/api/audio/${id}`)).status, 404, id)
  const cloud = await get('/api/audio/cloud')
  assert.equal(cloud.status, 409)
  assert.match(JSON.parse(cloud.bytes).error, /cloud_only/)
  assert.equal((await get('/api/audio/t1', { method: 'DELETE' })).status, 405)
})

test('other sites and other names are turned away', async () => {
  const body = JSON.stringify({ albumId: 'a1' })
  assert.equal((await get('/api/albums', { headers: { host: 'evil.example:80' } })).status, 403)
  assert.equal((await get('/api/dj/play', { method: 'POST', headers: { origin: 'https://evil.example' }, body })).status, 403)
  assert.equal(asked.length, 0)
  assert.equal((await get('/api/dj/play', { method: 'POST', headers: { origin: `http://127.0.0.1:${port}` }, body })).status, 200)
  assert.deepEqual(asked, [{ tool: 'play', args: { albumId: 'a1' } }])
})

test('the server knows when its last window closes', async () => {
  const req = request({ host: '127.0.0.1', port, path: '/api/alive' })
  await new Promise((resolve) => req.on('response', (res) => res.once('data', resolve)).end())
  assert.deepEqual(counts, [1])
  req.destroy()
  while (counts.length < 2) await new Promise((resolve) => setTimeout(resolve, 5))
  assert.deepEqual(counts, [1, 0])
})
