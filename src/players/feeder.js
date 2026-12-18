// A worker: reads the album's files a piece at a time, decodes them ahead and hands them to the reel
// as one tape. Away from the page's own thread, so the music goes on when the picture does not.
import { openSound } from '../sounds/open.js'

/**
 * What the page asks for, and what it is told. `rate`: an output at this rate is needed, and comes
 * back as `reel`; `ahead`: seconds kept decoded; `start`: a track's first sample is on the tape; `over`: nothing could be played.
 * @typedef {{ id: string, from?: number, to?: number }} Wanted a track; `from` and `to` are its part of a file that has more
 * @typedef {{ run: number, tracks: Wanted[], first: number, at: number, ahead: number } | { quit: true } | { reel: MessagePort, rate: number }} Ask
 * @typedef {{ session: number, rate?: number, begin?: true, start?: { at: number, index: number, from: number, seconds?: number }, broken?: string, index?: number, over?: true }} Told
 */

const PIECE = 1 << 20 // bytes asked for at a time
const PATIENCE = 15 // times a piece is asked for again when the connection fails, a minute and a half in all

let session = 0
let ahead = 12
/** @type {{ port: MessagePort, rate: number } | null} */
let reel = null
let sent = 0
let played = 0
/** Woken each time something arrives. @type {Set<() => void>} */
const waiting = new Set()
const beat = () => /** @type {Promise<void>} */ (new Promise((resolve) => waiting.add(resolve)))
const wake = () => {
  for (const w of waiting) w()
  waiting.clear()
}
const tell = (/** @type {Told} */ told) => postMessage(told)

/** Asks until somebody answers: a telephone loses its connection in a lift, and that is no reason to leave a track. @param {string} url @param {RequestInit} how */
async function ask(url, how) {
  const mine = session
  for (let tries = 0; ; tries++) {
    const res = await fetch(url, how).catch(() => null)
    if (res && res.status < 502) return res
    if (tries >= PATIENCE || mine !== session) throw new Error('unreadable')
    await new Promise((resolve) => setTimeout(resolve, Math.min(8000, 250 * 2 ** tries)))
  }
}

/** A track's file, read a piece at a time; what came first is kept. @param {string} id @returns {Promise<import('../sounds/bytes.js').Bytes>} */
async function openFile(id) {
  let total = Infinity
  const read = async (/** @type {number} */ from, size = PIECE) => {
    const res = await ask(`/api/audio/${id}`, { headers: { range: `bytes=${from}-${from + size - 1}` } })
    if (res.status === 416) return new Uint8Array(0)
    if (res.status !== 206) throw new Error((await res.json().catch(() => null))?.error ?? 'unreadable')
    total = Number(res.headers.get('content-range')?.split('/')[1])
    return new Uint8Array(await res.arrayBuffer())
  }
  const head = await read(0)
  if (!head.length) throw new Error('empty_file')
  return { total, read: async (from, size = PIECE) => (from < head.length ? head.slice(from, from + size) : read(from, size)) }
}

/** Two channels out of any number: what is in the middle or behind is heard on both sides. @param {Float32Array<ArrayBuffer>[]} planes */
function toStereo(planes) {
  if (planes.length < 3) return planes
  const [left, right, ...more] = planes
  // As they come: left, right, middle, lowest, and those behind. With four there is no middle.
  const four = planes.length === 4
  const sides = more.filter((_, i) => four || (i !== 0 && (i !== 1 || planes.length === 5)))
  const middle = four ? null : more[0]
  const loud = 1 / (1 + (middle ? Math.SQRT1_2 : 0) + (sides.length ? Math.SQRT1_2 : 0))
  return [left, right].map((own, side) => own.map((v, i) => {
    const behind = sides.reduce((sum, plane, k) => sum + (k % 2 === side ? plane[i] : 0), 0)
    return (v + (middle ? middle[i] : 0) * Math.SQRT1_2 + behind * Math.SQRT1_2) * loud
  }))
}

/** Sends one track to the reel. @param {Wanted} wanted @param {number} index @param {number} at seconds into it @param {number} mine @param {{ begun: boolean }} tape */
async function feed({ id, from = 0, to }, index, at, mine, tape) {
  const sound = await openSound(await openFile(id))
  const { config } = sound
  if (mine !== session) return
  // A track can be a part of its file.
  const begins = Math.round(from * sound.rate)
  const ends = Math.min(sound.samples, to === undefined ? Infinity : Math.round(to * sound.rate))
  const first = Math.max(0, Math.min(begins + Math.round(at * sound.rate), ends - 1))
  let { early, pieces } = await sound.from(first) // `early`: decoded but not asked for
  let left = ends - first
  if (reel?.rate !== sound.rate) {
    // Another rate needs another output: what is on the tape is heard first.
    while (tape.begun && mine === session && played < sent) await beat()
    if (mine !== session) return
    tell({ session: mine, rate: sound.rate })
    while (mine === session && reel?.rate !== sound.rate) await beat()
    tape.begun = false
  }
  if (mine !== session || !reel) return
  const { port, rate } = reel
  if (!tape.begun) {
    tape.begun = true
    sent = played = 0
    port.postMessage({ start: mine })
    tell({ session: mine, begin: true })
  }
  tell({ session: mine, start: { at: sent, index, from: first - begins, ...(Number.isFinite(ends) ? { seconds: (ends - begins) / rate } : {}) } })
  /** Puts on the tape what of this was asked for. @param {number} length @param {(skip: number, count: number) => Float32Array<ArrayBuffer>[]} take */
  const give = (length, take) => {
    const skip = Math.min(early, length)
    const count = Math.min(length - skip, left)
    early -= skip
    if (!count || mine !== session) return
    const planes = toStereo(take(skip, count))
    left -= count
    sent += count
    port.postMessage({ session: mine, sound: planes }, planes.map((s) => s.buffer))
  }
  /** @type {unknown} */
  let broken = null
  const decoder = config && new AudioDecoder({
    error: (error) => (broken = error),
    output(data) {
      if (data.sampleRate !== rate) broken = new Error('format') // half the sound was folded into it, and nothing said so
      else give(data.numberOfFrames, (skip, count) => Array.from({ length: data.numberOfChannels }, (_, planeIndex) => {
        const plane = new Float32Array(count)
        data.copyTo(plane, { planeIndex, format: 'f32-planar', frameOffset: skip, frameCount: count })
        return plane
      }))
      data.close()
    }
  })
  try {
    if (decoder && config) {
      if (!(await AudioDecoder.isConfigSupported(config)).supported) throw new Error('format')
      decoder.configure(config)
      decoder.ondequeue = wake
    }
    let time = 0
    for await (const some of pieces) {
      if (mine !== session) return
      for (const piece of some) {
        if (piece instanceof Uint8Array) decoder?.decode(new EncodedAudioChunk({ type: 'key', timestamp: time++, data: piece }))
        else give(piece[0].length, (skip, count) => piece.map((plane) => plane.slice(skip, skip + count)))
      }
      // What is still being decoded counts as here too.
      while (mine === session && left > 0 && ((decoder && decoder.decodeQueueSize > 16) || sent - played > ahead * rate)) await beat()
      if (broken) throw broken
      if (mine !== session) return
      if (left <= 0) break
    }
    if (left > 0) await decoder?.flush()
    if (broken) throw broken
  } finally {
    if (decoder && decoder.state !== 'closed') decoder.close()
  }
}

/** @param {Wanted[]} tracks @param {number} first @param {number} at @param {number} mine */
async function run(tracks, first, at, mine) {
  const tape = { begun: false }
  for (let i = first; i < tracks.length && mine === session; i++) {
    await feed(tracks[i], i, i === first ? at : 0, mine, tape).catch((error) => {
      if (mine === session) tell({ session: mine, broken: error.message, index: i })
    })
  }
  if (mine !== session) return
  if (tape.begun) reel?.port.postMessage({ session: mine, end: true })
  else tell({ session: mine, over: true })
}

addEventListener('message', (/** @type {MessageEvent<Ask>} */ { data }) => {
  if ('reel' in data) {
    reel = { port: data.reel, rate: data.rate }
    reel.port.onmessage = ({ data }) => {
      if (data.session === session) played = data.played
      wake()
    }
  } else if ('run' in data) {
    session = data.run
    ahead = data.ahead
    void run(data.tracks, data.first, data.at, session)
  } else session = -1
  wake()
})
