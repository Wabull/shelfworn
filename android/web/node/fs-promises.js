// The part of node:fs/promises that server/library/ uses. What is under DATA is the app's own and is kept by the
// WebView; everything else is the person's music, which the Android half only lets be read.
import { Buffer } from 'buffer/index.js'

export const DATA = '/data'
const isOurs = (/** @type {string} */ path) => path.startsWith(`${DATA}/`)
const HEAD = 64 * 1024 // what server/library/tags.mjs reads at once from the start of a file
const FRESH = 3000 // milliseconds a folder's listing answers for its files: a scan asks about each just after it

/** @typedef {import('../bridge.js').Stat} Stat */
/**
 * Where the bytes are. `head`: the start of a file, and how long the whole of it is.
 * @typedef {{
 *   list: (path: string) => Promise<(Stat & { name: string })[]>, stat: (path: string) => Promise<Stat>,
 *   read: (path: string, from: number, length: number) => Promise<{ bytes: Uint8Array, size: number }>
 * }} Music each fails with an error that has Node's `code`
 * @typedef {{ get: (path: string) => Promise<Uint8Array | string | undefined>, put: (path: string, what: Uint8Array | string) => Promise<void>, move: (from: string, to: string) => Promise<void>, remove: (path: string) => Promise<void> }} Store
 */
/** @type {{ music: Music, store: Store }} */
let from
export const use = (/** @type {typeof from} */ places) => void (from = places)

export const trouble = (/** @type {string} */ code, /** @type {string} */ path) => Object.assign(new Error(`${code}: ${path}`), { code })

/** By folder, what its listing said of its files. @type {Map<string, Map<string, Stat>>} */
const listed = new Map()

/** `blocks`: never none, which would say that it lies in the cloud. @param {Stat} s */
const statsOf = ({ dir, size, mtime }) => ({ size, mtimeMs: mtime, blocks: 1, isFile: () => !dir, isDirectory: () => dir })

export async function readdir(/** @type {string} */ path) {
  const entries = await from.music.list(path)
  listed.set(path, new Map(entries.map((e) => [e.name, e])))
  setTimeout(() => listed.delete(path), FRESH)
  return entries.map((e) => ({ name: e.name, isDirectory: () => e.dir, isSymbolicLink: () => false }))
}

export async function stat(/** @type {string} */ path) {
  if (isOurs(path)) {
    const what = await from.store.get(path)
    if (what === undefined) throw trouble('ENOENT', path)
    return statsOf({ dir: false, size: what.length, mtime: 0 })
  }
  const cut = path.lastIndexOf('/')
  const said = listed.get(path.slice(0, cut))?.get(path.slice(cut + 1))
  return statsOf(said ?? await from.music.stat(path))
}
export const access = (/** @type {string} */ path) => stat(path).then(() => {})
// There are no links here: everything is where it says.
export const realpath = async (/** @type {string} */ path) => path
export const readlink = async (/** @type {string} */ path) => Promise.reject(trouble('EINVAL', path))

/** For reading, a piece at a time. @param {string} path */
export async function open(path) {
  const whole = isOurs(path) ? await from.store.get(path) : null
  if (whole === undefined) throw trouble('ENOENT', path)
  const own = typeof whole === 'string' ? Buffer.from(whole) : whole
  const { bytes: head, size } = own ? { bytes: own, size: own.length } : await from.music.read(path, 0, HEAD)
  return {
    stat: async () => statsOf({ dir: false, size, mtime: 0 }),
    /** @param {Uint8Array} into @param {number} at @param {number} length @param {number} pos */
    async read(into, at, length, pos) {
      const to = Math.min(pos + length, size)
      if (to <= pos) return { bytesRead: 0 }
      const bytes = to <= head.length ? head.subarray(pos, to) : (await from.music.read(path, pos, to - pos)).bytes
      into.set(bytes, at)
      return { bytesRead: bytes.length }
    },
    close: async () => {}
  }
}

export async function readFile(/** @type {string} */ path, /** @type {string} */ how = '') {
  const what = await from.store.get(path)
  if (what === undefined) throw trouble('ENOENT', path)
  if (how) return typeof what === 'string' ? what : new TextDecoder().decode(what)
  return Buffer.from(/** @type {string} */ (what))
}
export const writeFile = (/** @type {string} */ path, /** @type {Uint8Array | string} */ what) => from.store.put(path, what)
export const rename = (/** @type {string} */ path, /** @type {string} */ to) => from.store.move(path, to)
export const rm = (/** @type {string} */ path) => from.store.remove(path)
export const mkdir = async () => {}
