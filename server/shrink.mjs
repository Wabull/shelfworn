// Covers for a telephone's screen and its data plan. Only loaded when the page is let outside.
import sharp from 'sharp'

const MOST = 50e6 // pixels: a scan at 600 dpi has 8 million, and a small file can say it has any number

/** @param {Buffer} bytes a picture @param {number} side its shorter side, at most, in pixels */
export async function shrink(bytes, side) {
  return { bytes: await sharp(bytes, { limitInputPixels: MOST }).rotate().resize(side, side, { fit: 'outside', withoutEnlargement: true }).webp({ quality: 80 }).toBuffer(), type: 'image/webp' }
}
