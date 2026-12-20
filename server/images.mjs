const TYPES = { jpg: 'image/jpeg', png: 'image/png', webp: 'image/webp' }

/** The picture's type from its first bytes: a tag can lie about it, and so can a file name. */
export function imageType(/** @type {Buffer} */ b) {
  const says = b.toString('latin1', 0, 12)
  if (says.startsWith('\xff\xd8\xff')) return TYPES.jpg
  if (says.startsWith('\x89PNG\r\n\x1a\n')) return TYPES.png
  if (/^RIFF[^]{4}WEBP/.test(says)) return TYPES.webp
  return null
}
