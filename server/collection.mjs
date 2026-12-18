// The owner's albums, read from the index B-Side keeps on this PC. Read only: nothing here writes,
// moves or downloads a file. The album ids are B-Side's own (its model builds them), so the DJ
// plays the album the page names.
import { readFile, stat } from 'node:fs/promises'
import { join } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'

/**
 * @typedef {{ id: string, title: string, artist: string, year: number | null, tracks: number, hasCover: boolean }} Album
 */

const HERE = fileURLToPath(new URL('..', import.meta.url))

/** Where B-Side's source (next to this folder) and its cache are; environment variables can say otherwise. */
export function places(env = process.env) {
  return {
    bside: env.BSIDE_DIR || join(HERE, '..', 'b-side'),
    index: env.BSIDE_INDEX || join(env.LOCALAPPDATA || '', 'B-Side', 'cache', 'library.json')
  }
}

/**
 * `count` albums that show the collection's breadth: the first of every artist, then the second,
 * and so on, kept in the library's own order (artist, then year).
 * @template {{ artist: string }} T
 * @param {T[]} albums
 * @param {number} count
 * @returns {T[]}
 */
export function pick(albums, count) {
  /** @type {Map<string, number>} */
  const seen = new Map()
  const ranked = albums.map((album, order) => {
    const round = seen.get(album.artist) ?? 0
    seen.set(album.artist, round + 1)
    return { album, order, round }
  })
  return ranked
    .sort((a, b) => a.round - b.round || a.order - b.order)
    .slice(0, count)
    .sort((a, b) => a.order - b.order)
    .map((x) => x.album)
}

const TYPES = { jpg: 'image/jpeg', jpeg: 'image/jpeg', png: 'image/png', webp: 'image/webp' }

/** The picture's type from its first bytes: a tag can lie about it, and so can a file name. */
export function imageType(/** @type {Buffer} */ b) {
  if (b[0] === 0xff && b[1] === 0xd8) return TYPES.jpg
  if (b.subarray(1, 4).toString('latin1') === 'PNG') return TYPES.png
  if (b.subarray(8, 12).toString('latin1') === 'WEBP') return TYPES.webp
  return null
}

/** A file OneDrive keeps only in the cloud has no blocks here, and opening it would download it. @param {string} path */
async function onThisPc(path) {
  const info = await stat(path).catch(() => null)
  if (!info) return { size: 0, missing: 'el archivo ya no está' }
  if (info.size > 0 && info.blocks === 0) return { size: 0, missing: 'está solo en la nube; marcalo en OneDrive como «Mantener siempre en este dispositivo»' }
  return { size: info.size, missing: null }
}

export async function openCollection(where = places()) {
  const { buildModel } = await import(pathToFileURL(join(where.bside, 'src/library/model.mjs')).href)
  const index = JSON.parse(await readFile(where.index, 'utf8'))
  const model = buildModel(index.files)

  /** @type {Album[]} */
  const albums = model.albums.map((/** @type {any} */ a) => ({ id: a.id, title: a.title, artist: a.artist, year: a.year, tracks: a.tracks, hasCover: Boolean(a.cover) }))

  return {
    albums,
    /** The cover's bytes, or null when there is none on this PC. @param {string} id */
    async cover(id) {
      const source = model.images.get(model.albumById.get(id)?.cover)
      if (!source) return null
      if ((await onThisPc(source.path)).missing) return null
      let bytes = await readFile(source.path)
      if (source.type === 'embedded') bytes = bytes.subarray(source.offset, source.offset + source.length)
      const type = imageType(bytes)
      return type ? { bytes, type } : null
    },
    /** An album's tracks, in the disc's order. @param {string} albumId */
    tracks: (albumId) => /** @type {string[]} */ (model.albumTracks.get(albumId) ?? []).map((id) => ({ id, title: /** @type {string} */ (model.trackById.get(id).title) })),
    /** Where a track is and its size, or why it cannot sound. Only ids the index knows have a place. @param {string} id */
    async audio(id) {
      const path = /** @type {string | undefined} */ (model.paths.get(id))
      if (!path) return null
      const { size, missing } = await onThisPc(path)
      return { path, size, missing: missing ?? (/\.flac$/i.test(path) ? null : 'no es FLAC') }
    }
  }
}
