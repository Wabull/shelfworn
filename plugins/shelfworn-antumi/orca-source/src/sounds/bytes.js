// What every format here is read from, and what it becomes: packets for the browser's decoder, or
// the sound itself. All pure: node --test checks them.

/** `read` can give less than it was asked for; less than a byte, only at the end. @typedef {{ total: number, read: (from: number, size?: number) => Promise<Uint8Array<ArrayBuffer>> }} Bytes */
/** A packet for the decoder, or one piece of sound, a channel after another. @typedef {Uint8Array<ArrayBuffer> | Float32Array<ArrayBuffer>[]} Piece */
/**
 * `samples`: how many there are to hear, without what the encoder added; Infinity when the file does not say.
 * `config`: for the decoder, or null when there is nothing to decode. `from`: the pieces from a little
 * before a sample, and how many samples come out `early`.
 * @typedef {{ rate: number, channels: number, samples: number, config: AudioDecoderConfig | null,
 *   from: (sample: number) => Promise<{ early: number, pieces: AsyncIterable<Piece[]> }> }} Sound
 */

/** @param {Uint8Array} a @param {Uint8Array} b */
export function join(a, b) {
  const both = new Uint8Array(a.length + b.length)
  both.set(a)
  both.set(b, a.length)
  return both
}
/** All that was asked for, or up to the end. @param {Bytes} file @param {number} from @param {number} size */
export async function whole(file, from, size) {
  let got = new Uint8Array(0)
  while (got.length < size && from + got.length < file.total) {
    const more = await file.read(from + got.length, size - got.length)
    if (!more.length) break
    got = got.length ? join(got, more) : more
  }
  return got.subarray(0, size)
}
export const text = (/** @type {Uint8Array} */ b, /** @type {number} */ from, /** @type {number} */ to) => String.fromCharCode(...b.subarray(from, to))
export const view = (/** @type {Uint8Array} */ b) => new DataView(b.buffer, b.byteOffset, b.byteLength)
