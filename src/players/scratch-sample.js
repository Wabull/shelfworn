// Stateless band-limited sampling of a bounded PCM window, usable on the audio thread.
// The caller supplies absolute sample indices; missing samples are silence.
const RADIUS = 12

/** @param {number} x */
function sinc(x) {
  return Math.abs(x) < 1e-9 ? 1 : Math.sin(Math.PI * x) / (Math.PI * x)
}

/**
 * @param {(index: number, channel: number) => number} read
 * @param {number} position absolute fractional sample position
 * @param {number} channel
 * @param {number} rate signed source samples per output sample
 */
export function scratchSample(read, position, channel, rate) {
  const cutoff = Math.min(1, 1 / Math.max(1, Math.abs(rate)))
  const center = Math.floor(position)
  let sum = 0
  let weights = 0
  for (let i = center - RADIUS + 1; i <= center + RADIUS; i++) {
    const distance = position - i
    const weight = cutoff * sinc(distance * cutoff) * sinc(distance / RADIUS)
    sum += read(i, channel) * weight
    weights += weight
  }
  return weights ? sum / weights : 0
}
