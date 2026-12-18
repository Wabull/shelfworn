// The page, the albums, their covers and the DJ, on 127.0.0.1 only.
import { createServer } from 'node:http'
import { readFile } from 'node:fs/promises'
import { extname, join, normalize, sep } from 'node:path'
import { fileURLToPath } from 'node:url'
import { pick } from './collection.mjs'
import { askDj, djCall } from './dj.mjs'

const ROOT = fileURLToPath(new URL('..', import.meta.url))
const MOUNTS = { '/src/': 'src', '/vendor/three/': 'node_modules/three', '/': 'public' }
/** @type {Record<string, string>} */
const TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.glb': 'model/gltf-binary', '.svg': 'image/svg+xml', '.woff2': 'font/woff2' }

/** The file a URL path names, or null when it would leave its folder. @param {string} path */
export function fileFor(path, root = ROOT) {
  const mount = Object.keys(MOUNTS).find((m) => path.startsWith(m)) ?? '/'
  const base = join(root, MOUNTS[/** @type {keyof typeof MOUNTS} */ (mount)])
  const file = normalize(join(base, path === '/' ? 'index.html' : path.slice(mount.length)))
  return file.startsWith(base + sep) ? file : null
}

/**
 * @param {{ albums: import('./collection.mjs').Album[], cover: (id: string) => Promise<{ bytes: Buffer, type: string } | null> }} collection
 */
export function createApp(collection, { ask = askDj, onWindows = /** @type {(open: number) => void} */ (() => {}) } = {}) {
  let windows = 0
  return createServer(async (req, res) => {
    const send = (/** @type {number} */ status, /** @type {any} */ body, type = 'application/json; charset=utf-8', cache = 'no-store') => {
      res.writeHead(status, { 'content-type': type, 'cache-control': cache, 'x-content-type-options': 'nosniff' })
      res.end(type.startsWith('application/json') ? JSON.stringify(body) : body)
    }
    try {
      // Only this PC's own page: no other site, and no name that resolves here.
      const host = req.headers.host ?? ''
      const origin = req.headers.origin
      if (!/^(127\.0\.0\.1|localhost):\d+$/.test(host) || (origin !== undefined && origin !== `http://${host}`)) return send(403, { error: 'forbidden' })
      const url = new URL(req.url ?? '/', `http://${host}`)
      const path = decodeURIComponent(url.pathname)

      if (path.startsWith('/api/dj/')) {
        if (req.method !== 'POST') return send(405, { error: 'POST only' })
        let text = ''
        for await (const chunk of req) if ((text += chunk).length > 4096) return send(413, { error: 'too large' })
        const call = djCall(path.slice('/api/dj/'.length), text ? JSON.parse(text) : {})
        if (!call) return send(400, { error: { code: 'invalid', message: 'Pedido no permitido' } })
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
        return send(200, n === 'all' ? collection.albums : pick(collection.albums, Math.max(1, Number(n) || 20)))
      }
      if (path.startsWith('/api/cover/')) {
        const cover = await collection.cover(path.slice('/api/cover/'.length))
        return cover ? send(200, cover.bytes, cover.type, 'private, max-age=3600') : send(404, { error: 'no cover' })
      }
      const file = fileFor(path)
      const bytes = file && (await readFile(file).catch(() => null))
      return bytes && file ? send(200, bytes, TYPES[extname(file)] ?? 'application/octet-stream', 'no-cache') : send(404, { error: 'not found' })
    } catch (error) {
      console.error(error)
      if (!res.headersSent) send(error instanceof SyntaxError ? 400 : 500, { error: 'failed' })
    }
  })
}
