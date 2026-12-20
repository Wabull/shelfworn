// A worker: turns a cover into the disc's print and the spine's label away from the page's own
// thread, so a case coming into view never holds a frame back.
import { blankCover, bookletPage, bookletPages, discPrint, spineLabel, trackList } from './art.js'

/** @typedef {import('./art.js').Album} Album */

/** @param {Album} album @param {number} size its shorter side, at most @param {boolean} reduced whether to ask for one already made small @returns {Promise<{ image: ImageBitmap | OffscreenCanvas, native: number, blind?: boolean }>} `blind`: it has a cover that cannot be seen now */
async function cover(album, size, reduced) {
  const res = album.hasCover ? await fetch(`/api/cover/${album.id}${reduced ? `?size=${size > 512 ? 1024 : 512}` : ''}`) : null
  if (!res?.ok) return { image: blankCover(album), native: 4096, blind: album.hasCover } // drawn here, so never coarse
  const image = await createImageBitmap(await res.blob())
  const native = Math.min(image.width, image.height)
  const k = size / native
  if (k >= 1) return { image, native }
  const small = await createImageBitmap(image, { resizeWidth: Math.round(image.width * k), resizeHeight: Math.round(image.height * k), resizeQuality: 'high' })
  image.close()
  return { image: small, native }
}

/** A picture as plain numbers, with its alpha apart from its colour: it goes to the card as it is, and in parts. @typedef {{ data: Uint8ClampedArray<ArrayBuffer>, width: number, height: number }} Pixels */
/** @param {OffscreenCanvas} c @returns {Pixels} */
function still(c) {
  const { data, width, height } = /** @type {OffscreenCanvasRenderingContext2D} */ (c.getContext('2d')).getImageData(0, 0, c.width, c.height)
  return { data, width, height }
}

addEventListener('message', async (/** @type {MessageEvent<{ job: number, album: Album, least: number, most: number, label: number, titles?: string[], quiet?: number[], wide?: number, small?: boolean, song?: { title: string, lines: string[] }, page?: Parameters<typeof bookletPage>[2] }>} */ { data }) => {
  const { job, album, least, most, label, titles, quiet, wide, small = false } = data
  const { image, native, blind = false } = await cover(album, most, small).catch(() => ({ image: blankCover(album), native: 4096, blind: false }))
  if (data.song) return postMessage({ job, ...bookletPages(image, album, data.song.title, data.song.lines) })
  if (data.page !== undefined) {
    const art = bookletPage(image, album, data.page, most)
    return postMessage({ job, art }, { transfer: [art.data.buffer] })
  }
  if (titles) {
    const { list, lengths, vivid } = trackList(image, album, titles, wide, quiet)
    const ink = still(list)
    return postMessage({ job, ink, lengths, vivid }, { transfer: [ink.data.buffer] })
  }
  const print = still(discPrint(image, album, Math.max(least, Math.min(most, image.width, image.height))))
  const spine = label ? still(spineLabel(image, album, label)) : null
  postMessage({ job, print, spine, native, blind }, { transfer: [print, spine].flatMap((p) => (p ? [p.data.buffer] : [])) })
})
