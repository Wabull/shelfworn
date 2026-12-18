// A worker: turns a cover into the disc's print and the spine's label away from the page's own
// thread, so a case coming into view never holds a frame back.
import { blankCover, discPrint, spineLabel, trackList } from './art.js'

/** @typedef {import('./art.js').Album} Album */

/** @param {Album} album @param {number} size its shorter side, at most @returns {Promise<{ image: ImageBitmap | OffscreenCanvas, native: number }>} */
async function cover(album, size) {
  const res = album.hasCover ? await fetch(`/api/cover/${album.id}`) : null
  if (!res?.ok) return { image: blankCover(album), native: 4096 } // drawn here, so never coarse
  const image = await createImageBitmap(await res.blob())
  const native = Math.min(image.width, image.height)
  const k = size / native
  if (k >= 1) return { image, native }
  const small = await createImageBitmap(image, { resizeWidth: Math.round(image.width * k), resizeHeight: Math.round(image.height * k), resizeQuality: 'high' })
  image.close()
  return { image: small, native }
}

// Alpha apart from colour: the label's torn edge would darken otherwise.
const still = (/** @type {OffscreenCanvas} */ c) => createImageBitmap(c, { premultiplyAlpha: 'none' })

addEventListener('message', async (/** @type {MessageEvent<{ job: number, album: Album, least: number, most: number, label: number, titles?: string[], wide?: number }>} */ { data }) => {
  const { job, album, least, most, label, titles, wide } = data
  const { image, native } = await cover(album, most).catch(() => ({ image: blankCover(album), native: 4096 }))
  if (titles) {
    const { list, lengths, vivid } = trackList(image, album, titles, wide)
    const ink = await still(list)
    return postMessage({ job, ink, lengths, vivid }, { transfer: [ink] })
  }
  const print = await still(discPrint(image, album, Math.max(least, Math.min(most, image.width, image.height))))
  const spine = label ? await still(spineLabel(image, album, label)) : null
  postMessage({ job, print, spine, native }, { transfer: spine ? [print, spine] : [print] })
})
