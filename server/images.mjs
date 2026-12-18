const TYPES = { jpg: 'image/jpeg', png: 'image/png', webp: 'image/webp' }

/** The picture's type from its first bytes: a tag can lie about it, and so can a file name. */
export function imageType(/** @type {Buffer} */ b) {
  if (b[0] === 0xff && b[1] === 0xd8) return TYPES.jpg
  if (b.subarray(1, 4).toString('latin1') === 'PNG') return TYPES.png
  if (b.subarray(8, 12).toString('latin1') === 'WEBP') return TYPES.webp
  return null
}
