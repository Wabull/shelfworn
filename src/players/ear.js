// Listens to what sounds without touching it: a branch off the sound that ends here.

/** @typedef {import('../serpent.js').Heard} Heard */

/** @param {AudioContext} context @param {AudioNode} node what to listen to */
export function createEar(context, node) {
  const analyser = new AnalyserNode(context, { fftSize: 2048, smoothingTimeConstant: 0 })
  node.connect(analyser)
  const notes = new Float32Array(analyser.frequencyBinCount)
  const wave = new Float32Array(analyser.fftSize)
  const each = context.sampleRate / analyser.fftSize
  const [from, to] = [Math.max(1, Math.round(30 / each)), Math.round(140 / each)]
  /** What was heard and is still on its way to the speakers. @type {(Heard & { at: number })[]} */
  const coming = []
  return {
    /** What sounds now, for whoever is in front of the speakers. @returns {Heard} */
    hear() {
      analyser.getFloatFrequencyData(notes)
      analyser.getFloatTimeDomainData(wave)
      let low = 0
      for (let i = from; i <= to; i++) low += 10 ** (notes[i] / 10)
      let all = 0
      for (const v of wave) all += v * v
      const now = context.currentTime
      coming.push({ at: now + (context.outputLatency || 0), bass: Math.sqrt(low) * 2.2, energy: Math.sqrt(all / wave.length) * 3.6 })
      while (coming.length > 1 && coming[1].at <= now) coming.shift()
      return coming[0]
    },
    stop() {
      node.disconnect(analyser)
    }
  }
}
