// The page makes the sound itself: it reads the album's FLACs a piece at a time, decodes them ahead
// and hands them to the reel as one tape.
import { frameCutter, streamInfo } from '../flac.js'

/** @typedef {{ id: string, title: string }} Track */
/**
 * What the reel has been given: `starts` is where each track begins on it, `sent` and `played` count samples.
 * @typedef {{ albumId: string, tracks: Track[], first: number, starts: { at: number, index: number }[], sent: number, played: number, sounding: boolean, paused: boolean }} Tape
 */

const PIECE = 1 << 20 // bytes asked for at a time
const AHEAD = 12 // seconds kept decoded
const FADE = 0.012 // so stopping and starting never click

/** @param {import('./player.js').Listener} listener @returns {import('./player.js').Player & { output: () => { context: AudioContext, node: AudioNode } | null }} */
export function directPlayer({ changed, trouble }) {
  /** @type {{ context: AudioContext, node: AudioWorkletNode, gain: GainNode } | null} */
  let out = null
  let session = 0
  /** @type {Tape | null} */
  let tape = null
  /** Woken each time the reel reports. @type {Set<() => void>} */
  const waiting = new Set()
  const beat = () => /** @type {Promise<void>} */ (new Promise((resolve) => waiting.add(resolve)))
  const wake = () => {
    for (const w of waiting) w()
    waiting.clear()
  }
  /** Where the track that sounds starts on the tape, and which one it is. @param {Tape} t */
  const current = (t) => t.starts.findLast((s) => s.at <= t.played) ?? { at: 0, index: t.first }
  const tell = () => changed({ playing: Boolean(tape?.sounding && !tape.paused), albumId: tape?.albumId ?? null, trackId: tape ? tape.tracks[current(tape).index].id : null })

  /** An output that runs at the music's own rate, so nothing is resampled here. @param {number} rate */
  async function outputAt(rate) {
    if (out?.context.sampleRate === rate) return out
    await out?.context.close()
    const context = new AudioContext({ sampleRate: rate, latencyHint: 'playback' })
    await context.audioWorklet.addModule('/src/players/reel.js')
    const node = new AudioWorkletNode(context, 'reel', { numberOfInputs: 0, outputChannelCount: [2] })
    const gain = new GainNode(context, { gain: 0 })
    node.connect(gain).connect(context.destination)
    node.port.onmessage = ({ data }) => {
      if (data.session !== session || !tape) return
      const before = current(tape).index
      tape.played = data.played
      const sounding = data.played > 0 && !data.done && !data.starved
      if (data.done) tape = null
      if (!tape || sounding !== tape.sounding || current(tape).index !== before) {
        if (tape) tape.sounding = sounding
        tell()
      }
      wake()
    }
    out = { context, node, gain }
    return out
  }
  const fade = async (/** @type {number} */ to) => {
    if (!out) return
    const { context, gain } = out
    gain.gain.cancelScheduledValues(context.currentTime)
    gain.gain.setTargetAtTime(to, context.currentTime, FADE / 3)
    if (to === 0 && context.state === 'running') await new Promise((resolve) => setTimeout(resolve, FADE * 1000 + 30))
  }

  /** Sends one track to the reel. @param {Track} track @param {number} index @param {number} mine @param {() => Promise<void>} begin */
  async function feed(track, index, mine, begin) {
    const cut = frameCutter()
    let head = new Uint8Array(0)
    let total = Infinity
    /** @type {AudioDecoder | null} */
    let decoder = null
    /** @type {unknown} */
    let broken = null
    let time = 0
    try {
      for (let from = 0; from < total; from += PIECE) {
        const res = await fetch(`/api/audio/${track.id}`, { headers: { range: `bytes=${from}-${from + PIECE - 1}` } })
        if (res.status !== 206) throw new Error((await res.json().catch(() => null))?.error ?? 'no se pudo leer el archivo')
        total = Number(res.headers.get('content-range')?.split('/')[1])
        let bytes = new Uint8Array(await res.arrayBuffer())
        if (mine !== session) return
        if (!decoder) {
          const joined = new Uint8Array(head.length + bytes.length)
          joined.set(head)
          joined.set(bytes, head.length)
          head = joined
          const info = streamInfo(head)
          if (!info || head.length <= info.start) continue
          // Another rate needs another output: what is on the tape is heard first.
          if (out && out.context.sampleRate !== info.rate) while (tape && mine === session && tape.played < tape.sent) await beat()
          const { node } = await outputAt(info.rate)
          await begin()
          if (mine !== session || !tape) return
          tape.starts.push({ at: tape.sent, index })
          decoder = new AudioDecoder({
            error: (error) => (broken = error),
            output(data) {
              if (mine === session && tape) {
                const sound = Array.from({ length: Math.min(2, data.numberOfChannels) }, (_, planeIndex) => {
                  const plane = new Float32Array(data.numberOfFrames)
                  data.copyTo(plane, { planeIndex, format: 'f32-planar' })
                  return plane
                })
                tape.sent += data.numberOfFrames
                node.port.postMessage({ session: mine, sound }, sound.map((s) => s.buffer))
              }
              data.close()
            }
          })
          decoder.configure({ codec: 'flac', sampleRate: info.rate, numberOfChannels: info.channels, description: info.description })
          bytes = head.slice(info.start)
        }
        for (const data of cut(bytes, from + PIECE >= total)) decoder.decode(new EncodedAudioChunk({ type: 'key', timestamp: time++, data }))
        while (mine === session && tape && out && tape.sent - tape.played > AHEAD * out.context.sampleRate) await beat()
        if (broken) throw broken
        if (mine !== session) return
      }
      await decoder?.flush()
      if (broken || !decoder) throw broken ?? new Error('el archivo está vacío')
    } finally {
      if (decoder && decoder.state !== 'closed') decoder.close()
    }
  }

  /** @param {string} albumId @param {Track[]} tracks @param {number} first */
  async function run(albumId, tracks, first) {
    const mine = ++session
    wake()
    // Within one album the disc keeps turning over the jump.
    tape = { albumId, tracks, first, starts: [], sent: 0, played: 0, sounding: tape?.albumId === albumId && tape.sounding && !tape.paused, paused: false }
    tell()
    await fade(0)
    if (mine !== session) return
    /** @type {AudioNode | null} */
    let on = null
    const begin = async () => {
      if (!out || !tape || on === out.node) return
      on = out.node
      Object.assign(tape, { starts: [], sent: 0, played: 0 })
      out.node.port.postMessage({ start: mine })
      if (tape.paused) return
      await out.context.resume()
      void fade(1)
    }
    for (let i = first; i < tracks.length && mine === session; i++) {
      await feed(tracks[i], i, mine, begin).catch((error) => {
        if (mine === session) trouble(`${tracks[i].title}: ${error.message}`)
      })
    }
    if (mine !== session) return
    if (on) out?.node.port.postMessage({ session: mine, end: true })
    else {
      tape = null
      tell()
    }
  }

  return {
    async play(albumId, trackId) {
      const res = await fetch(`/api/tracks/${albumId}`)
      if (!res.ok) return trouble('No encuentro los temas de este disco')
      /** @type {Track[]} */
      const tracks = await res.json()
      void run(albumId, tracks, Math.max(0, tracks.findIndex((t) => t.id === trackId)))
    },
    async pause() {
      if (!tape || tape.paused) return
      tape.paused = true
      tell()
      await fade(0)
      if (tape?.paused) await out?.context.suspend()
    },
    async resume() {
      if (!tape?.paused) return
      tape.paused = false
      await out?.context.resume()
      void fade(1)
      tell()
    },
    async skip(by) {
      if (!tape || !out) return
      const { albumId, tracks, played } = tape
      const now = current(tape)
      // Back goes to the start of this track first, as on any player.
      const restart = by < 0 && played - now.at > 3 * out.context.sampleRate
      const next = Math.max(0, restart ? now.index : now.index + by)
      if (next < tracks.length) void run(albumId, tracks, next)
    },
    output: () => out
  }
}
