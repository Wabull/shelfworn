// A worker: reads the album's FLACs a piece at a time, decodes them ahead and hands them to the reel
// as one tape. Away from the page's own thread, so the music goes on when the picture does not.
import { findFrame, frameCutter, streamInfo } from '../flac.js'

/**
 * What the page asks for, and what it is told. `rate`: an output at this rate is needed, and comes
 * back as `reel`; `ahead`: seconds kept decoded; `start`: a track's first sample is on the tape; `over`: nothing could be played.
 * @typedef {{ run: number, ids: string[], first: number, at: number, ahead: number } | { quit: true } | { reel: MessagePort, rate: number }} Ask
 * @typedef {{ session: number, rate?: number, begin?: true, start?: { at: number, index: number, from: number, seconds: number }, broken?: string, index?: number, over?: true }} Told
 */

const PIECE = 1 << 20 // bytes asked for at a time
const LOOK = 1 << 17 // bytes read to find a frame: several fit
const PATIENCE = 12 // times a piece is asked for again when the connection fails, a minute and a half in all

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

/** A track's file, read a piece at a time. @param {string} id */
async function openFile(id) {
  let total = Infinity
  const read = async (/** @type {number} */ from, size = PIECE) => {
    const res = await ask(`/api/audio/${id}`, { headers: { range: `bytes=${from}-${from + size - 1}` } })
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

/** Sends one track to the reel. @param {string} id @param {number} index @param {number} at seconds into it @param {number} mine @param {{ begun: boolean }} tape */
async function feed(id, index, at, mine, tape) {
  const file = await openFile(id)
  const { info, total } = file
  if (mine !== session) return
  const first = Math.min(Math.round(at * info.rate), Math.max(0, info.samples - 1))
  const place = first ? await locate(file, first) : { byte: info.start, sample: 0 }
  let early = first - place.sample // decoded but not asked for
  if (reel?.rate !== info.rate) {
    // Another rate needs another output: what is on the tape is heard first.
    while (tape.begun && mine === session && played < sent) await beat()
    if (mine !== session) return
    tell({ session: mine, rate: info.rate })
    while (mine === session && reel?.rate !== info.rate) await beat()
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
  tell({ session: mine, start: { at: sent, index, from: first, seconds: info.samples / info.rate } })
  /** @type {unknown} */
  let broken = null
  const decoder = new AudioDecoder({
    error: (error) => (broken = error),
    output(data) {
      const skip = Math.min(early, data.numberOfFrames)
      early -= skip
      const count = data.numberOfFrames - skip
      if (count && mine === session) {
        const sound = Array.from({ length: Math.min(2, data.numberOfChannels) }, (_, planeIndex) => {
          const plane = new Float32Array(count)
          data.copyTo(plane, { planeIndex, format: 'f32-planar', frameOffset: skip })
          return plane
        })
        sent += count
        port.postMessage({ session: mine, sound }, sound.map((s) => s.buffer))
      }
      data.close()
    }
  })
  try {
    decoder.configure({ codec: 'flac', sampleRate: info.rate, numberOfChannels: info.channels, description: info.description })
    decoder.ondequeue = wake
    const cut = frameCutter()
    let time = 0
    for (let from = place.byte; from < total; ) {
      const bytes = await file.read(from)
      if (mine !== session) return
      from += bytes.length
      for (const data of cut(bytes, from >= total)) decoder.decode(new EncodedAudioChunk({ type: 'key', timestamp: time++, data }))
      // What is still being decoded counts as here too.
      while (mine === session && (decoder.decodeQueueSize > 16 || sent - played > ahead * rate)) await beat()
      if (broken) throw broken
      if (mine !== session) return
    }
    await decoder.flush()
    if (broken) throw broken
  } finally {
    if (decoder.state !== 'closed') decoder.close()
  }
}

/** @param {string[]} ids @param {number} first @param {number} at @param {number} mine */
async function run(ids, first, at, mine) {
  const tape = { begun: false }
  for (let i = first; i < ids.length && mine === session; i++) {
    await feed(ids[i], i, i === first ? at : 0, mine, tape).catch((error) => {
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
    void run(data.ids, data.first, data.at, session)
  } else session = -1
  wake()
})
