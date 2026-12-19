import { createEar } from '../../../src/players/ear.js'
import { isPage } from '../frame.js'
import { volumeFor } from '../loudness.js'

// The sound of the page: compressed files, and nothing asked for until a disc is played. The app's own
// player reads whole FLACs, which is right for a collection on the same PC and not over mobile data.

/** @typedef {{ id: string, title: string, seconds: number, file?: string, gain?: number }} Track */

/** @param {string} _kind @param {import('../../../src/players/player.js').Listener} listener @returns {import('../../../src/players/player.js').Player} */
export function createPlayer(_kind, { changed, trouble }) {
  const audio = new Audio()
  audio.preload = 'none'
  /** @type {{ album: string, tracks: Track[], index: number } | null} */
  let disc = null
  const track = () => disc?.tracks[disc.index]
  let sounding = false
  const tell = () => changed({ playing: sounding, albumId: disc?.album ?? null, trackId: track()?.id ?? null })
  const sounds = (/** @type {boolean} */ now) => {
    sounding = now
    tell()
  }

  let level = 1
  const loudness = () => volumeFor(level, track()?.gain ?? 0)
  function setLoudness() {
    if (out) out.loud.gain.value = loudness()
    else audio.volume = loudness()
  }
  /** Where the sound goes through once somebody has listened to it, and not before: there is no way back from it. @type {{ context: AudioContext, source: AudioNode, loud: GainNode } | null} */
  let out = null
  function open() {
    const context = new AudioContext({ latencyHint: 'playback' })
    const source = context.createMediaElementSource(audio)
    const loud = new GainNode(context, { gain: loudness() })
    source.connect(loud).connect(context.destination)
    audio.volume = 1 // what is listened to is the music, as loud as it was recorded
    return { context, source, loud }
  }

  async function start(at = 0) {
    const now = track()
    if (!now?.file) return
    audio.src = now.file
    setLoudness()
    if (at) audio.currentTime = at
    tell()
    void out?.context.resume()
    await audio.play().catch((error) => {
      if (error.name !== 'AbortError') trouble('unreadable', now.title) // another disc was asked for meanwhile
    })
  }

  audio.addEventListener('playing', () => sounds(true))
  audio.addEventListener('pause', () => sounds(false))
  audio.addEventListener('waiting', () => sounds(false))
  audio.addEventListener('error', () => audio.src && trouble('unreadable', track()?.title))
  audio.addEventListener('ended', () => {
    if (disc && disc.index < disc.tracks.length - 1) {
      disc.index++
      void start()
    } else {
      disc = null
      sounds(false)
    }
  })

  return {
    async play(albumId, trackId) {
      const res = await fetch(`/api/tracks/${albumId}`)
      if (!res.ok) return trouble('no_tracks')
      /** @type {Track[]} */
      const tracks = (await res.json()).filter((/** @type {Track} */ t) => t.file)
      if (!tracks.length && isPage(albumId)) return void dispatchEvent(new CustomEvent('asked', { detail: trackId }))
      if (!tracks.length) return trouble('silent')
      disc = { album: albumId, tracks, index: Math.max(0, tracks.findIndex((t) => t.id === trackId)) }
      await start()
    },
    async pause() {
      audio.pause()
    },
    async resume() {
      void out?.context.resume()
      if (disc) await audio.play().catch(() => {})
    },
    async skip(by) {
      if (!disc) return
      // Back goes to the start of this track first, as on any player.
      const next = Math.max(0, by < 0 && audio.currentTime > 3 ? disc.index : disc.index + by)
      if (next >= disc.tracks.length) return
      disc.index = next
      await start()
    },
    volume(to) {
      level = to
      setLoudness()
    },
    ear(n) {
      out ??= open()
      void out.context.resume()
      return createEar(out.context, out.source, n)
    },
    position() {
      const now = track()
      return now ? { at: audio.currentTime, of: Number.isFinite(audio.duration) ? audio.duration : now.seconds } : null
    },
    async seek(at) {
      audio.currentTime = at
    }
  }
}
