// The ear's notes: how strong each band of the sound is, the bands evenly apart by ear. Filters and not a
// transform: one fine enough to tell the lowest notes apart would smear a drum over a third of a second,
// and these answer each as soon as its notes can. Pure, so node --test can check it; it runs in the audio thread.

/** The lowest and the highest band's middles, in hertz. Below there is little in most songs, and its disc would sleep. */
export const [LOWEST, HIGHEST] = [45, 16000]
/** Nothing is told to be fainter than this, in decibels. */
export const SILENT = -120

/** @param {number} n how many @returns {number[]} their middles */
export const middles = (n) => Array.from({ length: n }, (_, i) => LOWEST * (HIGHEST / LOWEST) ** (n > 1 ? i / (n - 1) : 0.5))
/** Half a band, as the ratio from its middle to its end. @param {number} n */
const halfOf = (n) => (HIGHEST / LOWEST) ** (0.5 / Math.max(1, n - 1))
/** How long what is heard takes to show in each band, in seconds: the narrower in hertz, the longer. @param {number} n */
export const delays = (n) => middles(n).map((f) => 0.64 / (f * (halfOf(n) - 1 / halfOf(n))) + settling(f) / 2)
/** Seconds each band's strength is averaged over: at least a turn of its own wave. @param {number} f */
const settling = (f) => Math.max(0.004, 1.2 / f)

/** Three sections that let a band through and nothing else: a Butterworth's. @param {number} f @param {number} half @param {number} rate @returns {number[][]} for each: gain, and the two it feeds back */
function sections(f, half, rate) {
  const bend = (/** @type {number} */ hz) => 2 * rate * Math.tan((Math.PI * Math.min(hz, rate * 0.49)) / rate)
  const [from, to] = [bend(f / half), bend(f * half)]
  const [middle, wide] = [Math.sqrt(from * to), to - from]
  // Each of the filter's own poles makes two: the one at -1, a pair; the one at 120 degrees, one of each of two pairs.
  const [re, im] = [-0.5 * wide, (Math.sqrt(3) / 2) * wide]
  const [a, b] = [re * re - im * im - 4 * middle * middle, 2 * re * im]
  const size = Math.hypot(a, b)
  const root = [Math.sqrt((size + a) / 2), Math.sign(b) * Math.sqrt((size - a) / 2)]
  const pairs = [1, -1].map((s) => [(re + s * root[0]) / 2, (im + s * root[1]) / 2]).map(([x, y]) => [-2 * x, x * x + y * y])
  const k = 2 * rate
  const made = [[wide, middle * middle], ...pairs].map(([a1, a0]) => {
    const over = k * k + a1 * k + a0
    return [(wide * k) / over, (2 * a0 - 2 * k * k) / over, (k * k - a1 * k + a0) / over]
  })
  // As loud at its middle as what comes in.
  const w = 2 * Math.atan(middle / k)
  const [c1, s1, c2, s2] = [Math.cos(w), -Math.sin(w), Math.cos(2 * w), -Math.sin(2 * w)]
  const loud = made.reduce((all, [g, p, q]) => (all * g * Math.hypot(1 - c2, s2)) / Math.hypot(1 + p * c1 + q * c2, p * s1 + q * s2), 1)
  made[0][0] /= loud
  return made
}

/** @param {number} rate samples a second @param {number} n bands */
export function createBank(rate, n) {
  // What comes in finer than needed is thinned first: no band is near its end.
  const every = Math.max(1, Math.floor(rate / 44100))
  const own = rate / every
  const made = middles(n).map((f) => sections(f, halfOf(n), own).flat())
  // In plain rows of numbers, for the audio thread: nine of each band's, and what its three sections keep of each side.
  const parts = Float64Array.from(made.flat())
  const keep = Float64Array.from(middles(n), (f) => Math.exp(-1 / (settling(f) * own)))
  const kept = new Float64Array(n * 12)
  const power = new Float64Array(n)
  let [left, right, count] = [0, 0, 0]
  /** @param {number} a @param {number} b */
  function hear(a, b) {
    for (let band = 0, z = 0; band < n; band++) {
      let sum = 0
      for (let side = 0; side < 2; side++) {
        let v = side ? b : a
        for (let i = band * 9; i < band * 9 + 9; i += 3, z += 2) {
          const x = v * parts[i]
          v = x + kept[z]
          kept[z] = kept[z + 1] - parts[i + 1] * v
          kept[z + 1] = -x - parts[i + 2] * v
        }
        sum += v * v
      }
      power[band] = sum + (power[band] - sum) * keep[band]
    }
  }
  return {
    /** Takes in what comes next, both sides of it. @param {ArrayLike<number>} a @param {ArrayLike<number>} b */
    take(a, b) {
      for (let i = 0; i < a.length; i++) {
        left += a[i]
        right += b[i]
        if (++count < every) continue
        // Far too faint to hear, and still enough for the numbers never to become the tiny ones a processor is slow with.
        hear(left / every + 1e-18, right / every + 1e-18)
        left = right = count = 0
      }
    },
    /** How strong each band is now, in decibels: 0 is a tone as loud as can be, on both sides. @returns {Float32Array} */
    tell: () => Float32Array.from(power, (v) => Math.max(SILENT, 10 * Math.log10(v + 1e-12)))
  }
}
