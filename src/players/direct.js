// The page makes the sound itself: it reads the album's FLACs a piece at a time, decodes them ahead
// and hands them to the reel as one tape.
import { findFrame, frameCutter, streamInfo } from '../flac.js'

/** @typedef {{ id: string, title: string, seconds: number }} Track */
/**
 * What the reel has been given: `starts` is where each track begins on it, and from which of its samples; `sent`
 * and `played` count samples; `at` is the second of the first track that was asked for.
 * @typedef {{ albumId: string, tracks: Track[], first: number, at: number, starts: { at: number, index: number, from: number, seconds: number }[], sent: number, played: number, sounding: boolean, paused: boolean }} Tape
 */

const PIECE = 1 << 20 // bytes asked for at a time
const LOOK = 1 << 17 // bytes read to find a frame: several fit
const AHEAD = 12 // seconds kept decoded
const FADE = 0.012 // so stopping and starting never click

/** @param {import('./player.js').Listener} listener @returns {import('./player.js').Player & { output: () => { context: AudioContext, node: AudioNode, loud: GainNode } | null }} */
export function directPlayer({ changed, trouble }) {
  /** @type {{ context: AudioContext, node: AudioWorkletNode, gain: GainNode, loud: GainNode } | null} */
  let out = null
  let level = 1
  const loudness = () => level ** 3 // the ear hears ratios, not amounts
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
  const current = (t) => t.starts.findLast((s) => s.at <= t.played) ?? { at: 0, index: t.first, from: 0, seconds: t.tracks[t.first].seconds }
  const tell = () => changed({ playing: Boolean(tape?.sounding && !tape.paused), albumId: tape?.albumId ?? null, trackId: tape ? tape.tracks[current(tape).index].id : null })

  /** An output that runs at the music's own rate, so nothing is resampled here. @param {number} rate */
  async function outputAt(rate) {
    if (out?.context.sampleRate === rate) return out
    await out?.context.close()
    const context = new AudioContext({ sampleRate: rate, latencyHint: 'playback' })
    await context.audioWorklet.addModule('/src/players/reel.js')
    const node = new AudioWorkletNode(context, 'reel', { numberOfInputs: 0, outputChannelCount: [2] })
    const gain = new GainNode(context, { gain: 0 })
    const loud = new GainNode(context, { gain: loudness() })
    node.connect(gain).connect(loud).connect(context.destination)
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
    out = { context, node, gain, loud }
    return out
  }
  const fade = async (/** @type {number} */ to) => {
    if (!out) return
    const { context, gain } = out
    gain.gain.cancelScheduledValues(context.currentTime)
    gain.gain.setTargetAtTime(to, context.currentTime, FADE / 3)
    if (to === 0 && context.state === 'running') await new Promise((resolve) => setTimeout(resolve, FADE * 1000 + 30))
  }

  /** A track's file, read a piece at a time. @param {string} id */
  async function openFile(id) {
    let total = Infinity
    const read = async (/** @type {number} */ from, size = PIECE) => {
      const res = await fetch(`/api/audio/${id}`, { headers: { range: `bytes=${from}-${from + size - 1}` } })
      if (res.status !== 206) throw new Error((await res.json().catch(() => null))?.error ?? 'unreadable')
      total = Number(res.headers.get('content-range')?.split('/')[1])
      return new Uint8Array(await res.arrayBuffer())
    }
    let head = await read(0)
    let info = streamInfo(head)
    while (!info && head.length < total) {
      const more = await read(head.length)
      const joined = new Uint8Array(head.length + more.length)
      joined.set(head)
      joined.set(more, head.length)
      head = joined
      info = streamInfo(head)
    }
    if (!info) throw new Error('empty_file')
    return { info, total, read: async (/** @type {number} */ from, size = PIECE) => (from < head.length ? head.slice(from, from + size) : read(from, size)) }
  }

  /**
   * Where to start reading to hear a sample: the place of a frame a little before it, and that
   * frame's first sample. A guess by proportion, corrected by what is found there.
   * @param {Awaited<ReturnType<typeof openFile>>} file @param {number} sample
   */
  async function locate({ info, total, read }, sample) {
    let low = { byte: info.start, sample: 0 }
    let high = { byte: total, sample: info.samples }
    for (let tries = 0; tries < 8 && sample - low.sample > info.rate; tries++) {
      const guess = low.byte + ((high.byte - low.byte) * (sample - low.sample)) / (high.sample - low.sample) - LOOK / 2
      const from = Math.floor(Math.max(low.byte + 1, guess))
      if (from >= high.byte) break
      const found = findFrame(await read(from, LOOK), info.block)
      if (!found || found.sample > sample) high = { byte: from, sample: Math.min(high.sample, found?.sample ?? high.sample) }
      else low = { byte: from + found.at, sample: found.sample }
    }
    return low
  }

  /** Sends one track to the reel. @param {Track} track @param {number} index @param {number} at seconds into it @param {number} mine @param {() => Promise<void>} begin */
  async function feed(track, index, at, mine, begin) {
    const file = await openFile(track.id)
    const { info, total } = file
    if (mine !== session) return
    const first = Math.min(Math.round(at * info.rate), Math.max(0, info.samples - 1))
    const place = first ? await locate(file, first) : { byte: info.start, sample: 0 }
    let early = first - place.sample // decoded but not asked for
    // Another rate needs another output: what is on the tape is heard first.
    if (out && out.context.sampleRate !== info.rate) while (tape && mine === session && tape.played < tape.sent) await beat()
    if (mine !== session) return
    const { node } = await outputAt(info.rate)
    await begin()
    if (mine !== session || !tape) return
    tape.starts.push({ at: tape.sent, index, from: first, seconds: info.samples / info.rate })
    /** @type {unknown} */
    let broken = null
    const decoder = new AudioDecoder({
      error: (error) => (broken = error),
      output(data) {
        const skip = Math.min(early, data.numberOfFrames)
        early -= skip
        const count = data.numberOfFrames - skip
        if (count && mine === session && tape) {
          const sound = Array.from({ length: Math.min(2, data.numberOfChannels) }, (_, planeIndex) => {
            const plane = new Float32Array(count)
            data.copyTo(plane, { planeIndex, format: 'f32-planar', frameOffset: skip })
            return plane
          })
          tape.sent += count
          node.port.postMessage({ session: mine, sound }, sound.map((s) => s.buffer))
        }
        data.close()
      }
    })
    try {
      decoder.configure({ codec: 'flac', sampleRate: info.rate, numberOfChannels: info.channels, description: info.description })
      const cut = frameCutter()
      let time = 0
      for (let from = place.byte; from < total; ) {
        const bytes = await file.read(from)
        if (mine !== session) return
        from += bytes.length
        for (const data of cut(bytes, from >= total)) decoder.decode(new EncodedAudioChunk({ type: 'key', timestamp: time++, data }))
        while (mine === session && tape && out && tape.sent - tape.played > AHEAD * out.context.sampleRate) await beat()
        if (broken) throw broken
        if (mine !== session) return
      }
      await decoder.flush()
      if (broken) throw broken
    } finally {
      if (decoder.state !== 'closed') decoder.close()
    }
  }

  /** @param {string} albumId @param {Track[]} tracks @param {number} first @param {number} [at] seconds into the first @param {boolean} [paused] */
  async function run(albumId, tracks, first, at = 0, paused = false) {
    const mine = ++session
    wake()
    // Within one album the disc keeps turning over the jump.
    tape = { albumId, tracks, first, at, starts: [], sent: 0, played: 0, sounding: tape?.albumId === albumId && tape.sounding && !tape.paused, paused }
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
      await feed(tracks[i], i, i === first ? at : 0, mine, begin).catch((error) => {
        if (mine === session) trouble(error.message, tracks[i].title)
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
      if (!res.ok) return trouble('no_tracks')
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
    volume(to) {
      level = to
      if (out) out.loud.gain.setTargetAtTime(loudness(), out.context.currentTime, 0.02)
    },
    position() {
      if (!tape) return null
      const now = current(tape)
      const began = tape.starts.length > 0 && out
      return { at: began ? (now.from + tape.played - now.at) / began.context.sampleRate : tape.at, of: now.seconds }
    },
    async seek(at) {
      if (tape) void run(tape.albumId, tape.tracks, current(tape).index, at, tape.paused)
    },
    output: () => out
  }
}
