// Apple Lossless, which no browser but Safari's reads: each packet is worked out here, sample by
// sample, to exactly what went in. Written after what Apple published of it (Apache 2.0, see
// licenses/alac.txt). Pure: node --test checks it against ffmpeg.

/** @typedef {{ perPacket: number, depth: number, pb: number, mb: number, kb: number, channels: number, rate: number }} Cookie */
/** What the file says of its packets. @param {Uint8Array} b the inside of its `alac` box @returns {Cookie} */
export function alacConfig(b) {
  if (b.length < 28) throw new Error('unreadable')
  const v = new DataView(b.buffer, b.byteOffset + 4, 24)
  return { perPacket: v.getUint32(0), depth: v.getUint8(5), pb: v.getUint8(6), mb: v.getUint8(7), kb: v.getUint8(8), channels: v.getUint8(9), rate: v.getUint32(20) }
}

/** Where each channel of a packet goes, in the order everyone else has them: left, right, middle, lowest, behind. */
const PLACES = [[], [0], [0, 1], [2, 0, 1], [2, 0, 1, 3], [2, 0, 1, 3, 4], [2, 0, 1, 4, 5, 3], [2, 0, 1, 4, 5, 6, 3], [2, 6, 7, 0, 1, 4, 5, 3]]
const [SINGLE, PAIR, LOWEST, DATA, FILL, END] = [0, 1, 3, 4, 6, 7]

/** Bits out of a packet, the first first. @param {Uint8Array} b */
function reader(b) {
  let at = 0
  const end = b.length * 8
  return {
    /** The next 32, without going past them. */
    peek() {
      const i = at >> 3
      const s = at & 7
      const high = ((b[i] << 24) | (b[i + 1] << 16) | (b[i + 2] << 8) | b[i + 3]) >>> 0
      return s ? ((high << s) | (b[i + 4] >> (8 - s))) >>> 0 : high
    },
    skip(/** @type {number} */ n) {
      at += n
    },
    /** @param {number} n up to 32 */
    bits(n) {
      if (at + n > end) throw new Error('unreadable')
      const v = n ? this.peek() >>> (32 - n) : 0
      at += n
      return v
    },
    /** With its sign. @param {number} n */
    signed(n) {
      return (this.bits(n) << (32 - n)) >> (32 - n)
    },
    align() {
      at = (at + 7) & ~7
    },
    over: () => at > end,
    at: () => at,
    to(/** @type {number} */ bit) {
      at = bit
    }
  }
}

/** A number written as so many ones and what is left of it. @param {ReturnType<typeof reader>} from @param {number} k @param {number} whole bits of one too large for that */
function rice(from, k, whole) {
  const next = from.peek()
  const ones = Math.clz32(~next)
  if (ones >= 9) {
    from.skip(9)
    return from.bits(whole)
  }
  from.skip(ones + 1)
  if (k === 1) return ones
  const rest = from.peek() >>> (32 - k)
  const base = ones * ((1 << k) - 1)
  from.skip(rest < 2 ? k - 1 : k)
  return rest < 2 ? base : base + rest - 1
}

/** What the guesses were off by. @param {ReturnType<typeof reader>} from @param {Int32Array} out @param {number} n @param {number} pb @param {Cookie} cookie @param {number} bits */
function misses(from, out, n, pb, { mb: first, kb }, bits) {
  let mean = first
  let zero = 0
  for (let i = 0; i < n; ) {
    const v = rice(from, Math.min(kb, 31 - Math.clz32((mean >> 9) + 3)), bits) + zero
    out[i++] = v & 1 ? -((v + 1) / 2) : v / 2
    mean = v - zero > 0xffff ? 0xffff : pb * v + mean - ((pb * mean) >> 9)
    zero = 0
    if (mean < 128 && i < n) {
      const k = Math.min(kb, Math.clz32(mean) - 24 + ((mean + 16) >> 6))
      const run = rice(from, k, 16)
      if (i + run > n) throw new Error('unreadable')
      out.fill(0, i, i + run)
      i += run
      zero = run < 0xffff ? 1 : 0
      mean = 0
    }
    if (from.over()) throw new Error('unreadable')
  }
}

/** The sound, from what each guess was off by: each sample is guessed from the ones before it, and the guess learns. @param {Int32Array} a worked out in place @param {number} n @param {Int16Array | null} learned null: each is as the one before @param {number} bits @param {number} shift */
function guess(a, n, learned, bits, shift) {
  const s = 32 - bits
  const order = learned ? learned.length : 0
  if (learned && !order) return
  for (let i = 1; i < (learned ? Math.min(n, order + 1) : n); i++) a[i] = ((a[i] + a[i - 1]) << s) >> s
  if (!learned) return
  const half = shift ? 1 << (shift - 1) : 0
  for (let i = order + 1; i < n; i++) {
    const top = a[i - order - 1]
    let sum = half
    for (let k = 0; k < order; k++) sum = (sum + Math.imul(learned[k], a[i - 1 - k] - top)) | 0
    const miss = a[i]
    let left = miss
    for (let k = order - 1, way = Math.sign(miss); k >= 0 && left * way > 0; k--) {
      const apart = top - a[i - 1 - k]
      const sign = Math.sign(apart) * way
      learned[k] -= sign
      left -= (order - k) * ((sign * apart) >> shift)
    }
    a[i] = ((miss + top + (sum >> shift)) << s) >> s
  }
}

/** A reader of packets: each gives a piece of sound, a channel after another. @param {Cookie} cookie @returns {(packet: Uint8Array) => Float32Array<ArrayBuffer>[]} */
export function alacDecoder(cookie) {
  const { perPacket, depth, channels, kb } = cookie
  if (!kb || kb > 31) throw new Error('unreadable')
  if (!channels || channels > 8 || ![16, 20, 24, 32].includes(depth) || perPacket > 1 << 16) throw new Error('format')
  const scale = 2 ** -(depth - 1)
  const buffers = [new Int32Array(perPacket), new Int32Array(perPacket)]

  return (packet) => {
    const from = reader(packet)
    /** @type {Float32Array<ArrayBuffer>[]} */
    const planes = new Array(channels)
    for (let channel = 0; channel < channels; ) {
      const kind = from.bits(3)
      if (kind === END) break
      if (kind === FILL || kind === DATA) {
        // Nothing to hear.
        if (kind === DATA) from.skip(4)
        const aligned = kind === DATA && from.bits(1)
        const most = kind === DATA ? 255 : 15
        let size = from.bits(kind === DATA ? 8 : 4)
        if (size === most) size += from.bits(8) - (kind === FILL ? 1 : 0)
        if (aligned) from.align()
        from.skip(size * 8)
        continue
      }
      const here = kind === PAIR ? 2 : 1
      if (![SINGLE, PAIR, LOWEST].includes(kind) || channel + here > channels) throw new Error('unreadable')
      from.skip(16)
      const short = from.bits(1)
      const low = from.bits(2) * 8 // bits of each sample written as they are
      const plain = from.bits(1)
      const n = short ? from.bits(32) : perPacket
      if (n > perPacket) throw new Error('unreadable')
      let [mixBits, mix] = [0, 0]
      let lowest = 0
      if (plain) for (let i = 0; i < n; i++) for (let c = 0; c < here; c++) buffers[c][i] = from.signed(depth)
      else {
        const bits = depth - low + here - 1
        if (low >= depth || bits > 32) throw new Error('unreadable')
        mixBits = from.bits(8)
        mix = from.signed(8)
        const ways = Array.from({ length: here }, () => {
          const [mode, shift, pb, order] = [from.bits(4), from.bits(4), from.bits(3), from.bits(5)]
          return { mode, shift, pb: (cookie.pb * pb) >> 2, learned: Int16Array.from({ length: order }, () => from.signed(16)) }
        })
        lowest = from.at()
        from.skip(low * here * n)
        ways.forEach(({ mode, shift, pb, learned }, c) => {
          misses(from, buffers[c], n, pb, cookie, bits)
          if (mode) guess(buffers[c], n, null, bits, 0)
          guess(buffers[c], n, learned.length === 31 ? null : learned, bits, shift)
        })
      }
      const [u, w] = buffers
      if (here === 2 && mix) for (let i = 0; i < n; i++) {
        const left = u[i] + w[i] - ((mix * w[i]) >> mixBits)
        w[i] = left - w[i]
        u[i] = left
      }
      if (low && !plain) {
        const after = from.at()
        from.to(lowest)
        for (let i = 0; i < n; i++) for (let c = 0; c < here; c++) buffers[c][i] = (buffers[c][i] << low) | from.bits(low)
        from.to(after)
      }
      for (let c = 0; c < here; c++) {
        const plane = new Float32Array(n)
        for (let i = 0; i < n; i++) plane[i] = buffers[c][i] * scale
        planes[PLACES[channels][channel + c]] = plane
      }
      channel += here
    }
    const long = planes.find(Boolean)?.length ?? 0
    return Array.from(planes, (plane) => plane ?? new Float32Array(long))
  }
}
