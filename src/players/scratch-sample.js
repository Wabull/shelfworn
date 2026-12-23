// Stateless band-limited sampling of a bounded PCM window, usable on the audio thread.
// The caller supplies absolute sample indices; missing samples are silence.
const RADIUS = 12
// Interpolate one small table instead of evaluating 96 sines per stereo frame.
const STEPS = 512
const table = Float32Array.from({ length: RADIUS * STEPS + 2 }, (_, i) => {
  const x = Math.PI * i / STEPS
  return i ? Math.sin(x) / x : 1
})

/** @param {number} x */
function sinc(x) {
  const at = Math.abs(x) * STEPS
  const i = Math.floor(at)
  return table[i] + (table[i + 1] - table[i]) * (at - i)
}

/**
 * @param {Float32Array[]} ring
 * @param {number} low inclusive oldest readable frame
 * @param {number} high inclusive newest readable frame
 * @param {number} position absolute fractional sample position
 * @param {number} rate signed source samples per output sample
 * @param {number} gain
 * @param {Float32Array[]} out
 * @param {number} frame
 */
export function scratchFrame(ring, low, high, position, rate, gain, out, frame) {
  const cutoff = 1 / Math.max(1, Math.abs(rate))
  const center = Math.floor(position)
  let left = 0
  let right = 0
  let weights = 0
  const size = ring[0].length
  let at = ((center - RADIUS + 1) % size + size) % size
  for (let i = center - RADIUS + 1; i <= center + RADIUS; i++) {
    const distance = position - i
    const weight = sinc(distance * cutoff) * sinc(distance / RADIUS)
    if (i >= low && i <= high) {
      left += ring[0][at] * weight
      right += ring[1][at] * weight
    }
    weights += weight
    if (++at === size) at = 0
  }
  const scale = weights ? gain / weights : 0
  out[0][frame] = left * scale
  out[1][frame] = right * scale
}
