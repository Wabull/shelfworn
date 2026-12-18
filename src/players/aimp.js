// AIMP makes the sound, asked through B-Side. Its state is read, so a pause made there counts too.

/** @param {import('./player.js').Listener} listener @returns {import('./player.js').Player} */
export function aimpPlayer({ changed, trouble }) {
  const ask = async (/** @type {string} */ name, body = {}) => {
    const res = await fetch(`/api/dj/${name}`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) })
    const out = await res.json().catch(() => ({}))
    if (!res.ok) throw new Error(out?.error?.message ?? 'B-Side no pudo')
    return out
  }
  let asking = false
  async function look() {
    if (asking || document.hidden) return
    asking = true
    const data = await ask('now').then((r) => r.data, () => null)
    asking = false
    changed({ playing: data?.state === 'playing', albumId: data?.albumId ?? null, trackId: data?.trackId ?? null })
  }
  const tell = (/** @type {string} */ name, body = {}) => ask(name, body).catch((error) => trouble(error.message)).then(look)
  setInterval(look, 1000)
  void look()
  return {
    play: (albumId, trackId) => tell('play', { albumId, trackId }),
    pause: () => tell('control', { action: 'pause' }),
    resume: () => tell('control', { action: 'play' }),
    skip: (by) => tell('control', { action: by > 0 ? 'next' : 'previous' })
  }
}
