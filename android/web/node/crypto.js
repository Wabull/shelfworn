// The part of node:crypto that server/library/ uses. The browser's own SHA-1 only answers later, and the names of the discs are needed at once.

const turn = (/** @type {number} */ x, /** @type {number} */ n) => (x << n) | (x >>> (32 - n))

/** @param {Uint8Array} bytes */
export function sha1(bytes) {
  const size = ((bytes.length + 8) >> 6) + 1
  const words = new DataView(new ArrayBuffer(size * 64))
  new Uint8Array(words.buffer).set(bytes)
  words.setUint8(bytes.length, 0x80)
  words.setUint32(size * 64 - 8, Math.floor(bytes.length / 2 ** 29))
  words.setUint32(size * 64 - 4, bytes.length << 3)
  const state = [0x67452301, 0xefcdab89, 0x98badcfe, 0x10325476, 0xc3d2e1f0]
  const w = new Int32Array(80)
  for (let block = 0; block < size; block++) {
    let [a, b, c, d, e] = state
    for (let i = 0; i < 80; i++) {
      w[i] = i < 16 ? words.getInt32(block * 64 + i * 4) : turn(w[i - 3] ^ w[i - 8] ^ w[i - 14] ^ w[i - 16], 1)
      const [f, k] = i < 20 ? [(b & c) | (~b & d), 0x5a827999] : i < 40 ? [b ^ c ^ d, 0x6ed9eba1] : i < 60 ? [(b & c) | (b & d) | (c & d), 0x8f1bbcdc] : [b ^ c ^ d, 0xca62c1d6]
      const next = (turn(a, 5) + f + e + k + w[i]) | 0
      ;[a, b, c, d, e] = [next, a, turn(b, 30), c, d]
    }
    ;[a, b, c, d, e].forEach((v, i) => (state[i] = (state[i] + v) | 0))
  }
  const out = new DataView(new ArrayBuffer(20))
  state.forEach((v, i) => out.setInt32(i * 4, v))
  return new Uint8Array(out.buffer)
}

const hex = (/** @type {Uint8Array} */ bytes) => [...bytes].map((b) => b.toString(16).padStart(2, '0')).join('')

/** @param {string} name */
export function createHash(name) {
  if (name !== 'sha1') throw new Error(`no ${name} here`)
  let text = ''
  const hash = {
    update(/** @type {string} */ more) {
      text += more
      return hash
    },
    digest(/** @type {'hex' | 'base64url'} */ how) {
      const bytes = sha1(new TextEncoder().encode(text))
      return how === 'hex' ? hex(bytes) : btoa(String.fromCharCode(...bytes)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')
    }
  }
  return hash
}
export const randomBytes = (/** @type {number} */ n) => ({ toString: () => hex(crypto.getRandomValues(new Uint8Array(n))) })
