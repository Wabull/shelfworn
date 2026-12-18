// The page, the albums, their covers and the DJ, on 127.0.0.1 only.
import { createHash } from 'node:crypto'
import { createServer } from 'node:http'
import { createReadStream } from 'node:fs'
import { readFile, stat } from 'node:fs/promises'
import { pipeline } from 'node:stream/promises'
import { promisify } from 'node:util'
import { brotliCompress, gzip } from 'node:zlib'
import { extname, join, normalize, sep } from 'node:path'
import { fileURLToPath } from 'node:url'
import { freeOnCard } from './card.mjs'
import { pick } from './collection.mjs'
import { askDj, djCall } from './dj.mjs'

const ROOT = fileURLToPath(new URL('..', import.meta.url))
const MOUNTS = { '/src/': 'src', '/vendor/three/': 'node_modules/three', '/': 'public' }
/** @type {Record<string, string>} */
const TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.glb': 'model/gltf-binary', '.svg': 'image/svg+xml', '.woff2': 'font/woff2' }

/** What only this PC's own page is for: orders to AIMP, its graphics card, and how the server knows when to stop. */
const HERE_ONLY = /^\/api\/(dj\/|card$|alive$)/
/** The sides a cover is made smaller to for the page outside, in pixels. */
const SIZES = ['512', '1024']
const WEEK = 'private, max-age=604800'
const squeeze = { br: promisify(brotliCompress), gzip: promisify(gzip) }

/** The file a URL path names, or null when it would leave its folder. @param {string} path */
export function fileFor(path, root = ROOT) {
  const mount = Object.keys(MOUNTS).find((m) => path.startsWith(m)) ?? '/'
  const base = join(root, MOUNTS[/** @type {keyof typeof MOUNTS} */ (mount)])
  const file = normalize(join(base, path === '/' ? 'index.html' : path.slice(mount.length)))
  return file.startsWith(base + sep) ? file : null
}

/** The bytes a Range header asks for out of `size`, or null when it makes no sense. @param {string | undefined} range @param {number} size */
export function rangeOf(range, size) {
  if (range === undefined) return { from: 0, to: size - 1 }
  const [, a, b] = /^bytes=(\d*)-(\d*)$/.exec(range) ?? []
  if (!a && !b) return null
  const from = a ? Number(a) : Math.max(0, size - Number(b))
  const to = a && b ? Math.min(Number(b), size - 1) : size - 1
  return from <= to && from < size ? { from, to } : null
}

/**
 * @param {{ albums: import('./collection.mjs').Album[], cover: (id: string) => Promise<{ bytes: Buffer, type: string } | null>,
 *   tracks: (albumId: string) => { id: string, title: string, seconds: number }[], audio: (id: string) => Promise<{ path: string, size: number, missing: string | null } | null> }} collection
 * @param {object} [options]
 * @param {typeof askDj} [options.ask] @param {string} [options.output] @param {typeof freeOnCard} [options.card] @param {(open: number) => void} [options.onWindows]
 * @param {string} [options.outside] the one name, besides this PC's own, the page answers to; only to look and listen
 * @param {(bytes: Buffer, side: number) => Promise<{ bytes: Buffer, type: string }>} [options.shrink]
 */
export function createApp(collection, { ask = askDj, output = 'direct', card = freeOnCard, onWindows = () => {}, outside = '', shrink } = {}) {
  let windows = 0
  /** Squeezed files and small covers, as they were sent. @type {Map<string, Promise<any>>} */
  const made = new Map()
  const once = (/** @type {string} */ key, /** @type {() => Promise<any>} */ make) => {
    const was = made.get(key)
    if (was) return was
    const is = make()
    made.set(key, is)
    is.catch(() => made.delete(key))
    if (made.size > 400) made.delete(/** @type {string} */ (made.keys().next().value))
    return is
  }
  return createServer(async (req, res) => {
    const send = (/** @type {number} */ status, /** @type {any} */ body, type = 'application/json; charset=utf-8', cache = 'no-store') => {
      res.writeHead(status, { 'content-type': type, 'cache-control': cache, 'x-content-type-options': 'nosniff' })
      res.end(type.startsWith('application/json') ? JSON.stringify(body) : body)
    }
    try {
      // Only this PC's own page, and the one name allowed outside: no other site, and no other name that resolves here.
      const host = req.headers.host ?? ''
      const origin = req.headers.origin
      const away = outside !== '' && host === outside
      if (!(away || /^(127\.0\.0\.1|localhost):\d+$/.test(host)) || (origin !== undefined && origin !== `${away ? 'https' : 'http'}://${host}`)) return send(403, { error: 'forbidden' })
      const url = new URL(req.url ?? '/', `http://${host}`)
      const path = decodeURIComponent(url.pathname)

      if (away && HERE_ONLY.test(path)) return send(403, { error: 'only_here' })
      /** Over a telephone's connection every byte counts. @param {Buffer | string} body @param {string} type @param {string} tag what it is, and which version */
      const squeezed = async (body, type, tag) => {
        const how = away ? /** @type {const} */ (['br', 'gzip']).find((h) => new RegExp(`\\b${h}\\b`).test(String(req.headers['accept-encoding']))) : undefined
        const bytes = how ? await once(`${how} ${tag}`, () => squeeze[how](body)) : body
        res.writeHead(200, { 'content-type': type, 'cache-control': 'no-cache', etag: `"${tag}"`, 'x-content-type-options': 'nosniff', ...(how ? { 'content-encoding': how, vary: 'accept-encoding' } : {}) })
        res.end(bytes)
      }

      if (path.startsWith('/api/dj/')) {
        if (req.method !== 'POST') return send(405, { error: 'POST only' })
        let text = ''
        for await (const chunk of req) if ((text += chunk).length > 4096) return send(413, { error: 'too large' })
        const call = djCall(path.slice('/api/dj/'.length), text ? JSON.parse(text) : {})
        if (!call) return send(400, { error: { code: 'not_allowed' } })
        const out = await ask(call)
        return send(out.status, out.body)
      }
      if (req.method !== 'GET') return send(405, { error: 'GET only' })
      if (path === '/api/alive') {
        // Held open for as long as the window is: how the server knows it can stop.
        res.writeHead(200, { 'content-type': 'text/event-stream', 'cache-control': 'no-store' })
        res.write(': here\n\n')
        onWindows(++windows)
        res.on('close', () => onWindows(--windows))
        return
      }
      if (path === '/api/albums') {
        const n = url.searchParams.get('n')
        const text = JSON.stringify(Number(n) > 0 ? pick(collection.albums, Number(n)) : collection.albums)
        return await squeezed(text, 'application/json; charset=utf-8', `albums-${createHash('sha1').update(text).digest('hex').slice(0, 16)}`)
      }
      if (path.startsWith('/api/cover/')) {
        const id = path.slice('/api/cover/'.length)
        const size = url.searchParams.get('size')
        if (size && !(shrink && SIZES.includes(size))) return send(400, { error: 'no such size' })
        const cover = await (size && shrink ? once(`${size} ${id}`, async () => {
          const whole = await collection.cover(id)
          return whole && shrink(whole.bytes, Number(size))
        }) : collection.cover(id))
        return cover ? send(200, cover.bytes, cover.type, size ? WEEK : 'private, max-age=3600') : send(404, { error: 'no cover' })
      }
      if (path === '/api/card') return send(200, { free: await card() })
      if (path === '/api/config') return send(200, away ? { output: 'direct', away } : { output, away })
      if (path.startsWith('/api/tracks/')) return send(200, collection.tracks(path.slice('/api/tracks/'.length)))
      if (path.startsWith('/api/audio/')) {
        const track = await collection.audio(path.slice('/api/audio/'.length))
        if (!track) return send(404, { error: 'file_gone' })
        if (track.missing) return send(409, { error: track.missing })
        const range = rangeOf(req.headers.range, track.size)
        if (!range) {
          res.writeHead(416, { 'content-range': `bytes */${track.size}` }).end()
          return
        }
        res.writeHead(req.headers.range ? 206 : 200, {
          'content-type': 'audio/flac', 'content-length': range.to - range.from + 1, 'accept-ranges': 'bytes', 'cache-control': 'no-store', 'x-content-type-options': 'nosniff',
          ...(req.headers.range ? { 'content-range': `bytes ${range.from}-${range.to}/${track.size}` } : {})
        })
        // A listener that leaves half way is not a fault.
        await pipeline(createReadStream(track.path, { start: range.from, end: range.to }), res).catch(() => {})
        return
      }
      const file = fileFor(path)
      const info = file ? await stat(file).catch(() => null) : null
      if (!file || !info?.isFile()) return send(404, { error: 'not found' })
      const tag = `${path} ${info.size} ${Math.round(info.mtimeMs)}`.replace(/[^\x21\x23-\x7e]/g, '_')
      if (req.headers['if-none-match']?.includes(`"${tag}"`)) return res.writeHead(304, { 'cache-control': 'no-cache', etag: `"${tag}"` }).end()
      return await squeezed(await readFile(file), TYPES[extname(file)] ?? 'application/octet-stream', tag)
    } catch (error) {
      console.error(error)
      if (!res.headersSent) send(error instanceof SyntaxError ? 400 : 500, { error: 'failed' })
    }
  })
}
